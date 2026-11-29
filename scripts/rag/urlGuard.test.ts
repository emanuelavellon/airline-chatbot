import { describe, expect, it } from 'vitest'
import { dedupeDocumentsByPriority } from './collectDocuments'
import { buildContentReuseRecord } from './contentReuse'
import { parseRobotsTxt, isPathAllowedByRobots } from './robots'
import {
  documentsFileSchema,
  policyDocumentSchema,
  sourceManifestSchema,
  type PolicyDocument,
  type SourceManifestEntry,
} from './schemas'
import {
  assertApprovedAirIndiaUrl,
  resolveApprovedRedirect,
} from './urlGuard'

describe('urlGuard + robots + schemas', () => {
  it('allows only approved official Air India HTTPS URLs', () => {
    expect(
      assertApprovedAirIndiaUrl(
        'https://www.airindia.com/in/en/travel-information/baggage-guidelines.html',
      ).ok,
    ).toBe(true)
    expect(assertApprovedAirIndiaUrl('http://www.airindia.com/in/en/x.html').ok).toBe(false)
    expect(assertApprovedAirIndiaUrl('https://evil.example/phishing').ok).toBe(false)
    expect(
      assertApprovedAirIndiaUrl('https://user:pass@www.airindia.com/in/en/x.html').ok,
    ).toBe(false)
  })

  it('rejects redirects that leave the approved host allowlist', () => {
    const approved = resolveApprovedRedirect(
      'https://www.airindia.com/in/en/a.html',
      '/in/en/b.html',
    )
    expect(approved.ok).toBe(true)
    if (approved.ok) {
      expect(approved.url.hostname).toBe('www.airindia.com')
    }

    const rejected = resolveApprovedRedirect(
      'https://www.airindia.com/in/en/a.html',
      'https://third-party.example/capture',
    )
    expect(rejected.ok).toBe(false)
  })

  it('respects robots.txt disallow rules without bypassing them', () => {
    const specificAgent = parseRobotsTxt(
      `
User-agent: *
Disallow: /bin/
Disallow: /kr/
Allow: /in/en/

User-agent: Maharaja-AI-Assessment
Disallow: /in/en/private.html
`.trim(),
      'Maharaja-AI-Assessment/0.1',
    )

    expect(
      isPathAllowedByRobots(
        '/in/en/travel-information/baggage-guidelines.html',
        specificAgent.rules,
      ),
    ).toBe(true)
    expect(isPathAllowedByRobots('/in/en/private.html', specificAgent.rules)).toBe(false)

    const wildcardAgent = parseRobotsTxt(
      `
User-agent: *
Disallow: /bin/
Disallow: /kr/
`.trim(),
      'Maharaja-AI-Assessment/0.1',
    )
    expect(isPathAllowedByRobots('/bin/admin', wildcardAgent.rules)).toBe(false)
    expect(
      isPathAllowedByRobots(
        '/in/en/travel-information/baggage-guidelines.html',
        wildcardAgent.rules,
      ),
    ).toBe(true)
  })

  it('validates source manifest and policy document schemas', () => {
    const manifest = sourceManifestSchema.safeParse({
      version: '4.1.0',
      generatedForPhase: '4.1',
      officialHost: 'www.airindia.com',
      contentReuseNotesPath: 'data/rag/CONTENT_REUSE.md',
      sources: [
        {
          id: 'cabin-baggage',
          title: 'Cabin Baggage',
          category: 'baggage',
          kind: 'policy',
          language: 'en',
          assessmentReferenceUrl:
            'https://www.airindia.com/in/en/travel-information/baggage-guidelines/cabin-baggage.html',
          officialUrl:
            'https://www.airindia.com/in/en/travel-information/baggage-guidelines/cabin-baggage.html',
          informationalOnly: false,
          dedupePriority: 90,
        },
      ],
    })
    expect(manifest.success).toBe(true)

    const reuse = buildContentReuseRecord()
    const document = policyDocumentSchema.safeParse({
      id: 'cabin-baggage',
      title: 'Cabin Baggage',
      category: 'baggage',
      sourceUrl:
        'https://www.airindia.com/in/en/travel-information/baggage-guidelines/cabin-baggage.html',
      assessmentReferenceUrl:
        'https://www.airindia.com/in/en/travel-information/baggage-guidelines/cabin-baggage.html',
      language: 'en',
      retrievedAt: new Date().toISOString(),
      kind: 'policy',
      informationalOnly: false,
      contentHash: 'abc',
      characterCount: 20,
      sectionCount: 1,
      sections: [
        {
          id: 'cabin-baggage:paragraph:1',
          kind: 'paragraph',
          heading: 'Cabin Baggage',
          text: 'Fixture paragraph with 7 kg/15 lb personal item note.',
        },
      ],
      warnings: [],
      contentReuse: reuse,
    })
    expect(document.success).toBe(true)

    const file = documentsFileSchema.safeParse({
      version: '4.1.0',
      generatedAt: new Date().toISOString(),
      phase: '4.1',
      disclaimer: 'Local assessment extracts only.',
      contentReuse: reuse,
      documents: document.success ? [document.data] : [],
    })
    expect(file.success).toBe(true)
  })

  it('skips overlapping FAQ sections when a higher-priority policy document already covers them', () => {
    const reuse = buildContentReuseRecord()
    const sharedText =
      'Checked baggage on Economy Basic is 15 kg/33 lb except where route restrictions apply.'

    const policyDoc: PolicyDocument = {
      id: 'checked-baggage-allowance',
      title: 'Checked Baggage Allowance',
      category: 'baggage',
      sourceUrl:
        'https://www.airindia.com/in/en/travel-information/baggage-guidelines/checked-baggage-allowance.html',
      assessmentReferenceUrl:
        'https://www.airindia.com/in/en/travel-information/baggage-guidelines/checked-baggage-allowance.html',
      language: 'en',
      retrievedAt: new Date().toISOString(),
      kind: 'policy',
      informationalOnly: false,
      contentHash: 'policy-hash',
      characterCount: sharedText.length,
      sectionCount: 1,
      sections: [
        {
          id: 'checked-baggage-allowance:paragraph:1',
          kind: 'paragraph',
          text: sharedText,
        },
      ],
      warnings: [],
      contentReuse: reuse,
    }

    const faqDoc: PolicyDocument = {
      id: 'faq-baggage',
      title: 'Baggage FAQs',
      category: 'faq',
      sourceUrl: 'https://www.airindia.com/in/en/frequently-asked-questions/baggage.html',
      assessmentReferenceUrl:
        'https://www.airindia.com/in/en/frequently-asked-questions/baggage.html',
      language: 'en',
      retrievedAt: new Date().toISOString(),
      kind: 'faq',
      informationalOnly: false,
      contentHash: 'faq-hash',
      characterCount: sharedText.length + 40,
      sectionCount: 2,
      sections: [
        {
          id: 'faq-baggage:faq:1',
          kind: 'faq',
          text: sharedText,
          faq: {
            question: 'What is the Economy Basic checked allowance?',
            answer: sharedText,
          },
        },
        {
          id: 'faq-baggage:faq:2',
          kind: 'faq',
          text: 'Unique FAQ about sports equipment that is not duplicated elsewhere.',
          faq: {
            question: 'Can I bring sports equipment?',
            answer: 'Unique FAQ about sports equipment that is not duplicated elsewhere.',
          },
        },
      ],
      warnings: [],
      contentReuse: reuse,
    }

    const sourcesById = new Map<string, SourceManifestEntry>([
      [
        'checked-baggage-allowance',
        {
          id: 'checked-baggage-allowance',
          title: 'Checked Baggage Allowance',
          category: 'baggage',
          kind: 'policy',
          language: 'en',
          assessmentReferenceUrl: policyDoc.assessmentReferenceUrl,
          officialUrl: policyDoc.sourceUrl,
          informationalOnly: false,
          dedupePriority: 95,
        },
      ],
      [
        'faq-baggage',
        {
          id: 'faq-baggage',
          title: 'Baggage FAQs',
          category: 'faq',
          kind: 'faq',
          language: 'en',
          assessmentReferenceUrl: faqDoc.assessmentReferenceUrl,
          officialUrl: faqDoc.sourceUrl,
          informationalOnly: false,
          dedupePriority: 40,
        },
      ],
    ])

    const result = dedupeDocumentsByPriority([policyDoc, faqDoc], sourcesById)
    expect(result.skippedSectionIds).toEqual(['faq-baggage:faq:1'])
    const faqAfter = result.documents.find((document) => document.id === 'faq-baggage')
    expect(faqAfter?.sectionCount).toBe(1)
    expect(faqAfter?.warnings).toContain('DUPLICATE_CONTENT_SKIPPED')
    expect(faqAfter?.sections[0]?.id).toBe('faq-baggage:faq:2')
  })
})
