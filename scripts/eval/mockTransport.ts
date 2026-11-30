/**
 * Phase 6.1 / 6.5.1 — Offline mocked SSE transport.
 * Builds deterministic streams from dataset expectations (no remote inference).
 */

import type { ChatSource } from '../../shared/chatSchema'
import type { ChatStreamStatusPhase } from '../../shared/chatStreamSchema'
import type { ChatFlightResults, ChatSimulatedFlight } from '../../shared/flightResultsSchema'
import type { StreamObservation } from './checks'
import type {
  LlmEvalCase,
  LlmEvalExpectedFlight,
  LlmEvalTurn,
  LlmEvalTurnExpectations,
} from './schema'
import {
  encodeSseEvents,
  observeChatSseStream,
  type EvalChatTurnRequest,
  type EvalStreamTransport,
} from './streamClient'

const MOCK_AIRPORT_META = {
  DEL: {
    code: 'DEL' as const,
    city: 'New Delhi',
    name: 'Indira Gandhi International Airport',
    country: 'India',
    timezone: 'Asia/Kolkata',
  },
  BOM: {
    code: 'BOM' as const,
    city: 'Mumbai',
    name: 'Chhatrapati Shivaji Maharaj International Airport',
    country: 'India',
    timezone: 'Asia/Kolkata',
  },
  BLR: {
    code: 'BLR' as const,
    city: 'Bengaluru',
    name: 'Kempegowda International Airport',
    country: 'India',
    timezone: 'Asia/Kolkata',
  },
  LHR: {
    code: 'LHR' as const,
    city: 'London',
    name: 'Heathrow Airport',
    country: 'United Kingdom',
    timezone: 'Europe/London',
  },
  JFK: {
    code: 'JFK' as const,
    city: 'New York',
    name: 'John F. Kennedy International Airport',
    country: 'United States',
    timezone: 'America/New_York',
  },
  DXB: {
    code: 'DXB' as const,
    city: 'Dubai',
    name: 'Dubai International Airport',
    country: 'United Arab Emirates',
    timezone: 'Asia/Dubai',
  },
} as const

const MOCK_FLIGHT_DISCLAIMER =
  'SIMULATED FLIGHT DATA: Fictional flight numbers, schedules, fares, and seat availability for technical demonstration only.'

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

  if (expectations.tools.requiredTools.includes('getFlightDetails')) {
    parts.push(
      'Authoritative getFlightDetails for SIM-102 — fare/aircraft/seats are in the simulated card.',
    )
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

function toMockSimulatedFlight(expected: LlmEvalExpectedFlight): ChatSimulatedFlight {
  const origin = expected.origin ?? 'DEL'
  const destination = expected.destination ?? 'BOM'
  const departureDate = expected.departureDate ?? '2026-12-15'
  const originMeta = MOCK_AIRPORT_META[origin]
  const destinationMeta = MOCK_AIRPORT_META[destination]

  return {
    isSimulated: true,
    flightNumber: expected.flightNumber,
    origin,
    originCity: originMeta.city,
    destination,
    destinationCity: destinationMeta.city,
    departureDate,
    arrivalDate: departureDate,
    departureTime: expected.departureTime ?? '09:30',
    arrivalTime: expected.arrivalTime ?? '11:45',
    arrivalDayOffset: 0,
    duration: '2h 15m',
    durationMinutes: 135,
    aircraft: expected.aircraft ?? 'Airbus A321neo',
    priceInr: expected.priceInr ?? 6100,
    currency: 'INR',
    cabinClass: 'Economy',
    availableSeats: expected.availableSeats ?? 18,
  }
}

function buildMockFlightResults(
  expectations: LlmEvalTurnExpectations,
): ChatFlightResults | undefined {
  const fr = expectations.flightResults
  if (fr.expectation === 'optional' || fr.expectation === 'forbidden') {
    return undefined
  }

  if (fr.expectation === 'failure') {
    return {
      ok: false,
      errorCode: fr.expectedErrorCodes[0] ?? 'UNSUPPORTED_ROUTE',
      message: 'Mock unsupported route — no fabricated inventory.',
      isSimulated: true,
      disclaimer: MOCK_FLIGHT_DISCLAIMER,
      referenceTimezone: 'Asia/Kolkata',
      supportedAirports: ['DEL', 'BOM', 'BLR', 'LHR', 'JFK', 'DXB'],
      flights: [],
    }
  }

  const flights =
    fr.expectedFlights.length > 0
      ? fr.expectedFlights.map(toMockSimulatedFlight)
      : expectations.reply.expectedFlightNumbers.map((flightNumber) =>
          toMockSimulatedFlight({ flightNumber, isSimulated: true }),
        )

  const first = flights[0]
  const origin = first ? MOCK_AIRPORT_META[first.origin] : MOCK_AIRPORT_META.DEL
  const destination = first ? MOCK_AIRPORT_META[first.destination] : MOCK_AIRPORT_META.BOM
  const date = first?.departureDate ?? '2026-12-15'

  return {
    ok: true,
    status: flights.length > 0 ? 'FLIGHTS_FOUND' : 'NO_FLIGHTS_AVAILABLE',
    isSimulated: true,
    disclaimer: MOCK_FLIGHT_DISCLAIMER,
    referenceTimezone: 'Asia/Kolkata',
    currency: 'INR',
    query: {
      origin,
      destination,
      date,
    },
    flights,
  }
}

function buildStatusPhases(expectations: LlmEvalTurnExpectations): ChatStreamStatusPhase[] {
  const phases: ChatStreamStatusPhase[] = ['started', 'routing']

  if (
    expectations.tools.requiredTools.includes('searchFlights') ||
    (expectations.tools.allowedTools.includes('searchFlights') &&
      expectations.tools.requiredTools.length === 0 &&
      expectations.reply.expectedFlightNumbers.length > 0 &&
      !expectations.tools.requiredTools.includes('getFlightDetails'))
  ) {
    phases.push('searching_flights')
  }

  if (expectations.tools.requiredTools.includes('getFlightDetails')) {
    phases.push('looking_up_flight')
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
  if (expectations.tools.requiredTools.includes('getFlightDetails')) {
    return 1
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
  const flightResults = buildMockFlightResults(expectations)
  const inferencesUsed = estimateMockInferences(expectations)
  const events: Array<Record<string, unknown>> = []

  for (const phase of phases) {
    events.push({ type: 'status', phase })
  }

  if (flightResults) {
    events.push({ type: 'flight_results', flightResults })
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
    ...(flightResults ? { flightResults } : {}),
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
          flightResults: {
            expectation: 'optional',
            expectedFlights: [],
            expectedErrorCodes: [],
            requireEventDoneConsistency: true,
          },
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
