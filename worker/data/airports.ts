export const SUPPORTED_AIRPORT_CODES = ['DEL', 'BOM', 'BLR', 'LHR', 'JFK', 'DXB'] as const

export type IataCode = (typeof SUPPORTED_AIRPORT_CODES)[number]

export interface AirportMetadata {
  readonly code: IataCode
  readonly city: string
  readonly name: string
  readonly country: string
  readonly timezone: string
}

export const AIRPORTS: Record<IataCode, AirportMetadata> = {
  DEL: {
    code: 'DEL',
    city: 'New Delhi',
    name: 'Indira Gandhi International Airport',
    country: 'India',
    timezone: 'Asia/Kolkata',
  },
  BOM: {
    code: 'BOM',
    city: 'Mumbai',
    name: 'Chhatrapati Shivaji Maharaj International Airport',
    country: 'India',
    timezone: 'Asia/Kolkata',
  },
  BLR: {
    code: 'BLR',
    city: 'Bengaluru',
    name: 'Kempegowda International Airport',
    country: 'India',
    timezone: 'Asia/Kolkata',
  },
  LHR: {
    code: 'LHR',
    city: 'London',
    name: 'Heathrow Airport',
    country: 'United Kingdom',
    timezone: 'Europe/London',
  },
  JFK: {
    code: 'JFK',
    city: 'New York',
    name: 'John F. Kennedy International Airport',
    country: 'United States',
    timezone: 'America/New_York',
  },
  DXB: {
    code: 'DXB',
    city: 'Dubai',
    name: 'Dubai International Airport',
    country: 'United Arab Emirates',
    timezone: 'Asia/Dubai',
  },
}

const AIRPORT_ALIASES: Record<IataCode, readonly string[]> = {
  DEL: [
    'del',
    'delhi',
    'new delhi',
    'igi',
    'indira gandhi',
    'indira gandhi international airport',
    'दिल्ली',
    'नई दिल्ली',
  ],
  BOM: [
    'bom',
    'mumbai',
    'bombay',
    'csmia',
    'chhatrapati shivaji',
    'chhatrapati shivaji maharaj international airport',
    'मुंबई',
    'मुम्बई',
    'बंबई',
    'बॉम्बे',
  ],
  BLR: [
    'blr',
    'bengaluru',
    'bangalore',
    'kempegowda',
    'kempegowda international airport',
    'बेंगलुरु',
    'बेंगलूरु',
    'बैंगलोर',
  ],
  LHR: [
    'lhr',
    'london',
    'heathrow',
    'london heathrow',
    'heathrow airport',
    'लंदन',
    'हीथ्रो',
  ],
  JFK: [
    'jfk',
    'new york',
    'new york city',
    'nyc',
    'john f kennedy',
    'john f kennedy international airport',
    'न्यूयॉर्क',
    'न्यू यॉर्क',
  ],
  DXB: [
    'dxb',
    'dubai',
    'dubai international airport',
    'दुबई',
  ],
}

/**
 * Normalizes user-supplied location strings while preserving Unicode letters
 * and combining marks (such as Hindi Devanagari matras and bindus).
 */
export function normalizeLocationKey(value: string): string {
  return value
    .normalize('NFC')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim()
}

const ALIAS_LOOKUP: ReadonlyMap<string, IataCode> = (() => {
  const map = new Map<string, IataCode>()
  for (const code of SUPPORTED_AIRPORT_CODES) {
    for (const alias of AIRPORT_ALIASES[code]) {
      map.set(normalizeLocationKey(alias), code)
    }
  }
  return map
})()

export function resolveAirport(rawLocation: string): AirportMetadata | null {
  const key = normalizeLocationKey(rawLocation)
  if (!key) return null

  const code = ALIAS_LOOKUP.get(key)
  return code ? AIRPORTS[code] : null
}
