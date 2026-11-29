/**
 * Phase 4.1 — Official Air India Document Collection
 *
 * Reproducible local TypeScript pipeline:
 * 1. Load typed source manifest
 * 2. Verify robots.txt + content-reuse constraints
 * 3. Fetch approved official pages with rate limiting
 * 4. Extract/clean structured policy documents via Cheerio
 * 5. Validate, dedupe overlapping FAQ content, write JSON + report
 *
 * No LLM calls, embeddings, Vectorize, RAG integration, or deployment.
 */

import { access, mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  COLLECTOR_USER_AGENT,
  CONNECTIVITY_PROBE_TIMEOUT_MS,
  CONTENT_REUSE_NOTES_PATH,
  DEFAULT_DOCUMENTS_PATH,
  DEFAULT_HTML_CACHE_DIR,
  DEFAULT_REPORT_PATH,
  DEFAULT_SOURCES_PATH,
  REQUEST_INTERVAL_MS,
} from './constants'
import {
  buildContentReuseRecord,
  CONTENT_REUSE_MARKDOWN,
} from './contentReuse'
import { extractSectionsFromHtml } from './extract'
import { fetchApprovedPage, fetchRobotsAnalysis } from './fetchPage'
import { isPathAllowedByRobots, parseRobotsTxt } from './robots'
import {
  documentsFileSchema,
  extractionReportSchema,
  sourceManifestSchema,
  type ExtractionReport,
  type ExtractionUrlResult,
  type ExtractionWarningCode,
  type PolicyDocument,
  type SourceManifest,
  type SourceManifestEntry,
} from './schemas'
import { jaccardSimilarity, normalizeForFingerprint } from './textUtils'
import { getUrlPathname } from './urlGuard'
import { validatePolicyDocument } from './validateDocument'

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

function resolveFromRoot(relativePath: string): string {
  return path.resolve(PROJECT_ROOT, relativePath)
}

async function loadSourceManifest(filePath: string): Promise<SourceManifest> {
  const raw = await readFile(filePath, 'utf8')
  const parsed = sourceManifestSchema.safeParse(JSON.parse(raw) as unknown)
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ')
    throw new Error(`Invalid source manifest at ${filePath}: ${details}`)
  }
  return parsed.data
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms)
  })
}

function buildDocumentFromExtraction(
  source: SourceManifestEntry,
  finalUrl: string,
  extraction: ReturnType<typeof extractSectionsFromHtml>,
  contentReuse: ReturnType<typeof buildContentReuseRecord>,
  retrievedAt: string,
): PolicyDocument {
  return {
    id: source.id,
    title: extraction.title || source.title,
    category: source.category,
    sourceUrl: finalUrl,
    assessmentReferenceUrl: source.assessmentReferenceUrl,
    language: source.language,
    retrievedAt,
    kind: source.kind,
    informationalOnly: source.informationalOnly,
    contentHash: extraction.contentHash,
    characterCount: extraction.characterCount,
    sectionCount: extraction.sections.length,
    sections: extraction.sections,
    warnings: extraction.warnings,
    contentReuse,
  }
}

/**
 * Drop FAQ sections that substantially overlap already-kept higher-priority
 * policy/FAQ text so overlapping FAQ + policy pages are not stored twice.
 */
export function dedupeDocumentsByPriority(
  documents: PolicyDocument[],
  sourcesById: Map<string, SourceManifestEntry>,
): { documents: PolicyDocument[]; skippedSectionIds: string[] } {
  const ordered = [...documents].sort((a, b) => {
    const priorityA = sourcesById.get(a.id)?.dedupePriority ?? 50
    const priorityB = sourcesById.get(b.id)?.dedupePriority ?? 50
    return priorityB - priorityA
  })

  const keptTexts: string[] = []
  const skippedSectionIds: string[] = []
  const result: PolicyDocument[] = []

  for (const document of ordered) {
    const retainedSections = document.sections.filter((section) => {
      if (section.kind !== 'faq' && document.kind !== 'faq') {
        keptTexts.push(section.text)
        return true
      }

      const isDuplicate = keptTexts.some(
        (existing) => jaccardSimilarity(existing, section.text) >= 0.9,
      )
      if (isDuplicate) {
        skippedSectionIds.push(section.id)
        return false
      }
      keptTexts.push(section.text)
      return true
    })

    if (retainedSections.length === document.sections.length) {
      result.push(document)
      continue
    }

    const warnings: ExtractionWarningCode[] = [
      ...document.warnings,
      'DUPLICATE_CONTENT_SKIPPED',
    ]
    const characterCount = retainedSections.reduce(
      (sum, section) => sum + section.text.length,
      0,
    )
    result.push({
      ...document,
      sections: retainedSections,
      sectionCount: retainedSections.length,
      characterCount,
      warnings: [...new Set(warnings)],
    })
  }

  // Restore manifest order.
  const order = new Map(documents.map((document, index) => [document.id, index]))
  result.sort(
    (a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0),
  )

  return { documents: result, skippedSectionIds }
}

async function pathExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath)
    return true
  } catch {
    return false
  }
}

async function loadCachedHtml(
  cacheDir: string | undefined,
  sourceId: string,
): Promise<string | null> {
  if (!cacheDir) {
    return null
  }
  try {
    const filePath = path.resolve(cacheDir, `${sourceId}.html`)
    return await readFile(filePath, 'utf8')
  } catch {
    return null
  }
}

/**
 * Resolve an optional local HTML snapshot directory.
 * Explicit options/env win; otherwise the default cache is used when present.
 */
async function resolveLocalHtmlDir(
  explicit?: string,
): Promise<string | undefined> {
  if (explicit) {
    return path.resolve(explicit)
  }
  if (process.env.RAG_LOCAL_HTML_DIR) {
    return resolveFromRoot(process.env.RAG_LOCAL_HTML_DIR)
  }
  const defaultCache = resolveFromRoot(DEFAULT_HTML_CACHE_DIR)
  const hasRobots = await pathExists(path.join(defaultCache, 'robots.txt'))
  return hasRobots ? defaultCache : undefined
}

export async function collectDocuments(options?: {
  sourcesPath?: string
  documentsPath?: string
  reportPath?: string
  requestIntervalMs?: number
  /**
   * Optional directory of `{sourceId}.html` snapshots used when live fetch is
   * unavailable. Still subject to robots.txt + approved-URL checks.
   */
  localHtmlDir?: string
}): Promise<ExtractionReport> {
  const sourcesPath = resolveFromRoot(options?.sourcesPath ?? DEFAULT_SOURCES_PATH)
  const documentsPath = resolveFromRoot(
    options?.documentsPath ?? DEFAULT_DOCUMENTS_PATH,
  )
  const reportPath = resolveFromRoot(options?.reportPath ?? DEFAULT_REPORT_PATH)
  const requestIntervalMs = options?.requestIntervalMs ?? REQUEST_INTERVAL_MS
  const localHtmlDir = await resolveLocalHtmlDir(options?.localHtmlDir)

  const manifest = await loadSourceManifest(sourcesPath)
  const contentReuse = buildContentReuseRecord()
  const contentReuseNotesPath = resolveFromRoot(CONTENT_REUSE_NOTES_PATH)
  await mkdir(path.dirname(contentReuseNotesPath), { recursive: true })
  await writeFile(contentReuseNotesPath, CONTENT_REUSE_MARKDOWN, 'utf8')

  if (!contentReuse.localAssessmentStorageAllowed) {
    throw new Error('Content reuse gate blocked local storage.')
  }

  let robots
  let liveFetchAvailable = true
  try {
    // Short probe first so blocked networks fall back to cache quickly.
    robots = await fetchRobotsAnalysis(COLLECTOR_USER_AGENT, {
      maxAttempts: 1,
      timeoutMs: CONNECTIVITY_PROBE_TIMEOUT_MS,
    })
  } catch (liveRobotsError) {
    const cachedRobotsPath = localHtmlDir
      ? path.resolve(localHtmlDir, 'robots.txt')
      : null
    if (!cachedRobotsPath || !(await pathExists(cachedRobotsPath))) {
      throw liveRobotsError
    }
    const cachedRobots = await readFile(cachedRobotsPath, 'utf8')
    robots = parseRobotsTxt(cachedRobots, COLLECTOR_USER_AGENT)
    liveFetchAvailable = false
    console.warn(
      'Live robots.txt fetch failed; using local HTML cache robots.txt snapshot and cache-backed page extraction.',
    )
  }

  const results: ExtractionUrlResult[] = []
  const collected: PolicyDocument[] = []
  const globalWarnings: string[] = []
  const limitations: string[] = [
    'Flight-status and web check-in pages are informational only; interactive widgets and live passenger queries are skipped.',
    'Air India Terms of Use restrict republication of substantial website content without written permission.',
    'Extraction depends on current AEM markup (main/accordion/table structures) and may miss client-rendered widgets.',
    'No LLM calls, embeddings, or Vectorize writes are performed in Phase 4.1.',
    'Node.js fetch to www.airindia.com may time out behind Akamai from some networks; optional local HTML snapshots in data/rag/.html-cache enable offline replay without bypassing access controls.',
  ]

  globalWarnings.push(
    `Content reuse status: ${contentReuse.status}. mayPublishSubstantialContent=false.`,
  )
  if (!liveFetchAvailable) {
    globalWarnings.push(
      'Live official-site fetch unavailable; extraction used local HTML snapshots after robots.txt probe failure.',
    )
  }
  if (localHtmlDir) {
    globalWarnings.push(
      `Local HTML snapshots available at ${localHtmlDir}; used when live fetch is unavailable.`,
    )
  }

  for (let index = 0; index < manifest.sources.length; index += 1) {
    const source = manifest.sources[index]
    if (!source) {
      continue
    }

    if (index > 0 && liveFetchAvailable) {
      await sleep(requestIntervalMs)
    }

    const pathname = getUrlPathname(source.officialUrl)
    if (!isPathAllowedByRobots(pathname, robots.rules)) {
      results.push({
        sourceId: source.id,
        url: source.officialUrl,
        assessmentReferenceUrl: source.assessmentReferenceUrl,
        success: false,
        sectionCount: 0,
        characterCount: 0,
        warnings: ['ROBOTS_DISALLOWED'],
        errorMessage: `robots.txt disallows path ${pathname}`,
      })
      continue
    }

    let pageHtml: string
    let finalUrl = source.officialUrl
    let httpStatus = 200

    if (liveFetchAvailable) {
      const fetched = await fetchApprovedPage(source.officialUrl)
      if (fetched.ok) {
        pageHtml = fetched.html
        finalUrl = fetched.finalUrl
        httpStatus = fetched.status
      } else {
        const cachedHtml = await loadCachedHtml(localHtmlDir, source.id)
        if (!cachedHtml || cachedHtml.trim().length === 0) {
          const warning: ExtractionWarningCode =
            fetched.code === 'REDIRECT_NOT_APPROVED'
              ? 'REDIRECT_NOT_APPROVED'
              : 'FETCH_FAILED'
          results.push({
            sourceId: source.id,
            url: source.officialUrl,
            assessmentReferenceUrl: source.assessmentReferenceUrl,
            success: false,
            httpStatus: fetched.status,
            sectionCount: 0,
            characterCount: 0,
            warnings: [warning],
            errorMessage: fetched.errorMessage,
          })
          continue
        }
        pageHtml = cachedHtml
        globalWarnings.push(
          `Source ${source.id}: live fetch failed; used local HTML snapshot.`,
        )
      }
    } else {
      const cachedHtml = await loadCachedHtml(localHtmlDir, source.id)
      if (!cachedHtml || cachedHtml.trim().length === 0) {
        results.push({
          sourceId: source.id,
          url: source.officialUrl,
          assessmentReferenceUrl: source.assessmentReferenceUrl,
          success: false,
          sectionCount: 0,
          characterCount: 0,
          warnings: ['FETCH_FAILED'],
          errorMessage:
            'Live fetch unavailable and no local HTML snapshot found for this source.',
        })
        continue
      }
      pageHtml = cachedHtml
    }

    const retrievedAt = new Date().toISOString()
    const extraction = extractSectionsFromHtml(pageHtml, source)
    const candidate = buildDocumentFromExtraction(
      source,
      finalUrl,
      extraction,
      contentReuse,
      retrievedAt,
    )
    const validation = validatePolicyDocument(candidate)

    if (!validation.ok) {
      results.push({
        sourceId: source.id,
        url: source.officialUrl,
        assessmentReferenceUrl: source.assessmentReferenceUrl,
        success: false,
        httpStatus,
        finalUrl,
        sectionCount: candidate.sectionCount,
        characterCount: candidate.characterCount,
        warnings: validation.warnings,
        errorMessage: validation.issues.join(' | '),
      })
      continue
    }

    // Record assessment ↔ official URL mapping notes when they differ.
    if (
      normalizeForFingerprint(source.assessmentReferenceUrl) !==
      normalizeForFingerprint(finalUrl)
    ) {
      globalWarnings.push(
        `Source ${source.id}: assessment reference URL differs from fetched official URL.`,
      )
    }

    collected.push(validation.document)
    results.push({
      sourceId: source.id,
      url: source.officialUrl,
      assessmentReferenceUrl: source.assessmentReferenceUrl,
      success: true,
      httpStatus,
      finalUrl,
      documentId: validation.document.id,
      sectionCount: validation.document.sectionCount,
      characterCount: validation.document.characterCount,
      warnings: validation.warnings,
    })
  }

  const sourcesById = new Map(manifest.sources.map((source) => [source.id, source]))
  const deduped = dedupeDocumentsByPriority(collected, sourcesById)
  if (deduped.skippedSectionIds.length > 0) {
    globalWarnings.push(
      `Skipped ${deduped.skippedSectionIds.length} overlapping FAQ/policy section(s) during dedupe.`,
    )
  }

  const generatedAt = new Date().toISOString()
  const documentsFile = documentsFileSchema.parse({
    version: '4.1.0',
    generatedAt,
    phase: '4.1',
    disclaimer:
      'Structured extracts from official Air India public pages for a local educational technical assessment only. ' +
      'Not affiliated with Air India. Not for republication. Prefer the live official sourceUrl for authoritative guidance.',
    contentReuse,
    documents: deduped.documents,
  })

  await mkdir(path.dirname(documentsPath), { recursive: true })
  await writeFile(documentsPath, `${JSON.stringify(documentsFile, null, 2)}\n`, 'utf8')

  const successfulUrls = results.filter((result) => result.success).map((result) => result.url)
  const failedUrls = results.filter((result) => !result.success).map((result) => result.url)

  const report = extractionReportSchema.parse({
    generatedAt,
    phase: '4.1',
    successfulUrls,
    failedUrls,
    totals: {
      sources: manifest.sources.length,
      succeeded: successfulUrls.length,
      failed: failedUrls.length,
      documentsStored: documentsFile.documents.length,
      sections: documentsFile.documents.reduce(
        (sum, document) => sum + document.sectionCount,
        0,
      ),
      characters: documentsFile.documents.reduce(
        (sum, document) => sum + document.characterCount,
        0,
      ),
    },
    results,
    warnings: globalWarnings,
    contentReuse,
    limitations,
  } satisfies ExtractionReport)

  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  return report
}

async function main(): Promise<void> {
  console.log('Phase 4.1 — collecting official Air India policy documents...')
  const report = await collectDocuments()
  console.log(
    JSON.stringify(
      {
        succeeded: report.totals.succeeded,
        failed: report.totals.failed,
        documentsStored: report.totals.documentsStored,
        sections: report.totals.sections,
        characters: report.totals.characters,
        reportPath: DEFAULT_REPORT_PATH,
        documentsPath: DEFAULT_DOCUMENTS_PATH,
        contentReuse: report.contentReuse.status,
      },
      null,
      2,
    ),
  )

  if (report.totals.failed > 0) {
    console.error('One or more sources failed. See extraction-report.json for details.')
    process.exitCode = 1
  }
}

const isDirectRun =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (isDirectRun) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
