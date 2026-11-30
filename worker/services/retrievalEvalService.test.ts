import { describe, expect, it, vi } from 'vitest'
import rawRetrievalFixtures from '../../data/rag/retrieval-eval-fixtures.json'
import { CORPUS_VECTORIZE_NAMESPACE, VECTORIZE_DIMENSIONS } from '../schemas/ragIngestSchema'
import type { ChunkContentStore, StoredChunkContent } from './chunkContentStore'
import { toStableVectorId } from './ragIngestService'
import {
  buildOfflineRetrievalPrepareReport,
  evaluateRankedMatches,
  findAnswerBearingPhrases,
  hitAtK,
  meanReciprocalRank,
  parseRetrievalEvalFixtures,
  runRetrievalEvaluation,
  type RetrievalEvalFixtureQuery,
} from './retrievalEvalService'
import type { QueryMatch, VectorStoreService } from './vectorStoreService'

function loadProjectFixtures() {
  return parseRetrievalEvalFixtures(rawRetrievalFixtures)
}

function fixture(overrides: Partial<RetrievalEvalFixtureQuery> = {}): RetrievalEvalFixtureQuery {
  return {
    id: 'cabin-baggage-weight-economy',
    query: 'cabin baggage weight allowance for economy',
    relevantChunkIds: ['cabin-baggage:cabin-baggage:table:5:p0'],
    knownIrrelevantChunkIds: [
      'checked-baggage-allowance:checked-baggage-allowance:table:2:p0',
    ],
    answerBearingPhrases: ['7 kg', 'cabin baggage'],
    reviewNotes: 'Cabin weight is 7 kg; checked table is irrelevant.',
    ...overrides,
  }
}

function match(partial: Partial<QueryMatch> & { id: string; score: number }): QueryMatch {
  return {
    namespace: CORPUS_VECTORIZE_NAMESPACE,
    metadata: {},
    ...partial,
  }
}

describe('retrieval eval metrics', () => {
  it('computes Hit@k and MRR from ranked chunk IDs', () => {
    const relevant = new Set(['a', 'c'])
    const ranked = ['b', 'a', 'c']
    expect(hitAtK(ranked, relevant, 1)).toBe(false)
    expect(hitAtK(ranked, relevant, 3)).toBe(true)
    expect(hitAtK(ranked, relevant, 5)).toBe(true)
    expect(meanReciprocalRank(ranked, relevant)).toEqual({ mrr: 0.5, rank: 2 })
    expect(meanReciprocalRank(['x', 'y'], relevant)).toEqual({ mrr: 0, rank: null })
  })

  it('finds answer-bearing phrases case-insensitively', () => {
    expect(findAnswerBearingPhrases('Cabin Baggage max 7 KG', ['7 kg', 'cabin baggage'])).toEqual([
      '7 kg',
      'cabin baggage',
    ])
    expect(findAnswerBearingPhrases('checked only 15 kg', ['7 kg', 'cabin baggage'])).toEqual([])
  })
})

describe('evaluateRankedMatches regressions', () => {
  it('flags category-matched checked-baggage top hit as a false positive for cabin query', () => {
    const checkedId = 'checked-baggage-allowance:checked-baggage-allowance:table:2:p0'
    const cabinId = 'cabin-baggage:cabin-baggage:table:5:p0'
    const result = evaluateRankedMatches({
      fixture: fixture(),
      latencyMs: 12,
      matches: [
        match({
          id: toStableVectorId(checkedId),
          score: 0.71,
          metadata: { chunk_id: checkedId, category: 'baggage' },
        }),
        match({
          id: toStableVectorId(cabinId),
          score: 0.69,
          metadata: { chunk_id: cabinId, category: 'baggage' },
        }),
      ],
      d1ByChunkId: new Map([
        [
          checkedId,
          {
            text: 'Economy Basic 15 kg/33 lb checked baggage',
            embeddingText: 'checked baggage allowance',
          },
        ],
        [
          cabinId,
          {
            text: 'Economy cabin Maximum weight 7 kg / 15 lb',
            embeddingText: 'cabin baggage',
          },
        ],
      ]),
    })

    expect(result.hitAt1).toBe(false)
    expect(result.hitAt3).toBe(true)
    expect(result.hitAt5).toBe(true)
    expect(result.mrr).toBe(0.5)
    expect(result.falsePositiveAt1).toBe(true)
    expect(result.ranked[0]?.isKnownIrrelevant).toBe(true)
    expect(result.ranked[0]?.category).toBe('baggage')
    expect(result.passed).toBe(false)
  })

  it('accepts faq-category check-in chunk that was a category false negative', () => {
    const chunkId = 'faq-check-in:faq-check-in:faq:3:p0'
    const result = evaluateRankedMatches({
      fixture: fixture({
        id: 'web-check-in-window',
        query: 'when does web check-in open before departure',
        relevantChunkIds: [chunkId],
        knownIrrelevantChunkIds: [],
        answerBearingPhrases: ['48 hours', 'online check-in'],
        reviewNotes: 'FAQ category is still relevant.',
      }),
      latencyMs: 8,
      matches: [
        match({
          id: toStableVectorId(chunkId),
          score: 0.74,
          metadata: { chunk_id: chunkId, category: 'faq' },
        }),
      ],
      d1ByChunkId: new Map([
        [
          chunkId,
          {
            text: 'online check-in opens 48 hours before the scheduled departure',
            embeddingText: 'web check-in window',
          },
        ],
      ]),
    })

    expect(result.hitAt1).toBe(true)
    expect(result.hitAt5).toBe(true)
    expect(result.mrr).toBe(1)
    expect(result.falsePositiveAt1).toBe(false)
    expect(result.falseNegativeAt5).toBe(false)
    expect(result.ranked[0]?.category).toBe('faq')
    expect(result.ranked[0]?.answerBearingHits).toEqual(
      expect.arrayContaining(['48 hours', 'online check-in']),
    )
    expect(result.passed).toBe(true)
  })

  it('accepts payment-category refund paragraph that was a category false negative', () => {
    const chunkId =
      'faq-payment-refund-cancellations:faq-payment-refund-cancellations:paragraph:40:p0'
    const result = evaluateRankedMatches({
      fixture: fixture({
        id: 'refund-after-cancellation',
        query: 'how to request a refund after cancellation',
        relevantChunkIds: [chunkId],
        knownIrrelevantChunkIds: [],
        answerBearingPhrases: ['request a refund', 'manage booking'],
        reviewNotes: 'Payment category document still answers refund steps.',
      }),
      latencyMs: 9,
      matches: [
        match({
          id: toStableVectorId(chunkId),
          score: 0.76,
          metadata: { chunk_id: chunkId, category: 'payment' },
        }),
      ],
      d1ByChunkId: new Map([
        [
          chunkId,
          {
            text: 'You can easily request a refund using manage booking on the website',
            embeddingText: 'refund after cancellation',
          },
        ],
      ]),
    })

    expect(result.hitAt1).toBe(true)
    expect(result.mrr).toBe(1)
    expect(result.ranked[0]?.category).toBe('payment')
    expect(result.falseNegativeAt5).toBe(false)
    expect(result.passed).toBe(true)
  })

  it('marks completely irrelevant top-5 as false negative', () => {
    const result = evaluateRankedMatches({
      fixture: fixture(),
      latencyMs: 5,
      matches: [
        match({
          id: 'v_noise',
          score: 0.4,
          metadata: {
            chunk_id: 'customer-support-portal:customer-support-portal:paragraph:1:p0',
            category: 'customer_support',
          },
        }),
      ],
      d1ByChunkId: new Map([
        [
          'customer-support-portal:customer-support-portal:paragraph:1:p0',
          { text: 'Contact customer support', embeddingText: 'support portal' },
        ],
      ]),
    })

    expect(result.hitAt5).toBe(false)
    expect(result.falseNegativeAt5).toBe(true)
    expect(result.mrr).toBe(0)
    expect(result.passed).toBe(false)
  })
})

describe('project fixtures and offline prepare', () => {
  it('parses content-reuse-safe fixtures with independently reviewed IDs', () => {
    const fixtures = loadProjectFixtures()
    expect(fixtures.phase).toBe('4.3.4')
    expect(fixtures.namespace).toBe(CORPUS_VECTORIZE_NAMESPACE)
    expect(fixtures.topK).toBe(5)
    expect(fixtures.contentReuse.mayPublishSubstantialContent).toBe(false)
    expect(fixtures.queries).toHaveLength(4)

    const cabin = fixtures.queries.find((query) => query.id === 'cabin-baggage-weight-economy')!
    expect(cabin.knownIrrelevantChunkIds).toContain(
      'checked-baggage-allowance:checked-baggage-allowance:table:2:p0',
    )
    expect(cabin.relevantChunkIds).toContain('cabin-baggage:cabin-baggage:table:5:p0')
  })

  it('builds an offline prepare report without remote calls', () => {
    const fixtures = loadProjectFixtures()
    const report = buildOfflineRetrievalPrepareReport(fixtures)
    expect(report.mode).toBe('offline-prepare')
    expect(report.ingestionStatus).toBe('independent')
    expect(report.semanticEvaluationStatus).toBe('prepared')
    expect(report.rerankEnabled).toBe(false)
    expect(report.baselineMetrics).toBeNull()
    expect(report.metrics.queryCount).toBe(4)
  })
})

describe('runRetrievalEvaluation', () => {
  it('aggregates Hit@k / MRR / latency and reports D1 integrity per hit', async () => {
    const fixtures = loadProjectFixtures()
    const cabin = fixtures.queries[0]!
    const relevantId = cabin.relevantChunkIds[0]!

    const store: ChunkContentStore = {
      async getByChunkId(chunkId) {
        if (chunkId !== relevantId) {
          return null
        }
        return {
          chunkId: relevantId,
          vectorId: toStableVectorId(relevantId),
          documentId: 'cabin-baggage',
          title: 'Cabin Baggage',
          category: 'baggage',
          sourceUrl: 'https://www.airindia.com/in/en/example.html',
          language: 'en',
          contentHash: 'a'.repeat(64),
          embeddingText: 'cabin baggage Maximum weight 7 kg',
          text: 'Economy cabin Maximum weight 7 kg / 15 lb',
          headingPath: ['Cabin'],
          contentReuseStatus: 'restricted_local_assessment_only',
          ingestedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        } satisfies StoredChunkContent
      },
      async getByChunkIds() {
        return []
      },
      async upsertChunk() {
        throw new Error('unexpected')
      },
      async upsertChunks() {
        throw new Error('unexpected')
      },
      async countChunks() {
        return 0
      },
      async countChunksWithIdPrefix() {
        return 0
      },
      async getIdentitiesByChunkIds() {
        return []
      },
      async getIdentitiesByVectorIds() {
        return []
      },
      async inspectRagSchema() {
        return {
          chunkTableExists: true,
          checkpointTableExists: true,
          checkpointColumns: [],
          missingCheckpointColumns: [],
          migration0003Ready: true,
        }
      },
      async getCheckpoint() {
        return null
      },
      async saveCheckpoint() {
        throw new Error('unexpected')
      },
    }

    const vectorStoreService: VectorStoreService = {
      upsert: vi.fn(),
      deleteByIds: vi.fn(),
      describeIndex: vi.fn(),
      getByIds: vi.fn(),
      query: vi.fn(async () => ({
        count: 1,
        matches: [
          match({
            id: toStableVectorId(relevantId),
            score: 0.81,
            metadata: { chunk_id: relevantId, category: 'baggage' },
          }),
        ],
      })),
    }

    const report = await runRetrievalEvaluation({
      fixtures: {
        ...fixtures,
        queries: [cabin],
      },
      embeddingService: {
        embedTexts: vi.fn(async () => ({
          model: '@cf/baai/bge-m3' as const,
          dimensions: VECTORIZE_DIMENSIONS,
          vectors: [new Array<number>(VECTORIZE_DIMENSIONS).fill(0.01)],
        })),
      },
      vectorStoreService,
      chunkContentStore: store,
      mode: 'live',
      log: () => undefined,
    })

    expect(report.semanticEvaluationStatus).toBe('passed')
    expect(report.rerankEnabled).toBe(false)
    expect(report.baselineMetrics).toBeNull()
    expect(report.metrics.meanHitAt1).toBe(1)
    expect(report.metrics.meanHitAt5).toBe(1)
    expect(report.metrics.meanMrr).toBe(1)
    expect(report.queries[0]?.ranked[0]?.d1Found).toBe(true)
    expect(report.queries[0]?.ranked[0]?.answerBearingHits.length).toBeGreaterThan(0)
  })

  it('applies Phase 4.3.5 rerank and reports baseline metrics separately', async () => {
    const fixtures = loadProjectFixtures()
    const cabin = fixtures.queries[0]!
    const relevantId = cabin.relevantChunkIds[0]!
    const decoyId = cabin.knownIrrelevantChunkIds[0]!

    const store: ChunkContentStore = {
      async getByChunkId(chunkId) {
        if (chunkId === relevantId) {
          return {
            chunkId: relevantId,
            vectorId: toStableVectorId(relevantId),
            documentId: 'cabin-baggage',
            title: 'Cabin Baggage',
            category: 'baggage',
            sourceUrl: 'https://www.airindia.com/in/en/example.html',
            language: 'en',
            contentHash: 'a'.repeat(64),
            embeddingText: 'Cabin Baggage weight limits Economy',
            text: 'Maximum weight 7 kg / 15 lb cabin baggage for Economy',
            headingPath: ['Cabin'],
            contentReuseStatus: 'restricted_local_assessment_only',
            ingestedAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          } satisfies StoredChunkContent
        }
        if (chunkId === decoyId) {
          return {
            chunkId: decoyId,
            vectorId: toStableVectorId(decoyId),
            documentId: 'checked-baggage-allowance',
            title: 'Checked Baggage',
            category: 'baggage',
            sourceUrl: 'https://www.airindia.com/in/en/example.html',
            language: 'en',
            contentHash: 'b'.repeat(64),
            embeddingText: 'Checked Baggage Allowance Domestic',
            text: 'Cabin Class | Brand | Baggage Economy Basic 15 kg/33 lb',
            headingPath: ['Checked'],
            contentReuseStatus: 'restricted_local_assessment_only',
            ingestedAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          } satisfies StoredChunkContent
        }
        return null
      },
      async getByChunkIds() {
        return []
      },
      async upsertChunk() {
        throw new Error('unexpected')
      },
      async upsertChunks() {
        throw new Error('unexpected')
      },
      async countChunks() {
        return 0
      },
      async countChunksWithIdPrefix() {
        return 0
      },
      async getIdentitiesByChunkIds() {
        return []
      },
      async getIdentitiesByVectorIds() {
        return []
      },
      async inspectRagSchema() {
        return {
          chunkTableExists: true,
          checkpointTableExists: true,
          checkpointColumns: [],
          missingCheckpointColumns: [],
          migration0003Ready: true,
        }
      },
      async getCheckpoint() {
        return null
      },
      async saveCheckpoint() {
        throw new Error('unexpected')
      },
    }

    const vectorStoreService: VectorStoreService = {
      upsert: vi.fn(),
      deleteByIds: vi.fn(),
      describeIndex: vi.fn(),
      getByIds: vi.fn(),
      query: vi.fn(async () => ({
        count: 2,
        matches: [
          match({
            id: toStableVectorId(decoyId),
            score: 0.717,
            metadata: { chunk_id: decoyId, category: 'baggage', title: 'Checked Baggage' },
          }),
          match({
            id: toStableVectorId(relevantId),
            score: 0.691,
            metadata: { chunk_id: relevantId, category: 'baggage', title: 'Cabin Baggage' },
          }),
        ],
      })),
    }

    const report = await runRetrievalEvaluation({
      fixtures: { ...fixtures, queries: [cabin] },
      embeddingService: {
        embedTexts: vi.fn(async () => ({
          model: '@cf/baai/bge-m3' as const,
          dimensions: VECTORIZE_DIMENSIONS,
          vectors: [new Array<number>(VECTORIZE_DIMENSIONS).fill(0.01)],
        })),
      },
      vectorStoreService,
      chunkContentStore: store,
      mode: 'live',
      rerank: true,
      log: () => undefined,
    })

    expect(report.phase).toBe('4.3.5')
    expect(report.rerankEnabled).toBe(true)
    expect(report.baselineMetrics?.meanHitAt1).toBe(0)
    expect(report.metrics.meanHitAt1).toBe(1)
    expect(report.queries[0]?.ranked[0]?.chunkId).toBe(relevantId)
    expect(report.queries[0]?.ranked[0]?.originalRank).toBe(2)
    expect(report.semanticEvaluationStatus).toBe('passed')
  })
})
