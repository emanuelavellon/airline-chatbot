/**
 * Structure-aware conversion of a single policy document section into chunks.
 * Preserves FAQ pairs, table headers/rows, conditions, and heading hierarchy.
 */

import {
  CHUNK_MAX_CHARS,
  CHUNK_OVERLAP_CHARS,
  CHUNK_TARGET_CHARS,
} from './constants'
import {
  DEFAULT_SPLIT_LIMITS,
  packUnitsWithOverlap,
  splitTextRecursively,
  type SplitLimits,
} from './chunkSplit'
import type {
  ChunkWarningCode,
  DocumentSection,
  PolicyChunk,
  PolicyDocument,
} from './schemas'
import { normalizeWhitespace, sha256Hex } from './textUtils'

export type DraftChunk = Omit<PolicyChunk, 'chunkIndex'>

function buildHeadingPath(document: PolicyDocument, section: DocumentSection): string[] {
  const path = [document.title]
  if (section.heading && normalizeWhitespace(section.heading) !== normalizeWhitespace(document.title)) {
    path.push(section.heading)
  }
  return path
}

function formatConditions(conditions: string[] | undefined): string {
  if (!conditions || conditions.length === 0) {
    return ''
  }
  return `Conditions: ${conditions.join('; ')}`
}

function buildEmbeddingText(headingPath: string[], body: string): string {
  const header = headingPath.join(' > ')
  return normalizeWhitespace(`${header}\n${body}`)
}

function withConditions(body: string, conditions: string[] | undefined): string {
  const conditionBlock = formatConditions(conditions)
  if (!conditionBlock) {
    return normalizeWhitespace(body)
  }
  // Keep critical policy conditions attached to their context.
  if (body.includes(conditionBlock)) {
    return normalizeWhitespace(body)
  }
  return normalizeWhitespace(`${body}\n${conditionBlock}`)
}

function makeDraft(options: {
  document: PolicyDocument
  section: DocumentSection
  partIndex: number
  text: string
  warnings: ChunkWarningCode[]
  limits: SplitLimits
}): DraftChunk {
  const headingPath = buildHeadingPath(options.document, options.section)
  const text = normalizeWhitespace(options.text)
  const embeddingText = buildEmbeddingText(headingPath, text)
  const warnings = [...options.warnings]
  if (text.length > options.limits.maxChars) {
    warnings.push('OVERSIZED_ATOMIC_CHUNK')
  }

  const id = `${options.document.id}:${options.section.id}:p${options.partIndex}`
  return {
    id,
    documentId: options.document.id,
    title: options.document.title,
    headingPath,
    category: options.document.category,
    sourceUrl: options.document.sourceUrl,
    language: options.document.language,
    characterCount: text.length,
    retrievedAt: options.document.retrievedAt,
    contentHash: sha256Hex(text),
    sectionId: options.section.id,
    sectionKind: options.section.kind,
    text,
    embeddingText,
    warnings: [...new Set(warnings)],
    provenance: [
      {
        documentId: options.document.id,
        sectionId: options.section.id,
        sourceUrl: options.document.sourceUrl,
        title: options.document.title,
      },
    ],
    contentReuse: options.document.contentReuse,
  }
}

/**
 * Split a table by whole rows while repeating headers. Never splits a row.
 */
export function chunkTableSection(
  document: PolicyDocument,
  section: DocumentSection,
  limits: SplitLimits = DEFAULT_SPLIT_LIMITS,
): DraftChunk[] {
  const table = section.table
  if (!table) {
    return chunkPlainSection(document, section, limits)
  }

  const headerLine =
    table.headers.length > 0 ? table.headers.join(' | ') : ''
  const caption = table.caption ? `Caption: ${table.caption}` : ''
  const prefaceParts = [caption, headerLine].filter((part) => part.length > 0)
  const preface = prefaceParts.join('\n')

  const rowLines = table.rows
    .map((row) => row.join(' | '))
    .map((line) => normalizeWhitespace(line))
    .filter((line) => line.length > 0)

  if (rowLines.length === 0) {
    const body = withConditions(
      preface || section.text,
      section.conditions,
    )
    return [
      makeDraft({
        document,
        section,
        partIndex: 0,
        text: body,
        warnings: body.length > limits.maxChars ? ['OVERSIZED_ATOMIC_CHUNK'] : [],
        limits,
      }),
    ]
  }

  // Fit as many whole rows as possible under target/max with repeated headers.
  const groups: string[][] = []
  let currentRows: string[] = []

  const groupText = (rows: string[]): string => {
    const parts = [...prefaceParts, ...rows]
    return withConditions(parts.join('\n'), section.conditions)
  }

  for (const row of rowLines) {
    const candidateRows = [...currentRows, row]
    const candidateText = groupText(candidateRows)
    const singleRowText = groupText([row])

    if (singleRowText.length > limits.maxChars) {
      if (currentRows.length > 0) {
        groups.push(currentRows)
        currentRows = []
      }
      // Atomic oversized row — keep intact with headers + conditions.
      groups.push([row])
      continue
    }

    if (currentRows.length === 0) {
      currentRows = [row]
      continue
    }

    if (candidateText.length <= limits.targetChars) {
      currentRows = candidateRows
      continue
    }

    if (candidateText.length <= limits.maxChars) {
      currentRows = candidateRows
      continue
    }

    groups.push(currentRows)
    currentRows = [row]
  }

  if (currentRows.length > 0) {
    groups.push(currentRows)
  }

  const drafts: DraftChunk[] = []
  for (let index = 0; index < groups.length; index += 1) {
    const rows = groups[index]!
    const text = groupText(rows)
    const warnings: ChunkWarningCode[] = []
    if (groups.length > 1) {
      warnings.push('TABLE_SPLIT_BY_ROWS')
    }
    if (text.length > limits.maxChars) {
      warnings.push('OVERSIZED_ATOMIC_CHUNK')
    }
    drafts.push(
      makeDraft({
        document,
        section,
        partIndex: index,
        text,
        warnings,
        limits,
      }),
    )
  }
  return drafts
}

/**
 * Keep FAQ question attached to every answer part when the answer is split.
 */
export function chunkFaqSection(
  document: PolicyDocument,
  section: DocumentSection,
  limits: SplitLimits = DEFAULT_SPLIT_LIMITS,
): DraftChunk[] {
  const question =
    section.faq?.question ??
    section.heading ??
    'Question'
  const answer = section.faq?.answer ?? section.text
  const answerBody = withConditions(answer, section.conditions)
  const full = normalizeWhitespace(`Q: ${question}\nA: ${answerBody}`)

  if (full.length <= limits.maxChars) {
    return [
      makeDraft({
        document,
        section,
        partIndex: 0,
        text: full,
        warnings: [],
        limits,
      }),
    ]
  }

  const prefix = `Q: ${question}\nA: `
  const available = Math.max(200, limits.maxChars - prefix.length)
  const splitLimits: SplitLimits = {
    ...limits,
    maxChars: available,
    targetChars: Math.min(limits.targetChars, available),
  }
  const { parts, usedHardSplit } = splitTextRecursively(answerBody, splitLimits)
  const drafts: DraftChunk[] = []

  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index]!
    const text = normalizeWhitespace(`${prefix}${part}`)
    const warnings: ChunkWarningCode[] = ['FAQ_ANSWER_SPLIT']
    if (usedHardSplit || text.length > limits.maxChars) {
      warnings.push('OVERSIZED_ATOMIC_CHUNK')
    }
    if (text.length > limits.maxChars) {
      warnings.push('OVERSIZED_AFTER_SPLIT')
    }
    drafts.push(
      makeDraft({
        document,
        section,
        partIndex: index,
        text,
        warnings,
        limits,
      }),
    )
  }
  return drafts
}

export function chunkPlainSection(
  document: PolicyDocument,
  section: DocumentSection,
  limits: SplitLimits = DEFAULT_SPLIT_LIMITS,
): DraftChunk[] {
  let body = section.text
  if (section.listItems && section.listItems.length > 0) {
    // Prefer structured list items so we never split mid-item when packing.
    const listBlock = section.listItems.map((item) => `- ${item}`).join('\n')
    const headingPrefix = section.heading ? `${section.heading}\n` : ''
    body = `${headingPrefix}${listBlock}`
  }

  body = withConditions(body, section.conditions)

  if (section.listItems && section.listItems.length > 0) {
    const headingPrefix = section.heading ? `${section.heading}` : ''
    const units = section.listItems.map((item) => `- ${item}`)
    const packedUnits =
      headingPrefix.length > 0
        ? packListWithHeading(headingPrefix, units, section.conditions, limits)
        : packUnitsWithOverlap(
            units.map((unit) => withConditions(unit, section.conditions)),
            limits,
          )

    return packedUnits.map((text, index) =>
      makeDraft({
        document,
        section,
        partIndex: index,
        text,
        warnings:
          text.length > limits.maxChars ? ['OVERSIZED_ATOMIC_CHUNK'] : [],
        limits,
      }),
    )
  }

  if (body.length <= limits.maxChars) {
    return [
      makeDraft({
        document,
        section,
        partIndex: 0,
        text: body,
        warnings: [],
        limits,
      }),
    ]
  }

  const { parts, usedHardSplit } = splitTextRecursively(body, limits)
  return parts.map((part, index) => {
    const warnings: ChunkWarningCode[] = []
    if (usedHardSplit || part.length > limits.maxChars) {
      warnings.push('OVERSIZED_ATOMIC_CHUNK')
    }
    if (part.length > limits.maxChars) {
      warnings.push('OVERSIZED_AFTER_SPLIT')
    }
    return makeDraft({
      document,
      section,
      partIndex: index,
      text: part,
      warnings,
      limits,
    })
  })
}

function packListWithHeading(
  heading: string,
  units: string[],
  conditions: string[] | undefined,
  limits: SplitLimits,
): string[] {
  const groups: string[] = []
  let currentItems: string[] = []

  const render = (items: string[]): string =>
    withConditions([heading, ...items].join('\n'), conditions)

  for (const unit of units) {
    const candidateItems = [...currentItems, unit]
    const candidate = render(candidateItems)
    const alone = render([unit])

    if (alone.length > limits.maxChars) {
      if (currentItems.length > 0) {
        groups.push(render(currentItems))
        currentItems = []
      }
      groups.push(alone)
      continue
    }

    if (currentItems.length === 0) {
      currentItems = [unit]
      continue
    }

    if (candidate.length <= limits.targetChars) {
      currentItems = candidateItems
      continue
    }

    if (candidate.length <= limits.maxChars) {
      currentItems = candidateItems
      continue
    }

    groups.push(render(currentItems))
    currentItems = [unit]
  }

  if (currentItems.length > 0) {
    groups.push(render(currentItems))
  }
  return groups
}

export function chunkSection(
  document: PolicyDocument,
  section: DocumentSection,
  limits: SplitLimits = {
    targetChars: CHUNK_TARGET_CHARS,
    maxChars: CHUNK_MAX_CHARS,
    overlapChars: CHUNK_OVERLAP_CHARS,
  },
): DraftChunk[] {
  if (section.kind === 'table' || section.table) {
    return chunkTableSection(document, section, limits)
  }
  if (section.kind === 'faq' || section.faq) {
    return chunkFaqSection(document, section, limits)
  }
  return chunkPlainSection(document, section, limits)
}

export function chunkDocument(
  document: PolicyDocument,
  limits: SplitLimits = DEFAULT_SPLIT_LIMITS,
): DraftChunk[] {
  const drafts: DraftChunk[] = []
  for (const section of document.sections) {
    const sectionChunks = chunkSection(document, section, limits)
    for (const draft of sectionChunks) {
      if (draft.text.trim().length === 0) {
        continue
      }
      drafts.push(draft)
    }
  }
  return drafts
}
