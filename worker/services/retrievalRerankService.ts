/**
 * Phase 4.3.5 — Lightweight deterministic retrieval reranking.
 * Combines Vectorize similarity with lexical overlap, title/document-id
 * signals, and query phrase matches. No paid reranker models.
 */

import type { QueryMatch } from './vectorStoreService'

/** Fixed weights — intentional and junior-explainable (must sum to 1). */
export const RERANK_WEIGHTS = {
  vector: 0.5,
  lexical: 0.2,
  title: 0.15,
  phrase: 0.15,
} as const

/** Over-fetch from Vectorize before reranking down to the evaluation topK. */
export const RERANK_RETRIEVE_TOP_K = 10 as const

const STOP_WORDS = new Set([
  'a',
  'an',
  'and',
  'after',
  'before',
  'does',
  'for',
  'from',
  'how',
  'in',
  'of',
  'on',
  'or',
  'the',
  'to',
  'when',
  'with',
])

export type RerankCandidate = {
  vectorId: string
  vectorScore: number
  chunkId: string | null
  title: string | null
  documentId: string | null
  category: string | null
  text: string
  embeddingText: string
  namespace?: string | null
}

export type RerankScoreComponents = {
  vector: number
  lexical: number
  title: number
  phrase: number
}

export type RerankedHit = RerankCandidate & {
  originalRank: number
  rerankScore: number
  matchedPhrases: string[]
  components: RerankScoreComponents
}

export type RerankOptions = {
  weights?: typeof RERANK_WEIGHTS
  keepTopK?: number
}

export function normalizeRerankText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[_/|]+/g, ' ')
    .replace(/[^a-z0-9\s.-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function tokenizeForRerank(value: string): string[] {
  const normalized = normalizeRerankText(value)
  if (!normalized) {
    return []
  }
  return normalized
    .split(' ')
    .map((token) => token.replace(/^-+|-+$/g, ''))
    .filter((token) => token.length > 1 && !STOP_WORDS.has(token))
}

/**
 * Contiguous query n-grams (2–3) used as phrase-match signals.
 * Prefer phrases over isolated tokens so "cabin class" ≠ "cabin baggage".
 */
export function extractQueryPhrases(query: string): string[] {
  const tokens = tokenizeForRerank(query)
  const phrases: string[] = []
  for (let size = 3; size >= 2; size -= 1) {
    for (let index = 0; index + size <= tokens.length; index += 1) {
      phrases.push(tokens.slice(index, index + size).join(' '))
    }
  }
  // Stable unique order.
  return [...new Set(phrases)]
}

export function lexicalOverlapScore(
  queryTokens: readonly string[],
  documentText: string,
): number {
  if (queryTokens.length === 0) {
    return 0
  }
  const docTokens = new Set(tokenizeForRerank(documentText))
  let hits = 0
  for (const token of queryTokens) {
    if (docTokens.has(token)) {
      hits += 1
    }
  }
  return hits / queryTokens.length
}

export function titleRelevanceScore(
  queryTokens: readonly string[],
  queryPhrases: readonly string[],
  title: string | null,
  documentId: string | null,
): number {
  const titleText = [title ?? '', (documentId ?? '').replace(/-/g, ' ')].join(' ').trim()
  if (!titleText) {
    return 0
  }
  const overlap = lexicalOverlapScore(queryTokens, titleText)
  const haystack = normalizeRerankText(titleText)
  let phraseHits = 0
  for (const phrase of queryPhrases) {
    if (haystack.includes(phrase)) {
      phraseHits += 1
    }
  }
  const phraseBonus =
    queryPhrases.length === 0 ? 0 : Math.min(1, phraseHits / Math.min(queryPhrases.length, 2))
  // Title phrase matches are strong disambiguators (Cabin Baggage vs Checked Baggage).
  return Math.min(1, overlap * 0.6 + phraseBonus * 0.4)
}

export function phraseMatchScore(
  queryPhrases: readonly string[],
  documentText: string,
): { score: number; matched: string[] } {
  if (queryPhrases.length === 0) {
    return { score: 0, matched: [] }
  }
  const haystack = normalizeRerankText(documentText)
  const matched = queryPhrases.filter((phrase) => haystack.includes(phrase))
  return {
    score: matched.length / queryPhrases.length,
    matched,
  }
}

export function scoreRerankCandidate(
  query: string,
  candidate: RerankCandidate,
  weights: typeof RERANK_WEIGHTS = RERANK_WEIGHTS,
): Omit<RerankedHit, 'originalRank'> {
  const queryTokens = tokenizeForRerank(query)
  const queryPhrases = extractQueryPhrases(query)
  const body = `${candidate.text}\n${candidate.embeddingText}`
  const lexical = lexicalOverlapScore(queryTokens, body)
  const title = titleRelevanceScore(
    queryTokens,
    queryPhrases,
    candidate.title,
    candidate.documentId,
  )
  const phrase = phraseMatchScore(queryPhrases, `${candidate.title ?? ''}\n${body}`)
  const vector = Number.isFinite(candidate.vectorScore) ? candidate.vectorScore : 0
  const components: RerankScoreComponents = {
    vector,
    lexical,
    title,
    phrase: phrase.score,
  }
  const rerankScore =
    weights.vector * components.vector +
    weights.lexical * components.lexical +
    weights.title * components.title +
    weights.phrase * components.phrase

  return {
    ...candidate,
    rerankScore,
    matchedPhrases: phrase.matched,
    components,
  }
}

/**
 * Deterministic rerank: higher combined score first; ties break on vector score,
 * then vectorId for stable ordering.
 */
export function rerankRetrievalResults(
  query: string,
  candidates: readonly RerankCandidate[],
  options: RerankOptions = {},
): RerankedHit[] {
  const weights = options.weights ?? RERANK_WEIGHTS
  const keepTopK = options.keepTopK

  const scored = candidates.map((candidate, index) => ({
    ...scoreRerankCandidate(query, candidate, weights),
    originalRank: index + 1,
  }))

  scored.sort((left, right) => {
    if (right.rerankScore !== left.rerankScore) {
      return right.rerankScore - left.rerankScore
    }
    if (right.vectorScore !== left.vectorScore) {
      return right.vectorScore - left.vectorScore
    }
    return left.vectorId.localeCompare(right.vectorId)
  })

  return keepTopK === undefined ? scored : scored.slice(0, keepTopK)
}

export function queryMatchToRerankCandidate(
  match: QueryMatch,
  content: {
    text: string
    embeddingText: string
    title?: string | null
    documentId?: string | null
  } | null,
): RerankCandidate {
  const metadata = match.metadata ?? {}
  const chunkId = typeof metadata.chunk_id === 'string' ? metadata.chunk_id : null
  const titleFromMeta = typeof metadata.title === 'string' ? metadata.title : null
  const documentIdFromMeta =
    typeof metadata.document_id === 'string' ? metadata.document_id : null
  const category = typeof metadata.category === 'string' ? metadata.category : null

  return {
    vectorId: match.id,
    vectorScore: match.score,
    chunkId,
    title: content?.title ?? titleFromMeta,
    documentId: content?.documentId ?? documentIdFromMeta,
    category,
    text: content?.text ?? '',
    embeddingText: content?.embeddingText ?? '',
    namespace: match.namespace ?? null,
  }
}

export function rerankedHitsToQueryMatches(hits: readonly RerankedHit[]): QueryMatch[] {
  return hits.map((hit) => {
    const metadata: Record<string, VectorizeVectorMetadata> = {
      vector_score: hit.vectorScore,
      original_rank: hit.originalRank,
      rerank_score: hit.rerankScore,
      matched_phrases: hit.matchedPhrases.join('|'),
    }
    if (hit.chunkId) {
      metadata.chunk_id = hit.chunkId
    }
    if (hit.category) {
      metadata.category = hit.category
    }
    if (hit.title) {
      metadata.title = hit.title
    }
    if (hit.documentId) {
      metadata.document_id = hit.documentId
    }
    return {
      id: hit.vectorId,
      score: hit.rerankScore,
      namespace: hit.namespace,
      metadata,
    }
  })
}
