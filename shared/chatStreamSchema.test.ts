import { describe, expect, it } from 'vitest'
import { chatStreamEventSchema } from './chatStreamSchema'

const sampleFlightResults = {
  ok: true as const,
  status: 'FLIGHTS_FOUND' as const,
  isSimulated: true as const,
  disclaimer: 'SIMULATED FLIGHT DATA: demo only.',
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

describe('chatStreamEventSchema', () => {
  it('accepts the Phase 5.1 / 6.3 typed SSE event shapes', () => {
    const events = [
      { type: 'status', phase: 'started' },
      { type: 'text_delta', text: 'Hello' },
      {
        type: 'sources',
        sources: [
          {
            id: 'baggage:cabin:0',
            title: 'Cabin Baggage',
            url: 'https://www.airindia.com/in/en/book/baggage.html',
            kind: 'retrieved_reference',
          },
        ],
      },
      { type: 'flight_results', flightResults: sampleFlightResults },
      {
        type: 'done',
        reply: 'Found SIM-102 at 09:30.',
        flightResults: sampleFlightResults,
        inferencesUsed: 2,
      },
      { type: 'error', code: 'CANCELLED', message: 'Request was cancelled.' },
    ]

    for (const event of events) {
      expect(chatStreamEventSchema.safeParse(event).success).toBe(true)
    }
  })

  it('rejects unknown event types and empty text deltas', () => {
    expect(chatStreamEventSchema.safeParse({ type: 'ping' }).success).toBe(false)
    expect(chatStreamEventSchema.safeParse({ type: 'text_delta', text: '' }).success).toBe(
      false,
    )
  })
})
