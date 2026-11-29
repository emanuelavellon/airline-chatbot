import type { FlightSearchArgs, FlightSearchResult } from '../schemas/flightSchema'
import { searchFlights, type FlightSearchOptions } from './flightSearchService'

/**
 * Minimal asynchronous contract for looking up flight availability.
 * Keeps LLM tool execution decoupled from the underlying data source while
 * leaving the deterministic searchFlights() implementation unchanged.
 */
export interface FlightProvider {
  searchFlights(args: FlightSearchArgs): Promise<FlightSearchResult>
}

export function createMockFlightProvider(options: FlightSearchOptions = {}): FlightProvider {
  return {
    async searchFlights(args: FlightSearchArgs): Promise<FlightSearchResult> {
      return searchFlights(args, options)
    },
  }
}

export const mockFlightProvider: FlightProvider = createMockFlightProvider()
