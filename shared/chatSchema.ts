import { z } from 'zod'

export const MAX_USER_MESSAGE_LENGTH = 2000
export const MAX_HISTORY_MESSAGES = 6
export const MAX_HISTORY_MESSAGE_LENGTH = 1000
export const MAX_COMBINED_INPUT_LENGTH = 8000
export const MAX_REQUEST_BODY_BYTES = 64 * 1024

export const languageSchema = z.enum(['en', 'hi'])
export const historyRoleSchema = z.enum(['user', 'assistant'])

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

export const chatResponseSchema = z.strictObject({
  reply: z.string().trim().min(1, 'Assistant reply must not be empty.'),
})

export type ChatLanguage = z.infer<typeof languageSchema>
export type ChatHistoryRole = z.infer<typeof historyRoleSchema>
export type ChatHistoryMessage = z.infer<typeof chatHistoryMessageSchema>
export type ChatRequestInput = z.input<typeof chatRequestSchema>
export type ChatRequest = z.output<typeof chatRequestSchema>
export type ChatResponse = z.infer<typeof chatResponseSchema>
