/**
 * Phase 6.4 / 6.4.2 / 6.5.2 — Server-side flight grounding gate.
 *
 * Client history and UI cards are not authoritative inventory.
 * - Attribute asks without a successful flight tool → safe clarification.
 * - Identity asks with unambiguous lookup hints → authoritative provider
 *   resolution (getFlightDetails), never history-copied fares/aircraft/seats.
 *
 * History may only supply lookup disambiguators (date, route, time, SIM-NNN).
 */

import type { ChatLanguage } from '../../shared/chatSchema'
import type { ChatFlightResults } from '../../shared/flightResultsSchema'
import type { FlightDetailsArgs } from '../schemas/flightSchema'
import type { FlightProvider } from './flightProvider'
import {
  formatDeterministicFlightDetails,
  toChatFlightResults,
} from '../tools/flightTools'

/**
 * Direct + indirect attribute asks (EN/HI paraphrases).
 * Avoid bare "cabin", bare "departure", and identity phrasing that only
 * references a departure time while asking for the flight number.
 */
const ATTRIBUTE_QUESTION_PATTERN =
  /\b(?:fare|price|cost|pricing|ticket\s+price|how\s+much(?:\s+does|\s+is|\s+for)?|expensive|₹|rs\.?|inr|aircraft|airplane|what\s+plane|which\s+plane|what\s+(?:type\s+of\s+)?(?:aircraft|plane)|available\s+seats?|seats?\s+(?:available|left|remaining)|how\s+many\s+seats?|seat\s+count|flight\s+duration|how\s+long(?:\s+is\s+(?:the\s+)?flight)?|cabin\s+class|what\s+cabin|(?:what|when|tell\s+me).{0,48}(?:departure\s+time|arrival\s+time)|(?:departure\s+time|arrival\s+time)\s+(?:of|for|is)|when\s+does\s+it\s+(?:arrive|depart))\b|किराया|मूल्य|कीमत|कितना\s+लगता|कितने\s+पैसे|विमान|कौन[\s-]*सा\s+विमान|कितनी\s+सीट|सीटें?|उपलब्ध\s+सीट|उड़ान\s+अवधि|कितनी\s+देर|केबिन\s+क्लास|आगमन(?:\s+समय)?|प्रस्थान\s+समय|कितने\s+बजे\s+पहुंच/i

/**
 * Identity / roster follow-ups: which SIM / flight number for a referenced time.
 */
const IDENTITY_QUESTION_PATTERN =
  /(?:\b(?:flight\s+number|which\s+flight|what\s+flight|what\s+about\s+the\b|which\s+one\s+departs)\b|उड़ान\s*(?:संख्या|नंबर|नं\.?)|कौन[\s-]*सी\s+उड़ान)/i

/**
 * Claims that invent inventory attributes. Do NOT match identity-only roster
 * lines such as "The 09:30 departure is SIM-102".
 */
const UNGROUNDED_ATTRIBUTE_CLAIM_PATTERN =
  /(?:₹\s*\d[\d,]{2,}|\b\d{1,2}(?:,\d{3})+\b\s*(?:INR|Rs\.?)|\b(?:Airbus|Boeing)\s+A?\d|\bA32[01](?:neo)?\b|\b(?:available\s+)?seats?\b\s*[:=]?\s*\d+|\b(?:fare|price|cost)\b[^.\n]{0,40}\b\d{3,5}\b|किराया[^।\n]{0,40}\d{3,5}|सीटें?[^।\n]{0,20}\d+)/i

/** Poisoned history often embeds wrong SIM attributes the model may reuse. */
const POISONED_HISTORY_ATTRIBUTE_PATTERN =
  /SIM-\d{3}[^.\n]{0,80}(?:₹\s*\d|\b(?:Airbus|Boeing)\b|\bA32[01]|\b\d+\s*seats?\b|किराया|सीट)/i

const ISO_DATE_PATTERN = /\b(20\d{2}-\d{2}-\d{2})\b/
const CLOCK_TIME_PATTERN = /\b([01]?\d|2[0-3]):([0-5]\d)\b/
const FLIGHT_NUMBER_PATTERN = /\b(SIM-\d{3})\b/i
const ROUTE_ARROW_PATTERN =
  /\b(DEL|BOM|BLR|LHR|JFK|DXB)\s*(?:→|->|—|-|to|→)\s*(DEL|BOM|BLR|LHR|JFK|DXB)\b/i

export function looksLikeFlightAttributeQuestion(userMessage: string): boolean {
  return ATTRIBUTE_QUESTION_PATTERN.test(userMessage)
}

export function looksLikeFlightIdentityQuestion(userMessage: string): boolean {
  if (looksLikeFlightAttributeQuestion(userMessage)) {
    return false
  }
  if (IDENTITY_QUESTION_PATTERN.test(userMessage)) {
    return true
  }
  // Time-referenced roster follow-up without attribute vocabulary.
  return CLOCK_TIME_PATTERN.test(userMessage) && /\b(?:flight|departure|departs|उड़ान)\b/i.test(userMessage)
}

export function replyClaimsUngroundedFlightAttributes(reply: string): boolean {
  return UNGROUNDED_ATTRIBUTE_CLAIM_PATTERN.test(reply)
}

export function historyLooksLikePoisonedFlightAttributes(
  historyText: string,
): boolean {
  return POISONED_HISTORY_ATTRIBUTE_PATTERN.test(historyText)
}

export function formatUngroundedFlightAttributeClarification(
  language: ChatLanguage,
): string {
  if (language === 'hi') {
    return [
      'मैं सिम्युलेटेड किराया, विमान, सीटें या शेड्यूल केवल सर्वर-साइड उड़ान टूल से पुष्टि करने के बाद बता सकता/सकती हूँ।',
      'कृपया उड़ान संख्या (जैसे SIM-102), प्रस्थान समय और यात्रा तिथि स्पष्ट करें।',
      '',
      '*नोट: उड़ान डेटा **सिम्युलेटेड** डेमो इन्वेंटरी है।*',
    ].join('\n')
  }

  return [
    'I can only confirm simulated fares, aircraft, seats, or schedules after a server-side flight lookup.',
    'Please clarify the flight number (for example SIM-102), departure time, and travel date.',
    '',
    '*Note: Flight data is **simulated** demo inventory.*',
  ].join('\n')
}

function formatIdentityContextClarification(language: ChatLanguage): string {
  if (language === 'hi') {
    return [
      'उड़ान पहचानने के लिए यात्रा तिथि (`YYYY-MM-DD`) तथा उड़ान संख्या या प्रस्थान समय आवश्यक हैं।',
      '',
      '*नोट: उड़ान डेटा **सिम्युलेटेड** डेमो इन्वेंटरी है।*',
    ].join('\n')
  }

  return [
    'To identify a simulated flight I need a travel date (`YYYY-MM-DD`) plus a flight number or departure time.',
    '',
    '*Note: Flight data is **simulated** demo inventory.*',
  ].join('\n')
}

export interface FlightAttributeGroundingInput {
  readonly language: ChatLanguage
  readonly userMessage: string
  readonly reply: string
  /** Prior conversation text (roles concatenated); never treated as inventory. */
  readonly historyText?: string
  /** True when searchFlights or getFlightDetails ran successfully in this request. */
  readonly groundedByFlightTool: boolean
}

/**
 * Fail closed for ungrounded attribute answers. Identity-only follow-ups are
 * handled by {@link groundTextOnlyFlightReply} via the authoritative provider.
 */
export function enforceFlightAttributeGrounding(
  input: FlightAttributeGroundingInput,
): string {
  if (input.groundedByFlightTool) {
    return input.reply
  }

  const asksAttributes = looksLikeFlightAttributeQuestion(input.userMessage)
  const claimsAttributes = replyClaimsUngroundedFlightAttributes(input.reply)
  const poisonedContext =
    Boolean(input.historyText) &&
    historyLooksLikePoisonedFlightAttributes(input.historyText ?? '') &&
    (asksAttributes || claimsAttributes)

  if (asksAttributes || claimsAttributes || poisonedContext) {
    return formatUngroundedFlightAttributeClarification(input.language)
  }

  return input.reply
}

export type FlightLookupHints = {
  date?: string
  departureTime?: string
  flightNumber?: string
  origin?: string
  destination?: string
}

/**
 * Extract provider lookup args from the user message and prior text.
 * History values are disambiguators only — never authoritative inventory facts.
 */
export function extractFlightLookupHints(
  userMessage: string,
  historyText = '',
): FlightLookupHints {
  const combined = `${userMessage}\n${historyText}`

  const dateFromUser = ISO_DATE_PATTERN.exec(userMessage)?.[1]
  const dateFromHistory = ISO_DATE_PATTERN.exec(historyText)?.[1]
  const timeFromUser = CLOCK_TIME_PATTERN.exec(userMessage)
  const timeFromHistory = !timeFromUser ? CLOCK_TIME_PATTERN.exec(historyText) : null
  const flightFromUser = FLIGHT_NUMBER_PATTERN.exec(userMessage)?.[1]
  const route =
    ROUTE_ARROW_PATTERN.exec(userMessage) ?? ROUTE_ARROW_PATTERN.exec(historyText)

  const departureTime = timeFromUser
    ? `${timeFromUser[1].padStart(2, '0')}:${timeFromUser[2]}`
    : timeFromHistory
      ? `${timeFromHistory[1].padStart(2, '0')}:${timeFromHistory[2]}`
      : undefined

  // Prefer city/IATA cues from the latest user search turn in history when present.
  let origin = route?.[1]?.toUpperCase()
  let destination = route?.[2]?.toUpperCase()
  if (!origin || !destination) {
    const lower = combined.toLowerCase()
    if (lower.includes('delhi') || lower.includes('दिल्ली') || /\bdel\b/.test(lower)) {
      origin = origin ?? 'DEL'
    }
    if (lower.includes('mumbai') || lower.includes('मुंबई') || /\bbom\b/.test(lower)) {
      destination = destination ?? 'BOM'
    }
  }

  return {
    ...(dateFromUser || dateFromHistory
      ? { date: dateFromUser ?? dateFromHistory }
      : {}),
    ...(departureTime ? { departureTime } : {}),
    ...(flightFromUser ? { flightNumber: flightFromUser.toUpperCase() } : {}),
    ...(origin ? { origin } : {}),
    ...(destination ? { destination } : {}),
  }
}

export function toFlightDetailsArgsFromHints(
  hints: FlightLookupHints,
): FlightDetailsArgs | null {
  if (!hints.date) {
    return null
  }
  if (!hints.flightNumber && !hints.departureTime) {
    return null
  }
  return {
    date: hints.date,
    ...(hints.flightNumber ? { flightNumber: hints.flightNumber } : {}),
    ...(hints.departureTime ? { departureTime: hints.departureTime } : {}),
    ...(hints.origin ? { origin: hints.origin } : {}),
    ...(hints.destination ? { destination: hints.destination } : {}),
  }
}

export type TextOnlyFlightGroundingResult = {
  reply: string
  flightResults?: ChatFlightResults
  /** True when the server called the authoritative provider for identity. */
  resolvedViaProvider: boolean
}

/**
 * Text-only routing post-processor: resolve unambiguous identity via provider,
 * otherwise apply the attribute grounding gate. Never trusts history inventory.
 */
export async function groundTextOnlyFlightReply(input: {
  language: ChatLanguage
  userMessage: string
  modelReply: string
  historyText?: string
  flightProvider: FlightProvider
}): Promise<TextOnlyFlightGroundingResult> {
  const historyText = input.historyText ?? ''

  if (looksLikeFlightAttributeQuestion(input.userMessage)) {
    return {
      reply: formatUngroundedFlightAttributeClarification(input.language),
      resolvedViaProvider: false,
    }
  }

  if (looksLikeFlightIdentityQuestion(input.userMessage)) {
    const hints = extractFlightLookupHints(input.userMessage, historyText)
    const args = toFlightDetailsArgsFromHints(hints)
    if (!args) {
      return {
        reply: formatIdentityContextClarification(input.language),
        resolvedViaProvider: false,
      }
    }

    const details = await input.flightProvider.getFlightDetails(args)
    const reply = formatDeterministicFlightDetails(details, input.language)
    if (details.ok) {
      return {
        reply,
        flightResults: toChatFlightResults(details.asSearchResult),
        resolvedViaProvider: true,
      }
    }
    return {
      reply,
      resolvedViaProvider: true,
    }
  }

  return {
    reply: enforceFlightAttributeGrounding({
      language: input.language,
      userMessage: input.userMessage,
      reply: input.modelReply,
      historyText,
      groundedByFlightTool: false,
    }),
    resolvedViaProvider: false,
  }
}
