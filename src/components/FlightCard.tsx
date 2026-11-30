import type { ChatSimulatedFlight, Language } from '../types/chat'

export interface FlightCardCopy {
  simulatedBadge: string
  departure: string
  arrival: string
  duration: string
  cabin: string
  aircraft: string
  fare: string
  seats: string
  nextDay: (offset: number) => string
  cabinLabels: Record<'Economy' | 'Premium Economy' | 'Business', string>
}

interface FlightCardProps {
  flight: ChatSimulatedFlight
  language: Language
  copy: FlightCardCopy
}

function formatInr(amount: number, language: Language): string {
  return `₹${amount.toLocaleString(language === 'hi' ? 'hi-IN' : 'en-IN')}`
}

export function FlightCard({ flight, language, copy }: FlightCardProps) {
  return (
    <article
      className="rounded-xl border border-ivory-200 bg-ivory-50/80 p-3 shadow-sm"
      aria-label={`${flight.flightNumber} ${flight.origin} ${flight.destination}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-serif text-lg font-semibold tracking-tight text-burgundy-900">
            {flight.flightNumber}
          </p>
          <p className="mt-0.5 text-sm font-medium text-burgundy-800">
            {flight.originCity} ({flight.origin}) → {flight.destinationCity} ({flight.destination})
          </p>
          <p className="mt-0.5 text-xs text-burgundy-700/70">{flight.departureDate}</p>
        </div>
        <span className="rounded-full border border-gold-400/70 bg-gold-200/40 px-2.5 py-0.5 text-[0.65rem] font-semibold tracking-wide text-burgundy-900 uppercase">
          {copy.simulatedBadge}
        </span>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div>
          <p className="text-[0.65rem] font-medium tracking-wide text-burgundy-700/60 uppercase">
            {copy.departure}
          </p>
          <p className="mt-0.5 text-sm font-semibold text-burgundy-950">{flight.departureTime}</p>
        </div>
        <div>
          <p className="text-[0.65rem] font-medium tracking-wide text-burgundy-700/60 uppercase">
            {copy.arrival}
          </p>
          <p className="mt-0.5 text-sm font-semibold text-burgundy-950">
            {flight.arrivalTime}
            {flight.arrivalDayOffset > 0 ? (
              <span className="ml-1 text-xs font-medium text-crimson-600">
                {copy.nextDay(flight.arrivalDayOffset)}
              </span>
            ) : null}
          </p>
        </div>
        <div>
          <p className="text-[0.65rem] font-medium tracking-wide text-burgundy-700/60 uppercase">
            {copy.duration}
          </p>
          <p className="mt-0.5 text-sm font-semibold text-burgundy-950">{flight.duration}</p>
        </div>
        <div>
          <p className="text-[0.65rem] font-medium tracking-wide text-burgundy-700/60 uppercase">
            {copy.fare}
          </p>
          <p className="mt-0.5 text-sm font-semibold text-burgundy-950">
            {formatInr(flight.priceInr, language)}{' '}
            <span className="text-xs font-medium text-burgundy-700/70">{flight.currency}</span>
          </p>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 border-t border-ivory-200 pt-2 text-xs text-burgundy-800">
        <span>
          <span className="text-burgundy-700/60">{copy.cabin}: </span>
          {copy.cabinLabels[flight.cabinClass]}
        </span>
        <span>
          <span className="text-burgundy-700/60">{copy.aircraft}: </span>
          {flight.aircraft}
        </span>
        <span>
          <span className="text-burgundy-700/60">{copy.seats}: </span>
          {flight.availableSeats}
        </span>
      </div>
    </article>
  )
}
