import { z } from 'zod'
import { chatFlightResultsSchema } from './flightResultsSchema'

export const MAX_USER_MESSAGE_LENGTH = 2000
export const MAX_HISTORY_MESSAGES = 6
export const MAX_HISTORY_MESSAGE_LENGTH = 1000
export const MAX_COMBINED_INPUT_LENGTH = 8000
export const MAX_REQUEST_BODY_BYTES = 64 * 1024
export const MAX_CHAT_SOURCES = 8 as const

export { chatFlightResultsSchema }
export type {
  ChatFlightResults,
  ChatSimulatedFlight,
} from './flightResultsSchema'

export const languageSchema = z.enum(['en', 'hi'])
export const historyRoleSchema = z.enum(['user', 'assistant'])

/**
 * Phase 4.5 — Structured knowledge-base references.
 * `retrieved_reference`: server-derived from validated RAG passages (indexed docs).
 * `verified_citation`: reserved for future claim-level verification (not emitted yet).
 */
export const chatSourceKindSchema = z.enum(['retrieved_reference', 'verified_citation'])

export const chatSourceSchema = z.strictObject({
  id: z.string().trim().min(1).max(128),
  title: z.string().trim().min(1).max(300),
  url: z.string().url().max(2000),
  category: z.string().trim().min(1).max(64).optional(),
  kind: chatSourceKindSchema,
})

export const chatHistoryMessageSchema = z.strictObject({
  role: historyRoleSchema,
  content: z
    .string()
    .max(
      MAX_HISTORY_MESSAGE_LENGTH,
      `Each historical message must be at most ${MAX_HISTORY_MESSAGE_LENGTH} characters.`,
    )
    .trim()
    .min(1, 'Each historical message must be non-empty.'),
})

export const chatRequestSchema = z
  .strictObject({
    message: z
      .string()
      .max(
        MAX_USER_MESSAGE_LENGTH,
        `Message must be at most ${MAX_USER_MESSAGE_LENGTH} characters.`,
      )
      .trim()
      .min(1, 'Message must not be empty.'),
    language: languageSchema,
    history: z
      .array(chatHistoryMessageSchema)
      .max(MAX_HISTORY_MESSAGES, `History may contain at most ${MAX_HISTORY_MESSAGES} messages.`)
      .default([]),
  })
  .refine(
    (data) => {
      const historyLength = data.history.reduce((total, item) => total + item.content.length, 0)
      return data.message.length + historyLength <= MAX_COMBINED_INPUT_LENGTH
    },
    {
      message: `Combined input must not exceed ${MAX_COMBINED_INPUT_LENGTH} characters.`,
      path: ['history'],
    },
  )

/**
 * Chat API response.
 * - `sources`: optional grounded policy references.
 * - `flightResults`: optional server-authored simulated flight payload from
 *   validated `searchFlights` (never derived from model Markdown).
 */
export const chatResponseSchema = z.strictObject({
  reply: z.string().trim().min(1, 'Assistant reply must not be empty.'),
  sources: z.array(chatSourceSchema).max(MAX_CHAT_SOURCES).optional(),
  flightResults: chatFlightResultsSchema.optional(),
})

export type ChatLanguage = z.infer<typeof languageSchema>
export type ChatHistoryRole = z.infer<typeof historyRoleSchema>
export type ChatHistoryMessage = z.infer<typeof chatHistoryMessageSchema>
export type ChatSourceKind = z.infer<typeof chatSourceKindSchema>
export type ChatSource = z.infer<typeof chatSourceSchema>
export type ChatRequestInput = z.input<typeof chatRequestSchema>
export type ChatRequest = z.output<typeof chatRequestSchema>
export type ChatResponse = z.infer<typeof chatResponseSchema>
