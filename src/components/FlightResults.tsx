import type { ChatFlightResults, Language } from '../types/chat'
import { FlightCard, type FlightCardCopy } from './FlightCard'

export interface FlightResultsCopy extends FlightCardCopy {
  title: string
  simulatedNotice: string
  emptyNotice: string
}

interface FlightResultsProps {
  flightResults: ChatFlightResults
  language: Language
  copy: FlightResultsCopy
}

export function FlightResults({ flightResults, language, copy }: FlightResultsProps) {
  if (!flightResults.ok) {
    return null
  }

  const { origin, destination, date } = flightResults.query

  return (
    <section
      className="mt-3 border-t border-ivory-200 pt-3"
      aria-label={copy.title}
    >
      <div className="mb-2 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-burgundy-900">{copy.title}</h3>
          <p className="mt-0.5 text-xs text-burgundy-700/75">
            {origin.city} ({origin.code}) → {destination.city} ({destination.code}) · {date}
          </p>
        </div>
        <p className="rounded-md border border-gold-300/80 bg-gold-200/30 px-2 py-1 text-[0.68rem] leading-snug text-burgundy-900">
          {copy.simulatedNotice}
        </p>
      </div>

      {flightResults.flights.length === 0 ? (
        <p className="text-sm text-burgundy-800">{copy.emptyNotice}</p>
      ) : (
        <ul className="flex flex-col gap-2.5">
          {flightResults.flights.map((flight) => (
            <li key={`${flight.flightNumber}-${flight.departureTime}-${flight.cabinClass}`}>
              <FlightCard flight={flight} language={language} copy={copy} />
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
