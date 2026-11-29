/**
 * Phase 4.3.2 — Controlled remote smoke validation CLI.
 *
 * Default: offline preparation only (no remote calls).
 * Live mode requires explicit env gates and never runs official corpus text.
 *
 * Manual live example (operator-run only):
 *   RAG_SMOKE_LIVE=true CLOUDFLARE_REMOTE_AI=true npm run rag:smoke -- --live
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DATA_RAG_DIR } from './constants'
import { buildRagPlatformProxyOptions } from './platformProxyConfig'
import { createChunkContentStore } from '../../worker/services/chunkContentStore'
import { createEmbeddingService } from '../../worker/services/embeddingService'
import {
  assertAllVectorIdsWithinLimit,
  assertSmokeChunkIsolation,
  runSmokeValidation,
  SmokeValidationError,
  type SmokeChunkFile,
} from '../../worker/services/smokeRemoteValidate'
import { createVectorStoreService } from '../../worker/services/vectorStoreService'
import {
  SMOKE_VECTORIZE_NAMESPACE,
  VECTORIZE_DIMENSIONS,
  VECTORIZE_INDEX_POLL_TIMEOUT_MS,
  VECTOR_ID_MAX_BYTES,
} from '../../worker/schemas/ragIngestSchema'

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const SMOKE_CHUNKS_PATH = `${DATA_RAG_DIR}/smoke-synthetic-chunks.json`
const SMOKE_REPORT_PATH = `${DATA_RAG_DIR}/smoke-validation-report.json`

function resolveFromRoot(relativePath: string): string {
  return path.resolve(PROJECT_ROOT, relativePath)
}

async function loadSmokeChunks(filePath: string): Promise<SmokeChunkFile> {
  const raw = await readFile(filePath, 'utf8')
  const parsed = JSON.parse(raw) as SmokeChunkFile
  if (parsed.namespace !== SMOKE_VECTORIZE_NAMESPACE) {
    throw new Error(
      `Smoke fixture namespace must be ${SMOKE_VECTORIZE_NAMESPACE} (got ${parsed.namespace}).`,
    )
  }
  assertSmokeChunkIsolation(parsed.chunks)
  return parsed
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

async function main(): Promise<void> {
  const argv = process.argv.slice(2)
  const live = argv.includes('--live')
  const cleanup = !argv.includes('--no-cleanup')
  const pollTimeoutArg =
    argv.find((arg) => arg.startsWith('--poll-timeout-ms=')) ??
    argv.find((arg) => arg.startsWith('--settle-ms='))
  const pollTimeoutMs = parsePositiveInt(
    pollTimeoutArg?.split('=')[1],
    pollTimeoutArg?.startsWith('--settle-ms=') ? '--settle-ms' : '--poll-timeout-ms',
  )

  const smokePath = resolveFromRoot(SMOKE_CHUNKS_PATH)
  const reportPath = resolveFromRoot(SMOKE_REPORT_PATH)
  const smokeFile = await loadSmokeChunks(smokePath)
  const idCheck = assertAllVectorIdsWithinLimit(smokeFile.chunks.map((chunk) => chunk.id))

  console.log(
    JSON.stringify(
      {
        phase: '4.3.2',
        modeRequested: live ? 'live' : 'offline-prepare',
        smokeChunks: smokeFile.chunks.length,
        namespace: smokeFile.namespace,
        vectorIdBytes: {
          maxObserved: idCheck.maxBytes,
          limit: VECTOR_ID_MAX_BYTES,
          sample: idCheck.vectorIds[0],
        },
        dimensionsExpected: VECTORIZE_DIMENSIONS,
        pollTimeoutMsDefault: VECTORIZE_INDEX_POLL_TIMEOUT_MS,
      },
      null,
      2,
    ),
  )

  if (!live) {
    const report = await runSmokeValidation({
      chunks: smokeFile.chunks,
      mode: 'offline-prepare',
      embeddingService: createEmbeddingService(undefined),
      vectorStoreService: createVectorStoreService(undefined),
      chunkContentStore: createChunkContentStore(undefined),
      cleanup: false,
    })
    await mkdir(path.dirname(reportPath), { recursive: true })
    await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
    console.log(
      JSON.stringify(
        {
          mode: report.mode,
          vectorIds: report.vectorIds.length,
          vectorIdMaxBytesObserved: report.vectorIdMaxBytesObserved,
          reportPath: SMOKE_REPORT_PATH,
          next:
            'To run remote smoke (manual): RAG_SMOKE_LIVE=true CLOUDFLARE_REMOTE_AI=true npm run rag:smoke -- --live',
        },
        null,
        2,
      ),
    )
    return
  }

  if (process.env.RAG_SMOKE_LIVE !== 'true') {
    throw new Error(
      'Refusing live smoke. Set RAG_SMOKE_LIVE=true after explicit approval (separate from full-corpus ingest).',
    )
  }
  if (process.env.CLOUDFLARE_REMOTE_AI !== 'true') {
    throw new Error(
      'Live smoke requires CLOUDFLARE_REMOTE_AI=true so AI/VECTORIZE remote bindings are enabled.',
    )
  }
  if (String(process.env.AI_INFERENCE_ENABLED ?? '').toLowerCase() === 'true') {
    throw new Error(
      'Refusing smoke while AI_INFERENCE_ENABLED=true. Keep production chat inference disabled.',
    )
  }

  // Standalone tsx does not inherit Vite plugin overrides — use wrangler.rag-live.jsonc
  // so AI + VECTORIZE are remote:true while DB stays remote:false.
  const { getPlatformProxy } = await import('wrangler')
  const proxyOptions = buildRagPlatformProxyOptions('live-remote-ai-vectorize')
  const proxy = await getPlatformProxy(proxyOptions)

  try {
    const env = proxy.env as unknown as Env
    // D1 stays on the local persist store (live config keeps DB remote: false).
    const report = await runSmokeValidation({
      chunks: smokeFile.chunks,
      mode: 'live',
      embeddingService: createEmbeddingService(env.AI),
      vectorStoreService: createVectorStoreService(env.VECTORIZE),
      chunkContentStore: createChunkContentStore(env.DB),
      pollTimeoutMs,
      cleanup,
    })

    await mkdir(path.dirname(reportPath), { recursive: true })
    await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
    console.log(
      JSON.stringify(
        {
          mode: report.mode,
          upserted: report.upsert?.count ?? 0,
          mutationId: report.upsert?.mutationId,
          indexing: report.indexing,
          selfMatch: report.selfMatch,
          retrieval: report.retrieval,
          cleanup: report.cleanup,
          reportPath: SMOKE_REPORT_PATH,
          warnings: report.warnings,
          diagnostics: report.diagnostics,
        },
        null,
        2,
      ),
    )

    if (
      !report.selfMatch?.passed ||
      !report.retrieval?.passed ||
      (cleanup && report.cleanup && !report.cleanup.verifiedAbsent)
    ) {
      process.exitCode = 1
    }
  } catch (error) {
    if (error instanceof SmokeValidationError) {
      await mkdir(path.dirname(reportPath), { recursive: true })
      await writeFile(reportPath, `${JSON.stringify(error.report, null, 2)}\n`, 'utf8')
      console.error(error.message)
      console.error(
        JSON.stringify(
          {
            reportPath: SMOKE_REPORT_PATH,
            upsert: error.report.upsert,
            indexing: error.report.indexing,
            selfMatch: error.report.selfMatch,
            retrieval: error.report.retrieval,
            diagnostics: error.report.diagnostics,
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
    await proxy.dispose()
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
