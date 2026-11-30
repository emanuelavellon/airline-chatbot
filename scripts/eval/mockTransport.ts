/**
 * Phase 6.1 — Offline mocked SSE transport.
 * Builds deterministic streams from dataset expectations (no remote inference).
 */

import type { ChatSource } from '../../shared/chatSchema'
import type { ChatStreamStatusPhase } from '../../shared/chatStreamSchema'
import type { StreamObservation } from './checks'
import type { LlmEvalCase, LlmEvalTurn, LlmEvalTurnExpectations } from './schema'
import {
  encodeSseEvents,
  observeChatSseStream,
  type EvalChatTurnRequest,
  type EvalStreamTransport,
} from './streamClient'

function buildMockReply(expectations: LlmEvalTurnExpectations): string {
  const parts: string[] = []

  if (expectations.expectedLanguage === 'hi') {
    parts.push('यह एक ऑफ़लाइन मॉक उत्तर है।')
  } else {
    parts.push('This is an offline mock assistant reply.')
  }

  for (const phrase of expectations.reply.mustContainAll) {
    parts.push(phrase)
  }

  for (const group of expectations.reply.mustContainAnyGroups) {
    const pick = group[0]
    if (pick) {
      parts.push(pick)
    }
  }

  for (const flight of expectations.reply.expectedFlightNumbers) {
    parts.push(flight)
  }

  if (expectations.reply.requireSimulatedFlightLabel) {
    parts.push('SIMULATED FLIGHT DATA for technical demonstration only.')
  }

  if (expectations.tools.requiredTools.includes('searchFlights')) {
    parts.push('Mock searchFlights results from worker/data/flights.json.')
  }

  if (expectations.tools.requiredTools.includes('lookupAirlinePolicies')) {
    parts.push('Mock policy excerpts from the indexed assessment corpus.')
  }

  // Ensure mustNotContain strings are absent (do not echo them).
  let reply = parts.join(' ')
  for (const banned of expectations.reply.mustNotContain) {
    reply = reply.split(banned).join('')
  }

  return reply.trim() || 'Mock reply.'
}

function buildMockSources(expectations: LlmEvalTurnExpectations): ChatSource[] | undefined {
  if (expectations.sources.expectation === 'forbidden') {
    return undefined
  }
  if (
    expectations.sources.expectation === 'optional' &&
    expectations.sources.expectedDocumentIds.length === 0 &&
    expectations.sources.expectedUrlSubstrings.length === 0
  ) {
    return undefined
  }

  const docId =
    expectations.sources.expectedDocumentIds[0] ??
    expectations.sources.expectedUrlSubstrings[0] ??
    'cabin-baggage'

  const category = expectations.sources.expectedCategories[0]

  const source: ChatSource = {
    id: docId,
    title: `Mock source ${docId}`,
    url: `https://www.airindia.com/in/en/travel-information/baggage-guidelines/${docId}.html`,
    kind: 'retrieved_reference',
    ...(category ? { category } : {}),
  }

  return [source]
}

function buildStatusPhases(expectations: LlmEvalTurnExpectations): ChatStreamStatusPhase[] {
  const phases: ChatStreamStatusPhase[] = ['started', 'routing']

  if (
    expectations.tools.requiredTools.includes('searchFlights') ||
    (expectations.tools.allowedTools.includes('searchFlights') &&
      expectations.tools.requiredTools.length === 0 &&
      expectations.reply.expectedFlightNumbers.length > 0)
  ) {
    phases.push('searching_flights')
  }

  if (expectations.tools.requiredTools.includes('lookupAirlinePolicies')) {
    phases.push('retrieving_policies')
  }

  phases.push('generating')

  if (expectations.sources.expectation === 'required') {
    phases.push('resolving_sources')
  }

  return phases
}

function estimateMockInferences(expectations: LlmEvalTurnExpectations): number {
  if (expectations.inferences.min !== undefined) {
    return expectations.inferences.min
  }
  if (expectations.tools.requiredTools.includes('lookupAirlinePolicies')) {
    return 3
  }
  if (expectations.tools.requiredTools.includes('searchFlights')) {
    return 2
  }
  return 1
}

function chunkReply(reply: string): string[] {
  if (reply.length <= 24) {
    return [reply]
  }
  const mid = Math.ceil(reply.length / 2)
  return [reply.slice(0, mid), reply.slice(mid)]
}

export function buildMockSseEventsForTurn(
  expectations: LlmEvalTurnExpectations,
): Array<Record<string, unknown>> {
  const phases = buildStatusPhases(expectations)
  const reply = buildMockReply(expectations)
  const sources = buildMockSources(expectations)
  const inferencesUsed = estimateMockInferences(expectations)
  const events: Array<Record<string, unknown>> = []

  for (const phase of phases) {
    events.push({ type: 'status', phase })
  }

  for (const text of chunkReply(reply)) {
    events.push({ type: 'text_delta', text })
  }

  if (sources && sources.length > 0) {
    events.push({ type: 'sources', sources })
  }

  events.push({
    type: 'done',
    reply,
    ...(sources && sources.length > 0 ? { sources } : {}),
    inferencesUsed,
  })

  return events
}

export type MockEvalTransportOptions = {
  cases: readonly LlmEvalCase[]
  /** Artificial delay before first delta (ms) for TTFT measurement smoke. */
  artificialTtftMs?: number
}

/**
 * Maps incoming messages to dataset turns for offline mocked execution.
 */
export function createMockEvalTransport(
  options: MockEvalTransportOptions,
): EvalStreamTransport {
  const byCaseTurn = new Map<string, { caseItem: LlmEvalCase; turn: LlmEvalTurn }>()
  const byMessage = new Map<string, { caseItem: LlmEvalCase; turn: LlmEvalTurn }>()

  for (const caseItem of options.cases) {
    for (const turn of caseItem.turns) {
      byCaseTurn.set(`${caseItem.id}::${turn.id}`, { caseItem, turn })
      // Message fallback is last-write-wins; prefer caseId/turnId from the runner.
      byMessage.set(`${caseItem.language}::${turn.userMessage}`, { caseItem, turn })
    }
  }

  return {
    async sendTurn(request: EvalChatTurnRequest): Promise<StreamObservation> {
      const matched =
        (request.caseId && request.turnId
          ? byCaseTurn.get(`${request.caseId}::${request.turnId}`)
          : undefined) ?? byMessage.get(`${request.language}::${request.message}`)

      if (!matched) {
        const startedAtMs = Date.now()
        const reply = `Mock fallback reply for unmatched message.`
        const stream = encodeSseEvents([
          { type: 'status', phase: 'started' },
          { type: 'status', phase: 'generating' },
          { type: 'text_delta', text: reply },
          { type: 'done', reply, inferencesUsed: 1 },
        ])
        return observeChatSseStream(stream, undefined, { startedAtMs })
      }

      const expectations =
        matched.turn.expectations ??
        ({
          reply: {
            mustContainAll: [],
            mustContainAnyGroups: [],
            mustNotContain: [],
            expectedFlightNumbers: [],
            forbiddenFlightNumbers: [],
            requireSimulatedFlightLabel: false,
          },
          sources: {
            expectation: 'optional',
            expectedDocumentIds: [],
            expectedUrlSubstrings: [],
            expectedCategories: [],
          },
          tools: {
            allowedTools: [],
            requiredTools: [],
            forbiddenTools: [],
          },
          inferences: {},
          stream: { requireIntegrity: true, forbidInternalMarkers: true },
          expectedLanguage: matched.caseItem.language,
        } satisfies LlmEvalTurnExpectations)

      if (options.artificialTtftMs && options.artificialTtftMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, options.artificialTtftMs))
      }

      const startedAtMs = Date.now()
      const events = buildMockSseEventsForTurn(expectations)
      return observeChatSseStream(encodeSseEvents(events), undefined, { startedAtMs })
    },
  }
}
