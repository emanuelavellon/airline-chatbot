import { describe, expect, it, vi } from 'vitest'
import {
  CORPUS_VECTORIZE_NAMESPACE,
  VECTORIZE_DIMENSIONS,
} from '../schemas/ragIngestSchema'
import type { ChunkContentStore, StoredChunkContent } from './chunkContentStore'
import type { EmbeddingService } from './embeddingService'
import { toStableVectorId } from './ragIngestService'
import {
  formatPolicyToolPayload,
  POLICY_CONTEXT_MAX_CHARS,
  POLICY_RETRIEVAL_TOP_K,
  retrievePolicyPassages,
  validateRetrievedMatch,
} from './policyRetrievalService'
import type { QueryMatch, VectorStoreService } from './vectorStoreService'
import { UsageQuotaError } from './usageService'

const CHUNK_A = 'baggage:cabin:allowance:en:0'
const CHUNK_B = 'check-in:web:cutoff:en:0'
const VECTOR_A = toStableVectorId(CHUNK_A)
const VECTOR_B = toStableVectorId(CHUNK_B)
const HASH_A = 'a'.repeat(64)
const HASH_B = 'b'.repeat(64)

function storedRow(
  overrides: Partial<StoredChunkContent> & Pick<StoredChunkContent, 'chunkId' | 'vectorId' | 'contentHash'>,
): StoredChunkContent {
  return {
    documentId: 'doc-baggage',
    title: 'Cabin Baggage',
    category: 'baggage',
    sourceUrl: 'https://www.airindia.com/in/en/book/baggage.html',
    language: 'en',
    embeddingText: 'cabin baggage allowance',
    text: 'Cabin baggage allowance is limited to one piece up to 7 kg for economy.',
    headingPath: ['Baggage', 'Cabin'],
    contentReuseStatus: 'local-assessment',
    ingestedAt: '2026-11-28T00:00:00.000Z',
    updatedAt: '2026-11-28T00:00:00.000Z',
    ...overrides,
  }
}

function matchFor(
  chunkId: string,
  vectorId: string,
  contentHash: string,
  score: number,
  title = 'Cabin Baggage',
): QueryMatch {
  return {
    id: vectorId,
    score,
    namespace: CORPUS_VECTORIZE_NAMESPACE,
    metadata: {
      chunk_id: chunkId,
      document_id: 'doc-baggage',
      title,
      category: 'baggage',
      source_url: 'https://www.airindia.com/in/en/book/baggage.html',
      content_hash: contentHash,
    },
  }
}

function createStore(rows: StoredChunkContent[]): ChunkContentStore {
  const byId = new Map(rows.map((row) => [row.chunkId, row]))
  return {
    getByChunkId: vi.fn(async (chunkId: string) => byId.get(chunkId) ?? null),
    getByChunkIds: vi.fn(async (chunkIds: string[]) =>
      chunkIds.flatMap((id) => {
        const row = byId.get(id)
        return row ? [row] : []
      }),
    ),
    upsertChunk: vi.fn(),
    upsertChunks: vi.fn(),
    countChunks: vi.fn(async () => byId.size),
    countChunksWithIdPrefix: vi.fn(async () => 0),
    getIdentitiesByChunkIds: vi.fn(async (chunkIds: string[]) =>
      chunkIds.flatMap((id) => {
        const row = byId.get(id)
        return row
          ? [{ chunkId: row.chunkId, vectorId: row.vectorId, contentHash: row.contentHash }]
          : []
      }),
    ),
    getIdentitiesByVectorIds: vi.fn(async () => []),
    inspectRagSchema: vi.fn(async () => ({
      chunkTableExists: true,
      checkpointTableExists: true,
      checkpointColumns: [],
      missingCheckpointColumns: [],
      migration0003Ready: true,
    })),
    getCheckpoint: vi.fn(),
    saveCheckpoint: vi.fn(),
  }
}

describe('validateRetrievedMatch', () => {
  it('accepts matching Vectorize metadata + D1 integrity', () => {
    const row = storedRow({ chunkId: CHUNK_A, vectorId: VECTOR_A, contentHash: HASH_A })
    const match = matchFor(CHUNK_A, VECTOR_A, HASH_A, 0.9)
    const validated = validateRetrievedMatch(match, row, CORPUS_VECTORIZE_NAMESPACE)
    expect(validated?.metadata.chunk_id).toBe(CHUNK_A)
    expect(validated?.row.vectorId).toBe(VECTOR_A)
  })

  it('rejects content hash mismatch, missing D1, and wrong vector id', () => {
    const row = storedRow({ chunkId: CHUNK_A, vectorId: VECTOR_A, contentHash: HASH_A })
    expect(
      validateRetrievedMatch(matchFor(CHUNK_A, VECTOR_A, HASH_B, 0.9), row, CORPUS_VECTORIZE_NAMESPACE),
    ).toBeNull()
    expect(
      validateRetrievedMatch(matchFor(CHUNK_A, VECTOR_A, HASH_A, 0.9), null, CORPUS_VECTORIZE_NAMESPACE),
    ).toBeNull()
    expect(
      validateRetrievedMatch(
        matchFor(CHUNK_A, 'v_deadbeef', HASH_A, 0.9),
        row,
        CORPUS_VECTORIZE_NAMESPACE,
      ),
    ).toBeNull()
  })
})

describe('retrievePolicyPassages', () => {
  it('retrieves, validates, deduplicates, and bounds context (vector-only default)', async () => {
    const reserveQuota = vi.fn(async () => ({ attemptCount: 1 }))
    const embedTexts = vi.fn(async () => ({
      model: '@cf/baai/bge-m3' as const,
      dimensions: VECTORIZE_DIMENSIONS,
      vectors: [new Array<number>(VECTORIZE_DIMENSIONS).fill(0.02)],
    }))
    const embeddingService: EmbeddingService = { embedTexts }

    const duplicate = matchFor(CHUNK_A, VECTOR_A, HASH_A, 0.88)
    const vectorStoreService: VectorStoreService = {
      upsert: vi.fn(),
      query: vi.fn(async () => ({
        matches: [
          matchFor(CHUNK_A, VECTOR_A, HASH_A, 0.91),
          duplicate,
          matchFor(CHUNK_B, VECTOR_B, HASH_B, 0.8, 'Web Check-in'),
          // Invalid metadata — dropped
          {
            id: 'v_bad',
            score: 0.99,
            namespace: CORPUS_VECTORIZE_NAMESPACE,
            metadata: { chunk_id: 'missing' },
          },
        ],
        count: 4,
      })),
      getByIds: vi.fn(),
      describeIndex: vi.fn(),
      deleteByIds: vi.fn(),
    }

    const longText = 'Cabin allowance details. '.repeat(200)
    const chunkContentStore = createStore([
      storedRow({
        chunkId: CHUNK_A,
        vectorId: VECTOR_A,
        contentHash: HASH_A,
        text: longText,
      }),
      storedRow({
        chunkId: CHUNK_B,
        vectorId: VECTOR_B,
        contentHash: HASH_B,
        title: 'Web Check-in',
        category: 'check_in',
        documentId: 'doc-checkin',
        sourceUrl: 'https://www.airindia.com/in/en/manage/check-in.html',
        text: 'Online check-in opens 48 hours before departure.',
      }),
    ])

    const result = await retrievePolicyPassages({
      query: 'cabin baggage allowance',
      embeddingService,
      vectorStoreService,
      chunkContentStore,
      reserveQuota,
      maxContextChars: 800,
      maxChunkChars: 400,
    })

    expect(reserveQuota).toHaveBeenCalledTimes(1)
    expect(embedTexts).toHaveBeenCalledWith(['cabin baggage allowance'])
    expect(vectorStoreService.query).toHaveBeenCalledWith(
      expect.any(Array),
      expect.objectContaining({
        topK: POLICY_RETRIEVAL_TOP_K,
        namespace: CORPUS_VECTORIZE_NAMESPACE,
        returnMetadata: 'all',
      }),
    )
    expect(result.status).toBe('ok')
    expect(result.rerankEnabled).toBe(false)
    expect(result.passages.length).toBeGreaterThanOrEqual(1)
    expect(result.passages[0]?.chunkId).toBe(CHUNK_A)
    expect(result.droppedDuplicates).toBeGreaterThanOrEqual(1)
    expect(result.droppedInvalid).toBeGreaterThanOrEqual(1)
    expect(result.truncatedForBudget).toBe(true)
    expect(result.passages.reduce((sum, p) => sum + p.excerpt.length, 0)).toBeLessThanOrEqual(
      800,
    )

    const payload = formatPolicyToolPayload(result)
    expect(payload.untrustedDataNotice).toMatch(/untrusted/i)
    expect(payload.ok).toBe(true)
  })

  it('optionally over-fetches and reranks without changing default weights', async () => {
    const embeddingService: EmbeddingService = {
      embedTexts: vi.fn(async () => ({
        model: '@cf/baai/bge-m3' as const,
        dimensions: VECTORIZE_DIMENSIONS,
        vectors: [new Array<number>(VECTORIZE_DIMENSIONS).fill(0.01)],
      })),
    }
    const vectorStoreService: VectorStoreService = {
      upsert: vi.fn(),
      query: vi.fn(async () => ({
        matches: [
          matchFor(CHUNK_B, VECTOR_B, HASH_B, 0.95, 'Web Check-in'),
          matchFor(CHUNK_A, VECTOR_A, HASH_A, 0.9, 'Cabin Baggage'),
        ],
        count: 2,
      })),
      getByIds: vi.fn(),
      describeIndex: vi.fn(),
      deleteByIds: vi.fn(),
    }
    const chunkContentStore = createStore([
      storedRow({
        chunkId: CHUNK_B,
        vectorId: VECTOR_B,
        contentHash: HASH_B,
        title: 'Web Check-in',
        category: 'check_in',
        documentId: 'doc-checkin',
        sourceUrl: 'https://www.airindia.com/in/en/manage/check-in.html',
        text: 'Online check-in opens 48 hours before departure for web check-in.',
        embeddingText: 'web check-in cutoff',
      }),
      storedRow({
        chunkId: CHUNK_A,
        vectorId: VECTOR_A,
        contentHash: HASH_A,
        title: 'Cabin Baggage',
        text: 'Cabin baggage allowance is one piece up to 7 kg. Cabin baggage rules apply.',
        embeddingText: 'cabin baggage allowance',
      }),
    ])

    const result = await retrievePolicyPassages({
      query: 'cabin baggage allowance',
      embeddingService,
      vectorStoreService,
      chunkContentStore,
      rerank: true,
    })

    expect(vectorStoreService.query).toHaveBeenCalledWith(
      expect.any(Array),
      expect.objectContaining({ topK: 10 }),
    )
    expect(result.rerankEnabled).toBe(true)
    expect(result.passages[0]?.chunkId).toBe(CHUNK_A)
    expect(result.passages[0]?.rerankScore).toBeTypeOf('number')
  })

  it('returns insufficient_evidence when no valid passages survive integrity checks', async () => {
    const result = await retrievePolicyPassages({
      query: 'unknown policy topic',
      embeddingService: {
        embedTexts: vi.fn(async () => ({
          model: '@cf/baai/bge-m3' as const,
          dimensions: VECTORIZE_DIMENSIONS,
          vectors: [new Array<number>(VECTORIZE_DIMENSIONS).fill(0.01)],
        })),
      },
      vectorStoreService: {
        upsert: vi.fn(),
        query: vi.fn(async () => ({
          matches: [matchFor(CHUNK_A, VECTOR_A, HASH_A, 0.5)],
          count: 1,
        })),
        getByIds: vi.fn(),
        describeIndex: vi.fn(),
        deleteByIds: vi.fn(),
      },
      chunkContentStore: createStore([]),
    })

    expect(result.status).toBe('insufficient_evidence')
    expect(result.passages).toEqual([])
  })

  it('propagates daily quota exhaustion before embedding and maps Vectorize failures', async () => {
    await expect(
      retrievePolicyPassages({
        query: 'baggage',
        embeddingService: { embedTexts: vi.fn() },
        vectorStoreService: {
          upsert: vi.fn(),
          query: vi.fn(),
          getByIds: vi.fn(),
          describeIndex: vi.fn(),
          deleteByIds: vi.fn(),
        },
        chunkContentStore: createStore([]),
        reserveQuota: async () => {
          throw new UsageQuotaError('DAILY_LIMIT_EXCEEDED', 'Daily inference limit reached.')
        },
      }),
    ).rejects.toBeInstanceOf(UsageQuotaError)

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {})

    const { VectorStoreError } = await import('./vectorStoreService')
    const failed = await retrievePolicyPassages({
      query: 'baggage',
      embeddingService: {
        embedTexts: vi.fn(async () => ({
          model: '@cf/baai/bge-m3' as const,
          dimensions: VECTORIZE_DIMENSIONS,
          vectors: [new Array<number>(VECTORIZE_DIMENSIONS).fill(0.01)],
        })),
      },
      vectorStoreService: {
        upsert: vi.fn(),
        query: vi.fn(async () => {
          throw new VectorStoreError(
            'QUERY_FAILED',
            'Vectorize query failed: Vectorize Index bindings do not support local development',
          )
        }),
        getByIds: vi.fn(),
        describeIndex: vi.fn(),
        deleteByIds: vi.fn(),
      },
      chunkContentStore: createStore([]),
      reserveQuota: vi.fn(async () => ({ attemptCount: 1 })),
    })
    expect(failed.status).toBe('service_unavailable')
    expect(failed.errorCode).toBe('QUERY_FAILED')

    // Embed stage succeeded; vector_query stage failed with sanitized upstream message.
    expect(infoSpy).toHaveBeenCalledWith(
      expect.stringContaining('"event":"policy_retrieval_embed_succeeded"'),
    )
    const failureLog = errorSpy.mock.calls
      .map((call) => String(call[0]))
      .find((line) => line.includes('policy_retrieval_failed'))
    expect(failureLog).toBeDefined()
    expect(failureLog).toContain('"stage":"vector_query"')
    expect(failureLog).toContain('sanitizedMessage')
    expect(failureLog).toContain('do not support local development')
    expect(failureLog).not.toContain('Bearer ')

    errorSpy.mockRestore()
    infoSpy.mockRestore()
  })

  it('logs structured D1 hydrate failures without leaking raw client errors', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'info').mockImplementation(() => {})

    const { ChunkContentStoreError } = await import('./chunkContentStore')
    const result = await retrievePolicyPassages({
      query: 'cabin baggage',
      embeddingService: {
        embedTexts: vi.fn(async () => ({
          model: '@cf/baai/bge-m3' as const,
          dimensions: VECTORIZE_DIMENSIONS,
          vectors: [new Array<number>(VECTORIZE_DIMENSIONS).fill(0.01)],
        })),
      },
      vectorStoreService: {
        upsert: vi.fn(),
        query: vi.fn(async () => ({
          matches: [matchFor(CHUNK_A, VECTOR_A, HASH_A, 0.9)],
          count: 1,
        })),
        getByIds: vi.fn(),
        describeIndex: vi.fn(),
        deleteByIds: vi.fn(),
      },
      chunkContentStore: {
        getByChunkId: vi.fn(),
        getByChunkIds: vi.fn(async () => {
          throw new ChunkContentStoreError('READ_FAILED', 'D1 disk io error')
        }),
        upsertChunk: vi.fn(),
        upsertChunks: vi.fn(),
        countChunks: vi.fn(),
        countChunksWithIdPrefix: vi.fn(),
        getIdentitiesByChunkIds: vi.fn(),
        getIdentitiesByVectorIds: vi.fn(),
        inspectRagSchema: vi.fn(),
        getCheckpoint: vi.fn(),
        saveCheckpoint: vi.fn(),
      },
    })

    expect(result.status).toBe('service_unavailable')
    expect(result.errorCode).toBe('READ_FAILED')
    const failureLog = errorSpy.mock.calls
      .map((call) => String(call[0]))
      .find((line) => line.includes('"stage":"d1_hydrate"'))
    expect(failureLog).toContain('D1 disk io error')
    errorSpy.mockRestore()
  })

  it('supports Hindi queries through the same retrieval path', async () => {
    const embedTexts = vi.fn(async (texts: string[]) => {
      expect(texts[0]).toContain('कैबिन')
      return {
        model: '@cf/baai/bge-m3' as const,
        dimensions: VECTORIZE_DIMENSIONS,
        vectors: [new Array<number>(VECTORIZE_DIMENSIONS).fill(0.03)],
      }
    })

    const result = await retrievePolicyPassages({
      query: 'कैबिन बैगेज भत्ता क्या है?',
      embeddingService: { embedTexts },
      vectorStoreService: {
        upsert: vi.fn(),
        query: vi.fn(async () => ({
          matches: [matchFor(CHUNK_A, VECTOR_A, HASH_A, 0.87)],
          count: 1,
        })),
        getByIds: vi.fn(),
        describeIndex: vi.fn(),
        deleteByIds: vi.fn(),
      },
      chunkContentStore: createStore([
        storedRow({ chunkId: CHUNK_A, vectorId: VECTOR_A, contentHash: HASH_A }),
      ]),
    })

    expect(result.status).toBe('ok')
    expect(result.passages).toHaveLength(1)
    expect(POLICY_CONTEXT_MAX_CHARS).toBe(4500)
  })
})
