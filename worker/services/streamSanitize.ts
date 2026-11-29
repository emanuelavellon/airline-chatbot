/**
 * Incremental sanitizer for streamed model text.
 *
 * Invariant (Phase 5.1.1): concatenation of every value returned from `push()` /
 * `finish().emit` MUST equal `finish().visibleReply` exactly. The accumulated
 * emitted string is the single source of truth for `done.reply` — never
 * recompute a competing sanitized copy from raw with trim/strip that can diverge.
 */

import { POLICY_GROUNDING_TRAILER_PATTERN } from './groundingStatus'

/** Longest grounding trailer body (without leading whitespace). */
const GROUNDING_TRAILER_BODY = '[[maharaja_grounding:insufficient]]'

const CLOSED_THOUGHT_TAG_PATTERN =
  /<(?:\/)?(?:dom_)?(?:thought|thinking)\b[^>]*>[\s\S]*?<\/(?:dom_)?(?:thought|thinking)>/gi

const UNCLOSED_THOUGHT_OPEN_PATTERN =
  /<(?:dom_)?(?:thought|thinking)\b[^>]*>(?![\s\S]*?<\/(?:dom_)?(?:thought|thinking)>)/i

/** Incomplete open/close tag prefixes held back until complete or stream ends. */
const MARKER_PREFIXES = [
  '<dom_thought',
  '</dom_thought',
  '<thought',
  '</thought',
  '<thinking',
  '</thinking',
  'dom_thought',
  '/dom_thought',
] as const

export interface StreamSanitizeFlushResult {
  /** Safe leftover text to emit (may be empty). */
  readonly emit: string
  /**
   * Canonical user-visible reply — identical to all emitted text including this flush.
   * This is what `done.reply` must use.
   */
  readonly visibleReply: string
}

function holdbackLength(text: string): number {
  let hold = 0
  const lower = text.toLowerCase()

  // Unclosed thought/thinking open tag: hold from the tag to the end.
  const unclosed = text.match(UNCLOSED_THOUGHT_OPEN_PATTERN)
  if (unclosed && unclosed.index !== undefined) {
    hold = Math.max(hold, text.length - unclosed.index)
  }

  for (const candidate of MARKER_PREFIXES) {
    const max = Math.min(candidate.length, lower.length)
    for (let len = max; len >= 1; len -= 1) {
      if (lower.endsWith(candidate.slice(0, len))) {
        hold = Math.max(hold, len)
        break
      }
    }
  }
  if (lower.endsWith('<')) hold = Math.max(hold, 1)

  const bareTail = lower.match(
    /(?:^|[\s/])(d|do|dom|dom_|dom_t|dom_th|dom_tho|dom_thou|dom_thoug|dom_thought)$/,
  )
  if (bareTail?.[1]) hold = Math.max(hold, bareTail[1].length)

  // Grounding trailer: hold from the start of `[[` (not lastIndexOf '[' — that
  // points at the second bracket of `[[` and incorrectly releases preceding newlines).
  const trailerStart = lower.lastIndexOf('[[maharaja_grounding:')
  const partialTrailer = findPartialTrailerHold(lower)
  if (trailerStart >= 0) {
    // Include whitespace immediately before the trailer (matches grounding pattern).
    let from = trailerStart
    while (from > 0 && /\s/.test(text[from - 1]!)) {
      from -= 1
    }
    hold = Math.max(hold, text.length - from)
  } else if (partialTrailer > 0) {
    // Also hold whitespace before a partial trailer prefix (e.g. "\n\n[").
    let from = text.length - partialTrailer
    while (from > 0 && /\s/.test(text[from - 1]!)) {
      from -= 1
    }
    hold = Math.max(hold, text.length - from)
  }

  // Hold trailing whitespace so a late trailer (or its leading newlines) is not
  // released before we know whether a trailer follows.
  const trailingWs = text.match(/\s+$/)
  if (trailingWs) {
    hold = Math.max(hold, trailingWs[0].length)
  }

  return hold
}

/** Hold length when the trailing text is a proper prefix of `[[maharaja_grounding:…`. */
function findPartialTrailerHold(lower: string): number {
  const needle = '[[maharaja_grounding:'
  const max = Math.min(needle.length, lower.length)
  for (let len = max; len >= 1; len -= 1) {
    if (lower.endsWith(needle.slice(0, len))) return len
  }
  // A trailing '[' may start '[['
  if (lower.endsWith('[')) return 1
  return 0
}

/**
 * Strip a complete grounding trailer (and its leading whitespace) from the end
 * of pending text. Incomplete trailers are left for holdback / finish discard.
 */
function stripCompleteGroundingTrailer(text: string): string {
  const match = POLICY_GROUNDING_TRAILER_PATTERN.exec(text)
  if (!match || match.index === undefined) return text
  // Only strip when the match is at the end (pattern already anchors with $).
  return text.slice(0, match.index)
}

function stripCompleteMarkers(text: string): string {
  // Remove complete markers only. Do not trim or rewrite unrelated prose.
  // Collapse spaces solely where a marker removal can leave a double gap.
  return text
    .replace(CLOSED_THOUGHT_TAG_PATTERN, '')
    .replace(/(?:^|\s)(?:\/)?dom_thought(?=\s|$)/gi, (match) => (/^\s/.test(match) ? ' ' : ''))
    .replace(/[ \t]{2,}/g, ' ')
}

/** Drop incomplete marker / trailer prefixes that never completed before EOS. */
function discardIncompleteSuffix(text: string): string {
  let result = text

  // Incomplete thought open tag through EOS.
  result = result.replace(/<(?:\/)?(?:dom_)?(?:thought|thinking)\b[^>]*>[\s\S]*$/i, '')

  // Incomplete bare dom_thought prefix at EOS.
  result = result.replace(/(?:^|[\s/])(?:\/)?dom_thought$/i, (match) =>
    /^\s/.test(match) || match.startsWith('/') ? match[0]! : '',
  )
  result = result.replace(/(?:^|[\s/])(?:\/)?dom_t(?:h(?:o(?:u(?:g(?:h(?:t)?)?)?)?)?)?$/i, (match) =>
    /^\s/.test(match) || match.startsWith('/') ? match[0]! : '',
  )

  // Incomplete grounding trailer prefix at EOS (including a lone '[' / '[[…').
  const lower = result.toLowerCase()
  const partial = findPartialTrailerHold(lower)
  if (partial > 0) {
    result = result.slice(0, result.length - partial)
  }
  // Partial `[[maharaja_grounding:…` without closing `]]` — drop from `[[`.
  const openTrailer = lower.lastIndexOf('[[maharaja_grounding:')
  if (openTrailer >= 0 && !/\[\[maharaja_grounding:(supported|insufficient)\]\]\s*$/i.test(result)) {
    let from = openTrailer
    while (from > 0 && /\s/.test(result[from - 1]!)) from -= 1
    result = result.slice(0, from)
  }

  return result
}

/**
 * Stateful filter: push model deltas, receive only client-safe text.
 * Call `finish()` once the upstream stream ends.
 */
export class StreamTextSanitizer {
  /** Full raw model text (for grounding-status parsing by callers). */
  private raw = ''
  /** Text not yet released to the client. */
  private pending = ''
  /** Concatenation of every client-visible emission — canonical done.reply. */
  private emitted = ''

  /** Raw accumulation (read-only for grounding trailer status parsing). */
  getRawAccumulated(): string {
    return this.raw
  }

  push(delta: string): string {
    if (!delta) return ''
    this.raw += delta
    this.pending += delta

    this.pending = stripCompleteMarkers(this.pending)
    this.pending = stripCompleteGroundingTrailer(this.pending)

    return this.releaseSafePrefix()
  }

  /**
   * Flush remaining safe text. `visibleReply` is exactly the concatenation of
   * all prior `push()` return values plus `emit` — no re-trim / re-strip of
   * already-emitted prose.
   */
  finish(): StreamSanitizeFlushResult {
    this.pending = stripCompleteMarkers(this.pending)
    this.pending = stripCompleteGroundingTrailer(this.pending)
    this.pending = discardIncompleteSuffix(this.pending)

    let emit = this.pending
    this.pending = ''
    if (emit && /[ \t]$/.test(this.emitted) && /^[ \t]/.test(emit)) {
      emit = emit.replace(/^[ \t]+/, '')
    }
    if (emit) {
      this.emitted += emit
    }

    return {
      emit,
      visibleReply: this.emitted,
    }
  }

  getEmittedReply(): string {
    return this.emitted
  }

  private releaseSafePrefix(): string {
    const hold = holdbackLength(this.pending)
    if (hold >= this.pending.length) return ''

    let release = this.pending.slice(0, this.pending.length - hold)
    this.pending = this.pending.slice(release.length)
    if (!release) return ''

    // After marker removal, pending may start with a gap space while emitted already
    // ends with whitespace ("Cabin " + " is" → avoid "Cabin  is"). Do not strip newlines.
    if (/[ \t]$/.test(this.emitted) && /^[ \t]/.test(release)) {
      release = release.replace(/^[ \t]+/, '')
      if (!release) return ''
    }

    this.emitted += release
    return release
  }
}

/** Exported for tests — trailer body length used in holdback calculations. */
export const STREAM_GROUNDING_TRAILER_BODY_LENGTH = GROUNDING_TRAILER_BODY.length
