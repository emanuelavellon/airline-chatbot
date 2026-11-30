import { describe, expect, it } from 'vitest'
import { SUPPORTED_AIRPORT_CODES } from '../data/airports'
import type { FlightDataset } from '../schemas/flightSchema'
import {
  getFlightDetails,
  searchFlights,
  SIMULATED_FLIGHT_DATASET,
} from './flightSearchService'

// Reference clock: Sunday 2026-11-29 10:00:00 UTC (15:30 IST in Asia/Kolkata -> 2026-11-29)
const FIXED_NOW = new Date('2026-11-29T10:00:00.000Z')

describe('SIMULATED_FLIGHT_DATASET integrity', () => {
  it('contains 30 fictional simulated flights covering all 6 required airports', () => {
    expect(SIMULATED_FLIGHT_DATASET.isSimulated).toBe(true)
    expect(SIMULATED_FLIGHT_DATASET.currency).toBe('INR')
    expect(SIMULATED_FLIGHT_DATASET.referenceTimezone).toBe('Asia/Kolkata')
    expect(SIMULATED_FLIGHT_DATASET.disclaimer).toContain('SIMULATED FLIGHT DATA')
    expect(SIMULATED_FLIGHT_DATASET.flights).toHaveLength(30)

    const flightNumbers = new Set(SIMULATED_FLIGHT_DATASET.flights.map((f) => f.flightNumber))
    expect(flightNumbers.size).toBe(30)

    for (const flight of SIMULATED_FLIGHT_DATASET.flights) {
      expect(flight.flightNumber).toMatch(/^SIM-\d{3}$/)
    }

    const representedAirports = new Set<string>()
    for (const flight of SIMULATED_FLIGHT_DATASET.flights) {
      representedAirports.add(flight.origin)
      representedAirports.add(flight.destination)
    }

    expect([...representedAirports].sort()).toEqual([...SUPPORTED_AIRPORT_CODES].sort())
  })
})

describe('searchFlights', () => {
  it('returns DEL -> BOM flights including 06:00, 09:30 and 14:15 sorted deterministically by departure time', () => {
    const result = searchFlights(
      { origin: 'DEL', destination: 'BOM', date: '2026-12-05' },
      { now: FIXED_NOW },
    )

    expect(result.ok).toBe(true)
    if (!result.ok) return

    expect(result.status).toBe('FLIGHTS_FOUND')
    expect(result.isSimulated).toBe(true)
    expect(result.currency).toBe('INR')
    expect(result.disclaimer).toContain('SIMULATED FLIGHT DATA')
    expect(result.query.origin.code).toBe('DEL')
    expect(result.query.destination.code).toBe('BOM')
    expect(result.query.date).toBe('2026-12-05')

    const departureTimes = result.flights.map((flight) => flight.departureTime)
    expect(departureTimes).toEqual(['06:00', '09:30', '14:15', '19:45'])

    for (const flight of result.flights) {
      expect(flight.isSimulated).toBe(true)
      expect(flight.departureDate).toBe('2026-12-05')
      expect(flight.arrivalDate).toBe('2026-12-05')
      expect(flight.currency).toBe('INR')
      expect(flight.priceInr).toBeGreaterThan(0)
      expect(flight.availableSeats).toBeGreaterThan(0)
    }
  })

  it('resolves case-insensitive IATA codes and English/Hindi city aliases', () => {
    const aliasPairs: Array<{ origin: string; destination: string; expected: [string, string] }> = [
      { origin: '  del ', destination: ' bom ', expected: ['DEL', 'BOM'] },
      { origin: 'New Delhi', destination: 'Bombay', expected: ['DEL', 'BOM'] },
      { origin: 'नई दिल्ली', destination: 'मुंबई', expected: ['DEL', 'BOM'] },
      { origin: 'Bangalore', destination: 'दिल्ली', expected: ['BLR', 'DEL'] },
      { origin: 'बेंगलुरु', destination: 'दुबई', expected: ['BLR', 'DXB'] },
      { origin: 'लंदन', destination: 'Mumbai', expected: ['LHR', 'BOM'] },
      { origin: 'दिल्ली', destination: 'न्यूयॉर्क', expected: ['DEL', 'JFK'] },
    ]

    // Monday 2026-12-07 operates all recurring schedules in the dataset
    for (const pair of aliasPairs) {
      const result = searchFlights(
        { origin: pair.origin, destination: pair.destination, date: '2026-12-07' },
        { now: FIXED_NOW },
      )

      expect(result.ok).toBe(true)
      if (!result.ok) continue
      expect([result.query.origin.code, result.query.destination.code]).toEqual(pair.expected)
      expect(result.flights.length).toBeGreaterThan(0)
    }
  })

  it('derives next-day arrival dates accurately on overnight and international routes across year boundaries', () => {
    // Thursday 2026-12-31 (ISO weekday 4) operates JFK -> DEL (SIM-306, +1 day arrival)
    const result = searchFlights(
      { origin: 'New York', destination: 'DEL', date: '2026-12-31' },
      { now: FIXED_NOW },
    )

    expect(result.ok).toBe(true)
    if (!result.ok) return

    expect(result.status).toBe('FLIGHTS_FOUND')
    expect(result.flights).toHaveLength(1)
    expect(result.flights[0]).toMatchObject({
      isSimulated: true,
      flightNumber: 'SIM-306',
      origin: 'JFK',
      destination: 'DEL',
      departureDate: '2026-12-31',
      arrivalDate: '2027-01-01',
      arrivalDayOffset: 1,
      cabinClass: 'Business',
      currency: 'INR',
    })
  })

  it('returns NO_FLIGHTS_AVAILABLE with empty flights array on non-operating weekdays for a supported route', () => {
    // Wednesday 2026-12-02 (ISO weekday 3): DEL -> JFK operates on [1, 2, 4, 6]
    const result = searchFlights(
      { origin: 'DEL', destination: 'JFK', date: '2026-12-02' },
      { now: FIXED_NOW },
    )

    expect(result).toMatchObject({
      ok: true,
      status: 'NO_FLIGHTS_AVAILABLE',
      isSimulated: true,
      flights: [],
    })
  })

  it('handles unsupported airports, same origin/destination, and unsupported direct routes', () => {
    const unsupportedAirport = searchFlights(
      { origin: 'CDG', destination: 'DEL', date: '2026-12-10' },
      { now: FIXED_NOW },
    )
    expect(unsupportedAirport).toMatchObject({
      ok: false,
      errorCode: 'UNSUPPORTED_AIRPORT',
      isSimulated: true,
      flights: [],
    })

    // Same airport via cross-language aliases ("Bombay" and "मुंबई" both map to BOM)
    const sameCity = searchFlights(
      { origin: 'Bombay', destination: 'मुंबई', date: '2026-12-10' },
      { now: FIXED_NOW },
    )
    expect(sameCity).toMatchObject({
      ok: false,
      errorCode: 'SAME_ORIGIN_DESTINATION',
      isSimulated: true,
      flights: [],
    })

    // Supported airports without a direct route between them
    const unsupportedRoute = searchFlights(
      { origin: 'LHR', destination: 'JFK', date: '2026-12-10' },
      { now: FIXED_NOW },
    )
    expect(unsupportedRoute).toMatchObject({
      ok: false,
      errorCode: 'UNSUPPORTED_ROUTE',
      isSimulated: true,
      flights: [],
    })
  })

  it('validates calendar dates, leap years, and rejects past dates using Asia/Kolkata timezone', () => {
    for (const invalidDate of ['2026/12/05', '05-12-2026', '2027-02-29', '2027-04-31', 'tomorrow']) {
      const invalid = searchFlights(
        { origin: 'DEL', destination: 'BOM', date: invalidDate },
        { now: FIXED_NOW },
      )
      expect(invalid).toMatchObject({
        ok: false,
        errorCode: 'INVALID_DATE',
        flights: [],
      })
    }

    // Valid leap-year date (2028-02-29) succeeds
    const leapYearResult = searchFlights(
      { origin: 'DEL', destination: 'BOM', date: '2028-02-29' },
      { now: FIXED_NOW },
    )
    expect(leapYearResult.ok).toBe(true)

    // Same-day IST travel date is accepted
    const sameDayIst = searchFlights(
      { origin: 'DEL', destination: 'BOM', date: '2026-11-29' },
      { now: FIXED_NOW },
    )
    expect(sameDayIst.ok).toBe(true)

    // UTC-vs-IST midnight check: 2026-11-29T20:00:00Z is 2026-11-30 01:30 IST in Asia/Kolkata,
    // so 2026-11-29 must already be rejected as PAST_DATE!
    const afterMidnightIst = new Date('2026-11-29T20:00:00.000Z')
    const pastInKolkata = searchFlights(
      { origin: 'DEL', destination: 'BOM', date: '2026-11-29' },
      { now: afterMidnightIst },
    )
    expect(pastInKolkata).toMatchObject({
      ok: false,
      errorCode: 'PAST_DATE',
      isSimulated: true,
      flights: [],
    })
  })

  it('rejects malformed search argument shapes and breaks ties deterministically by flightNumber', () => {
    const emptyOrigin = searchFlights(
      { origin: '   ', destination: 'BOM', date: '2026-12-05' },
      { now: FIXED_NOW },
    )
    expect(emptyOrigin).toMatchObject({
      ok: false,
      errorCode: 'INVALID_ARGUMENTS',
    })

    const extraField = searchFlights(
      {
        origin: 'DEL',
        destination: 'BOM',
        date: '2026-12-05',
        passengers: 2,
      } as unknown as { origin: string; destination: string; date: string },
      { now: FIXED_NOW },
    )
    expect(extraField).toMatchObject({
      ok: false,
      errorCode: 'INVALID_ARGUMENTS',
    })

    const customDataset: FlightDataset = {
      ...SIMULATED_FLIGHT_DATASET,
      flights: [
        {
          flightNumber: 'SIM-902',
          origin: 'DEL',
          destination: 'BOM',
          departureTime: '10:00',
          arrivalTime: '12:15',
          arrivalDayOffset: 0,
          duration: '2h 15m',
          durationMinutes: 135,
          aircraft: 'Airbus A320neo',
          priceInr: 5500,
          cabinClass: 'Economy',
          availableSeats: 10,
          operatingDays: [1, 2, 3, 4, 5, 6, 7],
        },
        {
          flightNumber: 'SIM-901',
          origin: 'DEL',
          destination: 'BOM',
          departureTime: '10:00',
          arrivalTime: '12:15',
          arrivalDayOffset: 0,
          duration: '2h 15m',
          durationMinutes: 135,
          aircraft: 'Boeing 787-8',
          priceInr: 16000,
          cabinClass: 'Business',
          availableSeats: 4,
          operatingDays: [1, 2, 3, 4, 5, 6, 7],
        },
      ],
    }

    const tieBreakResult = searchFlights(
      { origin: 'DEL', destination: 'BOM', date: '2026-12-05' },
      { now: FIXED_NOW, dataset: customDataset },
    )
    expect(tieBreakResult.ok).toBe(true)
    if (!tieBreakResult.ok) return
    expect(tieBreakResult.flights.map((f) => f.flightNumber)).toEqual(['SIM-901', 'SIM-902'])
  })
})

describe('getFlightDetails (Phase 6.3.2)', () => {
  it('resolves SIM-102 by number or 09:30 time with authoritative attributes', () => {
    const byNumber = getFlightDetails(
      { flightNumber: 'SIM-102', date: '2026-12-05', origin: 'DEL', destination: 'BOM' },
      { now: FIXED_NOW },
    )
    expect(byNumber.ok).toBe(true)
    if (!byNumber.ok) return
    expect(byNumber.flight.priceInr).toBe(6100)
    expect(byNumber.flight.aircraft).toBe('Airbus A321neo')
    expect(byNumber.flight.availableSeats).toBe(18)

    const byTime = getFlightDetails(
      { departureTime: '9:30', date: '2026-12-05', origin: 'DEL', destination: 'BOM' },
      { now: FIXED_NOW },
    )
    expect(byTime.ok).toBe(true)
    if (!byTime.ok) return
    expect(byTime.flight.flightNumber).toBe('SIM-102')
  })

  it('returns FLIGHT_AMBIGUOUS when multiple schedules share the same departure time', () => {
    const ambiguousDataset = {
      ...SIMULATED_FLIGHT_DATASET,
      flights: [
        {
          flightNumber: 'SIM-701',
          origin: 'DEL' as const,
          destination: 'BOM' as const,
          departureTime: '10:00',
          arrivalTime: '12:15',
          arrivalDayOffset: 0,
          duration: '2h 15m',
          durationMinutes: 135,
          aircraft: 'Airbus A320neo',
          priceInr: 5000,
          cabinClass: 'Economy' as const,
          availableSeats: 10,
          operatingDays: [1, 2, 3, 4, 5, 6, 7],
        },
        {
          flightNumber: 'SIM-702',
          origin: 'BOM' as const,
          destination: 'DEL' as const,
          departureTime: '10:00',
          arrivalTime: '12:15',
          arrivalDayOffset: 0,
          duration: '2h 15m',
          durationMinutes: 135,
          aircraft: 'Airbus A320neo',
          priceInr: 5100,
          cabinClass: 'Economy' as const,
          availableSeats: 9,
          operatingDays: [1, 2, 3, 4, 5, 6, 7],
        },
      ],
    }

    const result = getFlightDetails(
      { departureTime: '10:00', date: '2026-12-05' },
      { now: FIXED_NOW, dataset: ambiguousDataset },
    )
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.errorCode).toBe('FLIGHT_AMBIGUOUS')
    expect(result.candidates).toHaveLength(2)
  })
})
