import { describe, expect, it } from 'vitest'
import {
  chatFlightResultsSchema,
  parseChatFlightResults,
} from './flightResultsSchema'

const sampleSuccess = {
  ok: true as const,
  status: 'FLIGHTS_FOUND' as const,
  isSimulated: true as const,
  disclaimer:
    'SIMULATED FLIGHT DATA: Fictional flight numbers, schedules, fares, and seat availability for technical demonstration only. Not real Air India flights or live fares.',
  referenceTimezone: 'Asia/Kolkata' as const,
  currency: 'INR' as const,
  query: {
    origin: {
      code: 'DEL' as const,
      city: 'New Delhi',
      name: 'Indira Gandhi International Airport',
      country: 'India',
      timezone: 'Asia/Kolkata',
    },
    destination: {
      code: 'BOM' as const,
      city: 'Mumbai',
      name: 'Chhatrapati Shivaji Maharaj International Airport',
      country: 'India',
      timezone: 'Asia/Kolkata',
    },
    date: '2099-06-15',
  },
  flights: [
    {
      isSimulated: true as const,
      flightNumber: 'SIM-102',
      origin: 'DEL' as const,
      originCity: 'New Delhi',
      destination: 'BOM' as const,
      destinationCity: 'Mumbai',
      departureDate: '2099-06-15',
      arrivalDate: '2099-06-15',
      departureTime: '09:30',
      arrivalTime: '11:45',
      arrivalDayOffset: 0,
      duration: '2h 15m',
      durationMinutes: 135,
      aircraft: 'Airbus A320neo',
      priceInr: 6200,
      currency: 'INR' as const,
      cabinClass: 'Economy' as const,
      availableSeats: 18,
    },
  ],
}

describe('chatFlightResultsSchema (Phase 6.3)', () => {
  it('accepts validated simulated success and failure payloads', () => {
    expect(chatFlightResultsSchema.safeParse(sampleSuccess).success).toBe(true)
    expect(parseChatFlightResults(sampleSuccess).ok).toBe(true)

    const failure = parseChatFlightResults({
      ok: false,
      errorCode: 'UNSUPPORTED_ROUTE',
      message: 'No direct simulated flights operate on this route.',
      isSimulated: true,
      disclaimer: sampleSuccess.disclaimer,
      referenceTimezone: 'Asia/Kolkata',
      supportedAirports: ['DEL', 'BOM', 'BLR', 'LHR', 'JFK', 'DXB'],
      flights: [],
    })
    expect(failure.ok).toBe(false)
  })

  it('rejects non-simulated markers and invented flight numbers', () => {
    expect(
      chatFlightResultsSchema.safeParse({
        ...sampleSuccess,
        isSimulated: false,
      }).success,
    ).toBe(false)

    expect(
      chatFlightResultsSchema.safeParse({
        ...sampleSuccess,
        flights: [{ ...sampleSuccess.flights[0], flightNumber: 'AI-101' }],
      }).success,
    ).toBe(false)
  })
})
