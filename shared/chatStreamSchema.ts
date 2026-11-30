import { z } from 'zod'
import { chatSourceSchema } from './chatSchema'
import { chatFlightResultsSchema } from './flightResultsSchema'

/**
 * Phase 5.1 / 6.3 — Backend chat streaming (SSE) event contract.
 * Clients must ignore unknown event types for forward compatibility.
 */

export const chatStreamStatusPhaseSchema = z.enum([
  'started',
  'routing',
  'searching_flights',
  'looking_up_flight',
  'retrieving_policies',
  'generating',
  'resolving_sources',
])

export const chatStreamErrorCodeSchema = z.enum([
  'VALIDATION_ERROR',
  'INFERENCE_DISABLED',
  'DAILY_LIMIT_EXCEEDED',
  'QUOTA_SERVICE_UNAVAILABLE',
  'PROVIDER_QUOTA_EXCEEDED',
  'PROVIDER_UNAVAILABLE',
  'INVALID_UPSTREAM_RESPONSE',
  'CANCELLED',
  'INTERNAL_ERROR',
])

export const chatStreamStatusEventSchema = z.strictObject({
  type: z.literal('status'),
  phase: chatStreamStatusPhaseSchema,
})

export const chatStreamTextDeltaEventSchema = z.strictObject({
  type: z.literal('text_delta'),
  text: z.string().min(1),
})

export const chatStreamSourcesEventSchema = z.strictObject({
  type: z.literal('sources'),
  sources: z.array(chatSourceSchema).min(1),
})

/**
 * Phase 6.3 / 6.5.2 — structured simulated flights from validated searchFlights
 * (and getFlightDetails success cards). May be ok:true or ok:false; clients must
 * not render inventory cards for failure / empty non-renderable payloads.
 */
export const chatStreamFlightResultsEventSchema = z.strictObject({
  type: z.literal('flight_results'),
  flightResults: chatFlightResultsSchema,
})

export const chatStreamDoneEventSchema = z.strictObject({
  type: z.literal('done'),
  // No .trim() — done.reply must equal concat(text_delta) exactly (Phase 5.1.1).
  reply: z.string().min(1),
  sources: z.array(chatSourceSchema).optional(),
  flightResults: chatFlightResultsSchema.optional(),
  inferencesUsed: z.number().int().nonnegative(),
})

export const chatStreamErrorEventSchema = z.strictObject({
  type: z.literal('error'),
  code: chatStreamErrorCodeSchema,
  message: z.string().trim().min(1),
})

export const chatStreamEventSchema = z.discriminatedUnion('type', [
  chatStreamStatusEventSchema,
  chatStreamTextDeltaEventSchema,
  chatStreamSourcesEventSchema,
  chatStreamFlightResultsEventSchema,
  chatStreamDoneEventSchema,
  chatStreamErrorEventSchema,
])

export type ChatStreamStatusPhase = z.infer<typeof chatStreamStatusPhaseSchema>
export type ChatStreamErrorCode = z.infer<typeof chatStreamErrorCodeSchema>
export type ChatStreamStatusEvent = z.infer<typeof chatStreamStatusEventSchema>
export type ChatStreamTextDeltaEvent = z.infer<typeof chatStreamTextDeltaEventSchema>
export type ChatStreamSourcesEvent = z.infer<typeof chatStreamSourcesEventSchema>
export type ChatStreamFlightResultsEvent = z.infer<typeof chatStreamFlightResultsEventSchema>
export type ChatStreamDoneEvent = z.infer<typeof chatStreamDoneEventSchema>
export type ChatStreamErrorEvent = z.infer<typeof chatStreamErrorEventSchema>
export type ChatStreamEvent = z.infer<typeof chatStreamEventSchema>
