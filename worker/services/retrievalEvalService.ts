/**
 * Phase 4.3.4 / 4.3.5 — Retrieval evaluation against independently reviewed fixtures.
 * Relevance is based on reviewed chunk IDs + answer-bearing phrases, not category tags.
 * Phase 4.3.5 optionally applies lightweight deterministic reranking before metrics.
 */

import { z } from 'zod'
import { toStableVectorId } from './ragIngestService'
import type { ChunkContentStore } from './chunkContentStore'
import type { EmbeddingService } from './embeddingService'
import {
  RERANK_RETRIEVE_TOP_K,
  RERANK_WEIGHTS,
  queryMatchToRerankCandidate,
  rerankRetrievalResults,
  rerankedHitsToQueryMatches,
  type RerankedHit,
} from './retrievalRerankService'
import type { QueryMatch, VectorStoreService } from './vectorStoreService'

const fixtureQuerySchema = z.strictObject({
  id: z.string().trim().min(1),
  query: z.string().trim().min(1),
  relevantChunkIds: z.array(z.string().trim().min(1)).min(1),
  knownIrrelevantChunkIds: z.array(z.string().trim().min(1)).default([]),
  answerBearingPhrases: z.array(z.string().trim().min(1)).min(1),
  reviewNotes: z.string().trim().min(1),
})

export const retrievalEvalFixturesSchema = z.strictObject({
  version: z.string().trim().min(1),
  phase: z.literal('4.3.4'),
  disclaimer: z.string().trim().min(1),
  contentReuse: z.strictObject({
    status: z.string().trim().min(1),
    mayPublishSubstantialContent: z.literal(false),
    localAssessmentStorageAllowed: z.boolean(),
    note: z.string().trim().min(1),
  }),
  namespace: z.string().trim().min(1),
  topK: z.number().int().positive(),
  queries: z.array(fixtureQuerySchema).min(1),
})

export type RetrievalEvalFixtures = z.infer<typeof retrievalEvalFixturesSchema>
export type RetrievalEvalFixtureQuery = z.infer<typeof fixtureQuerySchema>

export type RankedRetrievalHit = {
  rank: number
  vectorId: string
  chunkId: string | null
  score: number
  category: string | null
  namespace: string | null
  isRelevant: boolean
  isKnownIrrelevant: boolean
  d1Found: boolean
  answerBearingHits: string[]
  /** Present when Phase 4.3.5 reranking is enabled. */
  vectorScore?: number
  originalRank?: number
  rerankScore?: number
  matchedPhrases?: string[]
  rerankComponents?: RerankedHit['components']
}

export type QueryEvalResult = {
  id: string
  query: string
  latencyMs: number
  hitAt1: boolean
  hitAt3: boolean
  hitAt5: boolean
  mrr: number
  topRelevantRank: number | null
  ranked: RankedRetrievalHit[]
  falsePositiveAt1: boolean
  falseNegativeAt5: boolean
  passed: boolean
  reviewNotes: string
}

export type RetrievalEvalMetrics = {
  queryCount: number
  meanHitAt1: number
  meanHitAt3: number
  meanHitAt5: number
  meanMrr: number
  meanLatencyMs: number
}

export type RetrievalEvalReport = {
  phase: '4.3.4' | '4.3.5'
  generatedAt: string
  namespace: string
  mode: 'offline-prepare' | 'live'
  ingestionStatus: 'independent'
  semanticEvaluationStatus: 'passed' | 'failed' | 'prepared'
  rerankEnabled: boolean
  metrics: RetrievalEvalMetrics
  /** Vector-only metrics before rerank (Phase 4.3.5 comparison). */
  baselineMetrics: RetrievalEvalMetrics | null
  queries: QueryEvalResult[]
  warnings: string[]
}

export function parseRetrievalEvalFixtures(raw: unknown): RetrievalEvalFixtures {
  const parsed = retrievalEvalFixturesSchema.safeParse(raw)
  if (!parsed.success) {
    throw new Error(
      `Invalid retrieval eval fixtures: ${parsed.error.issues
        .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
        .join('; ')}`,
    )
  }
  if (parsed.data.contentReuse.mayPublishSubstantialContent !== false) {
    throw new Error('Retrieval fixtures must keep mayPublishSubstantialContent=false.')
  }
  return parsed.data
}

export function hitAtK(
  rankedChunkIds: string[],
  relevantChunkIds: ReadonlySet<string>,
  k: number,
): boolean {
  return rankedChunkIds.slice(0, k).some((id) => relevantChunkIds.has(id))
}

export function meanReciprocalRank(
  rankedChunkIds: string[],
  relevantChunkIds: ReadonlySet<string>,
): { mrr: number; rank: number | null } {
  for (let index = 0; index < rankedChunkIds.length; index += 1) {
    if (relevantChunkIds.has(rankedChunkIds[index]!)) {
      const rank = index + 1
      return { mrr: 1 / rank, rank }
    }
  }
  return { mrr: 0, rank: null }
}

export function extractChunkId(match: QueryMatch): string | null {
  if (match.metadata && typeof match.metadata.chunk_id === 'string') {
    return match.metadata.chunk_id
  }
  return null
}

export function extractCategory(match: QueryMatch): string | null {
  if (match.metadata && typeof match.metadata.category === 'string') {
    return match.metadata.category
  }
  return null
}

export function findAnswerBearingPhrases(
  text: string | null | undefined,
  phrases: readonly string[],
): string[] {
  if (!text) {
    return []
  }
  const haystack = text.toLowerCase()
  return phrases.filter((phrase) => haystack.includes(phrase.toLowerCase()))
}

/**
 * Score one query's ranked matches against independently reviewed relevance labels.
 */
export function evaluateRankedMatches(options: {
  fixture: RetrievalEvalFixtureQuery
  matches: QueryMatch[]
  latencyMs: number
  d1ByChunkId: Map<
    string,
    { text: string; embeddingText: string; title?: string; documentId?: string } | null
  >
  rerankedHits?: RerankedHit[]
}): QueryEvalResult {
  const relevant = new Set(options.fixture.relevantChunkIds)
  const knownIrrelevant = new Set(options.fixture.knownIrrelevantChunkIds)
  const rankedChunkIds: string[] = []
  const ranked: RankedRetrievalHit[] = []
  const rerankByVectorId = new Map(
    (options.rerankedHits ?? []).map((hit) => [hit.vectorId, hit]),
  )

  for (let index = 0; index < options.matches.length; index += 1) {
    const match = options.matches[index]!
    const chunkId = extractChunkId(match)
    if (chunkId) {
      rankedChunkIds.push(chunkId)
    }
    const d1 = chunkId ? options.d1ByChunkId.get(chunkId) : null
    const combined = d1 ? `${d1.text}\n${d1.embeddingText}` : null
    const reranked = rerankByVectorId.get(match.id)
    ranked.push({
      rank: index + 1,
      vectorId: match.id,
      chunkId,
      score: match.score,
      category: extractCategory(match),
      namespace: match.namespace ?? null,
      isRelevant: chunkId ? relevant.has(chunkId) : false,
      isKnownIrrelevant: chunkId ? knownIrrelevant.has(chunkId) : false,
      d1Found: Boolean(d1),
      answerBearingHits: findAnswerBearingPhrases(
        combined,
        options.fixture.answerBearingPhrases,
      ),
      vectorScore: reranked?.vectorScore,
      originalRank: reranked?.originalRank,
      rerankScore: reranked?.rerankScore,
      matchedPhrases: reranked?.matchedPhrases,
      rerankComponents: reranked?.components,
    })
  }

  const { mrr, rank } = meanReciprocalRank(rankedChunkIds, relevant)
  const hitAt1 = hitAtK(rankedChunkIds, relevant, 1)
  const hitAt3 = hitAtK(rankedChunkIds, relevant, 3)
  const hitAt5 = hitAtK(rankedChunkIds, relevant, 5)
  const top = ranked[0]
  const falsePositiveAt1 = Boolean(
    top?.chunkId &&
      (knownIrrelevant.has(top.chunkId) ||
        (!relevant.has(top.chunkId) && top.answerBearingHits.length === 0)),
  )
  const falseNegativeAt5 = !hitAt5
  // Pass requires a relevant hit in top-5 and no known-irrelevant Hit@1 false positive.
  const passed = hitAt5 && !(top?.isKnownIrrelevant ?? false)

  return {
    id: options.fixture.id,
    query: options.fixture.query,
    latencyMs: options.latencyMs,
    hitAt1,
    hitAt3,
    hitAt5,
    mrr,
    topRelevantRank: rank,
    ranked,
    falsePositiveAt1,
    falseNegativeAt5,
    passed,
    reviewNotes: options.fixture.reviewNotes,
  }
}

function aggregateMetrics(queryResults: QueryEvalResult[]): RetrievalEvalMetrics {
  const mean = (values: number[]) =>
    values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length
  return {
    queryCount: queryResults.length,
    meanHitAt1: mean(queryResults.map((result) => (result.hitAt1 ? 1 : 0))),
    meanHitAt3: mean(queryResults.map((result) => (result.hitAt3 ? 1 : 0))),
    meanHitAt5: mean(queryResults.map((result) => (result.hitAt5 ? 1 : 0))),
    meanMrr: mean(queryResults.map((result) => result.mrr)),
    meanLatencyMs: mean(queryResults.map((result) => result.latencyMs)),
  }
}

export async function runRetrievalEvaluation(options: {
  fixtures: RetrievalEvalFixtures
  embeddingService: EmbeddingService
  vectorStoreService: VectorStoreService
  chunkContentStore: ChunkContentStore
  mode: 'live'
  /** Phase 4.3.5 lightweight lexical+vector rerank (default false). */
  rerank?: boolean
  retrieveTopK?: number
  now?: () => Date
  log?: (message: string, payload?: unknown) => void
}): Promise<RetrievalEvalReport> {
  const now = options.now ?? (() => new Date())
  const log = options.log ?? (() => undefined)
  const rerankEnabled = options.rerank === true
  const retrieveTopK = rerankEnabled
    ? Math.max(options.retrieveTopK ?? RERANK_RETRIEVE_TOP_K, options.fixtures.topK)
    : options.fixtures.topK
  const warnings = [
    'Phase 4.3.4 relevance uses independently reviewed chunk IDs, not category tags alone.',
    'Ingestion completion is independent from semantic evaluation status.',
    'Fixtures avoid republishing substantial official website text.',
  ]
  if (rerankEnabled) {
    warnings.push(
      `Phase 4.3.5 rerank enabled: retrieveTopK=${retrieveTopK}, keepTopK=${options.fixtures.topK}, weights=${JSON.stringify(RERANK_WEIGHTS)}.`,
    )
  }
  const queryResults: QueryEvalResult[] = []
  const baselineResults: QueryEvalResult[] = []

  for (const fixture of options.fixtures.queries) {
    const started = Date.now()
    const embedded = await options.embeddingService.embedTexts([fixture.query])
    const matches = await options.vectorStoreService.query(embedded.vectors[0]!, {
      topK: retrieveTopK,
      namespace: options.fixtures.namespace,
      returnMetadata: 'all',
    })
    const latencyMs = Date.now() - started

    const d1ByChunkId = new Map<
      string,
      { text: string; embeddingText: string; title?: string; documentId?: string } | null
    >()
    for (const match of matches.matches) {
      const chunkId = extractChunkId(match)
      if (!chunkId || d1ByChunkId.has(chunkId)) {
        continue
      }
      const row = await options.chunkContentStore.getByChunkId(chunkId)
      d1ByChunkId.set(
        chunkId,
        row
          ? {
              text: row.text,
              embeddingText: row.embeddingText,
              title: row.title,
              documentId: row.documentId,
            }
          : null,
      )
    }

    const baselineMatches = matches.matches.slice(0, options.fixtures.topK)
    const baselineEvaluated = evaluateRankedMatches({
      fixture,
      matches: baselineMatches,
      latencyMs,
      d1ByChunkId,
    })
    baselineResults.push(baselineEvaluated)

    let evaluated = baselineEvaluated
    if (rerankEnabled) {
      const candidates = matches.matches.map((match) => {
        const chunkId = extractChunkId(match)
        const content = chunkId ? d1ByChunkId.get(chunkId) : null
        return queryMatchToRerankCandidate(match, content ?? null)
      })
      const rerankedHits = rerankRetrievalResults(fixture.query, candidates, {
        keepTopK: options.fixtures.topK,
      })
      evaluated = evaluateRankedMatches({
        fixture,
        matches: rerankedHitsToQueryMatches(rerankedHits),
        latencyMs,
        d1ByChunkId,
        rerankedHits,
      })
    }

    queryResults.push(evaluated)
    log('retrieval.eval.query', {
      id: evaluated.id,
      rerankEnabled,
      hitAt1: evaluated.hitAt1,
      hitAt5: evaluated.hitAt5,
      mrr: evaluated.mrr,
      latencyMs: evaluated.latencyMs,
      topChunkId: evaluated.ranked[0]?.chunkId ?? null,
      baselineTopChunkId: baselineEvaluated.ranked[0]?.chunkId ?? null,
    })
  }

  const semanticEvaluationStatus = queryResults.every((result) => result.passed)
    ? 'passed'
    : 'failed'

  return {
    phase: rerankEnabled ? '4.3.5' : '4.3.4',
    generatedAt: now().toISOString(),
    namespace: options.fixtures.namespace,
    mode: 'live',
    ingestionStatus: 'independent',
    semanticEvaluationStatus,
    rerankEnabled,
    metrics: aggregateMetrics(queryResults),
    baselineMetrics: rerankEnabled ? aggregateMetrics(baselineResults) : null,
    queries: queryResults,
    warnings,
  }
}

export function buildOfflineRetrievalPrepareReport(
  fixtures: RetrievalEvalFixtures,
): RetrievalEvalReport {
  // Validate that reviewed relevant IDs have stable vector IDs and fixtures stay isolated.
  for (const query of fixtures.queries) {
    for (const chunkId of query.relevantChunkIds) {
      toStableVectorId(chunkId)
    }
    for (const chunkId of query.knownIrrelevantChunkIds) {
      if (query.relevantChunkIds.includes(chunkId)) {
        throw new Error(
          `Fixture ${query.id} lists ${chunkId} as both relevant and known-irrelevant.`,
        )
      }
    }
  }

  return {
    phase: '4.3.4',
    generatedAt: new Date().toISOString(),
    namespace: fixtures.namespace,
    mode: 'offline-prepare',
    ingestionStatus: 'independent',
    semanticEvaluationStatus: 'prepared',
    rerankEnabled: false,
    metrics: {
      queryCount: fixtures.queries.length,
      meanHitAt1: 0,
      meanHitAt3: 0,
      meanHitAt5: 0,
      meanMrr: 0,
      meanLatencyMs: 0,
    },
    baselineMetrics: null,
    queries: fixtures.queries.map((fixture) => ({
      id: fixture.id,
      query: fixture.query,
      latencyMs: 0,
      hitAt1: false,
      hitAt3: false,
      hitAt5: false,
      mrr: 0,
      topRelevantRank: null,
      ranked: [],
      falsePositiveAt1: false,
      falseNegativeAt5: false,
      passed: false,
      reviewNotes: fixture.reviewNotes,
    })),
    warnings: [
      'Offline prepare only: no Workers AI / Vectorize calls were made.',
      'Run live evaluation manually after authorizing remote bindings.',
      'Use --rerank with live eval for Phase 4.3.5 lightweight reranking.',
    ],
  }
}
