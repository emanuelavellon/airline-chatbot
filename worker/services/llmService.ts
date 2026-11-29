import { z } from 'zod'
import type { ChatLanguage, ChatRequest } from '../../shared/chatSchema'
import { buildSystemPrompt } from '../prompts/systemPrompt'

export const GEMMA_MODEL_ID = '@cf/google/gemma-4-26b-a4b-it' as const

export const GEMMA_GENERATION_CONFIG = {
  max_completion_tokens: 512,
  temperature: 0.3,
  stream: false,
  n: 1,
  chat_template_kwargs: {
    enable_thinking: false,
  },
} as const

export type GemmaMessages = Ai_Cf_Google_Gemma_4_26B_A4B_It_Input['messages']

export type LlmErrorCode =
  | 'PROVIDER_QUOTA_EXCEEDED'
  | 'PROVIDER_UNAVAILABLE'
  | 'INVALID_UPSTREAM_RESPONSE'

export class LlmServiceError extends Error {
  readonly code: LlmErrorCode

  constructor(code: LlmErrorCode, message: string) {
    super(message)
    this.name = 'LlmServiceError'
    this.code = code
  }
}

const gemmaCompletionSchema = z.object({
  choices: z
    .array(
      z.object({
        finish_reason: z.string().optional(),
        message: z.object({
          content: z.string().nullable().optional(),
          refusal: z.string().nullable().optional(),
        }),
      }),
    )
    .min(1),
  usage: z
    .object({
      prompt_tokens: z.number().optional(),
      completion_tokens: z.number().optional(),
      total_tokens: z.number().optional(),
    })
    .optional(),
})

const CLOSED_THOUGHT_TAG_PATTERN = /<(?:thought|thinking)\b[^>]*>[\s\S]*?<\/(?:thought|thinking)>/gi
const UNCLOSED_THOUGHT_TAG_PATTERN = /<(?:thought|thinking)\b[^>]*>[\s\S]*$/i
const QUOTA_ERROR_PATTERN =
  /\b(429|quota|rate[\s_-]*limit|too many requests|neurons|capacity exceeded|3036|4006)\b/i

export function buildModelMessages(request: ChatRequest): GemmaMessages {
  return [
    { role: 'system', content: buildSystemPrompt(request.language) },
    ...request.history.map((entry) => ({
      role: entry.role,
      content: entry.content,
    })),
    { role: 'user', content: request.message },
  ]
}

export function stripInternalReasoning(rawContent: string): string {
  return rawContent
    .replace(CLOSED_THOUGHT_TAG_PATTERN, '')
    .replace(UNCLOSED_THOUGHT_TAG_PATTERN, '')
    .trim()
}

function isProviderQuotaError(error: unknown): boolean {
  if (typeof error === 'object' && error !== null) {
    const maybeStatus = Reflect.get(error, 'status') ?? Reflect.get(error, 'statusCode')
    if (maybeStatus === 429) return true
  }
  if (error instanceof Error) {
    return QUOTA_ERROR_PATTERN.test(error.message)
  }
  return false
}

export interface GenerateReplyParams {
  messages: GemmaMessages
  language: ChatLanguage
}

export interface GenerateReplyResult {
  reply: string
}

export async function generateChatReply(
  ai: Ai | undefined,
  params: GenerateReplyParams,
): Promise<GenerateReplyResult> {
  if (!ai) {
    throw new LlmServiceError('PROVIDER_UNAVAILABLE', 'AI binding is unavailable.')
  }

  const startedAt = Date.now()
  const input: Ai_Cf_Google_Gemma_4_26B_A4B_It_Input = {
    messages: params.messages,
    ...GEMMA_GENERATION_CONFIG,
  }

  let rawOutput: ChatCompletionsOutput
  try {
    rawOutput = await ai.run(GEMMA_MODEL_ID, input)
  } catch (error) {
    const code: LlmErrorCode = isProviderQuotaError(error)
      ? 'PROVIDER_QUOTA_EXCEEDED'
      : 'PROVIDER_UNAVAILABLE'

    console.error(
      JSON.stringify({
        event: 'llm_inference_failed',
        model: GEMMA_MODEL_ID,
        language: params.language,
        latencyMs: Date.now() - startedAt,
        errorCode: code,
        errorName: error instanceof Error ? error.name : 'UnknownError',
      }),
    )
    throw new LlmServiceError(code, 'Upstream AI inference failed.')
  }

  const parsed = gemmaCompletionSchema.safeParse(rawOutput)
  if (!parsed.success) {
    console.error(
      JSON.stringify({
        event: 'llm_invalid_schema',
        model: GEMMA_MODEL_ID,
        language: params.language,
        latencyMs: Date.now() - startedAt,
      }),
    )
    throw new LlmServiceError('INVALID_UPSTREAM_RESPONSE', 'Invalid AI response structure.')
  }

  const firstChoice = parsed.data.choices[0]
  const rawContent = firstChoice?.message.content
  const normalizedReply = typeof rawContent === 'string' ? stripInternalReasoning(rawContent) : ''

  if (!normalizedReply) {
    console.error(
      JSON.stringify({
        event: 'llm_empty_reply',
        model: GEMMA_MODEL_ID,
        language: params.language,
        finishReason: firstChoice?.finish_reason ?? 'unknown',
        latencyMs: Date.now() - startedAt,
      }),
    )
    throw new LlmServiceError('INVALID_UPSTREAM_RESPONSE', 'Empty AI completion content.')
  }

  console.info(
    JSON.stringify({
      event: 'llm_inference_succeeded',
      model: GEMMA_MODEL_ID,
      language: params.language,
      finishReason: firstChoice?.finish_reason ?? 'stop',
      promptTokens: parsed.data.usage?.prompt_tokens ?? null,
      completionTokens: parsed.data.usage?.completion_tokens ?? null,
      totalTokens: parsed.data.usage?.total_tokens ?? null,
      latencyMs: Date.now() - startedAt,
    }),
  )

  return { reply: normalizedReply }
}
