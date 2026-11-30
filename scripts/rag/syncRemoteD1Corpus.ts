/**
 * Phase 7.1.2.2 — CLI to sync 356 production corpus chunks into remote D1.
 *
 * Default mode is dry-run (no remote binding / no writes).
 *
 * Manual remote write (operator-run only, after content-reuse authorization):
 *   RAG_D1_REMOTE_SYNC_AUTHORIZED=true RAG_CORPUS_INGEST_AUTHORIZED=true \
 *     npm run rag:sync-d1:remote -- --remote-write
 *
 * Verify remote inventory (read-only):
 *   npm run rag:sync-d1:verify
 *
 * Dry-run with remote conflict probe (read-only):
 *   npm run rag:sync-d1 -- --probe-remote
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chunksFileSchema } from './schemas'
import { DEFAULT_CHUNKS_PATH, DATA_RAG_DIR } from './constants'
import { buildRagPlatformProxyOptions } from './platformProxyConfig'
import { createChunkContentStore } from '../../worker/services/chunkContentStore'
import {
  D1CorpusSyncError,
  sanitizeSyncLogPayload,
  syncCorpusChunksToD1,
  type D1CorpusSyncMode,
} from '../../worker/services/d1CorpusSyncService'
import {
  CORPUS_VECTORIZE_NAMESPACE,
  EXPECTED_CORPUS_CHUNK_COUNT,
} from '../../worker/schemas/ragIngestSchema'

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const DEFAULT_REPORT_PATH = `${DATA_RAG_DIR}/d1-corpus-sync-report.json`

function resolveFromRoot(relativePath: string): string {
  return path.resolve(PROJECT_ROOT, relativePath)
}

function parseMode(argv: string[]): D1CorpusSyncMode {
  if (argv.includes('--remote-write')) {
    return 'remote-write'
  }
  if (argv.includes('--verify')) {
    return 'verify'
  }
  return 'dry-run'
}

function parsePositiveInt(raw: string | undefined, label: string): number | undefined {
  if (raw === undefined) {
    return undefined
  }
  const value = Number.parseInt(raw, 10)
  if (!Number.isFinite(value) || value < 1) {
    throw new Error(`${label} must be a positive integer (got ${raw}).`)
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
    throw new Error('Content reuse gate blocked D1 corpus sync.')
  }
  if (parsed.data.contentReuse.mayPublishSubstantialContent !== false) {
    throw new Error('mayPublishSubstantialContent must remain false.')
  }
  return parsed.data
}

function assertRemoteWriteGates(): void {
  if (process.env.RAG_D1_REMOTE_SYNC_AUTHORIZED !== 'true') {
    throw new Error(
      'Refusing remote D1 corpus write. Set RAG_D1_REMOTE_SYNC_AUTHORIZED=true after explicit approval.',
    )
  }
  if (process.env.RAG_CORPUS_INGEST_AUTHORIZED !== 'true') {
    throw new Error(
      'Refusing remote D1 corpus write. Set RAG_CORPUS_INGEST_AUTHORIZED=true only after content-reuse review.',
    )
  }
  if (String(process.env.AI_INFERENCE_ENABLED ?? '').toLowerCase() === 'true') {
    throw new Error(
      'Refusing corpus sync while AI_INFERENCE_ENABLED=true. Keep production chat inference disabled.',
    )
  }
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2)
  const mode = parseMode(argv)
  const probeRemote = argv.includes('--probe-remote')
  const chunksPath = resolveFromRoot(DEFAULT_CHUNKS_PATH)
  const reportPath = resolveFromRoot(DEFAULT_REPORT_PATH)
  const batchSizeArg = argv.find((arg) => arg.startsWith('--batch-size='))
  const batchSize = parsePositiveInt(batchSizeArg?.split('=')[1], '--batch-size')

  if (mode === 'remote-write') {
    assertRemoteWriteGates()
  }

  console.log(
    JSON.stringify(
      {
        phase: '7.1.2.2',
        modeRequested: mode,
        probeRemote,
        namespace: CORPUS_VECTORIZE_NAMESPACE,
        expectedChunks: EXPECTED_CORPUS_CHUNK_COUNT,
        embeddings: 'disabled',
        vectorize: 'untouched',
      },
      null,
      2,
    ),
  )

  const chunksFile = await loadChunks(chunksPath)

  let env: { DB?: D1Database } | undefined
  let dispose: (() => Promise<void> | void) | undefined

  const needsRemoteBinding = mode === 'remote-write' || mode === 'verify' || probeRemote
  if (needsRemoteBinding) {
    const { getPlatformProxy } = await import('wrangler')
    const proxyOptions = buildRagPlatformProxyOptions('remote-d1-sync')
    const proxy = await getPlatformProxy(proxyOptions)
    env = proxy.env as unknown as { DB?: D1Database }
    dispose = proxy.dispose
  }

  try {
    const report = await syncCorpusChunksToD1(
      chunksFile.chunks,
      {
        chunkContentStore: env?.DB ? createChunkContentStore(env.DB) : undefined,
      },
      {
        mode,
        probeRemote,
        batchSize,
        expectedChunkCount: EXPECTED_CORPUS_CHUNK_COUNT,
        namespace: CORPUS_VECTORIZE_NAMESPACE,
      },
    )

    await mkdir(path.dirname(reportPath), { recursive: true })
    await writeFile(
      reportPath,
      `${JSON.stringify(sanitizeSyncLogPayload(report as unknown as Record<string, unknown>), null, 2)}\n`,
      'utf8',
    )

    console.log(
      JSON.stringify(
        sanitizeSyncLogPayload({
          mode: report.mode,
          namespace: report.namespace,
          preparedCount: report.preparedCount,
          smokeExcludedCount: report.smokeExcludedCount,
          schema: report.schema,
          classification: report.classification,
          conflictCount: report.conflicts.length,
          writes: report.writes,
          verification: report.verification,
          warnings: report.warnings,
          reportPath: DEFAULT_REPORT_PATH,
        }),
        null,
        2,
      ),
    )

    if (report.verification && !report.verification.passed && mode !== 'dry-run') {
      process.exitCode = 1
    }
  } catch (error) {
    if (error instanceof D1CorpusSyncError) {
      await mkdir(path.dirname(reportPath), { recursive: true })
      await writeFile(
        reportPath,
        `${JSON.stringify(sanitizeSyncLogPayload(error.report as unknown as Record<string, unknown>), null, 2)}\n`,
        'utf8',
      )
      console.error(error.message)
      console.error(
        JSON.stringify(
          sanitizeSyncLogPayload({
            reportPath: DEFAULT_REPORT_PATH,
            classification: error.report.classification,
            conflictCount: error.report.conflicts.length,
            conflictsSample: error.report.conflicts.slice(0, 5),
            verification: error.report.verification,
          }),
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
