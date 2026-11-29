import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { loadAndCleanHtml, selectContentRoot } from './cleanHtml'
import { extractFaqPairs, extractSectionsFromHtml } from './extract'
import type { SourceManifestEntry } from './schemas'
import { expandHtmlTable, extractTable, tableMatrixToText } from './tables'
import { validatePolicyDocument } from './validateDocument'
import { buildContentReuseRecord } from './contentReuse'

const FIXTURES_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures')

function readFixture(name: string): string {
  return readFileSync(path.join(FIXTURES_DIR, name), 'utf8')
}

function sampleSource(
  overrides: Partial<SourceManifestEntry> & Pick<SourceManifestEntry, 'id' | 'title' | 'category' | 'kind'>,
): SourceManifestEntry {
  return {
    language: 'en',
    assessmentReferenceUrl: 'https://www.airindia.com/in/en/travel-information/baggage-guidelines.html',
    officialUrl: 'https://www.airindia.com/in/en/travel-information/baggage-guidelines.html',
    informationalOnly: false,
    dedupePriority: 50,
    ...overrides,
  }
}

describe('cleanHtml + extract (offline fixtures)', () => {
  it('removes navigation, footers, scripts, popups and preserves policy tables', () => {
    const html = readFixture('sample-policy.html')
    const { $, interactiveWidgetsRemoved } = loadAndCleanHtml(html)
    expect(interactiveWidgetsRemoved).toBe(0)
    expect($('header').length).toBe(0)
    expect($('footer').length).toBe(0)
    expect($('nav').length).toBe(0)
    expect($('script').length).toBe(0)
    expect($('.modal').length).toBe(0)
    expect($('main table').length).toBe(1)
    expect($('.accordion-hide').length).toBe(0)
  })

  it('expands rowspan tables and keeps fare-class units', () => {
    const html = readFixture('sample-policy.html')
    const { $ } = loadAndCleanHtml(html)
    const tableEl = $('main table').get(0)
    expect(tableEl).toBeTruthy()
    const extracted = extractTable($, tableEl!)
    expect(extracted).not.toBeNull()
    expect(extracted?.headers).toEqual(['Cabin Class', 'Brand', 'Baggage'])
    expect(extracted?.rows).toEqual([
      ['Economy', 'Basic', '15 kg/33 lb'],
      ['Economy', 'Flex', '25 kg/55 lb'],
      ['Business', 'Flex', '40 kg/88 lb'],
    ])
    expect(extracted?.textRepresentation).toContain('15 kg/33 lb')
    expect(tableMatrixToText(extracted!.headers, extracted!.rows)).toContain('Business')
  })

  it('extracts headings, lists, conditions and drops boilerplate popular-flights blocks', () => {
    const outcome = extractSectionsFromHtml(
      readFixture('sample-policy.html'),
      sampleSource({
        id: 'checked-baggage-allowance',
        title: 'Checked Baggage Allowance',
        category: 'baggage',
        kind: 'policy',
        dedupePriority: 95,
      }),
    )

    expect(outcome.warnings).not.toContain('EMPTY_DOCUMENT')
    expect(outcome.sections.length).toBeGreaterThanOrEqual(3)
    expect(outcome.characterCount).toBeGreaterThan(120)
    expect(outcome.sections.some((section) => section.kind === 'table')).toBe(true)
    expect(outcome.sections.some((section) => section.kind === 'list')).toBe(true)
    expect(
      outcome.sections.some((section) =>
        /more popular flights/i.test(section.text),
      ),
    ).toBe(false)
    expect(
      outcome.sections.some(
        (section) =>
          (section.conditions?.length ?? 0) > 0 ||
          /except|subject to|kg\/|fare-class|Economy/i.test(section.text),
      ),
    ).toBe(true)
  })

  it('extracts nested FAQ pairs without duplicating parent category accordions', () => {
    const html = readFixture('sample-faq.html')
    const { $ } = loadAndCleanHtml(html)
    const pairs = extractFaqPairs($, selectContentRoot($))
    expect(pairs).toHaveLength(2)
    expect(pairs[0]?.question).toMatch(/size limit/i)
    expect(pairs[1]?.question).toMatch(/Maharaja Club/i)

    const outcome = extractSectionsFromHtml(
      html,
      sampleSource({
        id: 'faq-baggage',
        title: 'Baggage FAQs',
        category: 'faq',
        kind: 'faq',
        assessmentReferenceUrl:
          'https://www.airindia.com/in/en/frequently-asked-questions/baggage.html',
        officialUrl: 'https://www.airindia.com/in/en/frequently-asked-questions/baggage.html',
        dedupePriority: 40,
      }),
    )
    expect(outcome.sections.filter((section) => section.kind === 'faq')).toHaveLength(2)
    expect(outcome.faqFingerprints).toHaveLength(2)
  })

  it('skips interactive flight-status widgets and keeps informational copy only', () => {
    const outcome = extractSectionsFromHtml(
      readFixture('sample-informational.html'),
      sampleSource({
        id: 'flight-status',
        title: 'Flight Status (Informational)',
        category: 'flight_status',
        kind: 'informational',
        informationalOnly: true,
        assessmentReferenceUrl: 'https://www.airindia.com/in/en/manage/flight-status.html',
        officialUrl: 'https://www.airindia.com/in/en/manage/flight-status.html',
        dedupePriority: 70,
      }),
    )

    expect(outcome.warnings).toContain('INTERACTIVE_WIDGET_SKIPPED')
    expect(outcome.sections.some((section) => /two days before/i.test(section.text))).toBe(true)
    expect(outcome.sections.some((section) => /Search live status/i.test(section.text))).toBe(
      false,
    )
  })

  it('detects blocked pages and fails validation without fabricating content', () => {
    const outcome = extractSectionsFromHtml(
      readFixture('sample-blocked.html'),
      sampleSource({
        id: 'blocked-sample',
        title: 'Blocked',
        category: 'general_policy',
        kind: 'policy',
      }),
    )
    expect(outcome.warnings).toContain('BLOCKED_RESPONSE')
    expect(outcome.sections).toHaveLength(0)

    const validation = validatePolicyDocument({
      id: 'blocked-sample',
      title: 'Blocked',
      category: 'general_policy',
      sourceUrl: 'https://www.airindia.com/in/en/travel-information/baggage-guidelines.html',
      assessmentReferenceUrl:
        'https://www.airindia.com/in/en/travel-information/baggage-guidelines.html',
      language: 'en',
      retrievedAt: new Date().toISOString(),
      kind: 'policy',
      informationalOnly: false,
      contentHash: outcome.contentHash,
      characterCount: 0,
      sectionCount: 0,
      sections: [],
      warnings: outcome.warnings,
      contentReuse: buildContentReuseRecord(),
    })

    expect(validation.ok).toBe(false)
    if (!validation.ok) {
      expect(validation.warnings).toContain('EMPTY_DOCUMENT')
      expect(validation.issues.length).toBeGreaterThan(0)
    }
  })

  it('expands colspan/rowspan matrices from raw table markup', () => {
    const { $ } = loadAndCleanHtml(`
      <main>
        <table>
          <tr><th>A</th><th>B</th><th>C</th></tr>
          <tr><td colspan="2">One</td><td>Two</td></tr>
          <tr><td rowspan="2">R</td><td>X</td><td>Y</td></tr>
          <tr><td>Z</td><td>W</td></tr>
        </table>
      </main>
    `)
    const matrix = expandHtmlTable($, $('table').first())
    expect(matrix).toEqual([
      ['A', 'B', 'C'],
      ['One', 'One', 'Two'],
      ['R', 'X', 'Y'],
      ['R', 'Z', 'W'],
    ])
  })
})
