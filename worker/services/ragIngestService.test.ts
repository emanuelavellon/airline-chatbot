import { describe, expect, it, vi } from 'vitest'
import {
  CORPUS_VECTORIZE_NAMESPACE,
  EMBEDDING_BATCH_SIZE,
  SMOKE_VECTORIZE_NAMESPACE,
  VECTORIZE_DIMENSIONS,
  VECTORIZE_INDEX_POLL_TIMEOUT_MS,
  VECTOR_ID_MAX_BYTES,
} from '../schemas/ragIngestSchema'
import type { ChunkContentStore, StoredChunkContent } from './chunkContentStore'
import type { EmbeddingService } from './embeddingService'
import { sha256Hex } from './hash'
import {
  assertCorpusChunkInventory,
  assertCorpusNamespaceIsolation,
  buildVectorMetadata,
  ingestPolicyChunks,
  prepareIngestItem,
  synthesizeDeterministicEmbedding,
  toStableVectorId,
  upsertVectorsWithRetry,
  type IngestableChunk,
} from './ragIngestService'
import {
  assertValidMetadata,
  createVectorStoreService,
  type VectorStoreService,
} from './vectorStoreService'
import { estimateCorpusIngestUsage } from './vectorizeIndexing'

function sampleChunk(overrides: Partial<IngestableChunk> = {}): IngestableChunk {
  return {
    id: 'checked-baggage-allowance:checked-baggage-allowance:paragraph:1:p0',
    documentId: 'checked-baggage-allowance',
    title: 'Checked Baggage Allowance',
    headingPath: ['Checked Baggage Allowance', 'Domestic flights'],
    category: 'baggage',
    sourceUrl:
      'https://www.airindia.com/in/en/travel-information/baggage-guidelines/checked-baggage-allowance.html',
    language: 'en',
    chunkIndex: 0,
    contentHash: 'a'.repeat(64),
    embeddingText:
      'Checked Baggage Allowance > Domestic flights\nEconomy Basic includes 15 kg/33 lb except route restrictions.',
    text: 'Economy Basic includes 15 kg/33 lb except route restrictions.',
    contentReuse: { status: 'restricted_local_assessment_only' },
    ...overrides,
  }
}

function memoryChunkStore(seed: StoredChunkContent[] = []): ChunkContentStore {
  const chunks = new Map(seed.map((row) => [row.chunkId, row]))
  let checkpoint: Awaited<ReturnType<ChunkContentStore['getCheckpoint']>> = null

  const upsertOne = (
    item: Parameters<ChunkContentStore['upsertChunk']>[0],
    ingestedAt: string,
  ) => {
    chunks.set(item.chunkId, {
      chunkId: item.chunkId,
      vectorId: item.vectorId,
      documentId: item.documentId,
      title: item.title,
      category: item.category,
      sourceUrl: item.sourceUrl,
      language: item.language,
      contentHash: item.contentHash,
      embeddingText: item.embeddingText,
      text: item.text,
      headingPath: item.headingPath,
      contentReuseStatus: item.contentReuseStatus,
      ingestedAt,
      updatedAt: ingestedAt,
    })
  }

  return {
    async getByChunkId(chunkId) {
      return chunks.get(chunkId) ?? null
    },
    async getByChunkIds(chunkIds) {
      return chunkIds
        .map((id) => chunks.get(id))
        .filter((row): row is StoredChunkContent => row !== undefined)
    },
    async upsertChunk(item, ingestedAt) {
      upsertOne(item, ingestedAt)
    },
    async upsertChunks(items, ingestedAt) {
      for (const item of items) {
        upsertOne(item, ingestedAt)
      }
    },
    async countChunks() {
      return chunks.size
    },
    async countChunksWithIdPrefix(prefix) {
      return [...chunks.keys()].filter((id) => id.startsWith(prefix)).length
    },
    async getIdentitiesByChunkIds(chunkIds) {
      return chunkIds.flatMap((id) => {
        const row = chunks.get(id)
        return row
          ? [{ chunkId: row.chunkId, vectorId: row.vectorId, contentHash: row.contentHash }]
          : []
      })
    },
    async getIdentitiesByVectorIds(vectorIds) {
      const wanted = new Set(vectorIds)
      return [...chunks.values()]
        .filter((row) => wanted.has(row.vectorId))
        .map((row) => ({
          chunkId: row.chunkId,
          vectorId: row.vectorId,
          contentHash: row.contentHash,
        }))
    },
    async inspectRagSchema() {
      return {
        chunkTableExists: true,
        checkpointTableExists: true,
        checkpointColumns: [
          'pipeline_id',
          'status',
          'last_chunk_index',
          'last_chunk_id',
          'batches_completed',
          'vectors_upserted',
          'chunks_skipped',
          'error_message',
          'updated_at',
          'pending_mutation_id',
          'pending_vector_ids_json',
        ],
        missingCheckpointColumns: [],
        migration0003Ready: true,
      }
    },
    async getCheckpoint() {
      return checkpoint
    },
    async saveCheckpoint(next) {
      checkpoint = next
    },
  }
}

describe('rag ingest helpers', () => {
  it('computes known SHA-256 digests for stable vector IDs', () => {
    expect(sha256Hex('')).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    )
  })

  it('creates stable vector IDs within the 64-byte Vectorize limit', () => {
    const longChunkId =
      'faq-payment-refund-cancellations:faq-payment-refund-cancellations:faq:12:p0'
    const vectorId = toStableVectorId(longChunkId)
    expect(new TextEncoder().encode(vectorId).byteLength).toBeLessThanOrEqual(
      VECTOR_ID_MAX_BYTES,
    )
    expect(toStableVectorId(longChunkId)).toBe(vectorId)
  })

  it('keeps corpus namespace isolated from smoke', () => {
    expect(CORPUS_VECTORIZE_NAMESPACE).not.toBe(SMOKE_VECTORIZE_NAMESPACE)
    expect(() => assertCorpusNamespaceIsolation(SMOKE_VECTORIZE_NAMESPACE)).toThrow(
      /must stay isolated/,
    )
  })

  it('validates corpus inventory and metadata', () => {
    const chunks = [
      sampleChunk({ chunkIndex: 0, id: 'doc:a:p0' }),
      sampleChunk({
        chunkIndex: 1,
        id: 'doc:b:p0',
        contentHash: 'b'.repeat(64),
        category: 'check_in',
      }),
    ]
    const prepared = assertCorpusChunkInventory(chunks, 2)
    expect(prepared).toHaveLength(2)
    expect(() => assertValidMetadata(buildVectorMetadata(prepared[0]!))).not.toThrow()
  })

  it('estimates embedding usage without relying on vectorCount', () => {
    const estimate = estimateCorpusIngestUsage({
      inputChunks: 356,
      chunksToEmbed: 356,
      embeddingBatchSize: 16,
      verifyQueryCount: 4,
    })
    expect(estimate.embeddingBatchCalls).toBe(23)
    expect(estimate.estimatedTotalEmbeddingCalls).toBe(27)
    expect(estimate.notes.some((note) => note.includes('vectorCount'))).toBe(true)
  })

  it('defaults indexing poll timeout to 300000ms for delayed mutations', () => {
    expect(VECTORIZE_INDEX_POLL_TIMEOUT_MS).toBe(300_000)
  })
})

describe('ingestPolicyChunks', () => {
  it('dry-runs the official chunk corpus shape without remote calls', async () => {
    const embeddingService: EmbeddingService = {
      embedTexts: vi.fn(async () => {
        throw new Error('AI should not be called in dry-run')
      }),
    }
    const vectorStoreService: VectorStoreService = {
      upsert: vi.fn(async () => {
        throw new Error('Vectorize should not be called in dry-run')
      }),
      query: vi.fn(async () => {
        throw new Error('Vectorize should not be called in dry-run')
      }),
      getByIds: vi.fn(async () => {
        throw new Error('Vectorize should not be called in dry-run')
      }),
      describeIndex: vi.fn(async () => {
        throw new Error('Vectorize should not be called in dry-run')
      }),
      deleteByIds: vi.fn(async () => {
        throw new Error('Vectorize should not be called in dry-run')
      }),
    }
    const store = memoryChunkStore()
    const chunks = [
      sampleChunk({ chunkIndex: 0, id: 'doc:a:p0' }),
      sampleChunk({
        chunkIndex: 1,
        id: 'doc:b:p0',
        contentHash: 'b'.repeat(64),
      }),
    ]

    const report = await ingestPolicyChunks(
      chunks,
      {
        embeddingService,
        vectorStoreService,
        chunkContentStore: store,
      },
      { mode: 'dry-run', resume: false, expectedChunkCount: 2, log: () => undefined },
    )

    expect(report.phase).toBe('4.3.3')
    expect(report.namespace).toBe(CORPUS_VECTORIZE_NAMESPACE)
    expect(report.totals.inputChunks).toBe(2)
    expect(report.totals.prepared).toBe(2)
    expect(report.totals.upserted).toBe(0)
    expect(report.totals.storedInD1).toBe(0)
    expect(report.usageEstimate.chunksToEmbed).toBe(2)
    expect(report.batchLimits.embeddingBatchSize).toBe(EMBEDDING_BATCH_SIZE)
    expect(embeddingService.embedTexts).not.toHaveBeenCalled()
    expect(vectorStoreService.upsert).not.toHaveBeenCalled()
  })

  it('live mode embeds with namespace, verifies getByIds, skips unchanged, and avoids re-embed', async () => {
    const chunks = [
      sampleChunk({ chunkIndex: 0, id: 'chunk-1', category: 'baggage' }),
      sampleChunk({
        chunkIndex: 1,
        id: 'chunk-2',
        contentHash: 'c'.repeat(64),
        category: 'check_in',
      }),
      sampleChunk({
        chunkIndex: 2,
        id: 'chunk-3',
        contentHash: 'd'.repeat(64),
        category: 'refund',
      }),
      sampleChunk({
        chunkIndex: 3,
        id: 'chunk-4',
        contentHash: 'e'.repeat(64),
        category: 'flight_status',
      }),
    ]
    const vectorIds = chunks.map((chunk) => toStableVectorId(chunk.id))
    const present = new Map(vectorIds.map((id) => [id, true]))

    const embedTexts = vi.fn(async (texts: string[]) => ({
      model: '@cf/baai/bge-m3' as const,
      dimensions: VECTORIZE_DIMENSIONS,
      vectors: texts.map((text, index) => synthesizeDeterministicEmbedding(text, index)),
    }))
    const upsert = vi.fn(async (vectors: Array<{ id: string; namespace?: string }>) => {
      expect(vectors.every((vector) => vector.namespace === CORPUS_VECTORIZE_NAMESPACE)).toBe(
        true,
      )
      for (const vector of vectors) {
        present.set(vector.id, true)
      }
      return { count: vectors.length, mutationId: 'mut-corpus' }
    })
    const getByIds = vi.fn(async (ids: string[]) =>
      ids
        .filter((id) => present.get(id))
        .map((id) => ({ id, namespace: CORPUS_VECTORIZE_NAMESPACE })),
    )
    const query = vi.fn(async () => {
      throw new Error('Semantic query must not run during inventory-only ingest verification')
    })

    const vectorStoreService: VectorStoreService = {
      upsert,
      query,
      getByIds,
      describeIndex: vi.fn(async () => ({
        dimensions: 1024,
        vectorCount: 0, // intentionally stale
        processedUpToMutation: 'mut-corpus',
        processedUpToDatetime: null,
        raw: {},
      })),
      deleteByIds: vi.fn(),
    }
    const store = memoryChunkStore()

    const first = await ingestPolicyChunks(
      chunks,
      {
        embeddingService: { embedTexts },
        vectorStoreService,
        chunkContentStore: store,
      },
      {
        mode: 'live',
        resume: false,
        embeddingBatchSize: 4,
        expectedChunkCount: 4,
        pollIntervalMs: 1,
        pollTimeoutMs: 50,
        sleepFn: async () => undefined,
        log: () => undefined,
      },
    )

    expect(first.totals.embedded).toBe(4)
    expect(first.totals.upserted).toBe(4)
    expect(first.totals.storedInD1).toBe(4)
    expect(first.totals.perRun.embedded).toBe(4)
    expect(first.totals.cumulative.upserted).toBe(4)
    expect(first.verification?.passed).toBe(true)
    expect(first.verification?.inventoryPassed).toBe(true)
    expect(first.verification?.semanticEvaluationStatus).toBe('deferred_to_phase_4_3_4')
    expect(first.verification?.indexVectorCount).toBe(0)
    expect(first.verification?.vectorCountIsNotAuthoritative).toBe(true)
    expect(await store.getByChunkId('chunk-1')).not.toBeNull()
    expect(query).not.toHaveBeenCalled()

    embedTexts.mockClear()
    upsert.mockClear()

    const second = await ingestPolicyChunks(
      chunks,
      {
        embeddingService: { embedTexts },
        vectorStoreService,
        chunkContentStore: store,
      },
      {
        mode: 'live',
        resume: true,
        embeddingBatchSize: 4,
        expectedChunkCount: 4,
        pollIntervalMs: 1,
        pollTimeoutMs: 50,
        sleepFn: async () => undefined,
        log: () => undefined,
      },
    )

    expect(second.totals.perRun.skippedUnchanged).toBe(4)
    expect(second.totals.perRun.embedded).toBe(0)
    expect(second.totals.cumulative.skippedUnchanged).toBe(4)
    expect(second.totals.embedded).toBe(0)
    expect(upsert).not.toHaveBeenCalled()
    // Inventory verify uses getByIds only; no semantic probe embeddings.
    expect(embedTexts).not.toHaveBeenCalled()
    expect(query).not.toHaveBeenCalled()
  })

  it('retries transient upsert failures while reusing the same embedding payload', async () => {
    const values = synthesizeDeterministicEmbedding('retry', 0)
    const payload = [
      {
        id: 'v_retry',
        values,
        metadata: buildVectorMetadata(prepareIngestItem(sampleChunk({ id: 'retry-chunk' }))),
        namespace: CORPUS_VECTORIZE_NAMESPACE,
      },
    ]
    let attempts = 0
    const upsert = vi.fn(async () => {
      attempts += 1
      if (attempts < 3) {
        throw new Error('VECTOR_UPSERT_ERROR: Status + 500')
      }
      return { count: 1, mutationId: 'mut-retry' }
    })
    const getByIds = vi.fn(async () => []) // reconcile finds nothing → retry write
    const result = await upsertVectorsWithRetry({
      namespace: CORPUS_VECTORIZE_NAMESPACE,
      vectors: payload,
      sleepFn: async () => undefined,
      log: () => undefined,
      vectorStoreService: {
        upsert,
        getByIds,
        query: vi.fn(),
        describeIndex: vi.fn(async () => ({
          dimensions: 1024,
          vectorCount: 0,
          processedUpToMutation: null,
          processedUpToDatetime: null,
          raw: {},
        })),
        deleteByIds: vi.fn(),
      },
    })
    expect(result.mutationId).toBe('mut-retry')
    expect(upsert).toHaveBeenCalledTimes(3)
    expect(upsert).toHaveBeenNthCalledWith(1, payload)
    expect(upsert).toHaveBeenNthCalledWith(2, payload)
    expect(upsert).toHaveBeenNthCalledWith(3, payload)
  })

  it('resumes by reconciling pending mutation ids before continuing', async () => {
    const chunks = [
      sampleChunk({ chunkIndex: 0, id: 'pend-1', category: 'baggage' }),
      sampleChunk({
        chunkIndex: 1,
        id: 'pend-2',
        contentHash: 'f'.repeat(64),
        category: 'check_in',
      }),
      sampleChunk({
        chunkIndex: 2,
        id: 'pend-3',
        contentHash: 'g'.repeat(64),
        category: 'refund',
      }),
      sampleChunk({
        chunkIndex: 3,
        id: 'pend-4',
        contentHash: 'h'.repeat(64),
        category: 'flight_status',
      }),
    ]
    const pendingIds = [toStableVectorId('pend-1')]
    const present = new Set(pendingIds)
    const store = memoryChunkStore()
    await store.saveCheckpoint({
      pipelineId: 'air-india-policies-bge-m3-v1',
      status: 'failed',
      lastChunkIndex: -1,
      lastChunkId: null,
      batchesCompleted: 0,
      vectorsUpserted: 0,
      chunksSkipped: 0,
      errorMessage: 'indexing timeout',
      updatedAt: new Date().toISOString(),
      pendingMutationId: 'mut-pending',
      pendingVectorIds: pendingIds,
    })

    const getByIds = vi.fn(async (ids: string[]) =>
      ids
        .filter((id) => present.has(id))
        .map((id) => ({ id, namespace: CORPUS_VECTORIZE_NAMESPACE })),
    )
    const upsert = vi.fn(async (vectors: Array<{ id: string }>) => {
      for (const vector of vectors) {
        present.add(vector.id)
      }
      return { count: vectors.length, mutationId: 'mut-next' }
    })
    const query = vi.fn(async () => {
      throw new Error('Semantic query must not run during inventory-only ingest verification')
    })

    const report = await ingestPolicyChunks(
      chunks,
      {
        embeddingService: {
          embedTexts: vi.fn(async (texts: string[]) => ({
            model: '@cf/baai/bge-m3' as const,
            dimensions: VECTORIZE_DIMENSIONS,
            vectors: texts.map((text, index) =>
              synthesizeDeterministicEmbedding(text, index),
            ),
          })),
        },
        vectorStoreService: {
          upsert,
          getByIds,
          query,
          describeIndex: vi.fn(async () => ({
            dimensions: 1024,
            vectorCount: 0,
            processedUpToMutation: 'mut-pending',
            processedUpToDatetime: null,
            raw: {},
          })),
          deleteByIds: vi.fn(),
        },
        chunkContentStore: store,
      },
      {
        mode: 'live',
        resume: true,
        embeddingBatchSize: 4,
        expectedChunkCount: 4,
        pollIntervalMs: 1,
        pollTimeoutMs: 50,
        sleepFn: async () => undefined,
        log: () => undefined,
      },
    )

    expect(report.warnings.some((warning) => warning.includes('Reconciling pending mutation'))).toBe(
      true,
    )
    expect(report.verification?.passed).toBe(true)
    expect(report.verification?.semanticEvaluationStatus).toBe('deferred_to_phase_4_3_4')
    expect(query).not.toHaveBeenCalled()
    const checkpoint = await store.getCheckpoint()
    expect(checkpoint?.pendingMutationId).toBeNull()
    expect(checkpoint?.pendingVectorIds).toBeNull()
    expect(checkpoint?.status).toBe('completed')
  })

  it('reconciles a failed checkpoint from D1 inventory without embedding or upserting', async () => {
    const chunks = [
      sampleChunk({ chunkIndex: 0, id: 'rec-1', category: 'baggage' }),
      sampleChunk({
        chunkIndex: 1,
        id: 'rec-2',
        contentHash: 'i'.repeat(64),
        category: 'check_in',
      }),
    ]
    const store = memoryChunkStore()
    const prepared = chunks.map((chunk) => prepareIngestItem(chunk))
    for (const item of prepared) {
      await store.upsertChunk(item, new Date().toISOString())
    }
    await store.saveCheckpoint({
      pipelineId: 'air-india-policies-bge-m3-v1',
      status: 'failed',
      lastChunkIndex: 1,
      lastChunkId: 'rec-2',
      batchesCompleted: 2,
      vectorsUpserted: 2,
      chunksSkipped: 0,
      errorMessage: 'Verification failed (missing=0, semanticFailed=2).',
      updatedAt: new Date().toISOString(),
      pendingMutationId: null,
      pendingVectorIds: null,
    })

    const embedTexts = vi.fn(async () => {
      throw new Error('AI must not run during reconcile-checkpoint')
    })
    const upsert = vi.fn(async () => {
      throw new Error('Vectorize upsert must not run during reconcile-checkpoint')
    })
    const getByIds = vi.fn(async () => {
      throw new Error('Vectorize getByIds must not run during reconcile-checkpoint')
    })

    const report = await ingestPolicyChunks(
      chunks,
      {
        embeddingService: { embedTexts },
        vectorStoreService: {
          upsert,
          getByIds,
          query: vi.fn(),
          describeIndex: vi.fn(),
          deleteByIds: vi.fn(),
        },
        chunkContentStore: store,
      },
      {
        mode: 'reconcile-checkpoint',
        expectedChunkCount: 2,
        log: () => undefined,
      },
    )

    expect(report.mode).toBe('reconcile-checkpoint')
    expect(report.verification?.inventoryPassed).toBe(true)
    expect(report.verification?.semanticEvaluationStatus).toBe('deferred_to_phase_4_3_4')
    expect(report.verification?.passed).toBe(true)
    expect(report.totals.perRun.embedded).toBe(0)
    expect(report.totals.perRun.upserted).toBe(0)
    expect(report.totals.cumulative.upserted).toBe(2)
    expect(report.checkpoint?.status).toBe('completed')
    expect(embedTexts).not.toHaveBeenCalled()
    expect(upsert).not.toHaveBeenCalled()
    expect(getByIds).not.toHaveBeenCalled()
  })

  it('vector store service rejects oversize batches and bad dimensions', async () => {
    const index = {
      upsert: vi.fn(async () => ({ ids: ['v1'], count: 1 })),
      describe: vi.fn(),
      query: vi.fn(),
      insert: vi.fn(),
      deleteByIds: vi.fn(),
      getByIds: vi.fn(),
    } as unknown as VectorizeIndex

    const service = createVectorStoreService(index, { upsertBatchSize: 1 })
    await expect(
      service.upsert([
        {
          id: 'v_1',
          values: synthesizeDeterministicEmbedding('x', 0),
          metadata: buildVectorMetadata(prepareIngestItem(sampleChunk())),
        },
        {
          id: 'v_2',
          values: synthesizeDeterministicEmbedding('y', 1),
          metadata: buildVectorMetadata(
            prepareIngestItem(sampleChunk({ id: 'other', contentHash: 'd'.repeat(64) })),
          ),
        },
      ]),
    ).rejects.toMatchObject({ code: 'BATCH_TOO_LARGE' })
  })
})
