import { describe, expect, it } from 'vitest'
import { CORPUS_VECTORIZE_NAMESPACE } from '../schemas/ragIngestSchema'
import {
  extractQueryPhrases,
  phraseMatchScore,
  rerankRetrievalResults,
  scoreRerankCandidate,
  tokenizeForRerank,
  type RerankCandidate,
} from './retrievalRerankService'

function candidate(partial: Partial<RerankCandidate> & Pick<RerankCandidate, 'vectorId' | 'vectorScore'>): RerankCandidate {
  return {
    chunkId: partial.chunkId ?? partial.vectorId,
    title: partial.title ?? null,
    documentId: partial.documentId ?? null,
    category: partial.category ?? 'baggage',
    text: partial.text ?? '',
    embeddingText: partial.embeddingText ?? '',
    namespace: CORPUS_VECTORIZE_NAMESPACE,
    ...partial,
  }
}

describe('retrievalRerankService helpers', () => {
  it('tokenizes and extracts query phrases deterministically', () => {
    expect(tokenizeForRerank('cabin baggage weight allowance for economy')).toEqual([
      'cabin',
      'baggage',
      'weight',
      'allowance',
      'economy',
    ])
    expect(extractQueryPhrases('cabin baggage weight allowance for economy')).toEqual(
      expect.arrayContaining(['cabin baggage', 'baggage weight', 'cabin baggage weight']),
    )
  })

  it('matches cabin baggage phrase but not cabin class alone', () => {
    const phrases = extractQueryPhrases('cabin baggage weight allowance for economy')
    const cabin = phraseMatchScore(
      phrases,
      'Cabin Baggage Maximum weight 7 kg / 15 lb for Economy',
    )
    const checked = phraseMatchScore(
      phrases,
      'Cabin Class | Brand | Baggage Economy Basic 15 kg checked baggage',
    )
    expect(cabin.matched).toContain('cabin baggage')
    expect(checked.matched).not.toContain('cabin baggage')
    expect(cabin.score).toBeGreaterThan(checked.score)
  })
})

describe('cabin baggage live-baseline regression', () => {
  const query = 'cabin baggage weight allowance for economy'

  const liveBaselineOrder: RerankCandidate[] = [
    candidate({
      vectorId: 'v_checked_table2',
      vectorScore: 0.71731406,
      chunkId: 'checked-baggage-allowance:checked-baggage-allowance:table:2:p0',
      title: 'Checked Baggage',
      documentId: 'checked-baggage-allowance',
      text: 'Cabin Class | Brand | Baggage Economy* | Basic | 15 kg/33 lb Economy* | Value | 15 kg/33 lb',
      embeddingText: 'Checked Baggage Allowance Domestic flights',
    }),
    candidate({
      vectorId: 'v_checked_usa',
      vectorScore: 0.7097546,
      chunkId: 'checked-baggage-usa-canada:checked-baggage-usa-canada:table:3:p0',
      title: 'USA & Canada',
      documentId: 'checked-baggage-usa-canada',
      text: 'Cabin Class | Baggage Dimensions | Baggage Weight First/Business 32 kg',
      embeddingText: 'Checked baggage USA Canada',
    }),
    candidate({
      vectorId: 'v_checked_table6',
      vectorScore: 0.70621353,
      chunkId: 'checked-baggage-allowance:checked-baggage-allowance:table:6:p0',
      title: 'Checked Baggage',
      documentId: 'checked-baggage-allowance',
      text: 'Cabin Class | Maximum Sum of Dimensions | Maximum Weight Allowed per Piece Economy 23 kg',
      embeddingText: 'Checked Baggage piece dimensions',
    }),
    candidate({
      vectorId: 'v_cabin_table5',
      vectorScore: 0.6910601,
      chunkId: 'cabin-baggage:cabin-baggage:table:5:p0',
      title: 'Cabin Baggage',
      documentId: 'cabin-baggage',
      text: 'Class of travel | Premium Economy and Economy | Maximum weight | 7 kg / 15 lb | cabin baggage',
      embeddingText: 'Cabin Baggage weight limits Economy',
    }),
    candidate({
      vectorId: 'v_checked_para',
      vectorScore: 0.68651986,
      chunkId: 'checked-baggage-usa-canada:checked-baggage-usa-canada:paragraph:4:p0',
      title: 'USA & Canada',
      documentId: 'checked-baggage-usa-canada',
      text: 'Checked baggage rules for USA and Canada routes',
      embeddingText: 'checked baggage usa canada notes',
    }),
  ]

  it('promotes the cabin-baggage chunk above checked-baggage decoys', () => {
    const reranked = rerankRetrievalResults(query, liveBaselineOrder, { keepTopK: 5 })
    expect(reranked[0]?.chunkId).toBe('cabin-baggage:cabin-baggage:table:5:p0')
    expect(reranked[0]?.originalRank).toBe(4)
    expect(reranked[0]?.matchedPhrases).toEqual(expect.arrayContaining(['cabin baggage']))
    expect(reranked[0]?.rerankScore).toBeGreaterThan(reranked[1]!.rerankScore)
    // Known-irrelevant checked table must not remain Hit@1.
    expect(reranked[0]?.chunkId).not.toContain('checked-baggage')
  })

  it('is deterministic across repeated calls', () => {
    const first = rerankRetrievalResults(query, liveBaselineOrder)
    const second = rerankRetrievalResults(query, liveBaselineOrder)
    expect(second.map((hit) => hit.vectorId)).toEqual(first.map((hit) => hit.vectorId))
    expect(second.map((hit) => hit.rerankScore)).toEqual(first.map((hit) => hit.rerankScore))
  })

  it('keeps vector similarity as a component without discarding it', () => {
    const cabin = scoreRerankCandidate(query, liveBaselineOrder[3]!)
    const checked = scoreRerankCandidate(query, liveBaselineOrder[0]!)
    expect(cabin.components.vector).toBe(0.6910601)
    expect(cabin.components.title).toBeGreaterThan(checked.components.title)
    expect(cabin.components.phrase).toBeGreaterThan(checked.components.phrase)
    expect(cabin.rerankScore).toBeGreaterThan(checked.rerankScore)
  })
})

describe('non-baggage queries stay stable', () => {
  it('does not demote an already-correct flight-status top hit', () => {
    const query = 'flight status delay information'
    const candidates = [
      candidate({
        vectorId: 'v_status',
        vectorScore: 0.7499763,
        chunkId: 'flight-status:flight-status:note:1:p0',
        title: 'Flight Status',
        documentId: 'flight-status',
        category: 'flight_status',
        text: 'Get instant updates on your flight departure and arrival status',
        embeddingText: 'flight status delay changes',
      }),
      candidate({
        vectorId: 'v_booking',
        vectorScore: 0.6463052,
        chunkId: 'faq-booking:faq-booking:faq:40:p0',
        title: 'Booking FAQ',
        documentId: 'faq-booking',
        category: 'booking',
        text: 'Booking changes for delayed flights',
        embeddingText: 'booking faq',
      }),
    ]
    const reranked = rerankRetrievalResults(query, candidates)
    expect(reranked[0]?.chunkId).toBe('flight-status:flight-status:note:1:p0')
  })
})
