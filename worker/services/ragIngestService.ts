/**
 * Phase 4.3.3 — Full official-corpus RAG ingestion orchestrator.
 * Embeds Air India chunks with BGE-M3, upserts Vectorize (namespaced),
 * stores full text in local D1, resumes from checkpoints, and marks
 * completion only after getByIds inventory verification (not vectorCount).
 * Semantic retrieval evaluation is deferred to Phase 4.3.4.
 */

import {
  BGE_M3_MODEL_ID,
  CORPUS_VECTORIZE_NAMESPACE,
  EMBEDDING_BATCH_SIZE,
  EXPECTED_CORPUS_CHUNK_COUNT,
  RAG_INGEST_PIPELINE_ID,
  SMOKE_VECTORIZE_NAMESPACE,
  VECTORIZE_DIMENSIONS,
  VECTORIZE_INDEX_NAME,
  VECTORIZE_INDEX_POLL_INTERVAL_MS,
  VECTORIZE_INDEX_POLL_TIMEOUT_MS,
  VECTORIZE_METRIC,
  VECTORIZE_UPSERT_BATCH_SIZE,
  VECTOR_ID_MAX_BYTES,
  VECTOR_METADATA_MAX_BYTES,
  ingestionReportSchema,
  preparedIngestItemSchema,
  type IngestCheckpoint,
  type IngestionReport,
  type PreparedIngestItem,
  type VectorMetadata,
} from '../schemas/ragIngestSchema'
import type { ChunkContentStore } from './chunkContentStore'
import type { EmbeddingService } from './embeddingService'
import { sha256Hex } from './hash'
import {
  auditVectorPresence,
  chunkIds,
  estimateCorpusIngestUsage,
  pollUntilVectorsReadable,
  sleep,
} from './vectorizeIndexing'
import { withVectorizeRetries } from './vectorizeRetry'
import type { UpsertResult, UpsertVectorInput, VectorStoreService } from './vectorStoreService'

export type IngestMode =
  | 'dry-run'
  | 'local-d1-only'
  | 'live'
  | 'verify'
  | 'reconcile-checkpoint'

/** Minimal chunk shape required for ingestion (matches Phase 4.2 output). */
export type IngestableChunk = {
  id: string
  documentId: string
  title: string
  headingPath: string[]
  category: PreparedIngestItem['category']
  sourceUrl: string
  language: PreparedIngestItem['language']
  chunkIndex: number
  contentHash: string
  embeddingText: string
  text: string
  contentReuse: { status: string }
}

export type RagIngestDependencies = {
  embeddingService: EmbeddingService
  vectorStoreService: VectorStoreService
  chunkContentStore: ChunkContentStore
}

export type RagIngestOptions = {
  mode?: IngestMode
  pipelineId?: string
  namespace?: string
  embeddingBatchSize?: number
  upsertBatchSize?: number
  resume?: boolean
  expectedChunkCount?: number
  pollIntervalMs?: number
  pollTimeoutMs?: number
  now?: () => Date
  sleepFn?: (ms: number) => Promise<void>
  log?: (message: string, payload?: unknown) => void
}

type CounterBlock = {
  skippedUnchanged: number
  embedded: number
  upserted: number
  storedInD1: number
  batches: number
  failed: number
}

export class CorpusIngestError extends Error {
  readonly report: IngestionReport

  constructor(message: string, report: IngestionReport) {
    super(message)
    this.name = 'CorpusIngestError'
    this.report = report
  }
}

/**
 * Stable Vectorize ID within the 64-byte limit.
 * Many source chunk IDs exceed 64 bytes, so we hash them deterministically.
 */
export function toStableVectorId(chunkId: string): string {
  return `v_${sha256Hex(chunkId).slice(0, 40)}`
}

export function buildVectorMetadata(item: PreparedIngestItem): VectorMetadata {
  return {
    chunk_id: item.chunkId,
    document_id: item.documentId,
    title: item.title,
    category: item.category,
    source_url: item.sourceUrl,
    content_hash: item.contentHash,
  }
}

export function prepareIngestItem(chunk: IngestableChunk): PreparedIngestItem {
  const item = {
    chunkId: chunk.id,
    vectorId: toStableVectorId(chunk.id),
    documentId: chunk.documentId,
    title: chunk.title,
    category: chunk.category,
    sourceUrl: chunk.sourceUrl,
    language: chunk.language,
    contentHash: chunk.contentHash,
    embeddingText: chunk.embeddingText,
    text: chunk.text,
    headingPath: chunk.headingPath,
    chunkIndex: chunk.chunkIndex,
    contentReuseStatus: chunk.contentReuse.status,
  }
  const parsed = preparedIngestItemSchema.safeParse(item)
  if (!parsed.success) {
    throw new Error(
      `Failed to prepare chunk ${chunk.id}: ${parsed.error.issues
        .map((issue) => issue.message)
        .join('; ')}`,
    )
  }
  return parsed.data
}

export function assertCorpusNamespaceIsolation(
  namespace: string,
  smokeNamespace: string = SMOKE_VECTORIZE_NAMESPACE,
): void {
  if (namespace === smokeNamespace) {
    throw new Error(
      `Corpus namespace "${namespace}" must stay isolated from smoke namespace "${smokeNamespace}".`,
    )
  }
}

export function assertCorpusChunkInventory(
  chunks: IngestableChunk[],
  expectedCount: number = EXPECTED_CORPUS_CHUNK_COUNT,
): PreparedIngestItem[] {
  if (chunks.length !== expectedCount) {
    throw new Error(
      `Expected ${expectedCount} corpus chunks, received ${chunks.length}.`,
    )
  }
  const prepared = chunks
    .slice()
    .sort((a, b) => a.chunkIndex - b.chunkIndex || a.id.localeCompare(b.id))
    .map(prepareIngestItem)

  const vectorIds = new Set<string>()
  for (const item of prepared) {
    if (vectorIds.has(item.vectorId)) {
      throw new Error(`Duplicate stable vector id detected: ${item.vectorId}`)
    }
    vectorIds.add(item.vectorId)
    buildVectorMetadata(item)
  }
  return prepared
}

async function shouldSkipUnchanged(
  store: ChunkContentStore,
  item: PreparedIngestItem,
): Promise<boolean> {
  const existing = await store.getByChunkId(item.chunkId)
  if (!existing || !existing.ingestedAt) {
    return false
  }
  return (
    existing.contentHash === item.contentHash &&
    existing.vectorId === item.vectorId
  )
}

function emptyCounters(): CounterBlock {
  return {
    skippedUnchanged: 0,
    embedded: 0,
    upserted: 0,
    storedInD1: 0,
    batches: 0,
    failed: 0,
  }
}

function buildCheckpointFields(input: {
  pipelineId: string
  status: IngestCheckpoint['status']
  lastChunkIndex: number
  lastChunkId: string | null
  batchesCompleted: number
  vectorsUpserted: number
  chunksSkipped: number
  errorMessage: string | null
  updatedAt: string
  pendingMutationId?: string | null
  pendingVectorIds?: string[] | null
}): IngestCheckpoint {
  return {
    pipelineId: input.pipelineId,
    status: input.status,
    lastChunkIndex: input.lastChunkIndex,
    lastChunkId: input.lastChunkId,
    batchesCompleted: input.batchesCompleted,
    vectorsUpserted: input.vectorsUpserted,
    chunksSkipped: input.chunksSkipped,
    errorMessage: input.errorMessage,
    updatedAt: input.updatedAt,
    pendingMutationId: input.pendingMutationId ?? null,
    pendingVectorIds: input.pendingVectorIds ?? null,
  }
}

/**
 * Upsert with bounded retries. Embeddings/payload are fixed by the caller so AI
 * is never re-invoked. Ambiguous 500s reconcile via getByIds before retrying.
 */
export async function upsertVectorsWithRetry(options: {
  vectorStoreService: VectorStoreService
  vectors: UpsertVectorInput[]
  namespace: string
  sleepFn?: (ms: number) => Promise<void>
  log?: (message: string, payload?: unknown) => void
}): Promise<UpsertResult> {
  const expectedIds = options.vectors.map((vector) => vector.id)
  return withVectorizeRetries({
    sleepFn: options.sleepFn,
    operation: async (attempt) => {
      options.log?.('corpus.upsert.attempt', {
        attempt,
        count: options.vectors.length,
        namespace: options.namespace,
      })
      return options.vectorStoreService.upsert(options.vectors)
    },
    reconcile: async (attempt) => {
      const presence = await auditVectorPresence({
        vectorStoreService: options.vectorStoreService,
        vectorIds: expectedIds,
        expectedNamespace: options.namespace,
      })
      options.log?.('corpus.upsert.reconcile', {
        attempt,
        found: presence.foundIds.length,
        missing: presence.missingIds.length,
      })
      if (presence.missingIds.length === 0) {
        return {
          count: expectedIds.length,
          mutationId: undefined,
          ids: expectedIds,
        }
      }
      return null
    },
    onRetry: ({ attempt, delayMs, classification }) => {
      options.log?.('corpus.upsert.retry', {
        attempt,
        delayMs,
        kind: classification.kind,
        status: classification.status,
      })
    },
  })
}

/**
 * Offline checkpoint reconcile after inventory-complete ingest was marked failed
 * only because category-based semantic probes failed. Does not embed or upsert.
 */
export async function reconcileCorpusCheckpoint(
  chunks: IngestableChunk[],
  deps: Pick<RagIngestDependencies, 'chunkContentStore'>,
  options: RagIngestOptions = {},
): Promise<IngestionReport> {
  const pipelineId = options.pipelineId ?? RAG_INGEST_PIPELINE_ID
  const namespace = options.namespace ?? CORPUS_VECTORIZE_NAMESPACE
  const expectedChunkCount = options.expectedChunkCount ?? EXPECTED_CORPUS_CHUNK_COUNT
  const now = options.now ?? (() => new Date())
  const log =
    options.log ??
    ((message: string, payload?: unknown) => {
      if (payload === undefined) {
        console.log(message)
      } else {
        console.log(message, JSON.stringify(payload))
      }
    })

  assertCorpusNamespaceIsolation(namespace)
  const preparedAll = assertCorpusChunkInventory(chunks, expectedChunkCount)
  const existing = await safeGetCheckpoint(deps.chunkContentStore, pipelineId)

  const missingD1: string[] = []
  const mismatched: string[] = []
  for (const item of preparedAll) {
    const row = await deps.chunkContentStore.getByChunkId(item.chunkId)
    if (!row) {
      missingD1.push(item.chunkId)
      continue
    }
    if (row.vectorId !== item.vectorId || row.contentHash !== item.contentHash) {
      mismatched.push(item.chunkId)
    }
  }

  const inventoryPassed = missingD1.length === 0 && mismatched.length === 0
  const warnings: string[] = [
    'Phase 4.3.4 reconcile-checkpoint: no Workers AI embeddings and no Vectorize upserts.',
    'Ingestion completion is inventory/D1 based; semantic evaluation is independent (Phase 4.3.4).',
    `Corpus Vectorize namespace: ${namespace} (isolated from ${SMOKE_VECTORIZE_NAMESPACE}).`,
  ]
  if (existing?.status === 'failed') {
    warnings.push(
      `Prior checkpoint status was failed (${existing.errorMessage ?? 'no message'}); reconciling after inventory review.`,
    )
  }

  const perRun = emptyCounters()
  const cumulative: CounterBlock = {
    skippedUnchanged: existing?.chunksSkipped ?? 0,
    embedded: 0,
    upserted: existing?.vectorsUpserted ?? 0,
    storedInD1: preparedAll.length - missingD1.length,
    batches: existing?.batchesCompleted ?? 0,
    failed: inventoryPassed ? 0 : missingD1.length + mismatched.length,
  }

  const verification: IngestionReport['verification'] = {
    expectedVectorIds: preparedAll.length,
    foundVectorIds: inventoryPassed ? preparedAll.length : preparedAll.length - missingD1.length,
    missingVectorIds: missingD1,
    indexVectorCount: null,
    vectorCountIsNotAuthoritative: true,
    inventoryPassed,
    semanticEvaluationStatus: 'deferred_to_phase_4_3_4',
    passed: inventoryPassed,
  }

  const completedAt = now().toISOString()
  const finalCheckpoint = buildCheckpointFields({
    pipelineId,
    status: inventoryPassed ? 'completed' : 'failed',
    lastChunkIndex: existing?.lastChunkIndex ?? preparedAll[preparedAll.length - 1]!.chunkIndex,
    lastChunkId: existing?.lastChunkId ?? preparedAll[preparedAll.length - 1]!.chunkId,
    batchesCompleted: cumulative.batches,
    vectorsUpserted: cumulative.upserted,
    chunksSkipped: cumulative.skippedUnchanged,
    errorMessage: inventoryPassed
      ? null
      : `Reconcile failed (missingD1=${missingD1.length}, mismatched=${mismatched.length}).`,
    updatedAt: completedAt,
    pendingMutationId: null,
    pendingVectorIds: null,
  })

  await deps.chunkContentStore.saveCheckpoint(finalCheckpoint)
  log('corpus.reconcile.result', {
    inventoryPassed,
    missingD1: missingD1.length,
    mismatched: mismatched.length,
    checkpointStatus: finalCheckpoint.status,
  })

  const report = ingestionReportSchema.parse({
    generatedAt: completedAt,
    phase: '4.3.3',
    pipelineId,
    mode: 'reconcile-checkpoint',
    model: BGE_M3_MODEL_ID,
    indexName: VECTORIZE_INDEX_NAME,
    namespace,
    dimensions: VECTORIZE_DIMENSIONS,
    metric: VECTORIZE_METRIC,
    totals: {
      inputChunks: chunks.length,
      prepared: preparedAll.length,
      skippedUnchanged: cumulative.skippedUnchanged,
      embedded: perRun.embedded,
      upserted: cumulative.upserted,
      storedInD1: cumulative.storedInD1,
      batches: cumulative.batches,
      failed: cumulative.failed,
      perRun,
      cumulative,
    },
    batchLimits: {
      embeddingBatchSize: options.embeddingBatchSize ?? EMBEDDING_BATCH_SIZE,
      vectorizeUpsertBatchSize: options.upsertBatchSize ?? VECTORIZE_UPSERT_BATCH_SIZE,
      vectorIdMaxBytes: VECTOR_ID_MAX_BYTES,
      metadataMaxBytes: VECTOR_METADATA_MAX_BYTES,
    },
    usageEstimate: estimateCorpusIngestUsage({
      inputChunks: chunks.length,
      chunksToEmbed: 0,
      embeddingBatchSize: options.embeddingBatchSize ?? EMBEDDING_BATCH_SIZE,
      verifyQueryCount: 0,
    }),
    verification,
    failedBatches: [],
    checkpoint: finalCheckpoint,
    warnings,
    limitations: [
      'Reconcile does not re-read Vectorize; it trusts prior getByIds inventory plus local D1 mappings.',
      'Semantic Hit@k / MRR evaluation is Phase 4.3.4 (`npm run rag:eval`).',
      'Vector IDs are sha256-derived (`v_` + 40 hex) because some chunk IDs exceed Vectorize 64-byte ID limits.',
    ],
    contentReuseStatus: chunks[0]?.contentReuse.status ?? 'restricted_local_assessment_only',
  })

  if (!inventoryPassed) {
    throw new CorpusIngestError(
      `Checkpoint reconcile failed (missingD1=${missingD1.length}, mismatched=${mismatched.length}).`,
      report,
    )
  }
  return report
}

export async function ingestPolicyChunks(
  chunks: IngestableChunk[],
  deps: RagIngestDependencies,
  options: RagIngestOptions = {},
): Promise<IngestionReport> {
  const mode = options.mode ?? 'dry-run'
  if (mode === 'reconcile-checkpoint') {
    return reconcileCorpusCheckpoint(chunks, deps, options)
  }

  const pipelineId = options.pipelineId ?? RAG_INGEST_PIPELINE_ID
  const namespace = options.namespace ?? CORPUS_VECTORIZE_NAMESPACE
  const embeddingBatchSize = options.embeddingBatchSize ?? EMBEDDING_BATCH_SIZE
  const upsertBatchSize = options.upsertBatchSize ?? VECTORIZE_UPSERT_BATCH_SIZE
  const resume = options.resume ?? true
  const expectedChunkCount = options.expectedChunkCount ?? EXPECTED_CORPUS_CHUNK_COUNT
  const pollIntervalMs = options.pollIntervalMs ?? VECTORIZE_INDEX_POLL_INTERVAL_MS
  const pollTimeoutMs = options.pollTimeoutMs ?? VECTORIZE_INDEX_POLL_TIMEOUT_MS
  const now = options.now ?? (() => new Date())
  const sleepFn = options.sleepFn ?? sleep
  const log =
    options.log ??
    ((message: string, payload?: unknown) => {
      if (payload === undefined) {
        console.log(message)
      } else {
        console.log(message, JSON.stringify(payload))
      }
    })

  assertCorpusNamespaceIsolation(namespace)
  const preparedAll = assertCorpusChunkInventory(chunks, expectedChunkCount)

  const warnings: string[] = [
    'Content reuse: substantial Air India text remains restricted to local assessment use; Vectorize stores compact metadata only.',
    `Corpus Vectorize namespace: ${namespace} (isolated from ${SMOKE_VECTORIZE_NAMESPACE}).`,
    'Index describe().vectorCount may remain stale; completion requires getByIds availability.',
    'Semantic retrieval evaluation is deferred to Phase 4.3.4 (reviewed fixtures + Hit@k/MRR).',
  ]

  const failedBatches: IngestionReport['failedBatches'] = []
  let checkpoint = await safeGetCheckpoint(deps.chunkContentStore, pipelineId)
  let startIndex = 0
  if (resume && checkpoint && checkpoint.status !== 'completed' && mode !== 'verify') {
    startIndex = Math.max(0, checkpoint.lastChunkIndex + 1)
    warnings.push(
      `Resuming from checkpoint index ${checkpoint.lastChunkIndex} (${checkpoint.lastChunkId ?? 'n/a'}).`,
    )
  } else if (!resume) {
    checkpoint = null
  }

  // Reconcile any mutation that was accepted but not yet confirmed readable.
  if (
    mode === 'live' &&
    resume &&
    checkpoint?.pendingVectorIds &&
    checkpoint.pendingVectorIds.length > 0
  ) {
    warnings.push(
      `Reconciling pending mutation ${checkpoint.pendingMutationId ?? 'unknown'} (${checkpoint.pendingVectorIds.length} vector ids).`,
    )
    log('corpus.resume.reconcilePending', {
      mutationId: checkpoint.pendingMutationId,
      vectorIds: checkpoint.pendingVectorIds.length,
    })
    await pollUntilVectorsReadable({
      vectorStoreService: deps.vectorStoreService,
      vectorIds: checkpoint.pendingVectorIds,
      expectedNamespace: namespace,
      mutationId: checkpoint.pendingMutationId ?? undefined,
      pollIntervalMs,
      pollTimeoutMs,
      sleepFn,
      now: () => now().getTime(),
      onAttempt: ({ attempt, foundIds, missingIds, status }) => {
        log('corpus.resume.pending.poll', {
          attempt,
          found: foundIds.length,
          missing: missingIds.length,
          indexVectorCount: status?.vectorCount ?? null,
          processedUpToMutation: status?.processedUpToMutation ?? null,
        })
      },
    })
    checkpoint = buildCheckpointFields({
      pipelineId,
      status: 'running',
      lastChunkIndex: checkpoint.lastChunkIndex,
      lastChunkId: checkpoint.lastChunkId,
      batchesCompleted: checkpoint.batchesCompleted,
      vectorsUpserted: checkpoint.vectorsUpserted,
      chunksSkipped: checkpoint.chunksSkipped,
      errorMessage: null,
      updatedAt: now().toISOString(),
      pendingMutationId: null,
      pendingVectorIds: null,
    })
    await deps.chunkContentStore.saveCheckpoint(checkpoint)
  }

  // Live/verify always reconsider the full inventory so skipped-but-missing vectors can be repaired.
  const orderedPending =
    mode === 'live' || mode === 'verify'
      ? preparedAll
      : resume && checkpoint
        ? preparedAll.slice(startIndex)
        : preparedAll

  const perRun = emptyCounters()
  const cumulativeBase: CounterBlock = {
    skippedUnchanged: mode === 'verify' ? 0 : (checkpoint?.chunksSkipped ?? 0),
    embedded: 0,
    upserted: mode === 'verify' ? 0 : (checkpoint?.vectorsUpserted ?? 0),
    storedInD1: 0,
    batches: mode === 'verify' ? 0 : (checkpoint?.batchesCompleted ?? 0),
    failed: 0,
  }

  let lastChunkIndex = checkpoint?.lastChunkIndex ?? -1
  let lastChunkId = checkpoint?.lastChunkId ?? null
  let pendingMutationId: string | null = checkpoint?.pendingMutationId ?? null
  let pendingVectorIds: string[] | null = checkpoint?.pendingVectorIds ?? null

  const workItems: PreparedIngestItem[] = []
  if (mode === 'verify') {
    // Verify does not re-embed.
  } else {
    const skipCandidates: PreparedIngestItem[] = []
    for (const item of orderedPending) {
      if (mode === 'dry-run') {
        workItems.push(item)
        continue
      }
      const skip = await shouldSkipUnchanged(deps.chunkContentStore, item)
      if (skip) {
        skipCandidates.push(item)
      } else {
        workItems.push(item)
      }
    }

    if (mode === 'live' && skipCandidates.length > 0) {
      const presence = await auditVectorPresence({
        vectorStoreService: deps.vectorStoreService,
        vectorIds: skipCandidates.map((item) => item.vectorId),
        expectedNamespace: namespace,
      })
      const present = new Set(presence.foundIds)
      for (const item of skipCandidates) {
        if (present.has(item.vectorId)) {
          perRun.skippedUnchanged += 1
          lastChunkIndex = item.chunkIndex
          lastChunkId = item.chunkId
        } else {
          // D1 said unchanged but Vectorize is missing the vector — re-embed.
          workItems.push(item)
          warnings.push(
            `Re-queueing chunk ${item.chunkId}: present in D1 but missing from Vectorize namespace ${namespace}.`,
          )
        }
      }
    } else if (mode !== 'dry-run') {
      perRun.skippedUnchanged += skipCandidates.length
      for (const item of skipCandidates) {
        lastChunkIndex = item.chunkIndex
        lastChunkId = item.chunkId
      }
    }
  }

  const usageEstimate = estimateCorpusIngestUsage({
    inputChunks: chunks.length,
    chunksToEmbed: mode === 'verify' ? 0 : workItems.length,
    embeddingBatchSize,
    // Semantic probes moved to Phase 4.3.4; ingest inventory verify uses getByIds only.
    verifyQueryCount: 0,
  })

  const cumulativeSnapshot = (): CounterBlock => ({
    skippedUnchanged: cumulativeBase.skippedUnchanged + perRun.skippedUnchanged,
    embedded: cumulativeBase.embedded + perRun.embedded,
    upserted: cumulativeBase.upserted + perRun.upserted,
    storedInD1: cumulativeBase.storedInD1 + perRun.storedInD1,
    batches: cumulativeBase.batches + perRun.batches,
    failed: failedBatches.length,
  })

  if (mode !== 'dry-run' && mode !== 'verify') {
    const snap = cumulativeSnapshot()
    await deps.chunkContentStore.saveCheckpoint(
      buildCheckpointFields({
        pipelineId,
        status: 'running',
        lastChunkIndex,
        lastChunkId,
        batchesCompleted: snap.batches,
        vectorsUpserted: snap.upserted,
        chunksSkipped: snap.skippedUnchanged,
        errorMessage: null,
        updatedAt: now().toISOString(),
        pendingMutationId,
        pendingVectorIds,
      }),
    )
  }

  const buildReport = (overrides: Partial<IngestionReport>): IngestionReport => {
    const cumulative = cumulativeSnapshot()
    return ingestionReportSchema.parse({
      generatedAt: now().toISOString(),
      phase: '4.3.3',
      pipelineId,
      mode,
      model: BGE_M3_MODEL_ID,
      indexName: VECTORIZE_INDEX_NAME,
      namespace,
      dimensions: VECTORIZE_DIMENSIONS,
      metric: VECTORIZE_METRIC,
      totals: {
        inputChunks: chunks.length,
        prepared: preparedAll.length,
        skippedUnchanged: cumulative.skippedUnchanged,
        embedded: mode === 'dry-run' ? workItems.length : cumulative.embedded,
        upserted: mode === 'live' ? cumulative.upserted : 0,
        storedInD1: cumulative.storedInD1,
        batches: cumulative.batches,
        failed: failedBatches.length,
        perRun: {
          ...perRun,
          embedded: mode === 'dry-run' ? workItems.length : perRun.embedded,
          failed: failedBatches.length,
        },
        cumulative: {
          ...cumulative,
          embedded: mode === 'dry-run' ? workItems.length : cumulative.embedded,
          upserted: mode === 'live' ? cumulative.upserted : 0,
          failed: failedBatches.length,
        },
      },
      batchLimits: {
        embeddingBatchSize,
        vectorizeUpsertBatchSize: upsertBatchSize,
        vectorIdMaxBytes: VECTOR_ID_MAX_BYTES,
        metadataMaxBytes: VECTOR_METADATA_MAX_BYTES,
      },
      usageEstimate,
      verification: null,
      failedBatches,
      checkpoint: null,
      warnings,
      limitations: [
        'Vector IDs are sha256-derived (`v_` + 40 hex) because some chunk IDs exceed Vectorize 64-byte ID limits.',
        'Vectorize metadata is compact; full authorized text is retrieved from D1 by chunk_id.',
        'Live AI/Vectorize ingestion requires explicit approval and opt-in remote bindings.',
        'Completion depends on getByIds readability; describe().vectorCount is diagnostic only.',
        'Semantic evaluation (Hit@k/MRR) is Phase 4.3.4 and does not gate ingestion completion.',
        'Chat RAG retrieval grounding is not wired in Phase 4.3.3.',
      ],
      contentReuseStatus: chunks[0]?.contentReuse.status ?? 'restricted_local_assessment_only',
      ...overrides,
    })
  }

  try {
    if (mode !== 'verify') {
      const embedBatches = chunkIds(workItems, embeddingBatchSize)
      for (let batchIndex = 0; batchIndex < embedBatches.length; batchIndex += 1) {
        const batch = embedBatches[batchIndex]!
        let vectors: number[][] = []

        try {
          if (mode === 'dry-run') {
            vectors = batch.map((item, index) =>
              synthesizeDeterministicEmbedding(item.chunkId, index),
            )
          } else if (mode === 'live') {
            const embeddedBatch = await deps.embeddingService.embedTexts(
              batch.map((item) => item.embeddingText),
            )
            vectors = embeddedBatch.vectors
            perRun.embedded += vectors.length
          }

          if (mode === 'live') {
            // Embeddings already computed above; retries reuse the same vectors.
            const upsertInputs = batch.map((item, index) => ({
              id: item.vectorId,
              values: vectors[index]!,
              metadata: buildVectorMetadata(item),
              namespace,
            }))
            for (const upsertBatch of chunkIds(upsertInputs, upsertBatchSize)) {
              const result = await upsertVectorsWithRetry({
                vectorStoreService: deps.vectorStoreService,
                vectors: upsertBatch,
                namespace,
                sleepFn,
                log,
              })
              perRun.upserted += result.count
              pendingMutationId = result.mutationId ?? null
              pendingVectorIds = upsertBatch.map((vector) => vector.id)

              const snapPending = cumulativeSnapshot()
              // Persist pending mutation immediately so resume can reconcile delayed indexing.
              await deps.chunkContentStore.saveCheckpoint(
                buildCheckpointFields({
                  pipelineId,
                  status: 'running',
                  lastChunkIndex,
                  lastChunkId,
                  batchesCompleted: snapPending.batches,
                  vectorsUpserted: snapPending.upserted,
                  chunksSkipped: snapPending.skippedUnchanged,
                  errorMessage: null,
                  updatedAt: now().toISOString(),
                  pendingMutationId,
                  pendingVectorIds,
                }),
              )

              await pollUntilVectorsReadable({
                vectorStoreService: deps.vectorStoreService,
                vectorIds: pendingVectorIds,
                expectedNamespace: namespace,
                mutationId: pendingMutationId ?? undefined,
                pollIntervalMs,
                pollTimeoutMs,
                sleepFn,
                now: () => now().getTime(),
                onAttempt: ({ attempt, foundIds, missingIds, status }) => {
                  log('corpus.indexing.poll', {
                    batchIndex,
                    attempt,
                    mutationId: pendingMutationId,
                    found: foundIds.length,
                    missing: missingIds.length,
                    indexVectorCount: status?.vectorCount ?? null,
                    processedUpToMutation: status?.processedUpToMutation ?? null,
                  })
                },
              })

              pendingMutationId = null
              pendingVectorIds = null
            }
          }

          const ingestedAt = now().toISOString()
          if (mode !== 'dry-run') {
            for (const item of batch) {
              await deps.chunkContentStore.upsertChunk(item, ingestedAt)
              perRun.storedInD1 += 1
            }
          }

          perRun.batches += 1
          const last = batch[batch.length - 1]!
          lastChunkIndex = last.chunkIndex
          lastChunkId = last.chunkId

          if (mode !== 'dry-run') {
            const snap = cumulativeSnapshot()
            await deps.chunkContentStore.saveCheckpoint(
              buildCheckpointFields({
                pipelineId,
                status: 'running',
                lastChunkIndex,
                lastChunkId,
                batchesCompleted: snap.batches,
                vectorsUpserted: snap.upserted,
                chunksSkipped: snap.skippedUnchanged,
                errorMessage: null,
                updatedAt: ingestedAt,
                pendingMutationId,
                pendingVectorIds,
              }),
            )
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          failedBatches.push({
            batchIndex,
            chunkIds: batch.map((item) => item.chunkId),
            error: message,
          })
          throw error
        }
      }
    }

    let verification: IngestionReport['verification'] = null
    if (mode === 'live' || mode === 'verify') {
      const expectedIds = preparedAll.map((item) => item.vectorId)
      // Final readiness: poll until all expected IDs are readable (vectorCount ignored).
      await pollUntilVectorsReadable({
        vectorStoreService: deps.vectorStoreService,
        vectorIds: expectedIds,
        expectedNamespace: namespace,
        pollIntervalMs,
        pollTimeoutMs,
        sleepFn,
        now: () => now().getTime(),
        onAttempt: ({ attempt, foundIds, missingIds, status }) => {
          log('corpus.verify.poll', {
            attempt,
            found: foundIds.length,
            missing: missingIds.length,
            indexVectorCount: status?.vectorCount ?? null,
            processedUpToMutation: status?.processedUpToMutation ?? null,
          })
        },
      })

      const audit = await auditVectorPresence({
        vectorStoreService: deps.vectorStoreService,
        vectorIds: expectedIds,
        expectedNamespace: namespace,
      })

      // Confirm D1 mappings for every prepared chunk.
      const missingD1: string[] = []
      for (const item of preparedAll) {
        const row = await deps.chunkContentStore.getByChunkId(item.chunkId)
        if (!row || row.vectorId !== item.vectorId) {
          missingD1.push(item.chunkId)
        }
      }

      const inventoryPassed = audit.missingIds.length === 0 && missingD1.length === 0
      verification = {
        expectedVectorIds: expectedIds.length,
        foundVectorIds: audit.foundIds.length,
        missingVectorIds: [...audit.missingIds, ...missingD1.map((id) => `d1:${id}`)],
        indexVectorCount: audit.indexStatus?.vectorCount ?? null,
        vectorCountIsNotAuthoritative: true,
        inventoryPassed,
        semanticEvaluationStatus: 'deferred_to_phase_4_3_4',
        passed: inventoryPassed,
      }
      log('corpus.verify.result', verification)

      if (!inventoryPassed) {
        const snap = cumulativeSnapshot()
        const failedCheckpoint = buildCheckpointFields({
          pipelineId,
          status: 'failed',
          lastChunkIndex,
          lastChunkId,
          batchesCompleted: snap.batches,
          vectorsUpserted: snap.upserted,
          chunksSkipped: snap.skippedUnchanged,
          errorMessage: `Inventory verification failed (missingVectors=${audit.missingIds.length}, missingD1=${missingD1.length}).`,
          updatedAt: now().toISOString(),
          pendingMutationId,
          pendingVectorIds,
        })
        await deps.chunkContentStore.saveCheckpoint(failedCheckpoint)
        const report = buildReport({
          verification,
          checkpoint: failedCheckpoint,
        })
        throw new CorpusIngestError(
          `Corpus inventory verification failed (missingVectors=${audit.missingIds.length}, missingD1=${missingD1.length}).`,
          report,
        )
      }
    }

    const completedAt = now().toISOString()
    const snap = cumulativeSnapshot()
    const finalCheckpoint: IngestCheckpoint | null =
      mode === 'dry-run'
        ? null
        : buildCheckpointFields({
            pipelineId,
            status: 'completed',
            lastChunkIndex,
            lastChunkId,
            batchesCompleted: snap.batches,
            vectorsUpserted: snap.upserted,
            chunksSkipped: snap.skippedUnchanged,
            errorMessage: null,
            updatedAt: completedAt,
            pendingMutationId: null,
            pendingVectorIds: null,
          })

    if (finalCheckpoint) {
      await deps.chunkContentStore.saveCheckpoint(finalCheckpoint)
    }

    if (mode === 'dry-run') {
      warnings.push(
        'Dry-run only: no Workers AI embeddings, Vectorize upserts, or D1 writes were performed.',
      )
    }
    if (mode === 'local-d1-only') {
      warnings.push(
        'local-d1-only mode stored chunk text in D1 without calling AI or Vectorize.',
      )
    }
    if (mode === 'verify') {
      warnings.push(
        'Verify mode audited Vectorize inventory + D1 without re-embedding; semantic eval is Phase 4.3.4.',
      )
    }

    return buildReport({
      generatedAt: completedAt,
      verification,
      checkpoint: finalCheckpoint,
      warnings,
    })
  } catch (error) {
    if (error instanceof CorpusIngestError) {
      throw error
    }
    const message = error instanceof Error ? error.message : String(error)
    if (mode !== 'dry-run') {
      const snap = cumulativeSnapshot()
      await deps.chunkContentStore.saveCheckpoint(
        buildCheckpointFields({
          pipelineId,
          status: 'failed',
          lastChunkIndex,
          lastChunkId,
          batchesCompleted: snap.batches,
          vectorsUpserted: snap.upserted,
          chunksSkipped: snap.skippedUnchanged,
          errorMessage: message,
          updatedAt: now().toISOString(),
          pendingMutationId,
          pendingVectorIds,
        }),
      )
    }
    throw error
  }
}

async function safeGetCheckpoint(
  store: ChunkContentStore,
  pipelineId: string,
): Promise<IngestCheckpoint | null> {
  try {
    return await store.getCheckpoint(pipelineId)
  } catch {
    return null
  }
}

/**
 * Deterministic pseudo-embedding for dry-run validation only (not for search).
 */
export function synthesizeDeterministicEmbedding(seed: string, salt: number): number[] {
  const digestHex = sha256Hex(`${seed}:${salt}`)
  const values = new Array<number>(VECTORIZE_DIMENSIONS)
  for (let index = 0; index < VECTORIZE_DIMENSIONS; index += 1) {
    const hexIndex = (index * 2) % (digestHex.length - 1)
    const byte = Number.parseInt(digestHex.slice(hexIndex, hexIndex + 2), 16)
    values[index] = (((byte / 255) * 2 - 1) * ((index % 17) + 1)) / 17
  }
  const norm = Math.sqrt(values.reduce((sum, value) => sum + value * value, 0)) || 1
  return values.map((value) => value / norm)
}
