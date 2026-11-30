/**
 * Phase 6.5.2 — Reusable CLI case-id filter for targeted LLM evaluation.
 *
 * Parses `--case` / `--cases` values, deduplicates, and validates against the
 * dataset so unknown ids fail fast (never silently drop).
 */

export type ParsedCaseFilter = {
  /** Ordered, deduplicated case ids as requested on the CLI. */
  caseIds: string[]
  /** True when the operator explicitly requested a subset. */
  isFiltered: boolean
}

/**
 * Split a raw `--case` value into trimmed non-empty ids (comma-separated).
 */
export function splitCaseIdList(raw: string): string[] {
  const ids: string[] = []
  for (const part of raw.split(',')) {
    const trimmed = part.trim()
    if (trimmed) {
      ids.push(trimmed)
    }
  }
  return ids
}

/**
 * Parse argv for `--case` / `--cases` (repeatable). Does not validate dataset membership.
 */
export function parseCaseFilterArgs(argv: readonly string[]): ParsedCaseFilter {
  const collected: string[] = []

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--case' || arg === '--cases') {
      const value = argv[index + 1]
      if (!value || value.startsWith('--')) {
        throw new Error(`${arg} requires a comma-separated case id list.`)
      }
      const parts = splitCaseIdList(value)
      if (parts.length === 0) {
        throw new Error(`${arg} requires at least one non-empty case id.`)
      }
      collected.push(...parts)
      index += 1
    }
  }

  const seen = new Set<string>()
  const caseIds: string[] = []
  for (const id of collected) {
    if (!seen.has(id)) {
      seen.add(id)
      caseIds.push(id)
    }
  }

  return {
    caseIds,
    isFiltered: caseIds.length > 0,
  }
}

/**
 * Ensure every requested id exists in `knownCaseIds`. Throws on unknowns or empty filter
 * when `requireNonEmpty` is true and the operator asked for a filter.
 */
export function validateCaseFilter(
  requestedIds: readonly string[],
  knownCaseIds: ReadonlySet<string> | readonly string[],
  options: { requireNonEmpty?: boolean } = {},
): string[] {
  const known =
    knownCaseIds instanceof Set ? knownCaseIds : new Set(knownCaseIds)

  if (options.requireNonEmpty && requestedIds.length === 0) {
    throw new Error('Case filter is empty. Pass at least one --case id.')
  }

  if (requestedIds.length === 0) {
    return []
  }

  const missing = requestedIds.filter((id) => !known.has(id))
  if (missing.length > 0) {
    const available = [...known].sort().join(', ')
    throw new Error(
      `Unknown LLM eval case id(s): ${missing.join(', ')}. ` +
        `Available ids: ${available}`,
    )
  }

  return [...requestedIds]
}

/**
 * Report basename (under data/eval/) for a run.
 * Filtered runs default to a separate targeted path so full-suite reports stay intact.
 */
export function resolveEvalReportBasename(options: {
  isFiltered: boolean
  reportNameOverride?: string
}): string {
  const override = options.reportNameOverride?.trim()
  if (override) {
    if (override.includes('/') || override.includes('\\') || override.includes('..')) {
      throw new Error('--report-name must be a simple basename (no path separators).')
    }
    return override.replace(/\.json$/i, '').replace(/\.md$/i, '')
  }
  return options.isFiltered ? 'llm-eval-targeted-report' : 'llm-eval-report'
}
