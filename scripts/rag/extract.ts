import type { CheerioAPI } from 'cheerio'
import type { AnyNode } from 'domhandler'
import { MIN_MEANINGFUL_CHAR_COUNT } from './constants'
import {
  loadAndCleanHtml,
  looksLikeBlockedOrChallengePage,
  readCanonicalUrl,
  readDocumentTitle,
  removeBoilerplateContainers,
  selectContentRoot,
} from './cleanHtml'
import type {
  DocumentSection,
  ExtractionWarningCode,
  FaqPair,
  SourceManifestEntry,
} from './schemas'
import { extractTable } from './tables'
import {
  extractConditionPhrases,
  isBoilerplateHeading,
  normalizeForFingerprint,
  normalizeWhitespace,
  sha256Hex,
} from './textUtils'

export type ExtractionOutcome = {
  title: string
  canonicalUrl?: string
  sections: DocumentSection[]
  characterCount: number
  contentHash: string
  warnings: ExtractionWarningCode[]
  faqFingerprints: string[]
}

function headingText($: CheerioAPI, el: AnyNode): string {
  return normalizeWhitespace($(el).text())
}

function isQuestionLike(text: string): boolean {
  const normalized = normalizeWhitespace(text)
  return normalized.endsWith('?') || /^(what|when|where|who|why|how|can|do|does|is|are)\b/i.test(normalized)
}

function collectListItems($: CheerioAPI, listEl: AnyNode): string[] {
  const items: string[] = []
  $(listEl)
    .children('li')
    .each((_, li) => {
      const text = normalizeWhitespace($(li).text())
      if (text.length > 0) {
        items.push(text)
      }
    })
  return items
}

function faqFingerprint(pair: FaqPair): string {
  return sha256Hex(
    `${normalizeForFingerprint(pair.question)}::${normalizeForFingerprint(pair.answer)}`,
  )
}

/**
 * Extract leaf FAQ accordion pairs. Parent category accordions (those that only
 * wrap nested items) are skipped to avoid duplicating category labels as Q&A.
 */
export function extractFaqPairs($: CheerioAPI, root: ReturnType<CheerioAPI>): FaqPair[] {
  const pairs: FaqPair[] = []

  root.find('.accordion-item').each((_, itemEl) => {
    const item = $(itemEl)
    if (item.find('.accordion-item').length > 0) {
      return
    }

    const question = normalizeWhitespace(
      item.find('.accordion-header, .accordion-button, .innr-card-title').first().text(),
    )
    const answer = normalizeWhitespace(
      item.find('.accordion-body, .res-accordion-body, .inner-content').first().text(),
    )

    if (!question || !answer) {
      return
    }
    // Policy / restricted-item accordions are not FAQ pairs.
    if (!isQuestionLike(question)) {
      return
    }
    if (normalizeForFingerprint(question) === normalizeForFingerprint(answer)) {
      return
    }

    pairs.push({ question, answer })
  })

  return pairs
}

/**
 * Walk cleaned main content and produce typed sections (headings, paragraphs,
 * lists, tables, FAQ pairs, and associated conditions). Never fabricates text.
 */
export function extractSectionsFromHtml(
  html: string,
  source: SourceManifestEntry,
): ExtractionOutcome {
  const warnings: ExtractionWarningCode[] = []
  const { $, interactiveWidgetsRemoved } = loadAndCleanHtml(html)

  if (looksLikeBlockedOrChallengePage($, html)) {
    return {
      title: source.title,
      sections: [],
      characterCount: 0,
      contentHash: sha256Hex(''),
      warnings: ['BLOCKED_RESPONSE'],
      faqFingerprints: [],
    }
  }

  if (interactiveWidgetsRemoved > 0 || source.informationalOnly) {
    warnings.push('INTERACTIVE_WIDGET_SKIPPED')
  }

  const root = selectContentRoot($)
  removeBoilerplateContainers($, root)

  const title = readDocumentTitle($) || source.title
  const canonicalUrl = readCanonicalUrl($)
  const sections: DocumentSection[] = []
  let sectionCounter = 0

  const nextId = (kind: string): string => {
    sectionCounter += 1
    return `${source.id}:${kind}:${sectionCounter}`
  }

  const pageDescription = normalizeWhitespace(root.find('.page-description').first().text())
  if (pageDescription.length > 0) {
    sections.push({
      id: nextId('note'),
      kind: 'note',
      heading: title,
      text: pageDescription,
      conditions: extractConditionPhrases(pageDescription),
    })
  }

  // FAQ pages: prefer structured Q&A pairs.
  const faqPairs = extractFaqPairs($, root)
  const faqFingerprints = faqPairs.map(faqFingerprint)
  for (const pair of faqPairs) {
    sections.push({
      id: nextId('faq'),
      kind: 'faq',
      heading: pair.question,
      text: `${pair.question}\n${pair.answer}`,
      faq: pair,
      conditions: extractConditionPhrases(pair.answer),
    })
  }

  // Non-FAQ accordion panels (e.g. restricted items, policy subsections).
  root.find('.accordion-item').each((_, itemEl) => {
    const item = $(itemEl)
    if (item.find('.accordion-item').length > 0) {
      return
    }

    const heading = normalizeWhitespace(
      item.find('.accordion-header, .accordion-button, .innr-card-title').first().text(),
    )
    if (!heading || isBoilerplateHeading(heading) || isQuestionLike(heading)) {
      return
    }

    // Skip if already captured as FAQ.
    if (faqPairs.some((pair) => normalizeForFingerprint(pair.question) === normalizeForFingerprint(heading))) {
      return
    }

    const body = item.find('.accordion-body, .res-accordion-body, .inner-content').first()
    const bodyClone = body.clone()
    bodyClone.find('table').remove()
    const text = normalizeWhitespace(bodyClone.text())
    if (!text) {
      return
    }

    sections.push({
      id: nextId('heading'),
      kind: 'heading',
      heading,
      text: `${heading}\n${text}`,
      conditions: extractConditionPhrases(text),
    })

    body.find('table').each((__, tableEl) => {
      const table = extractTable($, tableEl)
      if (!table) {
        return
      }
      sections.push({
        id: nextId('table'),
        kind: 'table',
        heading,
        text: table.textRepresentation,
        table,
        conditions: extractConditionPhrases(table.textRepresentation),
      })
    })
  })

  // Standalone headings + following sibling / parent-container content.
  root.find('h2, h3, h4').each((_, headingEl) => {
    if ($(headingEl).closest('.accordion-item, .accordion-header').length > 0) {
      return
    }

    const heading = headingText($, headingEl)
    if (!heading || isBoilerplateHeading(heading)) {
      return
    }

    const chunks: string[] = []
    const listItems: string[] = []
    let sibling = $(headingEl).next()
    while (sibling.length > 0) {
      const tag = sibling.get(0)?.tagName?.toLowerCase()
      if (!tag) {
        break
      }
      if (['h1', 'h2', 'h3', 'h4'].includes(tag)) {
        break
      }
      if (sibling.is('.accordion, .accordion-item')) {
        break
      }
      if (tag === 'ul' || tag === 'ol') {
        listItems.push(...collectListItems($, sibling.get(0) as AnyNode))
      } else if (tag === 'table') {
        const table = extractTable($, sibling.get(0) as AnyNode)
        if (table) {
          sections.push({
            id: nextId('table'),
            kind: 'table',
            heading,
            text: table.textRepresentation,
            table,
            conditions: extractConditionPhrases(table.textRepresentation),
          })
        }
      } else {
        const text = normalizeWhitespace(sibling.text())
        if (text.length > 0 && !isBoilerplateHeading(text)) {
          chunks.push(text)
        }
      }
      sibling = sibling.next()
    }

    // AEM often nests the body copy beside the heading inside a shared parent.
    if (chunks.length === 0 && listItems.length === 0) {
      const parent = $(headingEl).parent()
      const parentClone = parent.clone()
      parentClone.find('h1, h2, h3, h4, table, script, style, nav, footer').remove()
      const parentText = normalizeWhitespace(parentClone.text())
      if (parentText.length > 0 && normalizeForFingerprint(parentText) !== normalizeForFingerprint(heading)) {
        chunks.push(parentText)
      }
    }

    if (listItems.length > 0) {
      sections.push({
        id: nextId('list'),
        kind: 'list',
        heading,
        text: [heading, ...listItems.map((item) => `- ${item}`)].join('\n'),
        listItems,
        conditions: extractConditionPhrases(listItems.join(' ')),
      })
    }

    const paragraphText = normalizeWhitespace(chunks.join('\n'))
    if (paragraphText.length > 0) {
      sections.push({
        id: nextId('paragraph'),
        kind: 'paragraph',
        heading,
        text: `${heading}\n${paragraphText}`,
        conditions: extractConditionPhrases(paragraphText),
      })
    }
  })

  // Last-resort informational capture for sparse portals (never fabricate text).
  if (sections.length === 0) {
    const fallbackClone = root.clone()
    fallbackClone.find('table').remove()
    const fallbackText = normalizeWhitespace(fallbackClone.text())
    if (fallbackText.length >= MIN_MEANINGFUL_CHAR_COUNT) {
      sections.push({
        id: nextId('paragraph'),
        kind: 'paragraph',
        heading: title,
        text: fallbackText,
        conditions: extractConditionPhrases(fallbackText),
      })
    }
  }

  // Orphan tables not already captured under a heading walk / accordion.
  const capturedTableTexts = new Set(
    sections.filter((section) => section.kind === 'table').map((section) => section.text),
  )
  root.find('table').each((_, tableEl) => {
    if ($(tableEl).closest('.accordion-item').length > 0) {
      // Accordion tables are handled above.
      return
    }
    const table = extractTable($, tableEl)
    if (!table || capturedTableTexts.has(table.textRepresentation)) {
      return
    }
    sections.push({
      id: nextId('table'),
      kind: 'table',
      text: table.textRepresentation,
      table,
      conditions: extractConditionPhrases(table.textRepresentation),
    })
  })

  // Deduplicate identical section bodies within the same document.
  const seenBodies = new Set<string>()
  const dedupedSections: DocumentSection[] = []
  for (const section of sections) {
    const key = normalizeForFingerprint(section.text)
    if (seenBodies.has(key)) {
      continue
    }
    seenBodies.add(key)
    dedupedSections.push(section)
  }

  const characterCount = dedupedSections.reduce((sum, section) => sum + section.text.length, 0)
  const contentHash = sha256Hex(
    dedupedSections.map((section) => section.text).join('\n---\n'),
  )

  if (dedupedSections.length === 0 || characterCount === 0) {
    warnings.push('EMPTY_DOCUMENT')
  }

  if (source.informationalOnly && characterCount > 0 && characterCount < 400) {
    warnings.push('SPARSE_INFORMATIONAL_PAGE')
  }

  return {
    title,
    canonicalUrl,
    sections: dedupedSections,
    characterCount,
    contentHash,
    warnings: [...new Set(warnings)],
    faqFingerprints,
  }
}
