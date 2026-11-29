/**
 * Phase 4.3.2 — Controlled synthetic smoke validation helpers.
 * Uses original fixture text only (never official Air India chunks).
 */

import {
  SMOKE_CHUNK_ID_PREFIX,
  SMOKE_INGEST_PIPELINE_ID,
  SMOKE_VECTORIZE_NAMESPACE,
  VECTORIZE_DIMENSIONS,
  VECTORIZE_INDEX_POLL_INTERVAL_MS,
  VECTORIZE_INDEX_POLL_TIMEOUT_MS,
  VECTOR_ID_MAX_BYTES,
} from '../schemas/ragIngestSchema'
import type { ChunkContentStore } from './chunkContentStore'
import type { EmbeddingService } from './embeddingService'
import {
  buildVectorMetadata,
  prepareIngestItem,
  toStableVectorId,
  type IngestableChunk,
} from './ragIngestService'
import {
  pollUntilVectorsReadable,
  sleep,
  type PollIndexingResult,
} from './vectorizeIndexing'
import {
  assertConsistentNamespaces,
  type QueryMatch,
  type QueryResult,
  type VectorStoreService,
} from './vectorStoreService'

export { pollUntilVectorsReadable, sleep } from './vectorizeIndexing'
export type { PollIndexingResult } from './vectorizeIndexing'

export type SmokeChunkFile = {
  version: string
  phase: string
  disclaimer: string
  namespace: string
  chunks: IngestableChunk[]
}

export type SmokeMatchReport = {
  id: string
  score: number
  namespace?: string | null
  metadata?: Record<string, VectorizeVectorMetadata>
}

export type SmokeValidateReport = {
  phase: '4.3.2'
  mode: 'offline-prepare' | 'live'
  namespace: typeof SMOKE_VECTORIZE_NAMESPACE
  pipelineId: typeof SMOKE_INGEST_PIPELINE_ID
  vectorIds: string[]
  embedding: {
    count: number
    dimensions: number
    allFinite: boolean
    orderingOk: boolean
  }
  upsert?: { count: number; mutationId?: string }
  indexing?: {
    pollIntervalMs: number
    pollTimeoutMs: number
    attempts: number
    elapsedMs: number
    indexDimensions: number | null
    vectorCount: number | null
    processedUpToMutation: string | null
    retrievedById: string[]
    retrievedNamespaces: Array<string | null | undefined>
  }
  selfMatch?: {
    sourceVectorId: string
    matches: SmokeMatchReport[]
    topMatchVectorId: string | null
    passed: boolean
  }
  retrieval?: {
    query: string
    topK: number
    returnMetadata: 'all'
    matches: SmokeMatchReport[]
    topMatchVectorId: string | null
    topMatchChunkId: string | null
    d1ChunkFound: boolean
    score: number | null
    passed: boolean
  }
  cleanup?: {
    deleted: number
    mutationId?: string
    verifiedAbsent: boolean
    attempts: number
  }
  vectorIdMaxBytesObserved: number
  warnings: string[]
  diagnostics: string[]
}

export class SmokeValidationError extends Error {
  readonly report: SmokeValidateReport

  constructor(message: string, report: SmokeValidateReport) {
    super(message)
    this.name = 'SmokeValidationError'
    this.report = report
  }
}

export function assertSmokeChunkIsolation(chunks: IngestableChunk[]): void {
  if (chunks.length !== 5) {
    throw new Error(`Smoke fixture must contain exactly 5 chunks (got ${chunks.length}).`)
  }
  for (const chunk of chunks) {
    if (!chunk.id.startsWith(SMOKE_CHUNK_ID_PREFIX)) {
      throw new Error(`Smoke chunk id missing required prefix: ${chunk.id}`)
    }
    if (!chunk.documentId.startsWith('smoke-432')) {
      throw new Error(`Smoke documentId must start with smoke-432: ${chunk.documentId}`)
    }
    if (!chunk.sourceUrl.includes('example.com/maharaja-smoke')) {
      throw new Error(`Smoke sourceUrl must stay on example.com fixtures: ${chunk.sourceUrl}`)
    }
    if (/airindia\.com/i.test(chunk.text) || /airindia\.com/i.test(chunk.embeddingText)) {
      throw new Error('Smoke fixture must not embed official Air India site text.')
    }
  }
}

export function assertAllVectorIdsWithinLimit(chunkIds: string[]): {
  vectorIds: string[]
  maxBytes: number
} {
  const vectorIds = chunkIds.map((chunkId) => toStableVectorId(chunkId))
  let maxBytes = 0
  for (const vectorId of vectorIds) {
    const bytes = new TextEncoder().encode(vectorId).byteLength
    maxBytes = Math.max(maxBytes, bytes)
    if (bytes > VECTOR_ID_MAX_BYTES) {
      throw new Error(
        `Vector id exceeds ${VECTOR_ID_MAX_BYTES} bytes (${bytes}): ${vectorId}`,
      )
    }
    if (!vectorId.startsWith('v_')) {
      throw new Error(`Vector id missing v_ prefix: ${vectorId}`)
    }
  }
  return { vectorIds, maxBytes }
}

export function toSmokeMatchReport(match: QueryMatch): SmokeMatchReport {
  return {
    id: match.id,
    score: match.score,
    namespace: match.namespace,
    ...(match.metadata ? { metadata: match.metadata } : {}),
  }
}

export function extractChunkId(match: QueryMatch | undefined): string | null {
  if (!match?.metadata || typeof match.metadata.chunk_id !== 'string') {
    return null
  }
  return match.metadata.chunk_id
}

async function pollUntilVectorsAbsent(options: {
  vectorStoreService: VectorStoreService
  vectorIds: string[]
  pollIntervalMs: number
  pollTimeoutMs: number
  sleepFn: (ms: number) => Promise<void>
  now: () => number
}): Promise<{ verifiedAbsent: boolean; attempts: number }> {
  const startedAt = options.now()
  let attempts = 0
  let stillPresent = [...options.vectorIds]
  while (true) {
    attempts += 1
    // Recheck only IDs still believed present; service batches at max 20.
    const remaining =
      stillPresent.length === 0
        ? []
        : await options.vectorStoreService.getByIds(stillPresent)
    stillPresent = remaining.map((vector) => vector.id)
    if (stillPresent.length === 0) {
      return { verifiedAbsent: true, attempts }
    }
    if (options.now() - startedAt >= options.pollTimeoutMs) {
      return { verifiedAbsent: false, attempts }
    }
    await options.sleepFn(options.pollIntervalMs)
  }
}

async function queryWithRetries(options: {
  vectorStoreService: VectorStoreService
  values: number[]
  namespace: string
  topK: number
  pollIntervalMs: number
  pollTimeoutMs: number
  sleepFn: (ms: number) => Promise<void>
  now: () => number
  label: string
}): Promise<QueryResult> {
  const startedAt = options.now()
  while (true) {
    const result = await options.vectorStoreService.query(options.values, {
      topK: options.topK,
      namespace: options.namespace,
      returnMetadata: 'all',
    })
    if (result.matches.length > 0) {
      return result
    }
    if (options.now() - startedAt >= options.pollTimeoutMs) {
      throw new Error(
        `${options.label} returned 0 matches after ${options.pollTimeoutMs}ms ` +
          `(namespace=${options.namespace}, topK=${options.topK}, returnMetadata=all).`,
      )
    }
    await options.sleepFn(options.pollIntervalMs)
  }
}

export async function runSmokeValidation(options: {
  chunks: IngestableChunk[]
  embeddingService: EmbeddingService
  vectorStoreService: VectorStoreService
  chunkContentStore: ChunkContentStore
  mode: 'offline-prepare' | 'live'
  /** Max time for indexing / retrieval polling (replaces fixed settle sleep). */
  pollTimeoutMs?: number
  pollIntervalMs?: number
  /** @deprecated Mapped to pollTimeoutMs for older CLI flags. */
  settleMs?: number
  cleanup?: boolean
  sleepFn?: (ms: number) => Promise<void>
  now?: () => number
  log?: (message: string, payload?: unknown) => void
}): Promise<SmokeValidateReport> {
  assertSmokeChunkIsolation(options.chunks)
  const prepared = options.chunks.map((chunk) => prepareIngestItem(chunk))
  const { vectorIds, maxBytes } = assertAllVectorIdsWithinLimit(
    prepared.map((item) => item.chunkId),
  )
  const warnings: string[] = [
    'Smoke uses original synthetic fixtures only; official Air India chunks are not transferred.',
    `Vectorize namespace isolation: ${SMOKE_VECTORIZE_NAMESPACE}`,
  ]
  const diagnostics: string[] = []
  const log =
    options.log ??
    ((message: string, payload?: unknown) => {
      if (payload === undefined) {
        console.log(message)
      } else {
        console.log(message, JSON.stringify(payload))
      }
    })

  const texts = prepared.map((item) => item.embeddingText)
  let vectors: number[][] = []
  let orderingOk = true
  let allFinite = true

  if (options.mode === 'live') {
    const embedded = await options.embeddingService.embedTexts(texts)
    vectors = embedded.vectors
    orderingOk = vectors.length === texts.length
    allFinite = vectors.every(
      (vector) =>
        vector.length === VECTORIZE_DIMENSIONS &&
        vector.every((value) => Number.isFinite(value)),
    )
    if (!orderingOk || !allFinite) {
      throw new Error('Smoke embedding batch failed dimension/finite/ordering checks.')
    }
  } else {
    warnings.push('offline-prepare mode skipped live BGE-M3 / Vectorize calls.')
  }

  const report: SmokeValidateReport = {
    phase: '4.3.2',
    mode: options.mode,
    namespace: SMOKE_VECTORIZE_NAMESPACE,
    pipelineId: SMOKE_INGEST_PIPELINE_ID,
    vectorIds,
    embedding: {
      count: options.mode === 'live' ? vectors.length : prepared.length,
      dimensions: VECTORIZE_DIMENSIONS,
      allFinite: options.mode === 'live' ? allFinite : true,
      orderingOk: options.mode === 'live' ? orderingOk : true,
    },
    vectorIdMaxBytesObserved: maxBytes,
    warnings,
    diagnostics,
  }

  if (options.mode !== 'live') {
    return report
  }

  const pollIntervalMs = options.pollIntervalMs ?? VECTORIZE_INDEX_POLL_INTERVAL_MS
  const pollTimeoutMs =
    options.pollTimeoutMs ?? options.settleMs ?? VECTORIZE_INDEX_POLL_TIMEOUT_MS
  const sleepFn = options.sleepFn ?? sleep
  const now = options.now ?? Date.now

  const upsertInputs = prepared.map((item, index) => ({
    id: item.vectorId,
    values: vectors[index]!,
    metadata: buildVectorMetadata(item),
    namespace: SMOKE_VECTORIZE_NAMESPACE,
  }))
  assertConsistentNamespaces(upsertInputs, SMOKE_VECTORIZE_NAMESPACE)

  const upserted = await options.vectorStoreService.upsert(upsertInputs)
  report.upsert = {
    count: upserted.count,
    mutationId: upserted.mutationId,
  }
  log('smoke.upsert', {
    count: upserted.count,
    mutationId: upserted.mutationId ?? null,
    namespace: SMOKE_VECTORIZE_NAMESPACE,
    vectorIds,
  })

  const ingestedAt = new Date().toISOString()
  for (const item of prepared) {
    await options.chunkContentStore.upsertChunk(item, ingestedAt)
  }

  let indexing: PollIndexingResult
  try {
    indexing = await pollUntilVectorsReadable({
      vectorStoreService: options.vectorStoreService,
      vectorIds,
      expectedNamespace: SMOKE_VECTORIZE_NAMESPACE,
      mutationId: upserted.mutationId,
      pollIntervalMs,
      pollTimeoutMs,
      sleepFn,
      now,
      onAttempt: ({ attempt, foundIds, missingIds, status }) => {
        log('smoke.indexing.poll', {
          attempt,
          mutationId: upserted.mutationId ?? null,
          indexDimensions: status?.dimensions ?? null,
          vectorCount: status?.vectorCount ?? null,
          processedUpToMutation: status?.processedUpToMutation ?? null,
          foundIds,
          missingIds,
        })
      },
    })
  } catch (error) {
    diagnostics.push(error instanceof Error ? error.message : String(error))
    throw new SmokeValidationError(
      error instanceof Error ? error.message : 'Vectorize indexing poll failed.',
      report,
    )
  }

  report.indexing = {
    pollIntervalMs,
    pollTimeoutMs,
    attempts: indexing.attempts,
    elapsedMs: indexing.elapsedMs,
    indexDimensions: indexing.status?.dimensions ?? null,
    vectorCount: indexing.status?.vectorCount ?? null,
    processedUpToMutation: indexing.status?.processedUpToMutation ?? null,
    retrievedById: indexing.retrieved.map((vector) => vector.id),
    retrievedNamespaces: indexing.retrieved.map((vector) => vector.namespace),
  }
  log('smoke.indexing.ready', report.indexing)

  if (indexing.retrieved.length !== vectorIds.length) {
    throw new SmokeValidationError(
      `Expected ${vectorIds.length} vectors via getByIds, found ${indexing.retrieved.length}.`,
      report,
    )
  }

  // Self-match: reuse an already-upserted embedding (no additional AI call).
  const selfSource = upsertInputs[0]!
  const remainingAfterIndex = Math.max(1_000, pollTimeoutMs - indexing.elapsedMs)
  let selfQuery: QueryResult
  try {
    selfQuery = await queryWithRetries({
      vectorStoreService: options.vectorStoreService,
      values: selfSource.values,
      namespace: SMOKE_VECTORIZE_NAMESPACE,
      topK: 5,
      pollIntervalMs,
      pollTimeoutMs: remainingAfterIndex,
      sleepFn,
      now,
      label: 'Self-match query',
    })
  } catch (error) {
    diagnostics.push(error instanceof Error ? error.message : String(error))
    throw new SmokeValidationError(
      error instanceof Error ? error.message : 'Self-match query failed.',
      report,
    )
  }

  const selfMatches = selfQuery.matches.map(toSmokeMatchReport)
  const selfTop = selfQuery.matches[0]
  const selfPassed = Boolean(selfTop && selfTop.id === selfSource.id)
  report.selfMatch = {
    sourceVectorId: selfSource.id,
    matches: selfMatches,
    topMatchVectorId: selfTop?.id ?? null,
    passed: selfPassed,
  }
  log('smoke.selfMatch', report.selfMatch)
  if (!selfPassed) {
    throw new SmokeValidationError(
      `Self-match failed: expected top id ${selfSource.id}, got ${selfTop?.id ?? 'null'}.`,
      report,
    )
  }

  // Semantic query: embed once, reuse the same vector across retrieval retries.
  const queryText =
    'When does synthetic web check-in open before departure on the fixture?'
  const queryEmbedding = await options.embeddingService.embedTexts([queryText])
  const queryVector = queryEmbedding.vectors[0]!
  const expectedTopId = toStableVectorId('smoke-432:synthetic-web-checkin-window:p0')

  let semantic: QueryResult
  try {
    semantic = await queryWithRetries({
      vectorStoreService: options.vectorStoreService,
      values: queryVector,
      namespace: SMOKE_VECTORIZE_NAMESPACE,
      topK: 5,
      pollIntervalMs,
      pollTimeoutMs: Math.max(1_000, remainingAfterIndex),
      sleepFn,
      now,
      label: 'Semantic query',
    })
  } catch (error) {
    diagnostics.push(error instanceof Error ? error.message : String(error))
    report.retrieval = {
      query: queryText,
      topK: 5,
      returnMetadata: 'all',
      matches: [],
      topMatchVectorId: null,
      topMatchChunkId: null,
      d1ChunkFound: false,
      score: null,
      passed: false,
    }
    throw new SmokeValidationError(
      error instanceof Error ? error.message : 'Semantic query failed.',
      report,
    )
  }

  const semanticMatches = semantic.matches.map(toSmokeMatchReport)
  const top = semantic.matches[0]
  const topChunkId = extractChunkId(top)
  const d1Row = topChunkId
    ? await options.chunkContentStore.getByChunkId(topChunkId)
    : null
  const retrievalPassed = Boolean(
    top &&
      top.id === expectedTopId &&
      topChunkId === 'smoke-432:synthetic-web-checkin-window:p0' &&
      d1Row,
  )

  report.retrieval = {
    query: queryText,
    topK: 5,
    returnMetadata: 'all',
    matches: semanticMatches,
    topMatchVectorId: top?.id ?? null,
    topMatchChunkId: topChunkId,
    d1ChunkFound: Boolean(d1Row),
    score: top?.score ?? null,
    passed: retrievalPassed,
  }
  log('smoke.semantic', {
    mutationId: upserted.mutationId ?? null,
    matches: semanticMatches,
    d1ChunkFound: Boolean(d1Row),
  })

  if (!top) {
    throw new SmokeValidationError('Semantic retrieval returned no matches.', report)
  }
  if (top.id !== expectedTopId) {
    throw new SmokeValidationError(
      `Semantic top match ${top.id} did not equal expected ${expectedTopId}.`,
      report,
    )
  }
  if (!topChunkId) {
    throw new SmokeValidationError('Semantic top match metadata.chunk_id missing.', report)
  }
  if (!d1Row) {
    throw new SmokeValidationError(
      `D1 local store missing chunk content for ${topChunkId}.`,
      report,
    )
  }

  if (options.cleanup !== false) {
    const allowlist = new Set(vectorIds)
    const deleted = await options.vectorStoreService.deleteByIds(vectorIds, allowlist)
    const cleanupVerify = await pollUntilVectorsAbsent({
      vectorStoreService: options.vectorStoreService,
      vectorIds,
      pollIntervalMs,
      pollTimeoutMs: Math.min(pollTimeoutMs, 30_000),
      sleepFn,
      now,
    })
    report.cleanup = {
      deleted: deleted.count,
      mutationId: deleted.mutationId,
      verifiedAbsent: cleanupVerify.verifiedAbsent,
      attempts: cleanupVerify.attempts,
    }
    log('smoke.cleanup', report.cleanup)
    warnings.push('Cleanup deleted only smoke-test vector IDs from the allowlist.')
    if (!cleanupVerify.verifiedAbsent) {
      throw new SmokeValidationError(
        'Cleanup delete mutation issued but smoke vectors were still readable via getByIds before timeout.',
        report,
      )
    }
  } else {
    warnings.push('Cleanup skipped (--no-cleanup). Remember to delete smoke vectors manually.')
  }

  return report
}
