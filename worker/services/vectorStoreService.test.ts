import { describe, expect, it, vi } from 'vitest'
import {
  MAX_GET_BY_IDS_BATCH_SIZE,
  VECTORIZE_DIMENSIONS,
} from '../schemas/ragIngestSchema'
import {
  assertConsistentNamespaces,
  chunkGetByIdsBatches,
  createVectorStoreService,
  parseIndexStatus,
  parseRetrievedVectors,
  parseVectorizeQueryResult,
  VectorStoreError,
} from './vectorStoreService'
import { pollUntilVectorsReadable } from './vectorizeIndexing'

const sampleValues = Array.from({ length: VECTORIZE_DIMENSIONS }, (_, index) =>
  index === 0 ? 1 : 0,
)

const sampleMetadata = {
  chunk_id: 'smoke-432:a:p0',
  document_id: 'smoke-432-a',
  title: 'A',
  category: 'faq' as const,
  source_url: 'https://example.com/maharaja-smoke/a',
  content_hash: 'hash',
}

describe('vectorStoreService response parsing', () => {
  it('parses matches including namespace and score', () => {
    const parsed = parseVectorizeQueryResult({
      count: 1,
      matches: [
        {
          id: 'v_abc',
          score: 0.88,
          namespace: 'smoke-4-3-2',
          metadata: { chunk_id: 'smoke-432:a:p0' },
        },
      ],
    })
    expect(parsed.count).toBe(1)
    expect(parsed.matches[0]).toMatchObject({
      id: 'v_abc',
      score: 0.88,
      namespace: 'smoke-4-3-2',
      metadata: { chunk_id: 'smoke-432:a:p0' },
    })
  })

  it('parses wrapped { result: { matches } } payloads', () => {
    const parsed = parseVectorizeQueryResult({
      result: {
        matches: [{ id: 'v_wrapped', score: 0.5, namespace: null }],
      },
    })
    expect(parsed.matches[0]?.id).toBe('v_wrapped')
    expect(parsed.matches[0]?.namespace).toBeNull()
  })

  it('rejects empty-match objects and missing matches arrays', () => {
    expect(() => parseVectorizeQueryResult({ count: 0 })).toThrowError(VectorStoreError)
    expect(() =>
      parseVectorizeQueryResult({ matches: [{ score: 1 }] }),
    ).toThrowError(/missing a non-empty id/)
    expect(() =>
      parseVectorizeQueryResult({ matches: [{ id: 'v_x', score: Number.NaN }] }),
    ).toThrowError(/finite score/)
  })

  it('parses getByIds and describe payloads', () => {
    expect(
      parseRetrievedVectors([
        { id: 'v_1', namespace: 'smoke-4-3-2', values: [1, 2], metadata: { a: 'b' } },
      ]),
    ).toEqual([
      {
        id: 'v_1',
        namespace: 'smoke-4-3-2',
        values: [1, 2],
        metadata: { a: 'b' },
      },
    ])

    expect(
      parseIndexStatus({
        dimensions: 1024,
        vectorCount: 5,
        processedUpToMutation: 'mut-1',
        processedUpToDatetime: '2026-01-01T00:00:00.000Z',
      }),
    ).toMatchObject({
      dimensions: 1024,
      vectorCount: 5,
      processedUpToMutation: 'mut-1',
    })

    expect(
      parseIndexStatus({
        vectorsCount: 9,
        config: { dimensions: 1024, metric: 'cosine' },
      }),
    ).toMatchObject({
      dimensions: 1024,
      vectorCount: 9,
    })
  })

  it('enforces namespace consistency across a batch', () => {
    expect(() =>
      assertConsistentNamespaces(
        [{ namespace: 'smoke-4-3-2' }, { namespace: 'other' }],
        'smoke-4-3-2',
      ),
    ).toThrowError(/mixes namespaces/)
    expect(() =>
      assertConsistentNamespaces([{ namespace: 'other' }], 'smoke-4-3-2'),
    ).toThrowError(/Expected namespace/)
    expect(
      assertConsistentNamespaces(
        [{ namespace: 'smoke-4-3-2' }, { namespace: 'smoke-4-3-2' }],
        'smoke-4-3-2',
      ),
    ).toBe('smoke-4-3-2')
  })

  it('chunks getByIds payloads to the Vectorize max of 20', () => {
    expect(chunkGetByIdsBatches([])).toEqual([])
    expect(chunkGetByIdsBatches(['a'])).toEqual([['a']])
    expect(chunkGetByIdsBatches(Array.from({ length: 20 }, (_, i) => `id-${i}`))).toHaveLength(1)
    expect(chunkGetByIdsBatches(Array.from({ length: 21 }, (_, i) => `id-${i}`))).toEqual([
      Array.from({ length: 20 }, (_, i) => `id-${i}`),
      ['id-20'],
    ])
    expect(chunkGetByIdsBatches(Array.from({ length: 100 }, (_, i) => `id-${i}`))).toHaveLength(5)
    expect(chunkGetByIdsBatches(Array.from({ length: 356 }, (_, i) => `id-${i}`))).toHaveLength(18)
    expect(MAX_GET_BY_IDS_BATCH_SIZE).toBe(20)
    expect(() => chunkGetByIdsBatches(['a'], 21)).toThrowError(/1\.\.20/)
  })

  it('getByIds batches sequentially and merges partial results', async () => {
    const seenBatchSizes: number[] = []
    const getByIds = vi.fn(async (ids: string[]) => {
      expect(ids.length).toBeLessThanOrEqual(MAX_GET_BY_IDS_BATCH_SIZE)
      seenBatchSizes.push(ids.length)
      // Partial: omit the last id of each batch to exercise missing-ID detection upstream.
      return ids.slice(0, -1).map((id) => ({ id, namespace: 'air-india-policies-v1' }))
    })
    const index = {
      upsert: vi.fn(),
      query: vi.fn(),
      getByIds,
      describe: vi.fn(),
      deleteByIds: vi.fn(),
      insert: vi.fn(),
    } as unknown as VectorizeIndex
    const service = createVectorStoreService(index)

    await expect(service.getByIds([])).resolves.toEqual([])

    const one = await service.getByIds(['v_1'])
    expect(one).toEqual([]) // single-id batch omits last (=only) id in this mock
    expect(seenBatchSizes).toEqual([1])

    seenBatchSizes.length = 0
    const twenty = await service.getByIds(Array.from({ length: 20 }, (_, i) => `v_${i}`))
    expect(seenBatchSizes).toEqual([20])
    expect(twenty).toHaveLength(19)

    seenBatchSizes.length = 0
    const twentyOne = await service.getByIds(Array.from({ length: 21 }, (_, i) => `v_${i}`))
    expect(seenBatchSizes).toEqual([20, 1])
    expect(twentyOne).toHaveLength(19) // 19 from first batch + 0 from second (omitted)

    seenBatchSizes.length = 0
    await service.getByIds(Array.from({ length: 100 }, (_, i) => `v_${i}`))
    expect(seenBatchSizes).toEqual([20, 20, 20, 20, 20])

    seenBatchSizes.length = 0
    await service.getByIds(Array.from({ length: 356 }, (_, i) => `v_${i}`))
    expect(seenBatchSizes).toEqual([
      20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 16,
    ])
    // 0-id call hits no binding; then 1 + 1 + 2 + 5 + 18 binding calls.
    expect(getByIds.mock.calls.length).toBe(1 + 1 + 2 + 5 + 18)
  })

  it('propagates getByIds API failures without swallowing them', async () => {
    const index = {
      upsert: vi.fn(),
      query: vi.fn(),
      getByIds: vi.fn(async () => {
        throw new Error('VECTOR_GET_ERROR (code = 40007): too many ids')
      }),
      describe: vi.fn(),
      deleteByIds: vi.fn(),
      insert: vi.fn(),
    } as unknown as VectorizeIndex
    const service = createVectorStoreService(index)
    await expect(service.getByIds(['v_1'])).rejects.toMatchObject({
      code: 'GET_FAILED',
      message: expect.stringContaining('VECTOR_GET_ERROR'),
    })
  })

  it('polls only missing IDs on subsequent getByIds attempts', async () => {
    const rechecked: string[][] = []
    let attempt = 0
    const vectorStoreService = {
      upsert: vi.fn(),
      query: vi.fn(),
      deleteByIds: vi.fn(),
      describeIndex: vi.fn(async () => ({
        dimensions: 1024,
        vectorCount: 0,
        processedUpToMutation: 'mut',
        processedUpToDatetime: null,
        raw: {},
      })),
      getByIds: vi.fn(async (ids: string[]) => {
        attempt += 1
        rechecked.push([...ids])
        if (attempt === 1) {
          // First wave: only even ids appear.
          return ids
            .filter((id) => Number.parseInt(id.slice(2), 10) % 2 === 0)
            .map((id) => ({ id, namespace: 'air-india-policies-v1' }))
        }
        return ids.map((id) => ({ id, namespace: 'air-india-policies-v1' }))
      }),
    }

    const ids = Array.from({ length: 21 }, (_, i) => `v_${i}`)
    const result = await pollUntilVectorsReadable({
      vectorStoreService,
      vectorIds: ids,
      expectedNamespace: 'air-india-policies-v1',
      pollIntervalMs: 1,
      pollTimeoutMs: 100,
      sleepFn: async () => undefined,
    })

    expect(result.retrieved).toHaveLength(21)
    expect(rechecked[0]).toEqual(ids)
    // Second attempt only asks for previously missing (odd) ids.
    expect(rechecked[1]).toEqual(ids.filter((_, i) => i % 2 === 1))
  })

  it('passes namespace identically on upsert payload and query options', async () => {
    const upsert = vi.fn(async (vectors: unknown[]) => {
      expect(vectors).toEqual([
        expect.objectContaining({ id: 'v_1', namespace: 'smoke-4-3-2' }),
      ])
      return { mutationId: 'mut-ns' }
    })
    const query = vi.fn(async (_values: number[], options: unknown) => {
      expect(options).toEqual({
        topK: 5,
        namespace: 'smoke-4-3-2',
        returnMetadata: 'all',
      })
      return {
        count: 0,
        matches: [],
      }
    })
    const index = {
      upsert,
      query,
      getByIds: vi.fn(),
      describe: vi.fn(),
      deleteByIds: vi.fn(),
      insert: vi.fn(),
    } as unknown as VectorizeIndex

    const service = createVectorStoreService(index)
    await service.upsert([
      {
        id: 'v_1',
        values: sampleValues,
        metadata: sampleMetadata,
        namespace: 'smoke-4-3-2',
      },
    ])
    await service.query(sampleValues, {
      topK: 5,
      namespace: 'smoke-4-3-2',
      returnMetadata: 'all',
    })
    expect(upsert).toHaveBeenCalledOnce()
    expect(query).toHaveBeenCalledOnce()
  })

  it('logs sanitized Cloudflare query errors server-side and throws QUERY_FAILED', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const index = {
      upsert: vi.fn(),
      query: vi.fn(async () => {
        throw new Error(
          'Vectorize Index bindings do not support local development. Bearer super-secret-token-value',
        )
      }),
      getByIds: vi.fn(),
      describe: vi.fn(),
      deleteByIds: vi.fn(),
      insert: vi.fn(),
    } as unknown as VectorizeIndex

    const service = createVectorStoreService(index)
    await expect(
      service.query(sampleValues, {
        topK: 5,
        namespace: 'air-india-policies-v1',
        returnMetadata: 'all',
      }),
    ).rejects.toMatchObject({ code: 'QUERY_FAILED' })

    const logLine = String(errorSpy.mock.calls[0]?.[0] ?? '')
    expect(logLine).toContain('"event":"vectorize_query_failed"')
    expect(logLine).toContain('air-india-policies-v1')
    expect(logLine).toContain('do not support local development')
    expect(logLine).toContain('[REDACTED]')
    expect(logLine).not.toContain('super-secret-token-value')
    errorSpy.mockRestore()
  })
})
