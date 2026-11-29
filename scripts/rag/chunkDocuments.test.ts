import { describe, expect, it } from 'vitest'
import { assignChunkIndexes, dedupeExactChunks, detectNearDuplicates } from './chunkDedupe'
import { processDocumentsToChunks } from './chunkDocuments'
import { chunkDocument, chunkFaqSection, chunkTableSection } from './chunkSection'
import {
  packUnitsWithOverlap,
  splitParagraphs,
  splitSentences,
  splitTextRecursively,
} from './chunkSplit'
import { buildContentReuseRecord } from './contentReuse'
import type {
  DocumentsFile,
  DocumentSection,
  PolicyDocument,
} from './schemas'
import { policyChunkSchema } from './schemas'

const reuse = buildContentReuseRecord(new Date('2026-11-29T12:00:00.000Z'))

function makeDocument(
  overrides: Partial<PolicyDocument> &
    Pick<PolicyDocument, 'id' | 'title' | 'category' | 'sections'>,
): PolicyDocument {
  return {
    sourceUrl: 'https://www.airindia.com/in/en/travel-information/baggage-guidelines.html',
    assessmentReferenceUrl:
      'https://www.airindia.com/in/en/travel-information/baggage-guidelines.html',
    language: 'en',
    retrievedAt: '2026-11-29T12:00:00.000Z',
    kind: 'policy',
    informationalOnly: false,
    contentHash: 'doc-hash',
    characterCount: overrides.sections.reduce((sum, section) => sum + section.text.length, 0),
    sectionCount: overrides.sections.length,
    warnings: [],
    contentReuse: reuse,
    ...overrides,
  }
}

function makeDocumentsFile(documents: PolicyDocument[]): DocumentsFile {
  return {
    version: '4.1.0',
    generatedAt: '2026-11-29T12:00:00.000Z',
    phase: '4.1',
    disclaimer: 'Fixture documents for offline chunking tests.',
    contentReuse: reuse,
    documents,
  }
}

describe('chunkSplit', () => {
  it('splits paragraphs and sentences without inventing text', () => {
    expect(splitParagraphs('Alpha paragraph.\n\nBeta paragraph.')).toEqual([
      'Alpha paragraph.',
      'Beta paragraph.',
    ])
    expect(splitSentences('First sentence. Second sentence! Third?')).toEqual([
      'First sentence.',
      'Second sentence!',
      'Third?',
    ])
  })

  it('applies overlap only between consecutive packed parts', () => {
    const units = [
      'A'.repeat(1000),
      'B'.repeat(1000),
      'C'.repeat(1000),
    ]
    const parts = packUnitsWithOverlap(units, {
      targetChars: 1800,
      maxChars: 2400,
      overlapChars: 200,
    })
    expect(parts.length).toBeGreaterThan(1)
    // Second part should start with overlap from the previous body when possible.
    expect(parts[1]?.includes('A') || parts[1]?.startsWith('B')).toBe(true)
    for (const part of parts) {
      expect(part.length).toBeLessThanOrEqual(2400)
    }
  })

  it('recursively splits oversized free text under the ordinary max', () => {
    const paragraph = Array.from({ length: 40 }, (_, index) => {
      return `Policy sentence number ${index + 1} explains allowance rules with units in kg/lb.`
    }).join(' ')
    expect(paragraph.length).toBeGreaterThan(2400)
    const { parts, usedHardSplit } = splitTextRecursively(paragraph, {
      targetChars: 1800,
      maxChars: 2400,
      overlapChars: 200,
    })
    expect(usedHardSplit).toBe(false)
    expect(parts.length).toBeGreaterThan(1)
    for (const part of parts) {
      expect(part.length).toBeLessThanOrEqual(2400)
      expect(part.includes('kg/lb')).toBe(true)
    }
  })
})

describe('structure-aware chunkSection', () => {
  it('keeps FAQ question attached when splitting a long answer', () => {
    const longAnswer = Array.from({ length: 50 }, (_, index) => {
      return `Answer clause ${index + 1} retains route restrictions and fare-class distinctions.`
    }).join(' ')
    const section: DocumentSection = {
      id: 'faq-baggage:faq:1',
      kind: 'faq',
      heading: 'What is the cabin baggage limit?',
      text: `What is the cabin baggage limit?\n${longAnswer}`,
      faq: {
        question: 'What is the cabin baggage limit?',
        answer: longAnswer,
      },
      conditions: ['subject to route restrictions'],
    }
    const document = makeDocument({
      id: 'faq-baggage',
      title: 'Baggage FAQs',
      category: 'faq',
      kind: 'faq',
      sections: [section],
    })
    const chunks = chunkFaqSection(document, section)
    expect(chunks.length).toBeGreaterThan(1)
    for (const chunk of chunks) {
      expect(chunk.text.startsWith('Q: What is the cabin baggage limit?')).toBe(true)
      expect(chunk.text).toContain('A:')
      expect(chunk.warnings).toContain('FAQ_ANSWER_SPLIT')
      expect(chunk.embeddingText).toContain('Baggage FAQs')
    }
  })

  it('never splits table rows and repeats headers when grouping', () => {
    const rows = Array.from({ length: 40 }, (_, index) => [
      `Route-${index}`,
      index % 2 === 0 ? 'Economy' : 'Business',
      `${15 + (index % 5)} kg/33 lb`,
    ])
    const headers = ['Route', 'Cabin', 'Allowance']
    const textRepresentation = [
      headers.join(' | '),
      ...rows.map((row) => row.join(' | ')),
    ].join('\n')
    const section: DocumentSection = {
      id: 'checked-baggage-allowance:table:1',
      kind: 'table',
      heading: 'Domestic flights',
      text: textRepresentation,
      table: {
        headers,
        rows,
        textRepresentation,
      },
      conditions: ['except where aircraft payload limits apply'],
    }
    const document = makeDocument({
      id: 'checked-baggage-allowance',
      title: 'Checked Baggage Allowance',
      category: 'baggage',
      sections: [section],
    })
    const chunks = chunkTableSection(document, section, {
      targetChars: 500,
      maxChars: 800,
      overlapChars: 50,
    })
    expect(chunks.length).toBeGreaterThan(1)
    for (const chunk of chunks) {
      expect(chunk.text).toContain('Route | Cabin | Allowance')
      expect(chunk.text).toContain('Conditions:')
      expect(chunk.warnings).toContain('TABLE_SPLIT_BY_ROWS')
      // Row cells stay on one line — no mid-row break markers invented.
      expect(chunk.text.split('\n').some((line) => line.includes(' | '))).toBe(true)
    }
  })

  it('does not overlap unrelated sections or documents', () => {
    const docA = makeDocument({
      id: 'cabin-baggage',
      title: 'Cabin Baggage',
      category: 'baggage',
      sections: [
        {
          id: 'cabin-baggage:paragraph:1',
          kind: 'paragraph',
          heading: 'Carry-on',
          text: 'Cabin bag may weigh up to 7 kg/15 lb for Economy on most routes.',
        },
        {
          id: 'cabin-baggage:paragraph:2',
          kind: 'paragraph',
          heading: 'Personal item',
          text: 'One personal item is allowed under the seat subject to size limits.',
        },
      ],
    })
    const docB = makeDocument({
      id: 'excess-baggage',
      title: 'Excess Baggage',
      category: 'baggage',
      sourceUrl:
        'https://www.airindia.com/in/en/travel-information/baggage-guidelines/excess-baggage.html',
      assessmentReferenceUrl:
        'https://www.airindia.com/in/en/travel-information/baggage-guidelines/excess-baggage.html',
      sections: [
        {
          id: 'excess-baggage:paragraph:1',
          kind: 'paragraph',
          heading: 'Fees',
          text: 'Excess baggage fees vary by route and fare-class distinctions.',
        },
      ],
    })

    const chunks = [...chunkDocument(docA), ...chunkDocument(docB)]
    expect(chunks).toHaveLength(3)
    expect(chunks[0]?.text.includes('Personal item')).toBe(false)
    expect(chunks[1]?.text.includes('7 kg/15 lb')).toBe(false)
    expect(chunks.some((chunk) => chunk.documentId === 'cabin-baggage' && chunk.text.includes('Excess baggage fees'))).toBe(false)
  })

  it('preserves metadata required for retrieval and validates with Zod', () => {
    const document = makeDocument({
      id: 'restricted-baggage',
      title: 'Restricted Baggage',
      category: 'baggage',
      sections: [
        {
          id: 'restricted-baggage:paragraph:1',
          kind: 'paragraph',
          heading: 'Lithium batteries',
          text: 'Spare lithium batteries are allowed in cabin baggage only, subject to watt-hour limits.',
          conditions: ['subject to watt-hour limits'],
        },
      ],
    })
    const [draft] = chunkDocument(document)
    expect(draft).toBeTruthy()
    const chunk = assignChunkIndexes([draft!])[0]!
    const parsed = policyChunkSchema.safeParse(chunk)
    expect(parsed.success).toBe(true)
    expect(chunk.id).toBe('restricted-baggage:restricted-baggage:paragraph:1:p0')
    expect(chunk.documentId).toBe('restricted-baggage')
    expect(chunk.title).toBe('Restricted Baggage')
    expect(chunk.headingPath).toEqual(['Restricted Baggage', 'Lithium batteries'])
    expect(chunk.category).toBe('baggage')
    expect(chunk.sourceUrl).toContain('airindia.com')
    expect(chunk.language).toBe('en')
    expect(chunk.chunkIndex).toBe(0)
    expect(chunk.characterCount).toBe(chunk.text.length)
    expect(chunk.retrievedAt).toBe('2026-11-29T12:00:00.000Z')
    expect(chunk.contentHash.length).toBeGreaterThan(10)
    expect(chunk.embeddingText).toContain('Lithium batteries')
    expect(chunk.embeddingText).toContain(chunk.text)
  })

  it('produces deterministic IDs across unchanged inputs', () => {
    const document = makeDocument({
      id: 'web-checkin',
      title: 'Web Check-in',
      category: 'check_in',
      kind: 'informational',
      informationalOnly: true,
      sourceUrl: 'https://www.airindia.com/in/en/manage/web-checkin.html',
      assessmentReferenceUrl: 'https://www.airindia.com/in/en/manage/web-checkin.html',
      sections: [
        {
          id: 'web-checkin:note:1',
          kind: 'note',
          text: 'Web check-in opens before departure for eligible itineraries.',
        },
      ],
    })
    const first = processDocumentsToChunks(makeDocumentsFile([document]))
    const second = processDocumentsToChunks(makeDocumentsFile([document]))
    expect(first.chunks.map((chunk) => chunk.id)).toEqual(
      second.chunks.map((chunk) => chunk.id),
    )
    expect(first.chunks.map((chunk) => chunk.contentHash)).toEqual(
      second.chunks.map((chunk) => chunk.contentHash),
    )
  })
})

describe('dedupe + invalid input', () => {
  it('removes exact duplicates while preserving provenance', () => {
    const shared =
      'Economy Basic includes 15 kg/33 lb checked baggage except on selected routes.'
    const docA = makeDocument({
      id: 'checked-baggage-allowance',
      title: 'Checked Baggage Allowance',
      category: 'baggage',
      sections: [
        {
          id: 'checked-baggage-allowance:paragraph:1',
          kind: 'paragraph',
          text: shared,
        },
      ],
    })
    const docB = makeDocument({
      id: 'faq-baggage',
      title: 'Baggage FAQs',
      category: 'faq',
      kind: 'faq',
      sourceUrl: 'https://www.airindia.com/in/en/frequently-asked-questions/baggage.html',
      assessmentReferenceUrl:
        'https://www.airindia.com/in/en/frequently-asked-questions/baggage.html',
      sections: [
        {
          id: 'faq-baggage:paragraph:1',
          kind: 'paragraph',
          text: shared,
        },
      ],
    })
    const drafts = [...chunkDocument(docA), ...chunkDocument(docB)]
    const deduped = dedupeExactChunks(drafts)
    expect(deduped.exactDuplicatesRemoved).toBe(1)
    expect(deduped.chunks).toHaveLength(1)
    expect(deduped.chunks[0]?.provenance).toHaveLength(2)
    expect(deduped.chunks[0]?.warnings).toContain('EXACT_DUPLICATE_REMOVED')
  })

  it('detects near duplicates without removing them', () => {
    const left = chunkDocument(
      makeDocument({
        id: 'doc-a',
        title: 'Doc A',
        category: 'baggage',
        sections: [
          {
            id: 'doc-a:paragraph:1',
            kind: 'paragraph',
            text: 'Checked baggage allowance depends on cabin class fare family and route restrictions for Economy travellers.',
          },
        ],
      }),
    )[0]!
    const right = chunkDocument(
      makeDocument({
        id: 'doc-b',
        title: 'Doc B',
        category: 'baggage',
        sourceUrl:
          'https://www.airindia.com/in/en/travel-information/baggage-guidelines/cabin-baggage.html',
        assessmentReferenceUrl:
          'https://www.airindia.com/in/en/travel-information/baggage-guidelines/cabin-baggage.html',
        sections: [
          {
            id: 'doc-b:paragraph:1',
            kind: 'paragraph',
            text: 'Checked baggage allowance depends on cabin class fare family and route restrictions for Economy passengers.',
          },
        ],
      }),
    )[0]!
    const pairs = detectNearDuplicates([left, right], 0.8)
    expect(pairs.length).toBe(1)
    expect(pairs[0]?.keptChunkId).toBe(left.id)
  })

  it('rejects content-reuse-blocked input and invalid documents JSON via Zod', async () => {
    const blocked = makeDocumentsFile([])
    blocked.contentReuse = {
      ...reuse,
      localAssessmentStorageAllowed: false,
    }
    expect(() => processDocumentsToChunks(blocked)).toThrow(/Content reuse gate/)

    const { writeFile, mkdir, rm } = await import('node:fs/promises')
    const { loadDocumentsFile } = await import('./chunkDocuments')
    const tempDir = `${process.cwd()}/data/rag/.tmp-chunk-test`
    await mkdir(tempDir, { recursive: true })
    const badPath = `${tempDir}/bad-documents.json`
    await writeFile(
      badPath,
      JSON.stringify({
        version: '4.1.0',
        generatedAt: 'not-a-date',
        phase: '4.1',
        disclaimer: 'bad',
        contentReuse: reuse,
        documents: [],
      }),
      'utf8',
    )
    await expect(loadDocumentsFile(badPath)).rejects.toThrow(/Invalid documents file/)
    await rm(tempDir, { recursive: true, force: true })
  })

  it('reports oversized atomic chunks explicitly', () => {
    const hugeSentence = `${'Word '.repeat(600)}kg/lb exception remains attached.`
    expect(hugeSentence.length).toBeGreaterThan(2400)
    const document = makeDocument({
      id: 'oversized-doc',
      title: 'Oversized',
      category: 'general_policy',
      sections: [
        {
          id: 'oversized-doc:paragraph:1',
          kind: 'paragraph',
          text: hugeSentence,
        },
      ],
    })
    const result = processDocumentsToChunks(makeDocumentsFile([document]))
    expect(result.reportPartial.totals.oversizedChunks).toBeGreaterThan(0)
    expect(result.reportPartial.oversizedChunkIds.length).toBeGreaterThan(0)
  })
})
