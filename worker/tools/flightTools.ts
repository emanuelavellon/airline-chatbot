import { z } from 'zod'
import type { ChatLanguage } from '../../shared/chatSchema'
import {
  flightSearchArgsSchema,
  type FlightSearchErrorCode,
  type FlightSearchResult,
  type SimulatedFlight,
} from '../schemas/flightSchema'
import type { FlightProvider } from '../services/flightProvider'

export const SEARCH_FLIGHTS_TOOL_NAME = 'searchFlights' as const

type WorkerToolDefinition = NonNullable<Ai_Cf_Google_Gemma_4_26B_A4B_It_Input['tools']>[number]

export const SEARCH_FLIGHTS_TOOL: WorkerToolDefinition = {
  type: 'function',
  function: {
    name: SEARCH_FLIGHTS_TOOL_NAME,
    description:
      'Search simulated one-way direct flights between supported airports (DEL, BOM, BLR, LHR, JFK, DXB) for a specific departure date in YYYY-MM-DD format.',
    parameters: {
      type: 'object',
      properties: {
        origin: {
          type: 'string',
          description:
            'Origin IATA code (DEL, BOM, BLR, LHR, JFK, DXB) or city name in English or Hindi.',
        },
        destination: {
          type: 'string',
          description:
            'Destination IATA code (DEL, BOM, BLR, LHR, JFK, DXB) or city name in English or Hindi.',
        },
        date: {
          type: 'string',
          description: 'Departure date in YYYY-MM-DD format relative to Asia/Kolkata (IST).',
        },
      },
      required: ['origin', 'destination', 'date'],
      additionalProperties: false,
    },
  },
}

export const FLIGHT_TOOLS: NonNullable<Ai_Cf_Google_Gemma_4_26B_A4B_It_Input['tools']> = [
  SEARCH_FLIGHTS_TOOL,
]

const rawToolCallEnvelopeSchema = z.strictObject({
  id: z.string().trim().min(1),
  type: z.literal('function'),
  function: z.strictObject({
    name: z.string().min(1),
    arguments: z.string(),
  }),
})

export type ToolValidationReason =
  | 'MULTIPLE_TOOL_CALLS'
  | 'MALFORMED_TOOL_CALL'
  | 'UNKNOWN_TOOL'
  | 'MALFORMED_ARGUMENTS_JSON'
  | 'INVALID_TOOL_ARGUMENTS'

export class ToolValidationError extends Error {
  readonly reason: ToolValidationReason

  constructor(reason: ToolValidationReason, message: string) {
    super(message)
    this.name = 'ToolValidationError'
    this.reason = reason
  }
}

export interface ValidatedToolCall {
  readonly id: string
  readonly name: typeof SEARCH_FLIGHTS_TOOL_NAME
  readonly rawArguments: string
  readonly args: z.output<typeof flightSearchArgsSchema>
}

export function validateSingleToolCall(rawToolCalls: readonly unknown[]): ValidatedToolCall {
  if (rawToolCalls.length !== 1) {
    throw new ToolValidationError(
      'MULTIPLE_TOOL_CALLS',
      `Expected exactly 1 tool call, received ${rawToolCalls.length}.`,
    )
  }

  const parsedEnvelope = rawToolCallEnvelopeSchema.safeParse(rawToolCalls[0])
  if (!parsedEnvelope.success) {
    throw new ToolValidationError('MALFORMED_TOOL_CALL', 'Malformed tool call envelope.')
  }

  const { id, function: fn } = parsedEnvelope.data
  if (fn.name !== SEARCH_FLIGHTS_TOOL_NAME) {
    throw new ToolValidationError('UNKNOWN_TOOL', 'Disallowed tool requested by model.')
  }

  let decodedArguments: unknown
  try {
    decodedArguments = JSON.parse(fn.arguments)
  } catch {
    throw new ToolValidationError(
      'MALFORMED_ARGUMENTS_JSON',
      'Tool arguments must be valid JSON.',
    )
  }

  const parsedArgs = flightSearchArgsSchema.safeParse(decodedArguments)
  if (!parsedArgs.success) {
    throw new ToolValidationError(
      'INVALID_TOOL_ARGUMENTS',
      'Tool arguments failed schema validation.',
    )
  }

  return {
    id,
    name: SEARCH_FLIGHTS_TOOL_NAME,
    rawArguments: fn.arguments,
    args: parsedArgs.data,
  }
}

export async function executeAllowlistedToolCall(
  toolCall: ValidatedToolCall,
  flightProvider: FlightProvider,
): Promise<FlightSearchResult> {
  if (toolCall.name !== SEARCH_FLIGHTS_TOOL_NAME) {
    throw new ToolValidationError('UNKNOWN_TOOL', 'Only searchFlights is allowlisted.')
  }
  return flightProvider.searchFlights(toolCall.args)
}

function formatPriceInr(amount: number): string {
  return `₹${amount.toLocaleString('en-IN')} INR`
}

function formatFlightLine(flight: SimulatedFlight, language: ChatLanguage): string {
  const dayOffsetSuffix =
    flight.arrivalDayOffset > 0
      ? language === 'hi'
        ? ` (+${flight.arrivalDayOffset} दिन)`
        : ` (+${flight.arrivalDayOffset}d)`
      : ''
  const seatsLabel =
    language === 'hi'
      ? `${flight.availableSeats} सीटें उपलब्ध`
      : `${flight.availableSeats} seats available`

  return `- **\`${flight.flightNumber}\`** · ${flight.departureTime} → ${flight.arrivalTime}${dayOffsetSuffix} (${flight.duration}) · ${flight.cabinClass} · **${formatPriceInr(flight.priceInr)}** · ${seatsLabel} · ${flight.aircraft}`
}

function formatLocalizedFailureMessage(
  errorCode: FlightSearchErrorCode,
  supportedAirports: readonly string[],
  language: ChatLanguage,
): string {
  const airportList = supportedAirports.join(', ')

  if (language === 'hi') {
    switch (errorCode) {
      case 'UNSUPPORTED_AIRPORT':
        return `चयनित हवाई अड्डा सिम्युलेटेड नेटवर्क में समर्थित नहीं है। समर्थित हवाई अड्डे: **${airportList}**।`
      case 'SAME_ORIGIN_DESTINATION':
        return 'प्रस्थान और गंतव्य हवाई अड्डे एक समान नहीं हो सकते।'
      case 'INVALID_DATE':
        return 'कृपया `YYYY-MM-DD` प्रारूप में एक मान्य कैलेंडर तिथि प्रदान करें।'
      case 'PAST_DATE':
        return 'चयनित यात्रा तिथि `Asia/Kolkata` (IST) के अनुसार बीत चुकी है। कृपया आज या भविष्य की तिथि चुनें।'
      case 'UNSUPPORTED_ROUTE':
        return 'इन दोनों हवाई अड्डों के बीच कोई सीधी सिम्युलेटेड उड़ान संचालित नहीं है।'
      case 'INVALID_ARGUMENTS':
        return 'उड़ान खोज के लिए प्रस्थान, गंतव्य और यात्रा तिथि आवश्यक हैं।'
    }
  }

  switch (errorCode) {
    case 'UNSUPPORTED_AIRPORT':
      return `One or both airports are outside the simulated network. Supported airports: **${airportList}**.`
    case 'SAME_ORIGIN_DESTINATION':
      return 'Origin and destination airports must be different.'
    case 'INVALID_DATE':
      return 'Please provide a valid calendar travel date in `YYYY-MM-DD` format.'
    case 'PAST_DATE':
      return 'The requested travel date is in the past relative to `Asia/Kolkata` (IST). Please choose today or a future date.'
    case 'UNSUPPORTED_ROUTE':
      return 'No direct simulated flights operate on this route.'
    case 'INVALID_ARGUMENTS':
      return 'Origin, destination, and travel date are required to search flights.'
  }
}

/**
 * Deterministic localized summary used only when the daily D1 inference quota
 * runs out immediately after a verified searchFlights tool execution, avoiding
 * an unguarded second LLM call while returning accurate simulated data.
 */
export function formatDeterministicFlightSummary(
  result: FlightSearchResult,
  language: ChatLanguage,
): string {
  const simulatedFooter =
    language === 'hi'
      ? '*नोट: ये सभी उड़ान संख्याएँ, समय-सारणी, किराए (INR) और उपलब्ध सीटें इस स्वतंत्र तकनीकी डेमो के लिए **सिम्युलेटेड** हैं। बुकिंग की सुविधा उपलब्ध नहीं है।*'
      : '*Note: All flight numbers, schedules, fares (INR), and seat counts are **simulated** for this independent technical demonstration. Booking is not available.*'

  if (!result.ok) {
    const body = formatLocalizedFailureMessage(
      result.errorCode,
      result.supportedAirports,
      language,
    )
    return `${body}\n\n${simulatedFooter}`
  }

  const { origin, destination, date } = result.query
  if (result.status === 'NO_FLIGHTS_AVAILABLE' || result.flights.length === 0) {
    const emptyText =
      language === 'hi'
        ? `**${date}** को **${origin.city} (\`${origin.code}\`)** से **${destination.city} (\`${destination.code}\`)** के लिए कोई सीधी सिम्युलेटेड उड़ान निर्धारित नहीं है।`
        : `No direct simulated flights are scheduled from **${origin.city} (\`${origin.code}\`)** to **${destination.city} (\`${destination.code}\`)** on **${date}**.`

    return `${emptyText}\n\n${simulatedFooter}`
  }

  const heading =
    language === 'hi'
      ? `**सिम्युलेटेड उड़ान विकल्प** — ${origin.city} (\`${origin.code}\`) से ${destination.city} (\`${destination.code}\`), दिनांक **${date}**:`
      : `**Simulated Flight Options** — ${origin.city} (\`${origin.code}\`) to ${destination.city} (\`${destination.code}\`) on **${date}**:`

  const lines = result.flights.map((flight) => formatFlightLine(flight, language)).join('\n')

  return `${heading}\n\n${lines}\n\n${simulatedFooter}`
}
