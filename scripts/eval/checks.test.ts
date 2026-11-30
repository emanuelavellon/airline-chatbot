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
        expectedLanguage: 'en',
      },
    )

    expect(checks.find((check) => check.id === 'forbidden_flight_SIM-101')?.passed).toBe(false)
  })
})
