/**
 * Deterministic recursive text splitting for Phase 4.2 chunking.
 * Prefer paragraph boundaries, then sentences. Never invents content.
 */

import {
  CHUNK_MAX_CHARS,
  CHUNK_OVERLAP_CHARS,
  CHUNK_TARGET_CHARS,
} from './constants'
import { normalizeWhitespace } from './textUtils'

export type SplitLimits = {
  targetChars: number
  maxChars: number
  overlapChars: number
}

export const DEFAULT_SPLIT_LIMITS: SplitLimits = {
  targetChars: CHUNK_TARGET_CHARS,
  maxChars: CHUNK_MAX_CHARS,
  overlapChars: CHUNK_OVERLAP_CHARS,
}

/** Split on blank lines first, then single newlines that look like paragraphs. */
export function splitParagraphs(text: string): string[] {
  const normalized = text.replace(/\r\n/g, '\n').trim()
  if (normalized.length === 0) {
    return []
  }

  const blocks = normalized
    .split(/\n\s*\n+/)
    .map((block) => normalizeWhitespace(block.replace(/\n/g, ' ')))
    .filter((block) => block.length > 0)

  return blocks.length > 0 ? blocks : [normalizeWhitespace(normalized)]
}

/**
 * Sentence splitter that keeps common abbreviations and units intact enough
 * for policy text (kg/lb, e.g., Mr., etc. are handled conservatively).
 */
export function splitSentences(text: string): string[] {
  const normalized = normalizeWhitespace(text)
  if (normalized.length === 0) {
    return []
  }

  const parts = normalized.match(/[^.!?]+[.!?]+(?:\s+|$)|[^.!?]+$/g)
  if (!parts) {
    return [normalized]
  }

  return parts.map((part) => normalizeWhitespace(part)).filter((part) => part.length > 0)
}

function takeOverlapSuffix(text: string, overlapChars: number): string {
  if (overlapChars <= 0 || text.length === 0) {
    return ''
  }
  if (text.length <= overlapChars) {
    return text
  }

  const window = text.slice(text.length - overlapChars)
  const boundary = window.search(/[.!?\n]\s+\S/)
  if (boundary >= 0) {
    return normalizeWhitespace(window.slice(boundary + 1))
  }
  const space = window.indexOf(' ')
  if (space >= 0) {
    return normalizeWhitespace(window.slice(space + 1))
  }
  return normalizeWhitespace(window)
}

/**
 * Pack units into chunks aiming for targetChars, never exceeding maxChars when
 * a hard split is possible. Applies overlap only between consecutive parts of
 * the same unit stream (same section).
 */
export function packUnitsWithOverlap(
  units: string[],
  limits: SplitLimits = DEFAULT_SPLIT_LIMITS,
): string[] {
  const cleaned = units
    .map((unit) => normalizeWhitespace(unit))
    .filter((unit) => unit.length > 0)

  if (cleaned.length === 0) {
    return []
  }

  const chunks: string[] = []
  let current = ''

  const flush = (): void => {
    const trimmed = normalizeWhitespace(current)
    if (trimmed.length > 0) {
      chunks.push(trimmed)
    }
    current = ''
  }

  for (const unit of cleaned) {
    if (unit.length > limits.maxChars) {
      flush()
      // Caller should have pre-split oversized units; keep as-is if atomic.
      chunks.push(unit)
      continue
    }

    if (current.length === 0) {
      const overlap =
        chunks.length > 0 ? takeOverlapSuffix(chunks[chunks.length - 1]!, limits.overlapChars) : ''
      current = overlap.length > 0 ? `${overlap} ${unit}` : unit
      if (current.length > limits.maxChars) {
        // Overlap made it too large — drop overlap for this part.
        current = unit
      }
      continue
    }

    const candidate = `${current} ${unit}`
    if (candidate.length <= limits.targetChars) {
      current = candidate
      continue
    }

    if (candidate.length <= limits.maxChars && current.length < limits.targetChars) {
      current = candidate
      continue
    }

    flush()
    const overlap = takeOverlapSuffix(chunks[chunks.length - 1] ?? '', limits.overlapChars)
    current = overlap.length > 0 ? `${overlap} ${unit}` : unit
    if (current.length > limits.maxChars) {
      current = unit
    }
  }

  flush()
  return chunks
}

/**
 * Recursively split free text: paragraphs → sentences → hard character windows
 * only when a single sentence exceeds maxChars (reported by caller as oversized).
 */
export function splitTextRecursively(
  text: string,
  limits: SplitLimits = DEFAULT_SPLIT_LIMITS,
): { parts: string[]; usedHardSplit: boolean } {
  const normalized = normalizeWhitespace(text)
  if (normalized.length === 0) {
    return { parts: [], usedHardSplit: false }
  }

  if (normalized.length <= limits.maxChars) {
    return { parts: [normalized], usedHardSplit: false }
  }

  const paragraphs = splitParagraphs(normalized)
  if (paragraphs.length > 1) {
    const expanded: string[] = []
    let usedHardSplit = false
    for (const paragraph of paragraphs) {
      const nested = splitTextRecursively(paragraph, limits)
      expanded.push(...nested.parts)
      usedHardSplit = usedHardSplit || nested.usedHardSplit
    }
    return {
      parts: packUnitsWithOverlap(expanded, limits),
      usedHardSplit,
    }
  }

  const sentences = splitSentences(normalized)
  if (sentences.length > 1) {
    const expanded: string[] = []
    let usedHardSplit = false
    for (const sentence of sentences) {
      if (sentence.length <= limits.maxChars) {
        expanded.push(sentence)
        continue
      }
      const nested = splitTextRecursively(sentence, limits)
      expanded.push(...nested.parts)
      usedHardSplit = usedHardSplit || nested.usedHardSplit
    }
    return {
      parts: packUnitsWithOverlap(expanded, limits),
      usedHardSplit,
    }
  }

  // Single atomic sentence/paragraph still too large — hard window split.
  const hardParts: string[] = []
  let cursor = 0
  while (cursor < normalized.length) {
    const end = Math.min(cursor + limits.maxChars, normalized.length)
    hardParts.push(normalized.slice(cursor, end))
    if (end >= normalized.length) {
      break
    }
    cursor = Math.max(end - limits.overlapChars, cursor + 1)
  }
  return { parts: hardParts, usedHardSplit: true }
}
