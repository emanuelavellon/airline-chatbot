import { createHash } from 'node:crypto'
import { BOILERPLATE_HEADING_PATTERNS } from './constants'

/** Collapse whitespace and trim for stable comparisons and storage. */
export function normalizeWhitespace(value: string): string {
  return value.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim()
}

/** Lowercase + whitespace-normalized form used for dedupe fingerprints. */
export function normalizeForFingerprint(value: string): string {
  return normalizeWhitespace(value).toLowerCase()
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex')
}

export function isBoilerplateHeading(heading: string): boolean {
  const normalized = normalizeForFingerprint(heading)
  if (normalized.length === 0) {
    return true
  }
  return BOILERPLATE_HEADING_PATTERNS.some((pattern) => pattern.test(normalized))
}

/**
 * Extract policy-condition phrases often attached to allowances and fees.
 * Preserves units and fare-class wording; does not invent missing values.
 */
export function extractConditionPhrases(text: string): string[] {
  const normalized = normalizeWhitespace(text)
  if (normalized.length === 0) {
    return []
  }

  const phrases: string[] = []
  const patterns: RegExp[] = [
    /\b(?:except|excluding|unless|subject to|applicable (?:only )?to|not applicable|only (?:for|on|when)|provided that|depending on)\b[^.]{0,180}/gi,
    /\b(?:economy|premium economy|business|first)\b[^.]{0,120}/gi,
    /\b(?:kg|lb|cm|in)\b[^.]{0,80}/gi,
  ]

  for (const pattern of patterns) {
    const matches = normalized.match(pattern)
    if (!matches) {
      continue
    }
    for (const match of matches) {
      const phrase = normalizeWhitespace(match)
      if (phrase.length >= 8 && !phrases.includes(phrase)) {
        phrases.push(phrase)
      }
    }
  }

  return phrases.slice(0, 12)
}

/**
 * Jaccard similarity over word tokens for near-duplicate FAQ / policy text.
 */
export function jaccardSimilarity(a: string, b: string): number {
  const tokensA = new Set(normalizeForFingerprint(a).split(' ').filter(Boolean))
  const tokensB = new Set(normalizeForFingerprint(b).split(' ').filter(Boolean))
  if (tokensA.size === 0 || tokensB.size === 0) {
    return 0
  }

  let intersection = 0
  for (const token of tokensA) {
    if (tokensB.has(token)) {
      intersection += 1
    }
  }
  const union = tokensA.size + tokensB.size - intersection
  return union === 0 ? 0 : intersection / union
}
