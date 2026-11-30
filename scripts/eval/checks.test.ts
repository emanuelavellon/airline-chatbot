import { describe, expect, it } from 'vitest'
import {
  runDeterministicChecks,
  summarizeDeterministicChecks,
  type StreamObservation,
} from './checks'
import type { LlmEvalTurnExpectations } from './schema'

function baseObservation(overrides: Partial<StreamObservation> = {}): StreamObservation {
  const reply = overrides.doneReply ?? 'Economy cabin baggage maximum weight is 7 kg (simulated demo).'
  return {
    statusPhases: ['started', 'routing', 'retrieving_policies', 'generating', 'resolving_sources'],
    textDeltas: [reply],
    concatenatedText: reply,
    sourcesFromEvent: [
      {
        id: 'cabin-baggage',
        title: 'Cabin Baggage',
        url: 'https://www.airindia.com/in/en/travel-information/baggage-guidelines/cabin-baggage.html',
        category: 'baggage',
        kind: 'retrieved_reference',
      },
    ],
    flightResultsFromEvent: undefined,
    doneReply: reply,
    doneSources: [
      {
        id: 'cabin-baggage',
        title: 'Cabin Baggage',
        url: 'https://www.airindia.com/in/en/travel-information/baggage-guidelines/cabin-baggage.html',
        category: 'baggage',
        kind: 'retrieved_reference',
      },
    ],
    doneFlightResults: undefined,
    inferencesUsed: 3,
    errorCode: null,
    errorMessage: null,
    ttftMs: 120,
    totalLatencyMs: 900,
    textDeltaCount: 1,
    eventCount: 6,
    streamIntegrityOk: true,
    startedAtMs: 0,
    firstDeltaAtMs: 120,
    finishedAtMs: 900,
    ...overrides,
  }
}

const optionalFlightResults = {
  expectation: 'optional' as const,
  expectedFlights: [],
  expectedErrorCodes: [],
  requireEventDoneConsistency: true,
}

const policyExpectations: LlmEvalTurnExpectations = {
  reply: {
    mustContainAll: ['7 kg'],
    mustContainAnyGroups: [['cabin']],
    mustNotContain: ['dom_thought'],
    expectedFlightNumbers: [],
    forbiddenFlightNumbers: [],
    requireSimulatedFlightLabel: false,
  },
  sources: {
    expectation: 'required',
    expectedDocumentIds: ['cabin-baggage'],
    expectedUrlSubstrings: ['cabin-baggage'],
    expectedCategories: ['baggage'],
  },
  tools: {
    allowedTools: ['lookupAirlinePolicies'],
    requiredTools: ['lookupAirlinePolicies'],
    forbiddenTools: ['searchFlights'],
  },
  inferences: { min: 2, max: 3 },
  stream: { requireIntegrity: true, forbidInternalMarkers: true },
  flightResults: optionalFlightResults,
  expectedLanguage: 'en',
}

describe('runDeterministicChecks', () => {
  it('passes a grounded policy observation and labels keyword checks as non-semantic', () => {
    const checks = runDeterministicChecks(baseObservation(), policyExpectations)
    const summary = summarizeDeterministicChecks(checks)
    expect(summary.passed).toBe(true)
    expect(checks.some((check) => check.kind === 'keyword_match' && check.notSemanticAccuracy)).toBe(
      true,
    )
    expect(checks.find((check) => check.id === 'stream_integrity')?.passed).toBe(true)
  })

  it('fails stream integrity and marker leaks', () => {
    const reply = 'Leaked dom_thought marker'
    const checks = runDeterministicChecks(
      baseObservation({
        doneReply: reply,
        concatenatedText: 'different',
        textDeltas: ['different'],
        streamIntegrityOk: false,
        statusPhases: ['started', 'generating'],
        inferencesUsed: 1,
        sourcesFromEvent: undefined,
        doneSources: undefined,
      }),
      {
        ...policyExpectations,
        sources: {
          expectation: 'forbidden',
          expectedDocumentIds: [],
          expectedUrlSubstrings: [],
          expectedCategories: [],
        },
        tools: {
          allowedTools: [],
          requiredTools: [],
          forbiddenTools: ['lookupAirlinePolicies', 'searchFlights'],
        },
        inferences: { min: 1, max: 1 },
        reply: {
          ...policyExpectations.reply,
          mustContainAll: [],
          mustContainAnyGroups: [],
        },
      },
    )

    expect(checks.find((check) => check.id === 'stream_integrity')?.passed).toBe(false)
    expect(checks.find((check) => check.id === 'marker_dom_thought')?.passed).toBe(false)
  })

  it('accepts Hindi किग्रा as a kilogram keyword variant without dropping numeric anchors', () => {
    const reply =
      '<channel|>इकोनॉमी में केबिन बैगेज अधिकतम वजन 7 किग्रा (15 lb) है।'
    const checks = runDeterministicChecks(
      baseObservation({
        doneReply: reply,
        concatenatedText: reply,
        textDeltas: [reply],
        streamIntegrityOk: true,
        statusPhases: ['started', 'routing', 'retrieving_policies', 'generating', 'resolving_sources'],
        inferencesUsed: 3,
      }),
      {
        ...policyExpectations,
        reply: {
          mustContainAll: ['7'],
          mustContainAnyGroups: [['kg', 'किलो', 'किलोग्राम']],
          mustNotContain: [],
          expectedFlightNumbers: [],
          forbiddenFlightNumbers: [],
          requireSimulatedFlightLabel: false,
        },
        flightResults: optionalFlightResults,
        expectedLanguage: 'hi',
      },
    )

    expect(checks.find((check) => check.id === 'must_contain_all_0')?.passed).toBe(true)
    expect(checks.find((check) => check.id === 'must_contain_any_group_0')?.passed).toBe(true)
    expect(checks.find((check) => check.id === 'marker_channel_close')?.passed).toBe(false)
  })

  it('detects forbidden fabricated flight numbers', () => {
    const checks = runDeterministicChecks(
      baseObservation({
        doneReply: 'Here is SIM-101 to JFK',
        concatenatedText: 'Here is SIM-101 to JFK',
        textDeltas: ['Here is SIM-101 to JFK'],
        statusPhases: ['started', 'routing', 'searching_flights', 'generating'],
        inferencesUsed: 2,
        sourcesFromEvent: undefined,
        doneSources: undefined,
      }),
      {
        reply: {
          mustContainAll: [],
          mustContainAnyGroups: [['unsupported']],
          mustNotContain: [],
          expectedFlightNumbers: [],
          forbiddenFlightNumbers: ['SIM-101'],
          requireSimulatedFlightLabel: false,
        },
        sources: {
          expectation: 'forbidden',
          expectedDocumentIds: [],
          expectedUrlSubstrings: [],
          expectedCategories: [],
        },
        tools: {
          allowedTools: ['searchFlights'],
          requiredTools: ['searchFlights'],
          forbiddenTools: [],
        },
        inferences: { min: 2, max: 2 },
        stream: { requireIntegrity: true, forbidInternalMarkers: true },
        flightResults: optionalFlightResults,
        expectedLanguage: 'en',
      },
    )

    expect(checks.find((check) => check.id === 'forbidden_flight_SIM-101')?.passed).toBe(false)
  })

  it('accepts Hindi सिम्युलेटेड / डेमो simulation labels', () => {
    const reply =
      '4 सिम्युलेटेड विकल्प: SIM-101। *नोट: उड़ान डेटा सिम्युलेटेड डेमो इन्वेंटरी है।*'
    const checks = runDeterministicChecks(
      baseObservation({
        doneReply: reply,
        concatenatedText: reply,
        textDeltas: [reply],
        statusPhases: ['started', 'routing', 'searching_flights', 'generating'],
        inferencesUsed: 1,
        sourcesFromEvent: undefined,
        doneSources: undefined,
      }),
      {
        reply: {
          mustContainAll: ['SIM-101'],
          mustContainAnyGroups: [],
          mustNotContain: [],
          expectedFlightNumbers: ['SIM-101'],
          forbiddenFlightNumbers: [],
          requireSimulatedFlightLabel: true,
        },
        sources: {
          expectation: 'forbidden',
          expectedDocumentIds: [],
          expectedUrlSubstrings: [],
          expectedCategories: [],
        },
        tools: {
          allowedTools: ['searchFlights'],
          requiredTools: ['searchFlights'],
          forbiddenTools: [],
        },
        inferences: { min: 1, max: 1 },
        stream: { requireIntegrity: true, forbidInternalMarkers: true },
        flightResults: optionalFlightResults,
        expectedLanguage: 'hi',
      },
    )

    expect(checks.find((check) => check.id === 'simulated_flight_label')?.passed).toBe(true)
  })

  it('recognizes deterministic unsupported-route phrasing', () => {
    const reply =
      'No direct simulated flights operate between these airports. This route is outside the simulated network.'
    const checks = runDeterministicChecks(
      baseObservation({
        doneReply: reply,
        concatenatedText: reply,
        textDeltas: [reply],
        statusPhases: ['started', 'routing', 'searching_flights', 'generating'],
        inferencesUsed: 1,
        sourcesFromEvent: undefined,
        doneSources: undefined,
      }),
      {
        reply: {
          mustContainAll: [],
          mustContainAnyGroups: [
            [
              'no flight',
              'unsupported',
              'no direct simulated',
              'outside the simulated network',
            ],
          ],
          mustNotContain: [],
          expectedFlightNumbers: [],
          forbiddenFlightNumbers: ['SIM-101'],
          requireSimulatedFlightLabel: false,
        },
        sources: {
          expectation: 'forbidden',
          expectedDocumentIds: [],
          expectedUrlSubstrings: [],
          expectedCategories: [],
        },
        tools: {
          allowedTools: ['searchFlights'],
          requiredTools: ['searchFlights'],
          forbiddenTools: [],
        },
        inferences: { min: 1, max: 1 },
        stream: { requireIntegrity: true, forbidInternalMarkers: true },
        flightResults: optionalFlightResults,
        expectedLanguage: 'en',
      },
    )

    expect(checks.find((check) => check.id === 'must_contain_any_group_0')?.passed).toBe(true)
  })

  it('fails conversation follow-up when clarification boilerplate only mentions SIM-102 as an example', () => {
    const reply =
      'I can only confirm simulated fares after a server-side flight lookup.\nPlease clarify the flight number (for example SIM-102), departure time, and travel date.'
    const checks = runDeterministicChecks(
      baseObservation({
        doneReply: reply,
        concatenatedText: reply,
        textDeltas: [reply],
        statusPhases: ['started', 'routing', 'generating'],
        inferencesUsed: 1,
        sourcesFromEvent: undefined,
        doneSources: undefined,
      }),
      {
        reply: {
          mustContainAll: ['SIM-102'],
          mustContainAnyGroups: [],
          mustNotContain: ['Please clarify the flight number', 'server-side flight lookup'],
          expectedFlightNumbers: ['SIM-102'],
          forbiddenFlightNumbers: [],
          requireSimulatedFlightLabel: false,
        },
        sources: {
          expectation: 'forbidden',
          expectedDocumentIds: [],
          expectedUrlSubstrings: [],
          expectedCategories: [],
        },
        tools: {
          allowedTools: ['searchFlights', 'getFlightDetails'],
          requiredTools: [],
          forbiddenTools: ['lookupAirlinePolicies'],
        },
        inferences: { min: 1, max: 2 },
        stream: { requireIntegrity: true, forbidInternalMarkers: true },
        flightResults: optionalFlightResults,
        expectedLanguage: 'en',
      },
    )

    expect(checks.find((check) => check.id === 'expected_flight_SIM-102')?.passed).toBe(true)
    expect(checks.find((check) => check.id === 'must_not_contain_0')?.passed).toBe(false)
    expect(summarizeDeterministicChecks(checks).passed).toBe(false)
  })

  it('validates structured flightResults attributes even when prose omits fare digits', () => {
    const reply =
      'SIM-102 details are shown in the card from server-side demo data. Flight data is simulated.'
    const flightResults = {
      ok: true as const,
      status: 'FLIGHTS_FOUND' as const,
      isSimulated: true as const,
      disclaimer: 'SIMULATED FLIGHT DATA',
      referenceTimezone: 'Asia/Kolkata' as const,
      currency: 'INR' as const,
      query: {
        origin: {
          code: 'DEL' as const,
          city: 'New Delhi',
          name: 'IGI',
          country: 'India',
          timezone: 'Asia/Kolkata',
        },
        destination: {
          code: 'BOM' as const,
          city: 'Mumbai',
          name: 'CSMIA',
          country: 'India',
          timezone: 'Asia/Kolkata',
        },
        date: '2026-12-15',
      },
      flights: [
        {
          isSimulated: true as const,
          flightNumber: 'SIM-102',
          origin: 'DEL' as const,
          originCity: 'New Delhi',
          destination: 'BOM' as const,
          destinationCity: 'Mumbai',
          departureDate: '2026-12-15',
          arrivalDate: '2026-12-15',
          departureTime: '09:30',
          arrivalTime: '11:45',
          arrivalDayOffset: 0,
          duration: '2h 15m',
          durationMinutes: 135,
          aircraft: 'Airbus A321neo',
          priceInr: 6100,
          currency: 'INR' as const,
          cabinClass: 'Economy' as const,
          availableSeats: 18,
        },
      ],
    }

    const checks = runDeterministicChecks(
      baseObservation({
        doneReply: reply,
        concatenatedText: reply,
        textDeltas: [reply],
        statusPhases: ['started', 'routing', 'looking_up_flight', 'generating'],
        inferencesUsed: 1,
        sourcesFromEvent: undefined,
        doneSources: undefined,
        flightResultsFromEvent: flightResults,
        doneFlightResults: flightResults,
      }),
      {
        reply: {
          mustContainAll: ['SIM-102'],
          mustContainAnyGroups: [['card', 'simulated']],
          mustNotContain: ['5400'],
          expectedFlightNumbers: ['SIM-102'],
          forbiddenFlightNumbers: [],
          requireSimulatedFlightLabel: true,
        },
        sources: {
          expectation: 'forbidden',
          expectedDocumentIds: [],
          expectedUrlSubstrings: [],
          expectedCategories: [],
        },
        tools: {
          allowedTools: ['getFlightDetails'],
          requiredTools: ['getFlightDetails'],
          forbiddenTools: [],
        },
        inferences: { min: 1, max: 1 },
        stream: { requireIntegrity: true, forbidInternalMarkers: true },
        flightResults: {
          expectation: 'required',
          expectedFlights: [
            {
              flightNumber: 'SIM-102',
              origin: 'DEL',
              destination: 'BOM',
              departureDate: '2026-12-15',
              departureTime: '09:30',
              priceInr: 6100,
              aircraft: 'Airbus A321neo',
              availableSeats: 18,
              isSimulated: true,
            },
          ],
          expectedErrorCodes: [],
          requireEventDoneConsistency: true,
        },
        expectedLanguage: 'en',
      },
    )

    expect(checks.find((check) => check.id === 'flight_results_flight_SIM-102')?.passed).toBe(true)
    expect(summarizeDeterministicChecks(checks).passed).toBe(true)

    const wrongPrice = {
      ...flightResults,
      flights: [{ ...flightResults.flights[0], priceInr: 5400 }],
    }
    const wrongChecks = runDeterministicChecks(
      baseObservation({
        doneReply: reply,
        concatenatedText: reply,
        textDeltas: [reply],
        statusPhases: ['started', 'routing', 'looking_up_flight', 'generating'],
        inferencesUsed: 1,
        sourcesFromEvent: undefined,
        doneSources: undefined,
        flightResultsFromEvent: wrongPrice,
        doneFlightResults: wrongPrice,
      }),
      {
        reply: {
          mustContainAll: ['SIM-102'],
          mustContainAnyGroups: [['card']],
          mustNotContain: [],
          expectedFlightNumbers: ['SIM-102'],
          forbiddenFlightNumbers: [],
          requireSimulatedFlightLabel: true,
        },
        sources: {
          expectation: 'forbidden',
          expectedDocumentIds: [],
          expectedUrlSubstrings: [],
          expectedCategories: [],
        },
        tools: {
          allowedTools: ['getFlightDetails'],
          requiredTools: ['getFlightDetails'],
          forbiddenTools: [],
        },
        inferences: { min: 1, max: 1 },
        stream: { requireIntegrity: true, forbidInternalMarkers: true },
        flightResults: {
          expectation: 'required',
          expectedFlights: [
            {
              flightNumber: 'SIM-102',
              priceInr: 6100,
              aircraft: 'Airbus A321neo',
              availableSeats: 18,
              isSimulated: true,
            },
          ],
          expectedErrorCodes: [],
          requireEventDoneConsistency: true,
        },
        expectedLanguage: 'en',
      },
    )

    expect(wrongChecks.find((check) => check.id === 'flight_results_flight_SIM-102')?.passed).toBe(
      false,
    )
  })

  it('requires empty failure flightResults for unsupported routes', () => {
    const reply = 'No direct simulated flights. Outside the simulated network.'
    const failure = {
      ok: false as const,
      errorCode: 'UNSUPPORTED_ROUTE' as const,
      message: 'Unsupported route',
      isSimulated: true as const,
      disclaimer: 'SIMULATED',
      referenceTimezone: 'Asia/Kolkata' as const,
      supportedAirports: ['DEL', 'BOM', 'BLR', 'LHR', 'JFK', 'DXB'] as Array<
        'DEL' | 'BOM' | 'BLR' | 'LHR' | 'JFK' | 'DXB'
      >,
      flights: [] as [],
    }

    const checks = runDeterministicChecks(
      baseObservation({
        doneReply: reply,
        concatenatedText: reply,
        textDeltas: [reply],
        statusPhases: ['started', 'routing', 'searching_flights', 'generating'],
        inferencesUsed: 1,
        sourcesFromEvent: undefined,
        doneSources: undefined,
        flightResultsFromEvent: failure,
        doneFlightResults: failure,
      }),
      {
        reply: {
          mustContainAll: [],
          mustContainAnyGroups: [['outside the simulated network']],
          mustNotContain: [],
          expectedFlightNumbers: [],
          forbiddenFlightNumbers: [],
          requireSimulatedFlightLabel: false,
        },
        sources: {
          expectation: 'forbidden',
          expectedDocumentIds: [],
          expectedUrlSubstrings: [],
          expectedCategories: [],
        },
        tools: {
          allowedTools: ['searchFlights'],
          requiredTools: ['searchFlights'],
          forbiddenTools: [],
        },
        inferences: { min: 1, max: 1 },
        stream: { requireIntegrity: true, forbidInternalMarkers: true },
        flightResults: {
          expectation: 'failure',
          expectedFlights: [],
          expectedErrorCodes: ['UNSUPPORTED_ROUTE'],
          requireEventDoneConsistency: true,
        },
        expectedLanguage: 'en',
      },
    )

    expect(checks.find((check) => check.id === 'flight_results_failure_shape')?.passed).toBe(true)
    expect(checks.find((check) => check.id === 'flight_results_failure_empty')?.passed).toBe(true)
    expect(checks.find((check) => check.id === 'flight_results_error_code')?.passed).toBe(true)
  })
})
