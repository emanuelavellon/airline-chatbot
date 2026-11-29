/**
 * Phase 4.2 — Document Processing & Chunking
 *
 * Converts collected official Air India documents into deterministic,
 * structure-aware RAG chunks stored locally only.
 *
 * No embeddings, Vectorize writes, LLM calls, or remote uploads.
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  CHUNK_MAX_CHARS,
  CHUNK_OVERLAP_CHARS,
  CHUNK_TARGET_CHARS,
  DEFAULT_CHUNKING_REPORT_PATH,
  DEFAULT_CHUNKS_PATH,
  DEFAULT_DOCUMENTS_PATH,
} from './constants'
import { assignChunkIndexes, dedupeDraftChunks } from './chunkDedupe'
import { chunkDocument } from './chunkSection'
import { DEFAULT_SPLIT_LIMITS, type SplitLimits } from './chunkSplit'
import {
  chunkingReportSchema,
  chunksFileSchema,
  documentsFileSchema,
  policyChunkSchema,
  type ChunkingReport,
  type DocumentsFile,
  type PolicyChunk,
} from './schemas'

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

function resolveFromRoot(relativePath: string): string {
  return path.resolve(PROJECT_ROOT, relativePath)
}

function percentileNearest(sorted: number[], fraction: number): number {
  if (sorted.length === 0) {
    return 0
  }
  const index = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil(fraction * sorted.length) - 1),
  )
  return sorted[index] ?? 0
}

function buildSizeDistribution(
  chunks: PolicyChunk[],
  limits: SplitLimits,
): ChunkingReport['sizeDistribution'] {
  if (chunks.length === 0) {
    return {
      min: 0,
      max: 0,
      average: 0,
      median: 0,
      p90: 0,
      atOrUnderTarget: 0,
      betweenTargetAndMax: 0,
      overMax: 0,
    }
  }

  const sizes = chunks.map((chunk) => chunk.characterCount).sort((a, b) => a - b)
  const sum = sizes.reduce((total, value) => total + value, 0)
  return {
    min: sizes[0] ?? 0,
    max: sizes[sizes.length - 1] ?? 0,
    average: Number((sum / sizes.length).toFixed(1)),
    median: percentileNearest(sizes, 0.5),
    p90: percentileNearest(sizes, 0.9),
    atOrUnderTarget: sizes.filter((size) => size <= limits.targetChars).length,
    betweenTargetAndMax: sizes.filter(
      (size) => size > limits.targetChars && size <= limits.maxChars,
    ).length,
    overMax: sizes.filter((size) => size > limits.maxChars).length,
  }
}

export function buildCategoryCoverage(
  chunks: PolicyChunk[],
): Record<string, number> {
  const coverage: Record<string, number> = {}
  for (const chunk of chunks) {
    coverage[chunk.category] = (coverage[chunk.category] ?? 0) + 1
  }
  // Stable key order for deterministic JSON.
  return Object.fromEntries(
    Object.entries(coverage).sort(([a], [b]) => a.localeCompare(b)),
  )
}

export async function loadDocumentsFile(filePath: string): Promise<DocumentsFile> {
  const raw = await readFile(filePath, 'utf8')
  let parsedJson: unknown
  try {
    parsedJson = JSON.parse(raw) as unknown
  } catch {
    throw new Error(`Invalid JSON in documents file: ${filePath}`)
  }

  const parsed = documentsFileSchema.safeParse(parsedJson)
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ')
    throw new Error(`Invalid documents file at ${filePath}: ${details}`)
  }
  return parsed.data
}

/**
 * Pure chunking pipeline used by the CLI and tests.
 */
export function processDocumentsToChunks(
  documentsFile: DocumentsFile,
  limits: SplitLimits = DEFAULT_SPLIT_LIMITS,
): {
  chunks: PolicyChunk[]
  reportPartial: Omit<ChunkingReport, 'generatedAt' | 'contentReuse'>
  chunksBeforeDedupe: number
} {
  if (!documentsFile.contentReuse.localAssessmentStorageAllowed) {
    throw new Error('Content reuse gate blocked local chunk storage.')
  }
  if (documentsFile.contentReuse.mayPublishSubstantialContent !== false) {
    throw new Error('Content reuse gate requires mayPublishSubstantialContent=false.')
  }

  const drafts = documentsFile.documents.flatMap((document) =>
    chunkDocument(document, limits),
  )
  const chunksBeforeDedupe = drafts.length
  const deduped = dedupeDraftChunks(drafts)
  const chunks = assignChunkIndexes(deduped.chunks)

  const oversizedChunkIds = chunks
    .filter(
      (chunk) =>
        chunk.characterCount > limits.maxChars ||
        chunk.warnings.includes('OVERSIZED_ATOMIC_CHUNK') ||
        chunk.warnings.includes('OVERSIZED_AFTER_SPLIT'),
    )
    .map((chunk) => chunk.id)

  const warnings: string[] = [
    `Content reuse status: ${documentsFile.contentReuse.status}. mayPublishSubstantialContent=false.`,
    'Chunks are for local assessment / local RAG prototyping only. Do not upload restricted content to remote services.',
  ]
  if (deduped.exactDuplicatesRemoved > 0) {
    warnings.push(
      `Removed ${deduped.exactDuplicatesRemoved} exact duplicate chunk(s); provenance merged onto kept chunks.`,
    )
  }
  if (deduped.nearDuplicatePairs.length > 0) {
    warnings.push(
      `Detected ${deduped.nearDuplicatePairs.length} near-duplicate pair(s) (Jaccard >= threshold); chunks retained with warnings.`,
    )
  }
  if (oversizedChunkIds.length > 0) {
    warnings.push(
      `${oversizedChunkIds.length} oversized chunk(s) exceed ordinary max ${limits.maxChars} chars or were atomic.`,
    )
  }

  return {
    chunks,
    chunksBeforeDedupe,
    reportPartial: {
      phase: '4.2',
      totals: {
        inputDocuments: documentsFile.documents.length,
        inputSections: documentsFile.documents.reduce(
          (sum, document) => sum + document.sections.length,
          0,
        ),
        chunksBeforeDedupe,
        chunksStored: chunks.length,
        exactDuplicatesRemoved: deduped.exactDuplicatesRemoved,
        nearDuplicatesDetected: deduped.nearDuplicatePairs.length,
        oversizedChunks: oversizedChunkIds.length,
      },
      sizeDistribution: buildSizeDistribution(chunks, limits),
      categoryCoverage: buildCategoryCoverage(chunks),
      oversizedChunkIds,
      nearDuplicatePairs: deduped.nearDuplicatePairs,
      warnings,
      limitations: [
        'No embeddings, Vectorize operations, LLM calls, or remote uploads are performed in Phase 4.2.',
        'Oversized atomic table rows / single sentences may exceed CHUNK_MAX_CHARS and are kept intact with warnings.',
        'Near-duplicate detection uses Jaccard token similarity only (no LLM).',
        'Substantial Air India website text remains restricted to local assessment storage.',
        'Chunk overlap applies only within a split section; unrelated sections and documents never overlap.',
      ],
    },
  }
}

export async function chunkCollectedDocuments(options?: {
  documentsPath?: string
  chunksPath?: string
  reportPath?: string
  limits?: SplitLimits
}): Promise<ChunkingReport> {
  const documentsPath = resolveFromRoot(
    options?.documentsPath ?? DEFAULT_DOCUMENTS_PATH,
  )
  const chunksPath = resolveFromRoot(options?.chunksPath ?? DEFAULT_CHUNKS_PATH)
  const reportPath = resolveFromRoot(
    options?.reportPath ?? DEFAULT_CHUNKING_REPORT_PATH,
  )
  const limits = options?.limits ?? {
    targetChars: CHUNK_TARGET_CHARS,
    maxChars: CHUNK_MAX_CHARS,
    overlapChars: CHUNK_OVERLAP_CHARS,
  }

  const documentsFile = await loadDocumentsFile(documentsPath)
  const processed = processDocumentsToChunks(documentsFile, limits)
  const generatedAt = new Date().toISOString()

  const chunksFile = chunksFileSchema.parse({
    version: '4.2.0',
    generatedAt,
    phase: '4.2',
    disclaimer:
      'Structured RAG chunks derived from official Air India public-page extracts for a local educational technical assessment only. ' +
      'Not affiliated with Air India. Not for republication or remote upload. Prefer the live official sourceUrl for authoritative guidance.',
    contentReuse: documentsFile.contentReuse,
    chunkLimits: {
      targetChars: limits.targetChars,
      maxChars: limits.maxChars,
      overlapChars: limits.overlapChars,
    },
    chunks: processed.chunks,
  })

  // Validate every chunk individually as a defensive check.
  for (const chunk of chunksFile.chunks) {
    const validated = policyChunkSchema.safeParse(chunk)
    if (!validated.success) {
      throw new Error(
        `Invalid chunk ${chunk.id}: ${validated.error.issues
          .map((issue) => issue.message)
          .join('; ')}`,
      )
    }
  }

  await mkdir(path.dirname(chunksPath), { recursive: true })
  await writeFile(chunksPath, `${JSON.stringify(chunksFile, null, 2)}\n`, 'utf8')

  const report = chunkingReportSchema.parse({
    generatedAt,
    ...processed.reportPartial,
    contentReuse: documentsFile.contentReuse,
  })

  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  return report
}

async function main(): Promise<void> {
  console.log('Phase 4.2 — chunking collected Air India policy documents...')
  const report = await chunkCollectedDocuments()
  console.log(
    JSON.stringify(
      {
        chunksStored: report.totals.chunksStored,
        exactDuplicatesRemoved: report.totals.exactDuplicatesRemoved,
        nearDuplicatesDetected: report.totals.nearDuplicatesDetected,
        oversizedChunks: report.totals.oversizedChunks,
        size: report.sizeDistribution,
        categoryCoverage: report.categoryCoverage,
        chunksPath: DEFAULT_CHUNKS_PATH,
        reportPath: DEFAULT_CHUNKING_REPORT_PATH,
        contentReuse: report.contentReuse.status,
      },
      null,
      2,
    ),
  )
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
