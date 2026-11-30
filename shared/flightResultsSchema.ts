/**
 * Phase 6.3 — Client-facing structured flight results.
 *
 * Server-authored only: derived from validated `searchFlights` tool output.
 * Clients must never submit these as authoritative tool facts.
 */

import { z } from 'zod'

/** Matches worker/data/airports SUPPORTED_AIRPORT_CODES (kept local to shared/). */
export const chatFlightIataSchema = z.enum(['DEL', 'BOM', 'BLR', 'LHR', 'JFK', 'DXB'])

export const chatFlightCabinClassSchema = z.enum(['Economy', 'Premium Economy', 'Business'])

export const chatAirportMetadataSchema = z.strictObject({
  code: chatFlightIataSchema,
  city: z.string().trim().min(1).max(120),
  name: z.string().trim().min(1).max(200),
  country: z.string().trim().min(1).max(120),
  timezone: z.string().trim().min(1).max(64),
})

export const chatSimulatedFlightSchema = z.strictObject({
  isSimulated: z.literal(true),
  flightNumber: z.string().regex(/^SIM-\d{3}$/),
  origin: chatFlightIataSchema,
  originCity: z.string().trim().min(1).max(120),
  destination: chatFlightIataSchema,
  destinationCity: z.string().trim().min(1).max(120),
  departureDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  arrivalDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  departureTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
  arrivalTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
  arrivalDayOffset: z.number().int().min(0).max(2),
  duration: z.string().trim().min(1).max(32),
  durationMinutes: z.number().int().positive(),
  aircraft: z.string().trim().min(1).max(120),
  priceInr: z.number().int().positive(),
  currency: z.literal('INR'),
  cabinClass: chatFlightCabinClassSchema,
  availableSeats: z.number().int().min(0),
})

export const chatFlightSearchStatusSchema = z.enum(['FLIGHTS_FOUND', 'NO_FLIGHTS_AVAILABLE'])

export const chatFlightSearchErrorCodeSchema = z.enum([
  'INVALID_ARGUMENTS',
  'UNSUPPORTED_AIRPORT',
  'SAME_ORIGIN_DESTINATION',
  'INVALID_DATE',
  'PAST_DATE',
  'UNSUPPORTED_ROUTE',
])

export const chatFlightResultsSuccessSchema = z.strictObject({
  ok: z.literal(true),
  status: chatFlightSearchStatusSchema,
  isSimulated: z.literal(true),
  disclaimer: z.string().trim().min(1).max(2000),
  referenceTimezone: z.literal('Asia/Kolkata'),
  currency: z.literal('INR'),
  query: z.strictObject({
    origin: chatAirportMetadataSchema,
    destination: chatAirportMetadataSchema,
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  }),
  flights: z.array(chatSimulatedFlightSchema).max(30),
})

export const chatFlightResultsFailureSchema = z.strictObject({
  ok: z.literal(false),
  errorCode: chatFlightSearchErrorCodeSchema,
  message: z.string().trim().min(1).max(1000),
  isSimulated: z.literal(true),
  disclaimer: z.string().trim().min(1).max(2000),
  referenceTimezone: z.literal('Asia/Kolkata'),
  supportedAirports: z.array(chatFlightIataSchema),
  flights: z.array(chatSimulatedFlightSchema).max(0),
})

export const chatFlightResultsSchema = z.discriminatedUnion('ok', [
  chatFlightResultsSuccessSchema,
  chatFlightResultsFailureSchema,
])

export type ChatSimulatedFlight = z.infer<typeof chatSimulatedFlightSchema>
export type ChatFlightResults = z.infer<typeof chatFlightResultsSchema>
export type ChatFlightResultsSuccess = z.infer<typeof chatFlightResultsSuccessSchema>
export type ChatFlightResultsFailure = z.infer<typeof chatFlightResultsFailureSchema>

/**
 * Validate/normalize a tool flight result before attaching it to chat/SSE payloads.
 * Throws if the payload is not a validated simulated flight result shape.
 */
export function parseChatFlightResults(raw: unknown): ChatFlightResults {
  const parsed = chatFlightResultsSchema.safeParse(raw)
  if (!parsed.success) {
    throw new Error(
      `Invalid chat flightResults payload: ${parsed.error.issues
        .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
        .join('; ')}`,
    )
  }
  return parsed.data
}
