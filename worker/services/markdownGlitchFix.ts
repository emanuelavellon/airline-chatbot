/**
 * Phase 6.4.2 — Targeted non-destructive Markdown glitch fixes.
 *
 * Only rewrites known malformed patterns observed in live model output.
 * Does not reflow paragraphs, strip emphasis, or rewrite legitimate prose.
 */

/** `2.**Airline` → `2. **Airline` (missing space after ordered-list marker). */
const ORDERED_LIST_BOLD_GLITCH = /(\d+)\.\*\*/g

/** `$\\rightarrow$` / `$\rightarrow$` / `$\\to$` / `$\to$` → `→`. */
const LATEX_ARROW_GLITCH = /\$\\?(?:rightarrow|to)\$/g

/**
 * Apply known glitch fixes to a complete string.
 * Safe to run repeatedly (idempotent for these patterns).
 */
export function fixKnownMarkdownGlitches(text: string): string {
  return text.replace(ORDERED_LIST_BOLD_GLITCH, '$1. **').replace(LATEX_ARROW_GLITCH, '→')
}

/**
 * Hold back a trailing suffix that might be an incomplete glitch pattern
 * across streamed chunk boundaries (e.g. `2.`, `2.*`, `$`, `$\\`).
 * Does not hold clock times like `09:30.`.
 */
export function markdownGlitchHoldbackLength(text: string): number {
  if (!text) return 0

  // Incomplete ordered-list + bold: trailing `N.` / `N.*` (not yet `N.**`).
  const ordered = text.match(/(\d+)\.\*{0,2}$/)
  if (ordered) {
    const suffix = ordered[0]
    const start = text.length - suffix.length
    // Avoid holding `09:30.` style times.
    if (start > 0 && text[start - 1] === ':') {
      return 0
    }
    // Complete `N.**` can be released and fixed immediately.
    if (/^\d+\.\*\*$/.test(suffix)) {
      return 0
    }
    return suffix.length
  }

  // Incomplete LaTeX arrow: trailing `$` … up to full `$\rightarrow$`.
  const dollar = text.lastIndexOf('$')
  if (dollar >= 0) {
    const tail = text.slice(dollar)
    LATEX_ARROW_GLITCH.lastIndex = 0
    if (tail.length < 15 && !LATEX_ARROW_GLITCH.test(tail)) {
      LATEX_ARROW_GLITCH.lastIndex = 0
      if (/^\$\\?(?:rightarrow|to)?$/.test(tail) || tail === '$' || tail.startsWith('$\\')) {
        return text.length - dollar
      }
    }
    LATEX_ARROW_GLITCH.lastIndex = 0
  }

  return 0
}
