import { describe, expect, it } from 'vitest'
import {
  buildChatSourcesFromPassages,
  buildChatSourcesFromPolicyResult,
  filterSourcesAgainstAllowlist,
  isOfficialSourceUrl,
} from './chatSourcesService'
import type { PolicyRetrievalResult, RetrievedPolicyPassage } from './policyRetrievalService'

function passage(
  overrides: Partial<RetrievedPolicyPassage> & Pick<RetrievedPolicyPassage, 'chunkId' | 'sourceUrl'>,
): RetrievedPolicyPassage {
  return {
    vectorId: 'v_test',
    title: 'Cabin Baggage',
    category: 'baggage',
    contentHash: 'a'.repeat(64),
    excerpt: 'Cabin baggage allowance is limited to one piece up to 7 kg.',
    score: 0.9,
    vectorScore: 0.9,
    ...overrides,
  }
}

describe('isOfficialSourceUrl', () => {
  it('accepts https airindia.com hosts and rejects others', () => {
    expect(isOfficialSourceUrl('https://www.airindia.com/in/en/book/baggage.html')).toBe(true)
    expect(isOfficialSourceUrl('https://airindia.com/path')).toBe(true)
    expect(isOfficialSourceUrl('http://www.airindia.com/path')).toBe(false)
    expect(isOfficialSourceUrl('https://evil.example/airindia.com')).toBe(false)
    expect(isOfficialSourceUrl('https://airindia.com.evil.example/')).toBe(false)
    expect(isOfficialSourceUrl('not-a-url')).toBe(false)
  })
})

describe('buildChatSourcesFromPassages', () => {
  it('deduplicates by URL, validates official hosts, and marks retrieved_reference', () => {
    const sources = buildChatSourcesFromPassages([
      passage({
        chunkId: 'baggage:cabin:0',
        sourceUrl: 'https://www.airindia.com/in/en/book/baggage.html',
        title: 'Cabin Baggage',
      }),
      passage({
        chunkId: 'baggage:cabin:1',
        sourceUrl: 'https://www.airindia.com/in/en/book/baggage.html/',
        title: 'Cabin Baggage duplicate slash',
      }),
      passage({
        chunkId: 'fake:1',
        sourceUrl: 'https://example.com/invented-policy',
        title: 'Fabricated',
      }),
      passage({
        chunkId: 'checkin:0',
        sourceUrl: 'https://www.airindia.com/in/en/manage/check-in.html',
        title: 'Web Check-in',
        category: 'check_in',
      }),
    ])

    expect(sources).toHaveLength(2)
    expect(sources?.[0]).toMatchObject({
      id: 'baggage:cabin:0',
      kind: 'retrieved_reference',
      url: 'https://www.airindia.com/in/en/book/baggage.html',
    })
    expect(sources?.[1]?.title).toBe('Web Check-in')
    expect(sources?.some((source) => source.url.includes('example.com'))).toBe(false)
  })

  it('returns undefined for insufficient evidence and empty passages', () => {
    const insufficient: PolicyRetrievalResult = {
      status: 'insufficient_evidence',
      query: 'pet fees',
      namespace: 'air-india-policies-v1',
      rerankEnabled: false,
      passages: [],
      droppedInvalid: 0,
      droppedDuplicates: 0,
      truncatedForBudget: false,
      warnings: [],
    }
    expect(buildChatSourcesFromPolicyResult(insufficient)).toBeUndefined()
    expect(buildChatSourcesFromPassages([])).toBeUndefined()
  })
})

describe('filterSourcesAgainstAllowlist', () => {
  it('drops fabricated URLs that are not in the server allowlist', () => {
    const allowlist =
      buildChatSourcesFromPassages([
        passage({
          chunkId: 'baggage:cabin:0',
          sourceUrl: 'https://www.airindia.com/in/en/book/baggage.html',
        }),
      ]) ?? []

    const filtered = filterSourcesAgainstAllowlist(
      [
        ...allowlist,
        {
          id: 'model-invented',
          title: 'Fake Policy Page',
          url: 'https://www.airindia.com/in/en/invented-by-model.html',
          kind: 'retrieved_reference',
        },
      ],
      allowlist,
    )

    expect(filtered).toHaveLength(1)
    expect(filtered[0]?.id).toBe('baggage:cabin:0')
  })
})
