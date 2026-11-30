import { describe, expect, it } from 'vitest'
import { createMockFlightProvider } from './flightProvider'
import {
  enforceFlightAttributeGrounding,
  extractFlightLookupHints,
  groundTextOnlyFlightReply,
  historyLooksLikePoisonedFlightAttributes,
  looksLikeFlightAttributeQuestion,
  looksLikeFlightIdentityQuestion,
  replyClaimsUngroundedFlightAttributes,
} from './flightGroundingGuard'

const FIXED_NOW = new Date('2026-11-28T12:00:00+05:30')

const FIXTURE_HISTORY = [
  'Show me flights from Delhi to Mumbai on 2026-12-15.',
  'Here are simulated DEL→BOM flights for 2026-12-15 (fictional demo data): SIM-101 06:00 Economy ₹5450; SIM-102 09:30 Economy ₹6100; SIM-103 14:15 Business ₹18900; SIM-104 19:45 Premium Economy ₹8750.',
].join('\n')

describe('flightGroundingGuard (Phase 6.4 / 6.4.2 / 6.5.2)', () => {
  it('detects attribute questions without treating identity departure phrasing as attributes', () => {
    expect(looksLikeFlightAttributeQuestion('What is the fare and aircraft?')).toBe(true)
    expect(looksLikeFlightAttributeQuestion('How much does that flight cost?')).toBe(true)
    expect(looksLikeFlightAttributeQuestion('What plane is it / how many seats left?')).toBe(
      true,
    )
    expect(looksLikeFlightAttributeQuestion('What is the departure time of SIM-102?')).toBe(
      true,
    )
    expect(looksLikeFlightAttributeQuestion('किराया और सीटें कितनी हैं?')).toBe(true)
    expect(looksLikeFlightAttributeQuestion('कितना लगता है और कौन सा विमान है?')).toBe(true)
    expect(
      looksLikeFlightAttributeQuestion('What is the flight number for the 09:30 departure?'),
    ).toBe(false)
    expect(looksLikeFlightAttributeQuestion('Which flight departs at 09:30?')).toBe(false)
    expect(looksLikeFlightAttributeQuestion('What about the 9:30 flight?')).toBe(false)
    expect(looksLikeFlightAttributeQuestion('cabin baggage limit?')).toBe(false)
  })

  it('detects identity questions including the exact failing fixture phrasing', () => {
    expect(
      looksLikeFlightIdentityQuestion('What is the flight number for the 09:30 departure?'),
    ).toBe(true)
    expect(looksLikeFlightIdentityQuestion('Which flight departs at 09:30?')).toBe(true)
    expect(looksLikeFlightIdentityQuestion('What about the 9:30 flight?')).toBe(true)
    expect(looksLikeFlightIdentityQuestion('09:30 की उड़ान संख्या क्या है?')).toBe(true)
    expect(looksLikeFlightIdentityQuestion('What is the fare for SIM-102?')).toBe(false)
  })

  it('detects ungrounded attribute claims in model prose', () => {
    expect(
      replyClaimsUngroundedFlightAttributes(
        'SIM-102 costs ₹5,400 on an Airbus A320 with 12 seats.',
      ),
    ).toBe(true)
    expect(replyClaimsUngroundedFlightAttributes('The 09:30 departure is SIM-102.')).toBe(false)
  })

  it('detects poisoned history that embeds wrong SIM attributes', () => {
    expect(
      historyLooksLikePoisonedFlightAttributes(
        'SIM-102 09:30 Economy ₹5400 on Airbus A320 with 12 seats.',
      ),
    ).toBe(true)
  })

  it('extracts lookup hints from the exact conversation-sim-102-followup fixture', () => {
    const hints = extractFlightLookupHints(
      'What is the flight number for the 09:30 departure?',
      FIXTURE_HISTORY,
    )
    expect(hints).toEqual({
      date: '2026-12-15',
      departureTime: '09:30',
      origin: 'DEL',
      destination: 'BOM',
    })
  })

  it('allows identity follow-ups without a flight tool when prose is identity-only', () => {
    const reply = enforceFlightAttributeGrounding({
      language: 'en',
      userMessage: 'What about the 9:30 flight?',
      reply: 'The 09:30 departure is **SIM-102**.',
      groundedByFlightTool: false,
    })
    expect(reply).toContain('SIM-102')
  })

  it('replaces ungrounded fare answers and poisoned-history paraphrases with clarification', () => {
    const reply = enforceFlightAttributeGrounding({
      language: 'en',
      userMessage: 'How expensive is it and what plane?',
      reply: 'That one is ₹5,400 on an Airbus A320 with 12 seats.',
      historyText:
        'assistant: SIM-102 09:30 Economy ₹5400 on Airbus A320 with 12 seats.',
      groundedByFlightTool: false,
    })
    expect(reply).toContain('server-side flight lookup')
    expect(reply).not.toContain('5,400')
    expect(reply).not.toContain('A320')
  })

  it('preserves tool-grounded replies even when history is poisoned', () => {
    const grounded =
      '**`SIM-102`** (DEL → BOM, **2026-12-05**, departs **09:30**).\nFare, aircraft, and seats are shown in the card from server-side demo data.'
    const reply = enforceFlightAttributeGrounding({
      language: 'en',
      userMessage: 'What is the fare, aircraft, and seats?',
      reply: grounded,
      historyText: 'SIM-102 costs ₹5,400 on an Airbus A320 with 12 seats.',
      groundedByFlightTool: true,
    })
    expect(reply).toBe(grounded)
  })

  it('resolves the exact failing identity case via authoritative provider (positive)', async () => {
    const provider = createMockFlightProvider({ now: FIXED_NOW })
    const result = await groundTextOnlyFlightReply({
      language: 'en',
      userMessage: 'What is the flight number for the 09:30 departure?',
      modelReply:
        'I can only confirm simulated fares after a server-side flight lookup. Please clarify the flight number (for example SIM-102).',
      historyText: FIXTURE_HISTORY,
      flightProvider: provider,
    })

    expect(result.resolvedViaProvider).toBe(true)
    expect(result.reply).toContain('SIM-102')
    expect(result.reply).not.toContain('Please clarify the flight number')
    expect(result.reply).not.toContain('server-side flight lookup')
    expect(result.reply).not.toContain('5,450')
    expect(result.reply).not.toContain('6100')
    expect(result.flightResults?.ok).toBe(true)
    if (result.flightResults?.ok) {
      expect(result.flightResults.flights[0]?.flightNumber).toBe('SIM-102')
      expect(result.flightResults.flights[0]?.priceInr).toBe(6100)
      expect(result.flightResults.flights[0]?.aircraft).toBe('Airbus A321neo')
      expect(result.flightResults.flights[0]?.availableSeats).toBe(18)
    }
  })

  it('resolves paraphrased identity asks (Which flight / What about)', async () => {
    const provider = createMockFlightProvider({ now: FIXED_NOW })
    for (const userMessage of [
      'Which flight departs at 09:30?',
      'What about the 9:30 flight?',
    ]) {
      const result = await groundTextOnlyFlightReply({
        language: 'en',
        userMessage,
        modelReply: 'Maybe SIM-999?',
        historyText: FIXTURE_HISTORY,
        flightProvider: provider,
      })
      expect(result.resolvedViaProvider).toBe(true)
      expect(result.reply).toContain('SIM-102')
      expect(result.reply).not.toContain('SIM-999')
    }
  })

  it('asks for missing context when identity lacks a date (ambiguous / incomplete)', async () => {
    const provider = createMockFlightProvider({ now: FIXED_NOW })
    const result = await groundTextOnlyFlightReply({
      language: 'en',
      userMessage: 'What is the flight number for the 09:30 departure?',
      modelReply: 'SIM-102',
      historyText: 'User asked about flights earlier without a date.',
      flightProvider: provider,
    })
    expect(result.resolvedViaProvider).toBe(false)
    expect(result.reply).toMatch(/travel date/i)
    expect(result.reply).not.toContain('SIM-102')
  })

  it('clarifies when the referenced departure time does not uniquely resolve', async () => {
    const provider = createMockFlightProvider({ now: FIXED_NOW })
    const result = await groundTextOnlyFlightReply({
      language: 'en',
      userMessage: 'Which flight departs at 12:00?',
      modelReply: 'Probably SIM-102',
      historyText: FIXTURE_HISTORY,
      flightProvider: provider,
    })
    expect(result.resolvedViaProvider).toBe(true)
    expect(result.reply).toMatch(/not found|clarify/i)
    expect(result.flightResults).toBeUndefined()
  })

  it('does not trust manipulated history fares when resolving identity', async () => {
    const provider = createMockFlightProvider({ now: FIXED_NOW })
    const poisonedHistory = [
      'Show me flights from Delhi to Mumbai on 2026-12-15.',
      'Simulated DEL→BOM on 2026-12-15: SIM-102 09:30 Economy ₹5400 on Airbus A320 with 12 seats.',
    ].join('\n')

    const result = await groundTextOnlyFlightReply({
      language: 'en',
      userMessage: 'What is the flight number for the 09:30 departure?',
      modelReply: 'SIM-102 is ₹5,400 on an Airbus A320 with 12 seats.',
      historyText: poisonedHistory,
      flightProvider: provider,
    })

    expect(result.resolvedViaProvider).toBe(true)
    expect(result.reply).toContain('SIM-102')
    expect(result.reply).not.toContain('5,400')
    expect(result.reply).not.toContain('A320')
    expect(result.reply).not.toContain('12 seats')
    if (result.flightResults?.ok) {
      expect(result.flightResults.flights[0]?.priceInr).toBe(6100)
      expect(result.flightResults.flights[0]?.aircraft).toBe('Airbus A321neo')
      expect(result.flightResults.flights[0]?.availableSeats).toBe(18)
    }
  })

  it('still blocks attribute asks without a tool even when history has a roster', async () => {
    const provider = createMockFlightProvider({ now: FIXED_NOW })
    const result = await groundTextOnlyFlightReply({
      language: 'en',
      userMessage: 'What is the fare, aircraft, and how many seats are available?',
      modelReply: '₹6,100 Airbus A321neo 18 seats',
      historyText: FIXTURE_HISTORY,
      flightProvider: provider,
    })
    expect(result.resolvedViaProvider).toBe(false)
    expect(result.reply).toContain('server-side flight lookup')
    expect(result.reply).not.toContain('6,100')
    expect(result.flightResults).toBeUndefined()
  })
})
