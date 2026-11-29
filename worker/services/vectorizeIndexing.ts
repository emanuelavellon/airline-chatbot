/**
 * Shared Vectorize async-indexing helpers.
 * Readiness is based on getByIds (+ describe diagnostics), not vectorCount alone.
 * getByIds batching (max 20) is centralized in vectorStoreService.
 */

import {
  MAX_GET_BY_IDS_BATCH_SIZE,
  VECTORIZE_INDEX_POLL_INTERVAL_MS,
  VECTORIZE_INDEX_POLL_TIMEOUT_MS,
} from '../schemas/ragIngestSchema'
import {
  assertConsistentNamespaces,
  type IndexStatus,
  type RetrievedVector,
  type VectorStoreService,
} from './vectorStoreService'

export type PollIndexingResult = {
  attempts: number
  elapsedMs: number
  status: IndexStatus | null
  retrieved: RetrievedVector[]
}

export type VectorPresenceAudit = {
  expectedIds: string[]
  foundIds: string[]
  missingIds: string[]
  retrievedNamespaces: Array<string | null | undefined>
  indexStatus: IndexStatus | null
  /** Explicit reminder: describe().vectorCount can lag behind getByIds. */
  vectorCountIsNotAuthoritative: true
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms)
  })
}

export function chunkIds<T>(items: T[], size: number): T[][] {
  const batches: T[][] = []
  for (let index = 0; index < items.length; index += size) {
    batches.push(items.slice(index, index + size))
  }
  return batches
}

/**
 * Poll getByIds (+ optional describe) until all vector IDs are visible or timeout.
 * After the first attempt, only missing IDs are rechecked.
 * Do not treat describe().vectorCount as proof of readiness.
 */
export async function pollUntilVectorsReadable(options: {
  vectorStoreService: VectorStoreService
  vectorIds: string[]
  expectedNamespace: string
  mutationId?: string
  pollIntervalMs?: number
  pollTimeoutMs?: number
  sleepFn?: (ms: number) => Promise<void>
  now?: () => number
  onAttempt?: (info: {
    attempt: number
    foundIds: string[]
    missingIds: string[]
    status: IndexStatus | null
    recheckedIds: string[]
  }) => void
}): Promise<PollIndexingResult> {
  const pollIntervalMs = options.pollIntervalMs ?? VECTORIZE_INDEX_POLL_INTERVAL_MS
  const pollTimeoutMs = options.pollTimeoutMs ?? VECTORIZE_INDEX_POLL_TIMEOUT_MS
  const sleepFn = options.sleepFn ?? sleep
  const now = options.now ?? Date.now
  const startedAt = now()
  let attempts = 0
  let missingIds = [...options.vectorIds]
  const foundById = new Map<string, RetrievedVector>()

  while (true) {
    attempts += 1
    let status: IndexStatus | null
    try {
      status = await options.vectorStoreService.describeIndex()
    } catch {
      status = null
    }

    const recheckedIds = [...missingIds]
    // Service batches to MAX_GET_BY_IDS_BATCH_SIZE=20 sequentially.
    const retrievedBatch =
      recheckedIds.length === 0
        ? []
        : await options.vectorStoreService.getByIds(recheckedIds)

    for (const vector of retrievedBatch) {
      foundById.set(vector.id, vector)
    }

    const foundIds = options.vectorIds.filter((id) => foundById.has(id))
    missingIds = options.vectorIds.filter((id) => !foundById.has(id))
    const retrieved = foundIds.map((id) => foundById.get(id)!)

    if (retrieved.length > 0) {
      assertConsistentNamespaces(retrieved, options.expectedNamespace)
    }

    options.onAttempt?.({
      attempt: attempts,
      foundIds,
      missingIds,
      status,
      recheckedIds,
    })

    if (missingIds.length === 0) {
      return {
        attempts,
        elapsedMs: now() - startedAt,
        status,
        retrieved,
      }
    }

    if (now() - startedAt >= pollTimeoutMs) {
      throw new Error(
        `Timed out after ${pollTimeoutMs}ms waiting for Vectorize indexing ` +
          `(found ${foundIds.length}/${options.vectorIds.length}; missing=${missingIds.join(',')}; ` +
          `processedUpToMutation=${status?.processedUpToMutation ?? 'unknown'}; ` +
          `mutationId=${options.mutationId ?? 'none'}; ` +
          `vectorCount=${status?.vectorCount ?? 'unknown'} is not authoritative).`,
      )
    }

    await sleepFn(pollIntervalMs)
  }
}

/**
 * One-shot (non-polling) presence audit via getByIds.
 * Batching is handled inside vectorStoreService (max 20 IDs per request).
 */
export async function auditVectorPresence(options: {
  vectorStoreService: VectorStoreService
  vectorIds: string[]
  expectedNamespace: string
}): Promise<VectorPresenceAudit> {
  let indexStatus: IndexStatus | null
  try {
    indexStatus = await options.vectorStoreService.describeIndex()
  } catch {
    indexStatus = null
  }

  const retrieved = await options.vectorStoreService.getByIds(options.vectorIds)
  if (retrieved.length > 0) {
    assertConsistentNamespaces(retrieved, options.expectedNamespace)
  }

  const foundIds = retrieved.map((vector) => vector.id)
  const foundSet = new Set(foundIds)
  const missingIds = options.vectorIds.filter((id) => !foundSet.has(id))

  return {
    expectedIds: options.vectorIds,
    foundIds,
    missingIds,
    retrievedNamespaces: retrieved.map((vector) => vector.namespace),
    indexStatus,
    vectorCountIsNotAuthoritative: true,
  }
}

export function estimateCorpusIngestUsage(options: {
  inputChunks: number
  chunksToEmbed: number
  embeddingBatchSize: number
  verifyQueryCount: number
}): {
  inputChunks: number
  chunksToEmbed: number
  embeddingBatchCalls: number
  verifyQueryEmbeddingCalls: number
  estimatedTotalEmbeddingCalls: number
  vectorsToUpsert: number
  notes: string[]
} {
  const embeddingBatchCalls =
    options.chunksToEmbed === 0
      ? 0
      : Math.ceil(options.chunksToEmbed / options.embeddingBatchSize)
  return {
    inputChunks: options.inputChunks,
    chunksToEmbed: options.chunksToEmbed,
    embeddingBatchCalls,
    verifyQueryEmbeddingCalls: options.verifyQueryCount,
    estimatedTotalEmbeddingCalls: embeddingBatchCalls + options.verifyQueryCount,
    vectorsToUpsert: options.chunksToEmbed,
    notes: [
      'Estimates assume unchanged chunks are skipped and do not call Workers AI.',
      'Index describe().vectorCount may remain stale; readiness uses getByIds.',
      'Self-match probe embeddings (if any) are counted separately from ingest batches; Phase 4.3.4 retrieval eval is a separate pipeline.',
      `getByIds requests are batched at most ${MAX_GET_BY_IDS_BATCH_SIZE} IDs (Vectorize API limit).`,
    ],
  }
}
