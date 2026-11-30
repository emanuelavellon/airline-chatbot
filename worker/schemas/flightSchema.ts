import { z } from 'zod'
import { SUPPORTED_AIRPORT_CODES } from '../data/airports'

export const REFERENCE_TIMEZONE = 'Asia/Kolkata' as const
export const SIMULATED_CURRENCY = 'INR' as const
export const SIMULATED_DATA_DISCLAIMER =
  'SIMULATED FLIGHT DATA: Fictional flight numbers, schedules, fares, and seat availability for technical demonstration only. Not real Air India flights or live fares.' as const

const LOCAL_TIME_REGEX = /^(?:[01]\d|2[0-3]):[0-5]\d$/
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/
const FICTIONAL_FLIGHT_NUMBER_REGEX = /^SIM-\d{3}$/

export const iataCodeSchema = z.enum(SUPPORTED_AIRPORT_CODES)
export const cabinClassSchema = z.enum(['Economy', 'Premium Economy', 'Business'])
export const isoWeekdaySchema = z.number().int().min(1).max(7)
export const localTimeSchema = z
  .string()
  .regex(LOCAL_TIME_REGEX, 'Local time must use 24-hour HH:MM format.')
export const isoDateFormatSchema = z
  .string()
  .regex(ISO_DATE_REGEX, 'Date must use YYYY-MM-DD format.')

export const airportMetadataSchema = z.strictObject({
  code: iataCodeSchema,
  city: z.string().min(1),
  name: z.string().min(1),
  country: z.string().min(1),
  timezone: z.string().min(1),
})

/**
 * Schema for each recurring flight schedule entry in worker/data/flights.json.
 */
export const flightScheduleRecordSchema = z
  .strictObject({
    flightNumber: z
      .string()
      .regex(
        FICTIONAL_FLIGHT_NUMBER_REGEX,
        'Flight number must use a fictional SIM-NNN identifier.',
      ),
    origin: iataCodeSchema,
    destination: iataCodeSchema,
    departureTime: localTimeSchema,
    arrivalTime: localTimeSchema,
    arrivalDayOffset: z.number().int().min(0).max(2),
    duration: z.string().min(1),
    durationMinutes: z.number().int().positive(),
    aircraft: z.string().min(1),
    priceInr: z.number().int().positive(),
    cabinClass: cabinClassSchema,
    availableSeats: z.number().int().min(0),
    operatingDays: z.array(isoWeekdaySchema).min(1).max(7),
  })
  .refine((record) => record.origin !== record.destination, {
    message: 'Schedule origin and destination must differ.',
    path: ['destination'],
  })

export const flightDatasetSchema = z.strictObject({
  datasetVersion: z.string().min(1),
  isSimulated: z.literal(true),
  currency: z.literal(SIMULATED_CURRENCY),
  referenceTimezone: z.literal(REFERENCE_TIMEZONE),
  disclaimer: z.string().min(1),
  flights: z.array(flightScheduleRecordSchema).min(1),
})

/**
 * Schema for raw search arguments accepted by searchFlights().
 */
export const flightSearchArgsSchema = z.strictObject({
  origin: z.string().trim().min(1, 'Origin is required.'),
  destination: z.string().trim().min(1, 'Destination is required.'),
  date: z.string().trim().min(1, 'Travel date is required.'),
})

/**
 * Phase 6.3.2 — Lookup one simulated flight by identifier + date.
 * At least one of flightNumber or departureTime is required.
 * Origin/destination are optional disambiguators resolved from conversation context by the model.
 */
export const flightDetailsArgsSchema = z
  .strictObject({
    date: z.string().trim().min(1, 'Travel date is required.'),
    flightNumber: z.string().trim().min(1).optional(),
    departureTime: z.string().trim().min(1).optional(),
    origin: z.string().trim().min(1).optional(),
    destination: z.string().trim().min(1).optional(),
  })
  .refine((data) => Boolean(data.flightNumber || data.departureTime), {
    message: 'Provide flightNumber and/or departureTime.',
    path: ['flightNumber'],
  })

export const flightDetailsErrorCodeSchema = z.enum([
  'INVALID_ARGUMENTS',
  'INVALID_DATE',
  'PAST_DATE',
  'UNSUPPORTED_AIRPORT',
  'FLIGHT_NOT_FOUND',
  'FLIGHT_AMBIGUOUS',
])

/**
 * Schema for a concrete simulated flight derived for a specific travel date.
 */
export const simulatedFlightSchema = z.strictObject({
  isSimulated: z.literal(true),
  flightNumber: z.string().regex(FICTIONAL_FLIGHT_NUMBER_REGEX),
  origin: iataCodeSchema,
  originCity: z.string().min(1),
  destination: iataCodeSchema,
  destinationCity: z.string().min(1),
  departureDate: isoDateFormatSchema,
  arrivalDate: isoDateFormatSchema,
  departureTime: localTimeSchema,
  arrivalTime: localTimeSchema,
  arrivalDayOffset: z.number().int().min(0).max(2),
  duration: z.string().min(1),
  durationMinutes: z.number().int().positive(),
  aircraft: z.string().min(1),
  priceInr: z.number().int().positive(),
  currency: z.literal(SIMULATED_CURRENCY),
  cabinClass: cabinClassSchema,
  availableSeats: z.number().int().min(0),
})

export const flightSearchStatusSchema = z.enum(['FLIGHTS_FOUND', 'NO_FLIGHTS_AVAILABLE'])

export const flightSearchErrorCodeSchema = z.enum([
  'INVALID_ARGUMENTS',
  'UNSUPPORTED_AIRPORT',
  'SAME_ORIGIN_DESTINATION',
  'INVALID_DATE',
  'PAST_DATE',
  'UNSUPPORTED_ROUTE',
])

export const flightSearchSuccessSchema = z.strictObject({
  ok: z.literal(true),
  status: flightSearchStatusSchema,
  isSimulated: z.literal(true),
  disclaimer: z.string().min(1),
  referenceTimezone: z.literal(REFERENCE_TIMEZONE),
  currency: z.literal(SIMULATED_CURRENCY),
  query: z.strictObject({
    origin: airportMetadataSchema,
    destination: airportMetadataSchema,
    date: isoDateFormatSchema,
  }),
  flights: z.array(simulatedFlightSchema),
})

export const flightSearchFailureSchema = z.strictObject({
  ok: z.literal(false),
  errorCode: flightSearchErrorCodeSchema,
  message: z.string().min(1),
  isSimulated: z.literal(true),
  disclaimer: z.string().min(1),
  referenceTimezone: z.literal(REFERENCE_TIMEZONE),
  supportedAirports: z.array(iataCodeSchema),
  flights: z.array(simulatedFlightSchema).max(0),
})

export const flightSearchResultSchema = z.discriminatedUnion('ok', [
  flightSearchSuccessSchema,
  flightSearchFailureSchema,
])

export type CabinClass = z.infer<typeof cabinClassSchema>
export type FlightScheduleRecord = z.infer<typeof flightScheduleRecordSchema>
export type FlightDataset = z.infer<typeof flightDatasetSchema>
export type FlightSearchArgs = z.input<typeof flightSearchArgsSchema>
export type FlightDetailsArgs = z.input<typeof flightDetailsArgsSchema>
export type FlightDetailsErrorCode = z.infer<typeof flightDetailsErrorCodeSchema>
export type SimulatedFlight = z.infer<typeof simulatedFlightSchema>
export type FlightSearchStatus = z.infer<typeof flightSearchStatusSchema>
export type FlightSearchErrorCode = z.infer<typeof flightSearchErrorCodeSchema>
export type FlightSearchSuccess = z.infer<typeof flightSearchSuccessSchema>
export type FlightSearchFailure = z.infer<typeof flightSearchFailureSchema>
export type FlightSearchResult = z.infer<typeof flightSearchResultSchema>

export type FlightDetailsSuccess = {
  ok: true
  isSimulated: true
  disclaimer: string
  referenceTimezone: typeof REFERENCE_TIMEZONE
  currency: typeof SIMULATED_CURRENCY
  query: {
    date: string
    flightNumber?: string
    departureTime?: string
    origin?: z.infer<typeof airportMetadataSchema>
    destination?: z.infer<typeof airportMetadataSchema>
  }
  flight: SimulatedFlight
  /** Same shape as a one-flight search success — used for UI cards. */
  asSearchResult: FlightSearchSuccess
}

export type FlightDetailsFailure = {
  ok: false
  errorCode: FlightDetailsErrorCode
  message: string
  isSimulated: true
  disclaimer: string
  referenceTimezone: typeof REFERENCE_TIMEZONE
  candidates: SimulatedFlight[]
}

export type FlightDetailsResult = FlightDetailsSuccess | FlightDetailsFailure
