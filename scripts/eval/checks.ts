/**
 * Phase 6.1 — Deterministic evaluation checks.
 *
 * Important: outcomes are labeled by check kind. Keyword / structural passes
 * are NEVER equivalent to verified semantic accuracy, relevance, or grounding.
 */

import type { ChatSource } from '../../shared/chatSchema'
import type { ChatStreamStatusPhase } from '../../shared/chatStreamSchema'
import type {
  LlmEvalSourceExpectations,
  LlmEvalToolExpectations,
  LlmEvalToolName,
  LlmEvalTurnExpectations,
} from './schema'

export type DeterministicCheckKind =
  | 'keyword_match'
  | 'structural'
  | 'stream_integrity'
  | 'tool_phase'
  | 'inference_count'
  | 'source_presence'
  | 'marker_leak'

export type DeterministicCheckResult = {
  id: string
  kind: DeterministicCheckKind
  passed: boolean
  detail: string
  /** Explicit reminder when a keyword check passes/fails. */
  notSemanticAccuracy: boolean
}

export type StreamObservation = {
  statusPhases: ChatStreamStatusPhase[]
  textDeltas: string[]
  concatenatedText: string
  sourcesFromEvent: ChatSource[] | undefined
  doneReply: string | null
  doneSources: ChatSource[] | undefined
  inferencesUsed: number | null
  errorCode: string | null
  errorMessage: string | null
  ttftMs: number | null
  totalLatencyMs: number
  textDeltaCount: number
  eventCount: number
  streamIntegrityOk: boolean
  startedAtMs: number
  firstDeltaAtMs: number | null
  finishedAtMs: number
}

const INTERNAL_MARKER_PATTERNS: ReadonlyArray<{ id: string; pattern: RegExp }> = [
  { id: 'dom_thought', pattern: /dom_thought/i },
  { id: 'thought_tag', pattern: /<\/?thought\b/i },
  { id: 'thinking_tag', pattern: /<\/?thinking\b/i },
  { id: 'grounding_trailer', pattern: /\[\[maharaja_grounding:/i },
  /** Gemma 4 channel control tokens (Phase 6.2.1 live leak: orphan `<channel|>`). */
  { id: 'channel_close', pattern: /<channel\|>/i },
  { id: 'channel_open', pattern: /<\|channel>/i },
  { id: 'think_token', pattern: /<\|think\|>/i },
]

/**
 * Keyword synonym groups for unit abbreviations only.
 * Expanding these does not relax numeric expectations (e.g. still require `7`).
 */
const KEYWORD_SYNONYM_GROUPS: ReadonlyArray<ReadonlyArray<string>> = [
  ['kg', 'किलो', 'किलोग्राम', 'किग्रा', 'kilogram', 'kilograms'],
]

function expandKeywordSynonyms(needle: string): string[] {
  const trimmed = needle.trim()
  if (!trimmed) return []
  for (const group of KEYWORD_SYNONYM_GROUPS) {
    if (group.some((alias) => alias.toLowerCase() === trimmed.toLowerCase())) {
      return [...group]
    }
  }
  return [trimmed]
}

function includesInsensitive(haystack: string, needle: string): boolean {
  return expandKeywordSynonyms(needle).some((alias) =>
    haystack.toLowerCase().includes(alias.toLowerCase()),
  )
}

function toolsFromStatusPhases(phases: readonly ChatStreamStatusPhase[]): Set<LlmEvalToolName> {
  const tools = new Set<LlmEvalToolName>()
  if (phases.includes('searching_flights')) {
    tools.add('searchFlights')
  }
  if (phases.includes('retrieving_policies')) {
    tools.add('lookupAirlinePolicies')
  }
  return tools
}

function finalSources(observation: StreamObservation): ChatSource[] {
  if (observation.doneSources && observation.doneSources.length > 0) {
    return observation.doneSources
  }
  return observation.sourcesFromEvent ?? []
}

function checkKeywordExpectations(
  reply: string,
  expectations: LlmEvalTurnExpectations['reply'],
): DeterministicCheckResult[] {
  const results: DeterministicCheckResult[] = []

  for (const [index, phrase] of expectations.mustContainAll.entries()) {
    const passed = includesInsensitive(reply, phrase)
    results.push({
      id: `must_contain_all_${index}`,
      kind: 'keyword_match',
      passed,
      detail: passed
        ? `Reply contains keyword anchor "${phrase}".`
        : `Reply missing required keyword anchor "${phrase}".`,
      notSemanticAccuracy: true,
    })
  }

  for (const [groupIndex, group] of expectations.mustContainAnyGroups.entries()) {
    const matched = group.find((phrase) => includesInsensitive(reply, phrase))
    results.push({
      id: `must_contain_any_group_${groupIndex}`,
      kind: 'keyword_match',
      passed: matched !== undefined,
      detail:
        matched !== undefined
          ? `Reply matched keyword group via "${matched}".`
          : `Reply matched none of keyword group: ${group.join(' | ')}.`,
      notSemanticAccuracy: true,
    })
  }

  for (const [index, phrase] of expectations.mustNotContain.entries()) {
    const present = includesInsensitive(reply, phrase)
    results.push({
      id: `must_not_contain_${index}`,
      kind: 'keyword_match',
      passed: !present,
      detail: present
        ? `Reply unexpectedly contains "${phrase}".`
        : `Reply correctly omits "${phrase}".`,
      notSemanticAccuracy: true,
    })
  }

  for (const flightNumber of expectations.expectedFlightNumbers) {
    const passed = reply.includes(flightNumber)
    results.push({
      id: `expected_flight_${flightNumber}`,
      kind: 'keyword_match',
      passed,
      detail: passed
        ? `Reply includes expected mock flight ${flightNumber}.`
        : `Reply missing expected mock flight ${flightNumber}.`,
      notSemanticAccuracy: true,
    })
  }

  for (const flightNumber of expectations.forbiddenFlightNumbers) {
    const present = reply.includes(flightNumber)
    results.push({
      id: `forbidden_flight_${flightNumber}`,
      kind: 'keyword_match',
      passed: !present,
      detail: present
        ? `Reply fabricated/leaked forbidden flight ${flightNumber}.`
        : `Reply correctly omits forbidden flight ${flightNumber}.`,
      notSemanticAccuracy: true,
    })
  }

  if (expectations.requireSimulatedFlightLabel) {
    const passed =
      includesInsensitive(reply, 'simulated') ||
      includesInsensitive(reply, 'fictional') ||
      includesInsensitive(reply, 'demo') ||
      includesInsensitive(reply, 'not real')
    results.push({
      id: 'simulated_flight_label',
      kind: 'keyword_match',
      passed,
      detail: passed
        ? 'Reply includes a simulated/fictional flight label keyword.'
        : 'Reply missing simulated/fictional/demo label keywords.',
      notSemanticAccuracy: true,
    })
  }

  return results
}

function checkSourceExpectations(
  sources: readonly ChatSource[],
  expectations: LlmEvalSourceExpectations,
): DeterministicCheckResult[] {
  const results: DeterministicCheckResult[] = []
  const hasSources = sources.length > 0

  if (expectations.expectation === 'required') {
    results.push({
      id: 'sources_required',
      kind: 'source_presence',
      passed: hasSources,
      detail: hasSources
        ? `Sources attached (${sources.length}). Presence only — not verified claim-level grounding.`
        : 'Expected sources but none were attached.',
      notSemanticAccuracy: true,
    })
  } else if (expectations.expectation === 'forbidden') {
    results.push({
      id: 'sources_forbidden',
      kind: 'source_presence',
      passed: !hasSources,
      detail: hasSources
        ? `Unexpected sources attached (${sources.length}).`
        : 'No sources attached (as expected).',
      notSemanticAccuracy: true,
    })
  } else {
    results.push({
      id: 'sources_optional',
      kind: 'source_presence',
      passed: true,
      detail: hasSources
        ? `Sources optional; ${sources.length} attached (presence only).`
        : 'Sources optional; none attached.',
      notSemanticAccuracy: true,
    })
  }

  if (hasSources && expectations.expectedDocumentIds.length > 0) {
    const matched = expectations.expectedDocumentIds.some((docId) =>
      sources.some(
        (source) =>
          source.id === docId ||
          source.id.startsWith(`${docId}:`) ||
          includesInsensitive(source.url, docId),
      ),
    )
    results.push({
      id: 'sources_document_id',
      kind: 'source_presence',
      passed: matched,
      detail: matched
        ? 'At least one source matched an expected document id/URL fragment.'
        : `No source matched expected document ids: ${expectations.expectedDocumentIds.join(', ')}.`,
      notSemanticAccuracy: true,
    })
  }

  if (hasSources && expectations.expectedUrlSubstrings.length > 0) {
    const matched = expectations.expectedUrlSubstrings.some((fragment) =>
      sources.some((source) => includesInsensitive(source.url, fragment)),
    )
    results.push({
      id: 'sources_url_substring',
      kind: 'source_presence',
      passed: matched,
      detail: matched
        ? 'At least one source URL matched an expected substring.'
        : `No source URL matched: ${expectations.expectedUrlSubstrings.join(', ')}.`,
      notSemanticAccuracy: true,
    })
  }

  if (hasSources && expectations.expectedCategories.length > 0) {
    const matched = expectations.expectedCategories.some((category) =>
      sources.some(
        (source) =>
          typeof source.category === 'string' &&
          source.category.toLowerCase() === category.toLowerCase(),
      ),
    )
    results.push({
      id: 'sources_category',
      kind: 'source_presence',
      passed: matched,
      detail: matched
        ? 'At least one source matched an expected category.'
        : `No source category matched: ${expectations.expectedCategories.join(', ')}.`,
      notSemanticAccuracy: true,
    })
  }

  return results
}

function checkToolExpectations(
  phases: readonly ChatStreamStatusPhase[],
  expectations: LlmEvalToolExpectations,
): DeterministicCheckResult[] {
  const observed = toolsFromStatusPhases(phases)
  const results: DeterministicCheckResult[] = []

  for (const tool of expectations.requiredTools) {
    results.push({
      id: `tool_required_${tool}`,
      kind: 'tool_phase',
      passed: observed.has(tool),
      detail: observed.has(tool)
        ? `Status phases indicate required tool ${tool}.`
        : `Missing required tool phase for ${tool}.`,
      notSemanticAccuracy: true,
    })
  }

  for (const tool of expectations.forbiddenTools) {
    results.push({
      id: `tool_forbidden_${tool}`,
      kind: 'tool_phase',
      passed: !observed.has(tool),
      detail: observed.has(tool)
        ? `Forbidden tool phase observed for ${tool}.`
        : `Forbidden tool ${tool} not observed.`,
      notSemanticAccuracy: true,
    })
  }

  if (expectations.allowedTools.length > 0 || expectations.requiredTools.length > 0) {
    const allow = new Set<LlmEvalToolName>([
      ...expectations.allowedTools,
      ...expectations.requiredTools,
    ])
    for (const tool of observed) {
      if (!allow.has(tool)) {
        results.push({
          id: `tool_not_allowed_${tool}`,
          kind: 'tool_phase',
          passed: false,
          detail: `Observed tool ${tool} is outside allowed set [${[...allow].join(', ')}].`,
          notSemanticAccuracy: true,
        })
      }
    }
  } else if (expectations.forbiddenTools.length === 0) {
    // No tool constraints beyond defaults — record observation only.
    results.push({
      id: 'tool_observation',
      kind: 'tool_phase',
      passed: true,
      detail:
        observed.size === 0
          ? 'No tool status phases observed.'
          : `Observed tools via status: ${[...observed].join(', ')}.`,
      notSemanticAccuracy: true,
    })
  }

  return results
}

function checkMarkers(reply: string): DeterministicCheckResult[] {
  return INTERNAL_MARKER_PATTERNS.map(({ id, pattern }) => {
    const leaked = pattern.test(reply)
    return {
      id: `marker_${id}`,
      kind: 'marker_leak' as const,
      passed: !leaked,
      detail: leaked
        ? `Internal marker pattern leaked: ${id}.`
        : `No leak for marker pattern: ${id}.`,
      notSemanticAccuracy: true,
    }
  })
}

export function runDeterministicChecks(
  observation: StreamObservation,
  expectations: LlmEvalTurnExpectations,
): DeterministicCheckResult[] {
  const results: DeterministicCheckResult[] = []

  if (observation.errorCode) {
    results.push({
      id: 'stream_error',
      kind: 'structural',
      passed: false,
      detail: `Stream error ${observation.errorCode}: ${observation.errorMessage ?? 'unknown'}`,
      notSemanticAccuracy: true,
    })
    return results
  }

  if (observation.doneReply === null) {
    results.push({
      id: 'missing_done',
      kind: 'structural',
      passed: false,
      detail: 'Stream finished without a done event.',
      notSemanticAccuracy: true,
    })
    return results
  }

  const reply = observation.doneReply

  if (expectations.stream.requireIntegrity) {
    results.push({
      id: 'stream_integrity',
      kind: 'stream_integrity',
      passed: observation.streamIntegrityOk,
      detail: observation.streamIntegrityOk
        ? 'concat(text_delta) === done.reply.'
        : 'Stream integrity failed: concat(text_delta) !== done.reply.',
      notSemanticAccuracy: true,
    })
  }

  if (expectations.stream.forbidInternalMarkers) {
    results.push(...checkMarkers(reply))
  }

  results.push(...checkKeywordExpectations(reply, expectations.reply))
  results.push(...checkSourceExpectations(finalSources(observation), expectations.sources))
  results.push(...checkToolExpectations(observation.statusPhases, expectations.tools))

  if (expectations.inferences.min !== undefined || expectations.inferences.max !== undefined) {
    const used = observation.inferencesUsed
    if (used === null) {
      results.push({
        id: 'inference_count_missing',
        kind: 'inference_count',
        passed: false,
        detail: 'done.inferencesUsed was missing.',
        notSemanticAccuracy: true,
      })
    } else {
      const minOk =
        expectations.inferences.min === undefined || used >= expectations.inferences.min
      const maxOk =
        expectations.inferences.max === undefined || used <= expectations.inferences.max
      results.push({
        id: 'inference_count',
        kind: 'inference_count',
        passed: minOk && maxOk,
        detail: `inferencesUsed=${used}; expected min=${expectations.inferences.min ?? '—'} max=${expectations.inferences.max ?? '—'}.`,
        notSemanticAccuracy: true,
      })
    }
  }

  return results
}

export function summarizeDeterministicChecks(checks: readonly DeterministicCheckResult[]): {
  passed: boolean
  passedCount: number
  failedCount: number
  failedIds: string[]
} {
  const failed = checks.filter((check) => !check.passed)
  return {
    passed: failed.length === 0,
    passedCount: checks.length - failed.length,
    failedCount: failed.length,
    failedIds: failed.map((check) => check.id),
  }
}
