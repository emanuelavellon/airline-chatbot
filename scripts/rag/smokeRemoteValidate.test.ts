import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import {
  SMOKE_CHUNK_ID_PREFIX,
  SMOKE_VECTORIZE_NAMESPACE,
  VECTORIZE_DIMENSIONS,
  VECTOR_ID_MAX_BYTES,
} from '../../worker/schemas/ragIngestSchema'
import type { ChunkContentStore } from '../../worker/services/chunkContentStore'
import {
  synthesizeDeterministicEmbedding,
  toStableVectorId,
} from '../../worker/services/ragIngestService'
import {
  assertAllVectorIdsWithinLimit,
  assertSmokeChunkIsolation,
  pollUntilVectorsReadable,
  runSmokeValidation,
  type SmokeChunkFile,
} from '../../worker/services/smokeRemoteValidate'
import { createVectorStoreService } from '../../worker/services/vectorStoreService'

const smokeFile = JSON.parse(
  readFileSync(
    path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      '../../data/rag/smoke-synthetic-chunks.json',
    ),
    'utf8',
  ),
) as SmokeChunkFile

function createD1Store(expectedTop: string): ChunkContentStore {
  return {
    getByChunkId: vi.fn(async (chunkId: string) => ({
      chunkId,
      vectorId: expectedTop,
      documentId: 'smoke-432-synthetic-checkin',
      title: 'Synthetic Web Check-in Fixture',
      category: 'check_in',
      sourceUrl: 'https://example.com/maharaja-smoke/web-checkin',
      language: 'en',
      contentHash: 'hash',
      embeddingText: 'text',
      text: 'text',
      headingPath: ['Synthetic Web Check-in Fixture'],
      contentReuseStatus: 'restricted_local_assessment_only',
      ingestedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    })),
    getByChunkIds: vi.fn(),
    upsertChunk: vi.fn(),
    getCheckpoint: vi.fn(),
    saveCheckpoint: vi.fn(),
  } as unknown as ChunkContentStore
}

describe('Phase 4.3.2 smoke preparation (offline)', () => {
  it('keeps every generated vector id within 64 UTF-8 bytes including v_ prefix', () => {
    const { vectorIds, maxBytes } = assertAllVectorIdsWithinLimit(
      smokeFile.chunks.map((chunk) => chunk.id),
    )
    expect(vectorIds).toHaveLength(5)
    expect(maxBytes).toBeLessThanOrEqual(VECTOR_ID_MAX_BYTES)
    expect(maxBytes).toBe(42)
    for (const vectorId of vectorIds) {
      expect(vectorId.startsWith('v_')).toBe(true)
    }
  })

  it('isolates synthetic smoke fixtures from official Air India corpus text', () => {
    expect(smokeFile.namespace).toBe(SMOKE_VECTORIZE_NAMESPACE)
    assertSmokeChunkIsolation(smokeFile.chunks)
    for (const chunk of smokeFile.chunks) {
      expect(chunk.id.startsWith(SMOKE_CHUNK_ID_PREFIX)).toBe(true)
      expect(chunk.sourceUrl).toContain('example.com/maharaja-smoke')
    }
  })

  it('confines deleteByIds to an allowlist', async () => {
    const index = {
      deleteByIds: vi.fn(async (ids: string[]) => ({ ids, count: ids.length })),
      upsert: vi.fn(),
      query: vi.fn(),
      describe: vi.fn(),
      insert: vi.fn(),
      getByIds: vi.fn(),
    } as unknown as VectorizeIndex
    const service = createVectorStoreService(index)
    const allowed = new Set([toStableVectorId(smokeFile.chunks[0]!.id)])
    await expect(
      service.deleteByIds([toStableVectorId('not-allowed-chunk')], allowed),
    ).rejects.toMatchObject({ code: 'DELETE_NOT_ALLOWED' })
    await expect(
      service.deleteByIds([toStableVectorId(smokeFile.chunks[0]!.id)], allowed),
    ).resolves.toMatchObject({ count: 1 })
  })

  it('offline-prepare validates fixtures without calling remote AI/Vectorize', async () => {
    const report = await runSmokeValidation({
      chunks: smokeFile.chunks,
      mode: 'offline-prepare',
      embeddingService: {
        embedTexts: vi.fn(async () => {
          throw new Error('should not embed offline')
        }),
      },
      vectorStoreService: {
        upsert: vi.fn(async () => {
          throw new Error('should not upsert offline')
        }),
        query: vi.fn(async () => {
          throw new Error('should not query offline')
        }),
        getByIds: vi.fn(async () => {
          throw new Error('should not getByIds offline')
        }),
        describeIndex: vi.fn(async () => {
          throw new Error('should not describe offline')
        }),
        deleteByIds: vi.fn(async () => {
          throw new Error('should not delete offline')
        }),
      },
      chunkContentStore: {
        getByChunkId: vi.fn(),
        getByChunkIds: vi.fn(),
        upsertChunk: vi.fn(),
        getCheckpoint: vi.fn(),
        saveCheckpoint: vi.fn(),
      } as unknown as ChunkContentStore,
      cleanup: false,
    })

    expect(report.mode).toBe('offline-prepare')
    expect(report.vectorIds).toHaveLength(5)
    expect(report.embedding.dimensions).toBe(VECTORIZE_DIMENSIONS)
  })

  it('times out when getByIds never returns all smoke vectors', async () => {
    const vectorIds = smokeFile.chunks.map((chunk) => toStableVectorId(chunk.id))
    let now = 0
    await expect(
      pollUntilVectorsReadable({
        vectorIds,
        expectedNamespace: SMOKE_VECTORIZE_NAMESPACE,
        mutationId: 'mut-timeout',
        pollIntervalMs: 10,
        pollTimeoutMs: 25,
        now: () => now,
        sleepFn: async () => {
          now += 10
        },
        vectorStoreService: {
          upsert: vi.fn(),
          query: vi.fn(),
          deleteByIds: vi.fn(),
          describeIndex: vi.fn(async () => ({
            dimensions: 1024,
            vectorCount: 0,
            processedUpToMutation: null,
            processedUpToDatetime: null,
            raw: {},
          })),
          getByIds: vi.fn(async () => []),
        },
      }),
    ).rejects.toThrow(/Timed out after 25ms/)
  })

  it('fails live validation when semantic matches stay empty', async () => {
    const vectorIds = smokeFile.chunks.map((chunk) => toStableVectorId(chunk.id))
    let now = 0
    const embedTexts = vi.fn(async (texts: string[]) => ({
      model: '@cf/baai/bge-m3' as const,
      dimensions: VECTORIZE_DIMENSIONS,
      vectors: texts.map((text, index) => synthesizeDeterministicEmbedding(text, index)),
    }))
    const query = vi.fn(async () => {
      // Self-match succeeds once; semantic retries reuse the same query embedding and stay empty.
      if (query.mock.calls.length === 1) {
        return {
          count: 1,
          matches: [
            {
              id: vectorIds[0]!,
              score: 0.99,
              namespace: SMOKE_VECTORIZE_NAMESPACE,
              metadata: { chunk_id: smokeFile.chunks[0]!.id },
            },
          ],
        }
      }
      return { count: 0, matches: [] }
    })

    await expect(
      runSmokeValidation({
        chunks: smokeFile.chunks,
        mode: 'live',
        pollIntervalMs: 5,
        pollTimeoutMs: 20,
        now: () => now,
        sleepFn: async () => {
          now += 5
        },
        log: () => undefined,
        embeddingService: { embedTexts },
        vectorStoreService: {
          upsert: vi.fn(async (vectors: Array<{ namespace?: string }>) => {
            expect(
              vectors.every((vector) => vector.namespace === SMOKE_VECTORIZE_NAMESPACE),
            ).toBe(true)
            return { count: 5, mutationId: 'mut-empty' }
          }),
          getByIds: vi.fn(async () =>
            vectorIds.map((id) => ({ id, namespace: SMOKE_VECTORIZE_NAMESPACE })),
          ),
          describeIndex: vi.fn(async () => ({
            dimensions: 1024,
            vectorCount: 5,
            processedUpToMutation: 'mut-empty',
            processedUpToDatetime: null,
            raw: {},
          })),
          query,
          deleteByIds: vi.fn(),
        },
        chunkContentStore: createD1Store(vectorIds[0]!),
        cleanup: false,
      }),
    ).rejects.toMatchObject({
      name: 'SmokeValidationError',
      message: expect.stringMatching(/Semantic query returned 0 matches/),
    })

    // One batch embed for chunks + one for the semantic query text; retries reuse that vector.
    expect(embedTexts).toHaveBeenCalledTimes(2)
    expect(query.mock.calls.length).toBeGreaterThan(1)
  })

  it('live path (mocked) polls, self-matches, retrieves, validates D1, and cleans allowlisted ids', async () => {
    const vectorIds = smokeFile.chunks.map((chunk) => toStableVectorId(chunk.id))
    const expectedTop = toStableVectorId('smoke-432:synthetic-web-checkin-window:p0')
    let getByIdsCalls = 0

    const upsert = vi.fn(async (vectors: { namespace?: string; id: string; values: number[] }[]) => {
      expect(vectors).toHaveLength(5)
      expect(vectors.every((vector) => vector.namespace === SMOKE_VECTORIZE_NAMESPACE)).toBe(true)
      return { count: 5, mutationId: 'mut-smoke-test' }
    })

    const query = vi.fn(async (values: number[], queryOptions?: { namespace?: string; topK?: number }) => {
      expect(queryOptions?.namespace).toBe(SMOKE_VECTORIZE_NAMESPACE)
      expect(queryOptions?.topK).toBe(5)
      // First query is self-match using the first upserted embedding.
      if (query.mock.calls.length === 1) {
        return {
          count: 1,
          matches: [
            {
              id: vectorIds[0]!,
              score: 0.99,
              namespace: SMOKE_VECTORIZE_NAMESPACE,
              metadata: { chunk_id: smokeFile.chunks[0]!.id },
            },
          ],
        }
      }
      expect(values).toHaveLength(VECTORIZE_DIMENSIONS)
      return {
        count: 1,
        matches: [
          {
            id: expectedTop,
            score: 0.91,
            namespace: SMOKE_VECTORIZE_NAMESPACE,
            metadata: { chunk_id: 'smoke-432:synthetic-web-checkin-window:p0' },
          },
        ],
      }
    })

    const deleteByIds = vi.fn(async (ids: string[], allowed?: ReadonlySet<string>) => {
      for (const id of ids) {
        expect(allowed?.has(id)).toBe(true)
      }
      return { count: ids.length, mutationId: 'mut-delete' }
    })

    const report = await runSmokeValidation({
      chunks: smokeFile.chunks,
      mode: 'live',
      pollIntervalMs: 1,
      pollTimeoutMs: 50,
      cleanup: true,
      log: () => undefined,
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
        query,
        describeIndex: vi.fn(async () => ({
          dimensions: 1024,
          vectorCount: 5,
          processedUpToMutation: 'mut-smoke-test',
          processedUpToDatetime: '2026-01-01T00:00:00.000Z',
          raw: {},
        })),
        getByIds: vi.fn(async () => {
          getByIdsCalls += 1
          // After delete verification, report absent.
          if (getByIdsCalls > 1) {
            return []
          }
          return vectorIds.map((id) => ({ id, namespace: SMOKE_VECTORIZE_NAMESPACE }))
        }),
        deleteByIds,
      },
      chunkContentStore: createD1Store(expectedTop),
    })

    expect(report.upsert?.count).toBe(5)
    expect(report.indexing?.retrievedById).toEqual(vectorIds)
    expect(report.selfMatch?.passed).toBe(true)
    expect(report.retrieval?.passed).toBe(true)
    expect(report.retrieval?.topMatchVectorId).toBe(expectedTop)
    expect(report.retrieval?.d1ChunkFound).toBe(true)
    expect(report.retrieval?.matches[0]).toMatchObject({
      id: expectedTop,
      namespace: SMOKE_VECTORIZE_NAMESPACE,
      score: 0.91,
    })
    expect(report.cleanup).toMatchObject({
      deleted: 5,
      verifiedAbsent: true,
    })
    expect(deleteByIds).toHaveBeenCalledWith(vectorIds, expect.any(Set))
  })
})
