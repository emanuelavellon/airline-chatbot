import {
  AIRPORTS,
  resolveAirport,
  SUPPORTED_AIRPORT_CODES,
  type AirportMetadata,
} from '../data/airports'
import rawFlightsDataset from '../data/flights.json'
import {
  flightDatasetSchema,
  flightSearchArgsSchema,
  flightSearchResultSchema,
  REFERENCE_TIMEZONE,
  SIMULATED_CURRENCY,
  SIMULATED_DATA_DISCLAIMER,
  type FlightDataset,
  type FlightScheduleRecord,
  type FlightSearchArgs,
  type FlightSearchErrorCode,
  type FlightSearchFailure,
  type FlightSearchResult,
  type SimulatedFlight,
} from '../schemas/flightSchema'

export const SIMULATED_FLIGHT_DATASET: FlightDataset = flightDatasetSchema.parse(rawFlightsDataset)

export interface FlightSearchOptions {
  readonly now?: Date
  readonly dataset?: FlightDataset
}

interface ParsedCalendarDate {
  readonly isoDate: string
  readonly year: number
  readonly month: number
  readonly day: number
  readonly isoWeekday: number
}

const STRICT_ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/

export function getCurrentDateInTimeZone(
  now: Date = new Date(),
  timeZone: string = REFERENCE_TIMEZONE,
): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)

  const year = parts.find((part) => part.type === 'year')?.value
  const month = parts.find((part) => part.type === 'month')?.value
  const day = parts.find((part) => part.type === 'day')?.value

  if (!year || !month || !day) {
    throw new Error(`Unable to determine calendar date for timezone ${timeZone}.`)
  }

  return `${year}-${month}-${day}`
}

export function parseCalendarDate(rawDate: string): ParsedCalendarDate | null {
  const trimmed = rawDate.trim()
  const match = STRICT_ISO_DATE_PATTERN.exec(trimmed)
  if (!match) {
    return null
  }

  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])

  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return null
  }
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return null
  }

  const utcDate = new Date(Date.UTC(year, month - 1, day))
  if (
    utcDate.getUTCFullYear() !== year ||
    utcDate.getUTCMonth() !== month - 1 ||
    utcDate.getUTCDate() !== day
  ) {
    return null
  }

  const jsDay = utcDate.getUTCDay()
  const isoWeekday = jsDay === 0 ? 7 : jsDay

  return {
    isoDate: trimmed,
    year,
    month,
    day,
    isoWeekday,
  }
}

export function addDaysToIsoDate(parsedDate: ParsedCalendarDate, dayOffset: number): string {
  const target = new Date(
    Date.UTC(parsedDate.year, parsedDate.month - 1, parsedDate.day + dayOffset),
  )
  const year = String(target.getUTCFullYear()).padStart(4, '0')
  const month = String(target.getUTCMonth() + 1).padStart(2, '0')
  const day = String(target.getUTCDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function buildFailureResult(
  errorCode: FlightSearchErrorCode,
  message: string,
  disclaimer: string,
): FlightSearchFailure {
  return flightSearchResultSchema.parse({
    ok: false,
    errorCode,
    message,
    isSimulated: true,
    disclaimer,
    referenceTimezone: REFERENCE_TIMEZONE,
    supportedAirports: [...SUPPORTED_AIRPORT_CODES],
    flights: [],
  }) as FlightSearchFailure
}

function deriveSimulatedFlight(
  schedule: FlightScheduleRecord,
  departureDate: ParsedCalendarDate,
  originAirport: AirportMetadata,
  destinationAirport: AirportMetadata,
): SimulatedFlight {
  return {
    isSimulated: true,
    flightNumber: schedule.flightNumber,
    origin: originAirport.code,
    originCity: originAirport.city,
    destination: destinationAirport.code,
    destinationCity: destinationAirport.city,
    departureDate: departureDate.isoDate,
    arrivalDate: addDaysToIsoDate(departureDate, schedule.arrivalDayOffset),
    departureTime: schedule.departureTime,
    arrivalTime: schedule.arrivalTime,
    arrivalDayOffset: schedule.arrivalDayOffset,
    duration: schedule.duration,
    durationMinutes: schedule.durationMinutes,
    aircraft: schedule.aircraft,
    priceInr: schedule.priceInr,
    currency: SIMULATED_CURRENCY,
    cabinClass: schedule.cabinClass,
    availableSeats: schedule.availableSeats,
  }
}

function compareFlightsByDeparture(left: SimulatedFlight, right: SimulatedFlight): number {
  const timeOrder = left.departureTime.localeCompare(right.departureTime)
  if (timeOrder !== 0) {
    return timeOrder
  }
  return left.flightNumber.localeCompare(right.flightNumber)
}

/**
 * Deterministic, pure flight search over recurring simulated schedules.
 * Completely independent of Hono, Cloudflare Workers AI, and D1.
 */
export function searchFlights(
  rawArgs: FlightSearchArgs,
  options: FlightSearchOptions = {},
): FlightSearchResult {
  const dataset = options.dataset ?? SIMULATED_FLIGHT_DATASET
  const disclaimer = dataset.disclaimer || SIMULATED_DATA_DISCLAIMER

  const parsedArgs = flightSearchArgsSchema.safeParse(rawArgs)
  if (!parsedArgs.success) {
    return buildFailureResult(
      'INVALID_ARGUMENTS',
      'Flight search requires non-empty origin, destination, and date fields.',
      disclaimer,
    )
  }

  const originAirport = resolveAirport(parsedArgs.data.origin)
  const destinationAirport = resolveAirport(parsedArgs.data.destination)

  if (!originAirport || !destinationAirport) {
    const unsupported: string[] = []
    if (!originAirport) unsupported.push(`origin "${parsedArgs.data.origin}"`)
    if (!destinationAirport) unsupported.push(`destination "${parsedArgs.data.destination}"`)

    return buildFailureResult(
      'UNSUPPORTED_AIRPORT',
      `Unsupported ${unsupported.join(' and ')}. Supported airports are: ${SUPPORTED_AIRPORT_CODES.join(', ')}.`,
      disclaimer,
    )
  }

  if (originAirport.code === destinationAirport.code) {
    return buildFailureResult(
      'SAME_ORIGIN_DESTINATION',
      `Origin and destination cannot both resolve to ${originAirport.code} (${originAirport.city}).`,
      disclaimer,
    )
  }

  const parsedDate = parseCalendarDate(parsedArgs.data.date)
  if (!parsedDate) {
    return buildFailureResult(
      'INVALID_DATE',
      'Travel date must be a valid calendar date in YYYY-MM-DD format.',
      disclaimer,
    )
  }

  const todayInKolkata = getCurrentDateInTimeZone(options.now ?? new Date(), REFERENCE_TIMEZONE)
  if (parsedDate.isoDate < todayInKolkata) {
    return buildFailureResult(
      'PAST_DATE',
      `Travel date ${parsedDate.isoDate} is in the past relative to ${REFERENCE_TIMEZONE} (${todayInKolkata}).`,
      disclaimer,
    )
  }

  const routeSchedules = dataset.flights.filter(
    (schedule) =>
      schedule.origin === originAirport.code && schedule.destination === destinationAirport.code,
  )

  if (routeSchedules.length === 0) {
    return buildFailureResult(
      'UNSUPPORTED_ROUTE',
      `No direct simulated route is operated between ${originAirport.code} (${originAirport.city}) and ${destinationAirport.code} (${destinationAirport.city}).`,
      disclaimer,
    )
  }

  const matchingFlights = routeSchedules
    .filter(
      (schedule) =>
        schedule.operatingDays.includes(parsedDate.isoWeekday) && schedule.availableSeats > 0,
    )
    .map((schedule) =>
      deriveSimulatedFlight(
        schedule,
        parsedDate,
        AIRPORTS[originAirport.code],
        AIRPORTS[destinationAirport.code],
      ),
    )
    .sort(compareFlightsByDeparture)

  return flightSearchResultSchema.parse({
    ok: true,
    status: matchingFlights.length > 0 ? 'FLIGHTS_FOUND' : 'NO_FLIGHTS_AVAILABLE',
    isSimulated: true,
    disclaimer,
    referenceTimezone: REFERENCE_TIMEZONE,
    currency: SIMULATED_CURRENCY,
    query: {
      origin: originAirport,
      destination: destinationAirport,
      date: parsedDate.isoDate,
    },
    flights: matchingFlights,
  })
}
