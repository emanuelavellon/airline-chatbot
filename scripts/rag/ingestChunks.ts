/**
 * Phase 4.3.3 — CLI for full official-corpus embedding / Vectorize ingestion.
 *
 * Default mode is dry-run (no remote AI/Vectorize/D1 writes).
 * local-d1-only / live / verify / reconcile-checkpoint require explicit flags.
 *
 * Manual live example (operator-run only):
 *   RAG_INGEST_LIVE=true RAG_CORPUS_INGEST_AUTHORIZED=true CLOUDFLARE_REMOTE_AI=true \
 *     npm run rag:ingest -- --live
 *
 * Offline checkpoint reconcile (no embed/upsert; D1 inventory only):
 *   npm run rag:ingest -- --reconcile-checkpoint
 */

import { readFile, writeFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chunksFileSchema } from './schemas'
import { DEFAULT_CHUNKS_PATH, DATA_RAG_DIR } from './constants'
import { buildRagPlatformProxyOptions } from './platformProxyConfig'
import { createChunkContentStore } from '../../worker/services/chunkContentStore'
import { createEmbeddingService } from '../../worker/services/embeddingService'
import {
  CorpusIngestError,
  ingestPolicyChunks,
  type IngestMode,
} from '../../worker/services/ragIngestService'
import { createVectorStoreService } from '../../worker/services/vectorStoreService'
import {
  CORPUS_VECTORIZE_NAMESPACE,
  EXPECTED_CORPUS_CHUNK_COUNT,
  SMOKE_VECTORIZE_NAMESPACE,
  VECTORIZE_INDEX_POLL_TIMEOUT_MS,
} from '../../worker/schemas/ragIngestSchema'

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const DEFAULT_REPORT_PATH = `${DATA_RAG_DIR}/ingestion-report.json`

function resolveFromRoot(relativePath: string): string {
  return path.resolve(PROJECT_ROOT, relativePath)
}

function parseMode(argv: string[]): IngestMode {
  if (argv.includes('--reconcile-checkpoint')) {
    return 'reconcile-checkpoint'
  }
  if (argv.includes('--verify')) {
    return 'verify'
  }
  if (argv.includes('--live')) {
    return 'live'
  }
  if (argv.includes('--local-d1-only')) {
    return 'local-d1-only'
  }
  return 'dry-run'
}

function parsePositiveInt(raw: string | undefined, label: string): number | undefined {
  if (raw === undefined) {
    return undefined
  }
  const value = Number.parseInt(raw, 10)
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${label} must be a non-negative integer (got ${raw}).`)
  }
  return value
}

async function loadChunks(filePath: string) {
  const raw = await readFile(filePath, 'utf8')
  const parsed = chunksFileSchema.safeParse(JSON.parse(raw) as unknown)
  if (!parsed.success) {
    throw new Error(
      `Invalid chunks file: ${parsed.error.issues
        .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
        .join('; ')}`,
    )
  }
  if (!parsed.data.contentReuse.localAssessmentStorageAllowed) {
    throw new Error('Content reuse gate blocked ingestion.')
  }
  if (parsed.data.contentReuse.mayPublishSubstantialContent !== false) {
    throw new Error('mayPublishSubstantialContent must remain false.')
  }
  return parsed.data
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2)
  const mode = parseMode(argv)
  const chunksPath = resolveFromRoot(DEFAULT_CHUNKS_PATH)
  const reportPath = resolveFromRoot(DEFAULT_REPORT_PATH)
  const pollTimeoutArg = argv.find((arg) => arg.startsWith('--poll-timeout-ms='))
  const pollTimeoutMs = parsePositiveInt(pollTimeoutArg?.split('=')[1], '--poll-timeout-ms')

  console.log(
    JSON.stringify(
      {
        phase: '4.3.3',
        modeRequested: mode,
        namespace: CORPUS_VECTORIZE_NAMESPACE,
        smokeNamespaceIsolatedFrom: SMOKE_VECTORIZE_NAMESPACE,
        expectedChunks: EXPECTED_CORPUS_CHUNK_COUNT,
        pollTimeoutMsDefault: VECTORIZE_INDEX_POLL_TIMEOUT_MS,
      },
      null,
      2,
    ),
  )

  const chunksFile = await loadChunks(chunksPath)

  if (mode === 'live' || mode === 'verify') {
    if (mode === 'live' && process.env.RAG_INGEST_LIVE !== 'true') {
      throw new Error(
        'Refusing live AI/Vectorize ingestion. Set RAG_INGEST_LIVE=true after explicit approval.',
      )
    }
    if (process.env.RAG_CORPUS_INGEST_AUTHORIZED !== 'true') {
      throw new Error(
        'Refusing full official-corpus live ingest/verify. Set RAG_CORPUS_INGEST_AUTHORIZED=true only after content-reuse review and explicit authorization.',
      )
    }
    if (String(process.env.AI_INFERENCE_ENABLED ?? '').toLowerCase() === 'true') {
      throw new Error(
        'Refusing corpus ingest while AI_INFERENCE_ENABLED=true. Keep production chat inference disabled.',
      )
    }
    if (process.env.CLOUDFLARE_REMOTE_AI !== 'true') {
      throw new Error(
        'Live corpus ingest/verify requires CLOUDFLARE_REMOTE_AI=true so AI/VECTORIZE remote bindings are enabled.',
      )
    }
  }

  let env: Env | undefined
  let dispose: (() => Promise<void> | void) | undefined

  // dry-run: no bindings. reconcile-checkpoint / local-d1-only: local D1 only.
  // live/verify: wrangler.rag-live.jsonc (AI + VECTORIZE remote:true, DB remote:false).
  if (mode !== 'dry-run') {
    const { getPlatformProxy } = await import('wrangler')
    const proxyOptions = buildRagPlatformProxyOptions(
      mode === 'live' || mode === 'verify' ? 'live-remote-ai-vectorize' : 'offline-local',
    )
    const proxy = await getPlatformProxy(proxyOptions)
    env = proxy.env as unknown as Env
    dispose = proxy.dispose
  }

  try {
    const report = await ingestPolicyChunks(
      chunksFile.chunks,
      {
        embeddingService: createEmbeddingService(env?.AI),
        vectorStoreService: createVectorStoreService(env?.VECTORIZE),
        chunkContentStore: createChunkContentStore(env?.DB),
      },
      {
        mode,
        namespace: CORPUS_VECTORIZE_NAMESPACE,
        expectedChunkCount: EXPECTED_CORPUS_CHUNK_COUNT,
        resume: !argv.includes('--restart'),
        pollTimeoutMs,
      },
    )

    await mkdir(path.dirname(reportPath), { recursive: true })
    await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8')

    console.log(
      JSON.stringify(
        {
          mode: report.mode,
          namespace: report.namespace,
          inputChunks: report.totals.inputChunks,
          prepared: report.totals.prepared,
          perRun: report.totals.perRun,
          cumulative: report.totals.cumulative,
          embedded: report.totals.embedded,
          upserted: report.totals.upserted,
          storedInD1: report.totals.storedInD1,
          skippedUnchanged: report.totals.skippedUnchanged,
          batches: report.totals.batches,
          failed: report.totals.failed,
          usageEstimate: report.usageEstimate,
          verification: report.verification,
          failedBatches: report.failedBatches,
          checkpoint: report.checkpoint,
          reportPath: DEFAULT_REPORT_PATH,
          contentReuseStatus: report.contentReuseStatus,
          warnings: report.warnings,
        },
        null,
        2,
      ),
    )

    if (report.verification && !report.verification.passed) {
      process.exitCode = 1
    }
  } catch (error) {
    if (error instanceof CorpusIngestError) {
      await mkdir(path.dirname(reportPath), { recursive: true })
      await writeFile(reportPath, `${JSON.stringify(error.report, null, 2)}\n`, 'utf8')
      console.error(error.message)
      console.error(
        JSON.stringify(
          {
            reportPath: DEFAULT_REPORT_PATH,
            missingVectorIds: error.report.verification?.missingVectorIds ?? [],
            failedBatches: error.report.failedBatches,
            usageEstimate: error.report.usageEstimate,
          },
          null,
          2,
        ),
      )
      process.exitCode = 1
      return
    }
    throw error
  } finally {
    if (dispose) {
      await dispose()
    }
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
