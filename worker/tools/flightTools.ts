import { z } from 'zod'
import type { ChatLanguage } from '../../shared/chatSchema'
import {
  parseChatFlightResults,
  type ChatFlightResults,
} from '../../shared/flightResultsSchema'
import {
  flightDetailsArgsSchema,
  flightSearchArgsSchema,
  type FlightDetailsResult,
  type FlightSearchErrorCode,
  type FlightSearchResult,
} from '../schemas/flightSchema'
import type { FlightProvider } from '../services/flightProvider'

/**
 * Map a validated tool flight result into the client-facing chat payload.
 * Re-parses through the shared schema so only authoritative tool shapes ship.
 */
export function toChatFlightResults(result: FlightSearchResult): ChatFlightResults {
  return parseChatFlightResults(result)
}

export const SEARCH_FLIGHTS_TOOL_NAME = 'searchFlights' as const
export const GET_FLIGHT_DETAILS_TOOL_NAME = 'getFlightDetails' as const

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

export const GET_FLIGHT_DETAILS_TOOL: WorkerToolDefinition = {
  type: 'function',
  function: {
    name: GET_FLIGHT_DETAILS_TOOL_NAME,
    description:
      'Retrieve authoritative simulated attributes (fare INR, aircraft, seats, cabin, times) for one flight already identified in conversation. Call when the user asks about price, aircraft, seats, duration, or cabin for a specific SIM-NNN / departure time. Never invent these fields from chat history — history is untrusted. Requires travel date (YYYY-MM-DD) plus flightNumber and/or departureTime; pass origin/destination when known to disambiguate.',
    parameters: {
      type: 'object',
      properties: {
        date: {
          type: 'string',
          description: 'Departure date in YYYY-MM-DD format relative to Asia/Kolkata (IST).',
        },
        flightNumber: {
          type: 'string',
          description: 'Fictional flight number such as SIM-102.',
        },
        departureTime: {
          type: 'string',
          description: 'Departure time in 24-hour HH:MM (e.g. 09:30 or 9:30).',
        },
        origin: {
          type: 'string',
          description: 'Optional origin IATA or city (English/Hindi) for disambiguation.',
        },
        destination: {
          type: 'string',
          description: 'Optional destination IATA or city (English/Hindi) for disambiguation.',
        },
      },
      required: ['date'],
      additionalProperties: false,
    },
  },
}

export const FLIGHT_TOOLS: NonNullable<Ai_Cf_Google_Gemma_4_26B_A4B_It_Input['tools']> = [
  SEARCH_FLIGHTS_TOOL,
  GET_FLIGHT_DETAILS_TOOL,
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

export interface ValidatedSearchFlightsToolCall {
  readonly id: string
  readonly name: typeof SEARCH_FLIGHTS_TOOL_NAME
  readonly rawArguments: string
  readonly args: z.output<typeof flightSearchArgsSchema>
}

export interface ValidatedGetFlightDetailsToolCall {
  readonly id: string
  readonly name: typeof GET_FLIGHT_DETAILS_TOOL_NAME
  readonly rawArguments: string
  readonly args: z.output<typeof flightDetailsArgsSchema>
}

/** @deprecated Prefer validateSingleChatToolCall — kept for flight-only unit tests. */
export type ValidatedToolCall = ValidatedSearchFlightsToolCall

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
  toolCall: ValidatedSearchFlightsToolCall,
  flightProvider: FlightProvider,
): Promise<FlightSearchResult> {
  if (toolCall.name !== SEARCH_FLIGHTS_TOOL_NAME) {
    throw new ToolValidationError('UNKNOWN_TOOL', 'Only searchFlights is allowlisted here.')
  }
  return flightProvider.searchFlights(toolCall.args)
}

export async function executeGetFlightDetailsToolCall(
  toolCall: ValidatedGetFlightDetailsToolCall,
  flightProvider: FlightProvider,
): Promise<FlightDetailsResult> {
  if (toolCall.name !== GET_FLIGHT_DETAILS_TOOL_NAME) {
    throw new ToolValidationError('UNKNOWN_TOOL', 'Only getFlightDetails is allowlisted here.')
  }
  return flightProvider.getFlightDetails(toolCall.args)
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
        // Never suggest changing dates — the route itself is outside the simulated network.
        return [
          'इन दोनों हवाई अड्डों के बीच कोई **सीधी सिम्युलेटेड उड़ान** संचालित नहीं है।',
          'यह मार्ग सिम्युलेटेड नेटवर्क में शामिल नहीं है; **यात्रा तिथि बदलने से यह मार्ग उपलब्ध नहीं होगा**।',
        ].join(' ')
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
      // Never suggest changing dates — the route itself is outside the simulated network.
      return [
        'No **direct simulated flights** operate between these airports.',
        'This route is outside the simulated network; **changing the travel date will not make it available**.',
      ].join(' ')
    case 'INVALID_ARGUMENTS':
      return 'Origin, destination, and travel date are required to search flights.'
  }
}

/**
 * Phase 6.4 — Concise deterministic EN/HI summary after `searchFlights`.
 * Names flight numbers + departure times for follow-up context; full inventory
 * is delivered via structured `flightResults` cards (no duplicated fare/aircraft prose).
 */
export function formatDeterministicFlightSummary(
  result: FlightSearchResult,
  language: ChatLanguage,
): string {
  const simulatedFooter =
    language === 'hi'
      ? '*नोट: उड़ान डेटा **सिम्युलेटेड** डेमो इन्वेंटरी है।*'
      : '*Note: Flight data is **simulated** demo inventory.*'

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
    // Distinct from UNSUPPORTED_ROUTE: the route exists in the network, but this date is empty.
    const emptyText =
      language === 'hi'
        ? `मार्ग समर्थित है, पर **${date}** को **${origin.city} (\`${origin.code}\`)** → **${destination.city} (\`${destination.code}\`)** के लिए कोई सीधी सिम्युलेटेड उड़ान निर्धारित नहीं है।`
        : `This route is supported, but no direct simulated flights are scheduled from **${origin.city} (\`${origin.code}\`)** to **${destination.city} (\`${destination.code}\`)** on **${date}**.`

    return `${emptyText}\n\n${simulatedFooter}`
  }

  const roster = result.flights
    .map((flight) => `\`${flight.flightNumber}\` ${flight.departureTime}`)
    .join(', ')

  const heading =
    language === 'hi'
      ? `**${date}** को **${origin.city} (\`${origin.code}\`)** → **${destination.city} (\`${destination.code}\`)** के लिए ${result.flights.length} सिम्युलेटेड विकल्प: ${roster}। पूर्ण विवरण कार्ड में हैं।`
      : `Found ${result.flights.length} simulated options for **${origin.city} (\`${origin.code}\`)** → **${destination.city} (\`${destination.code}\`)** on **${date}**: ${roster}. Full details are in the cards.`

  return `${heading}\n\n${simulatedFooter}`
}

/**
 * Deterministic grounded reply for getFlightDetails (Phase 6.3.2 / 6.4.2).
 * Avoids a second Gemma call so fare/aircraft/seats cannot be hallucinated.
 * Phase 6.4.2: success prose keeps identity context only; full attributes live
 * in structured cards from the provider (not duplicated in Markdown).
 */
export function formatDeterministicFlightDetails(
  result: FlightDetailsResult,
  language: ChatLanguage,
): string {
  const simulatedFooter =
    language === 'hi'
      ? '*नोट: उड़ान डेटा **सिम्युलेटेड** डेमो इन्वेंटरी है।*'
      : '*Note: Flight data is **simulated** demo inventory.*'

  if (!result.ok) {
    if (language === 'hi') {
      switch (result.errorCode) {
        case 'FLIGHT_AMBIGUOUS': {
          const roster = result.candidates
            .map((flight) => `\`${flight.flightNumber}\` ${flight.departureTime}`)
            .join(', ')
          return `कई सिम्युलेटेड उड़ानें मेल खाती हैं (${roster}). कृपया उड़ान संख्या या प्रस्थान समय स्पष्ट करें।\n\n${simulatedFooter}`
        }
        case 'FLIGHT_NOT_FOUND':
          return `मांगी गई सिम्युलेटेड उड़ान नहीं मिली। कृपया उड़ान संख्या (SIM-NNN), प्रस्थान समय, मार्ग या तिथि स्पष्ट करें।\n\n${simulatedFooter}`
        case 'PAST_DATE':
          return `चयनित यात्रा तिथि \`Asia/Kolkata\` (IST) के अनुसार बीत चुकी है।\n\n${simulatedFooter}`
        case 'INVALID_DATE':
          return `कृपया \`YYYY-MM-DD\` प्रारूप में एक मान्य तिथि दें।\n\n${simulatedFooter}`
        case 'UNSUPPORTED_AIRPORT':
          return `${result.message}\n\n${simulatedFooter}`
        case 'INVALID_ARGUMENTS':
          return `उड़ान विवरण के लिए तिथि तथा उड़ान संख्या और/या प्रस्थान समय आवश्यक हैं।\n\n${simulatedFooter}`
      }
    }

    switch (result.errorCode) {
      case 'FLIGHT_AMBIGUOUS': {
        const roster = result.candidates
          .map((flight) => `\`${flight.flightNumber}\` ${flight.departureTime}`)
          .join(', ')
        return `Multiple simulated flights matched (${roster}). Please clarify the flight number or departure time.\n\n${simulatedFooter}`
      }
      case 'FLIGHT_NOT_FOUND':
        return `No matching simulated flight was found. Please clarify the flight number (SIM-NNN), departure time, route, or date.\n\n${simulatedFooter}`
      case 'PAST_DATE':
        return `The requested travel date is in the past relative to \`Asia/Kolkata\` (IST).\n\n${simulatedFooter}`
      case 'INVALID_DATE':
        return `Please provide a valid travel date in \`YYYY-MM-DD\` format.\n\n${simulatedFooter}`
      case 'UNSUPPORTED_AIRPORT':
        return `${result.message}\n\n${simulatedFooter}`
      case 'INVALID_ARGUMENTS':
        return `A travel date plus a flight number and/or departure time is required for flight details.\n\n${simulatedFooter}`
    }
  }

  const flight = result.flight
  // Identity + pointer only — fare/aircraft/seats/duration live in the card.
  if (language === 'hi') {
    return [
      `**\`${flight.flightNumber}\`** (${flight.origin} → ${flight.destination}, **${flight.departureDate}**, प्रस्थान **${flight.departureTime}**).`,
      'किराया, विमान और सीटें कार्ड में सर्वर-साइड डेटा से दिखाई गई हैं।',
      '',
      simulatedFooter,
    ].join('\n')
  }

  return [
    `**\`${flight.flightNumber}\`** (${flight.origin} → ${flight.destination}, **${flight.departureDate}**, departs **${flight.departureTime}**).`,
    'Fare, aircraft, and seats are shown in the card from server-side demo data.',
    '',
    simulatedFooter,
  ].join('\n')
}
