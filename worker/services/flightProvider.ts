import type {
  FlightDetailsArgs,
  FlightDetailsResult,
  FlightSearchArgs,
  FlightSearchResult,
} from '../schemas/flightSchema'
import {
  getFlightDetails,
  searchFlights,
  type FlightSearchOptions,
} from './flightSearchService'

/**
 * Minimal asynchronous contract for looking up flight availability.
 * Keeps LLM tool execution decoupled from the underlying data source while
 * leaving the deterministic searchFlights() / getFlightDetails() implementations unchanged.
 */
export interface FlightProvider {
  searchFlights(args: FlightSearchArgs): Promise<FlightSearchResult>
  getFlightDetails(args: FlightDetailsArgs): Promise<FlightDetailsResult>
}

export function createMockFlightProvider(options: FlightSearchOptions = {}): FlightProvider {
  return {
    async searchFlights(args: FlightSearchArgs): Promise<FlightSearchResult> {
      return searchFlights(args, options)
    },
    async getFlightDetails(args: FlightDetailsArgs): Promise<FlightDetailsResult> {
      return getFlightDetails(args, options)
    },
  }
}

export const mockFlightProvider: FlightProvider = createMockFlightProvider()
