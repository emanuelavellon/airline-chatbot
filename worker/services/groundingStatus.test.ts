import { describe, expect, it } from 'vitest'
import {
  parseAndStripGroundingStatus,
  resolvePolicyChatSources,
} from './groundingStatus'
import type { PolicyRetrievalResult, RetrievedPolicyPassage } from './policyRetrievalService'

function okRetrievalWithPassages(
  passages: RetrievedPolicyPassage[],
): PolicyRetrievalResult {
  return {
    status: 'ok',
    query: 'Air India discount policy for Taj Mahal Palace hotel guests',
    namespace: 'air-india-policies-v1',
    rerankEnabled: false,
    passages,
    droppedInvalid: 0,
    droppedDuplicates: 0,
    truncatedForBudget: false,
    warnings: [],
  }
}

const bookingPassage: RetrievedPolicyPassage = {
  chunkId: 'booking:manage:0',
  vectorId: 'v_booking',
  title: 'Booking',
  category: 'booking',
  sourceUrl: 'https://www.airindia.com/in/en/book.html',
  contentHash: 'a'.repeat(64),
  excerpt: 'Manage your booking on the website or mobile app.',
  score: 0.8,
  vectorScore: 0.8,
}

const refundPassage: RetrievedPolicyPassage = {
  chunkId: 'faq-payment-refund:0',
  vectorId: 'v_refund',
  title: 'Payment / Refund / Cancellation',
  category: 'payment',
  sourceUrl: 'https://www.airindia.com/in/en/book/refund.html',
  contentHash: 'b'.repeat(64),
  excerpt: 'Request a refund through manage booking.',
  score: 0.75,
  vectorScore: 0.75,
}

describe('parseAndStripGroundingStatus', () => {
  it('parses supported/insufficient trailers and strips them from EN/HI replies', () => {
    const supported = parseAndStripGroundingStatus(
      'Cabin baggage is limited to **7 kg**.\n\n[[maharaja_grounding:supported]]',
    )
    expect(supported.groundingStatus).toBe('supported')
    expect(supported.reply).toBe('Cabin baggage is limited to **7 kg**.')
    expect(supported.reply).not.toContain('maharaja_grounding')

    const hindi = parseAndStripGroundingStatus(
      'इस प्रश्न के लिए पर्याप्त आधिकारिक साक्ष्य नहीं मिला।\n[[maharaja_grounding:insufficient]]',
    )
    expect(hindi.groundingStatus).toBe('insufficient')
    expect(hindi.reply).toContain('पर्याप्त आधिकारिक साक्ष्य')
    expect(hindi.reply).not.toContain('[[maharaja_grounding')
  })

  it('fails closed when the trailer is missing or invalid', () => {
    expect(
      parseAndStripGroundingStatus(
        'I could not find sufficient official policy evidence for this hotel discount.',
      ).groundingStatus,
    ).toBeNull()

    expect(
      parseAndStripGroundingStatus('Answer text\n[[maharaja_grounding:maybe]]').groundingStatus,
    ).toBeNull()
  })
})

describe('resolvePolicyChatSources', () => {
  it('omits references when retrieval succeeded but grounding is insufficient (Taj hotel case)', () => {
    const policyResult = okRetrievalWithPassages([bookingPassage, refundPassage])
    const sources = resolvePolicyChatSources({
      policyResult,
      groundingStatus: 'insufficient',
    })
    expect(sources).toBeUndefined()
  })

  it('omits references when grounding trailer is missing even if English abstention text is present', () => {
    const policyResult = okRetrievalWithPassages([bookingPassage, refundPassage])
    // Do not rely on refusal keywords — missing trailer must fail closed.
    expect(
      resolvePolicyChatSources({
        policyResult,
        groundingStatus: null,
      }),
    ).toBeUndefined()
  })

  it('attaches backend-validated sources only for supported grounding + retrieval ok', () => {
    const cabin: RetrievedPolicyPassage = {
      chunkId: 'baggage:cabin:0',
      vectorId: 'v_cabin',
      title: 'Cabin Baggage',
      category: 'baggage',
      sourceUrl: 'https://www.airindia.com/in/en/book/baggage.html',
      contentHash: 'c'.repeat(64),
      excerpt: 'Cabin baggage allowance is one piece up to 7 kg.',
      score: 0.91,
      vectorScore: 0.91,
    }
    const sources = resolvePolicyChatSources({
      policyResult: okRetrievalWithPassages([cabin]),
      groundingStatus: 'supported',
    })
    expect(sources).toHaveLength(1)
    expect(sources?.[0]).toMatchObject({
      kind: 'retrieved_reference',
      title: 'Cabin Baggage',
      url: 'https://www.airindia.com/in/en/book/baggage.html',
    })
  })

  it('still omits sources when grounding is supported but retrieval itself was insufficient', () => {
    const sources = resolvePolicyChatSources({
      policyResult: {
        status: 'insufficient_evidence',
        query: 'pet crate fees',
        namespace: 'air-india-policies-v1',
        rerankEnabled: false,
        passages: [],
        droppedInvalid: 0,
        droppedDuplicates: 0,
        truncatedForBudget: false,
        warnings: [],
      },
      groundingStatus: 'supported',
    })
    expect(sources).toBeUndefined()
  })
})
