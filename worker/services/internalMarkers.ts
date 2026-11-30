/**
 * Shared stripping / holdback helpers for leaked model control markers.
 *
 * Gemma 4 uses channel control tokens for internal thinking:
 *   `<|channel>thought … <channel|>`
 * Larger instruct variants may emit a ghost closing `<channel|>` even when
 * thinking mode is off (see Gemma thinking docs). These must never reach clients.
 *
 * Phase 6.2.2 — also covers legacy thought / dom_thought leaks.
 */

/** Closed `<thought>` / `<thinking>` / `<dom_thought>` blocks. */
export const CLOSED_THOUGHT_TAG_PATTERN =
  /<(?:\/)?(?:dom_)?(?:thought|thinking)\b[^>]*>[\s\S]*?<\/(?:dom_)?(?:thought|thinking)>/gi

/** Unclosed thought open tag through end of string. */
export const UNCLOSED_THOUGHT_OPEN_PATTERN =
  /<(?:\/)?(?:dom_)?(?:thought|thinking)\b[^>]*>(?![\s\S]*?<\/(?:dom_)?(?:thought|thinking)>)/i

/** Bare leaked `dom_thought` tokens (word-boundary safe). */
export const BARE_DOM_THOUGHT_PATTERN = /(?:^|\s)(?:\/)?dom_thought(?=\s|$)/gi

/**
 * Complete Gemma channel blocks: `<|channel>…<channel|>`.
 * Content between the tokens is internal and must be discarded.
 */
export const CLOSED_CHANNEL_BLOCK_PATTERN = /<\|channel>[\s\S]*?<channel\|>/gi

/** Orphan channel close token (observed live leak in Phase 6.2.1). */
export const ORPHAN_CHANNEL_CLOSE_PATTERN = /<channel\|>/g

/** Orphan channel open token without a matching close (after complete blocks removed). */
export const ORPHAN_CHANNEL_OPEN_PATTERN = /<\|channel>/g

/** Gemma thinking-mode enable token if it ever leaks into content. */
export const THINK_CONTROL_TOKEN_PATTERN = /<\|think\|>/g

/**
 * Prefixes held back across stream chunk boundaries until complete or discarded.
 * Longer prefixes are checked first via the shared holdback helper.
 */
export const INTERNAL_MARKER_PREFIXES = [
  '<|channel>',
  '<channel|>',
  '<|channel',
  '<channel|',
  '<|think|>',
  '<|think|',
  '<|think',
  '<dom_thought',
  '</dom_thought',
  '<thought',
  '</thought',
  '<thinking',
  '</thinking',
  'dom_thought',
  '/dom_thought',
  '<|',
] as const

export type StripCompleteInternalMarkersOptions = {
  /**
   * When false (streaming push path), keep `<|channel>` so an in-progress
   * thought block can still be held back until `<channel|>` arrives.
   * Orphan opens are discarded at finish via `discardIncompleteInternalMarkerSuffix`.
   */
  readonly stripOrphanChannelOpens?: boolean
}

/**
 * Strip complete internal markers from pending text.
 * Does not trim unrelated prose; only collapses accidental double ASCII spaces
 * created by marker removal.
 */
export function stripCompleteInternalMarkers(
  text: string,
  options: StripCompleteInternalMarkersOptions = {},
): string {
  const stripOrphanChannelOpens = options.stripOrphanChannelOpens !== false

  let result = text
    .replace(CLOSED_CHANNEL_BLOCK_PATTERN, '')
    // Safe anytime: Gemma may emit a ghost close token with no open block.
    .replace(ORPHAN_CHANNEL_CLOSE_PATTERN, '')

  if (stripOrphanChannelOpens) {
    result = result.replace(ORPHAN_CHANNEL_OPEN_PATTERN, '')
  }

  return result
    .replace(THINK_CONTROL_TOKEN_PATTERN, '')
    .replace(CLOSED_THOUGHT_TAG_PATTERN, '')
    .replace(BARE_DOM_THOUGHT_PATTERN, (match) => (/^\s/.test(match) ? ' ' : ''))
    .replace(/[ \t]{2,}/g, ' ')
}

/**
 * Drop incomplete marker prefixes that never completed before end-of-stream.
 * Grounding trailers are handled separately by the stream sanitizer.
 */
export function discardIncompleteInternalMarkerSuffix(text: string): string {
  let result = text

  // Incomplete channel block: open without close through EOS.
  result = result.replace(/<\|channel>[\s\S]*$/i, '')
  // Incomplete channel close / open prefixes at EOS.
  result = result.replace(/<channel\|?$/i, '')
  result = result.replace(/<\|(?:c(?:h(?:a(?:n(?:n(?:e(?:l)?)?)?)?)?)?)?$/i, '')
  result = result.replace(/<\|think\|?$/i, '')

  // Incomplete thought open tag through EOS.
  result = result.replace(/<(?:\/)?(?:dom_)?(?:thought|thinking)\b[^>]*>[\s\S]*$/i, '')

  // Incomplete bare dom_thought prefix at EOS.
  result = result.replace(/(?:^|[\s/])(?:\/)?dom_thought$/i, (match) =>
    /^\s/.test(match) || match.startsWith('/') ? match[0]! : '',
  )
  result = result.replace(
    /(?:^|[\s/])(?:\/)?dom_t(?:h(?:o(?:u(?:g(?:h(?:t)?)?)?)?)?)?$/i,
    (match) => (/^\s/.test(match) || match.startsWith('/') ? match[0]! : ''),
  )

  return result
}

/**
 * Additional holdback length for incomplete internal-marker prefixes at the
 * end of pending stream text (channel / thought / bare dom_thought).
 */
export function internalMarkerHoldbackLength(text: string): number {
  let hold = 0
  const lower = text.toLowerCase()

  const unclosedThought = text.match(UNCLOSED_THOUGHT_OPEN_PATTERN)
  if (unclosedThought && unclosedThought.index !== undefined) {
    hold = Math.max(hold, text.length - unclosedThought.index)
  }

  // Unclosed channel open through EOS — hold from `<|channel>`.
  const channelOpen = lower.lastIndexOf('<|channel>')
  if (channelOpen >= 0) {
    const after = text.slice(channelOpen)
    if (!/<channel\|>/i.test(after)) {
      hold = Math.max(hold, text.length - channelOpen)
    }
  }

  for (const candidate of INTERNAL_MARKER_PREFIXES) {
    const max = Math.min(candidate.length, lower.length)
    for (let len = max; len >= 1; len -= 1) {
      if (lower.endsWith(candidate.slice(0, len).toLowerCase())) {
        hold = Math.max(hold, len)
        break
      }
    }
  }

  if (lower.endsWith('<')) {
    hold = Math.max(hold, 1)
  }

  const bareTail = lower.match(
    /(?:^|[\s/])(d|do|dom|dom_|dom_t|dom_th|dom_tho|dom_thou|dom_thoug|dom_thought)$/,
  )
  if (bareTail?.[1]) {
    hold = Math.max(hold, bareTail[1].length)
  }

  return hold
}
