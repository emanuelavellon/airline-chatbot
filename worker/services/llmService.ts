import { z } from 'zod'
import type { ChatLanguage, ChatRequest } from '../../shared/chatSchema'
import { buildSystemPrompt } from '../prompts/systemPrompt'
import {
  executeAllowlistedToolCall,
  FLIGHT_TOOLS,
  formatDeterministicFlightSummary,
  ToolValidationError,
  validateSingleToolCall,
} from '../tools/flightTools'
import { mockFlightProvider, type FlightProvider } from './flightProvider'
import { UsageQuotaError } from './usageService'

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
type GemmaMessageParam = GemmaMessages[number]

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
          tool_calls: z.array(z.unknown()).optional(),
          function_call: z.unknown().nullable().optional(),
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

type ParsedCompletion = z.infer<typeof gemmaCompletionSchema>

const CLOSED_THOUGHT_TAG_PATTERN = /<(?:thought|thinking)\b[^>]*>[\s\S]*?<\/(?:thought|thinking)>/gi
const UNCLOSED_THOUGHT_TAG_PATTERN = /<(?:thought|thinking)\b[^>]*>[\s\S]*$/i
const QUOTA_ERROR_PATTERN =
  /\b(429|quota|rate[\s_-]*limit|too many requests|neurons|capacity exceeded|3036|4006)\b/i

export interface BuildModelMessagesOptions {
  readonly now?: Date
}

export function buildModelMessages(
  request: ChatRequest,
  options: BuildModelMessagesOptions = {},
): GemmaMessages {
  return [
    { role: 'system', content: buildSystemPrompt(request.language, { now: options.now }) },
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

async function runValidatedGemmaInference(
  ai: Ai,
  input: Ai_Cf_Google_Gemma_4_26B_A4B_It_Input,
  language: ChatLanguage,
  inferenceStep: 1 | 2,
): Promise<ParsedCompletion> {
  const startedAt = Date.now()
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
        language,
        inferenceStep,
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
        language,
        inferenceStep,
        latencyMs: Date.now() - startedAt,
      }),
    )
    throw new LlmServiceError('INVALID_UPSTREAM_RESPONSE', 'Invalid AI response structure.')
  }

  const firstChoice = parsed.data.choices[0]
  console.info(
    JSON.stringify({
      event: 'llm_inference_succeeded',
      model: GEMMA_MODEL_ID,
      language,
      inferenceStep,
      finishReason: firstChoice?.finish_reason ?? 'stop',
      hasToolCalls: Boolean(firstChoice?.message.tool_calls?.length),
      promptTokens: parsed.data.usage?.prompt_tokens ?? null,
      completionTokens: parsed.data.usage?.completion_tokens ?? null,
      totalTokens: parsed.data.usage?.total_tokens ?? null,
      latencyMs: Date.now() - startedAt,
    }),
  )

  return parsed.data
}

function extractRequiredTextReply(
  completion: ParsedCompletion,
  language: ChatLanguage,
  inferenceStep: 1 | 2,
): string {
  const choice = completion.choices[0]
  const rawContent = choice?.message.content
  const normalizedReply = typeof rawContent === 'string' ? stripInternalReasoning(rawContent) : ''

  if (!normalizedReply) {
    console.error(
      JSON.stringify({
        event: 'llm_empty_reply',
        model: GEMMA_MODEL_ID,
        language,
        inferenceStep,
        finishReason: choice?.finish_reason ?? 'unknown',
      }),
    )
    throw new LlmServiceError('INVALID_UPSTREAM_RESPONSE', 'Empty AI completion content.')
  }

  return normalizedReply
}

export interface GenerateReplyParams {
  messages: GemmaMessages
  language: ChatLanguage
  flightProvider?: FlightProvider
  reserveQuota?: () => Promise<unknown>
}

export interface GenerateReplyResult {
  reply: string
  inferencesUsed: 1 | 2
  toolExecuted: boolean
  usedQuotaFallback?: boolean
}

export async function generateChatReply(
  ai: Ai | undefined,
  params: GenerateReplyParams,
): Promise<GenerateReplyResult> {
  if (!ai) {
    throw new LlmServiceError('PROVIDER_UNAVAILABLE', 'AI binding is unavailable.')
  }

  const flightProvider = params.flightProvider ?? mockFlightProvider

  // Inference #1: reserve quota independently before invoking Workers AI.
  await params.reserveQuota?.()

  const firstInput: Ai_Cf_Google_Gemma_4_26B_A4B_It_Input = {
    messages: params.messages,
    tools: FLIGHT_TOOLS,
    tool_choice: 'auto',
    parallel_tool_calls: false,
    ...GEMMA_GENERATION_CONFIG,
  }

  const firstCompletion = await runValidatedGemmaInference(ai, firstInput, params.language, 1)
  const firstChoice = firstCompletion.choices[0]
  const rawToolCalls = firstChoice?.message.tool_calls

  if (firstChoice?.message.function_call && (!rawToolCalls || rawToolCalls.length === 0)) {
    throw new LlmServiceError(
      'INVALID_UPSTREAM_RESPONSE',
      'Legacy function_call output is not supported.',
    )
  }

  if (!rawToolCalls || rawToolCalls.length === 0) {
    if (firstChoice?.finish_reason === 'tool_calls') {
      throw new LlmServiceError(
        'INVALID_UPSTREAM_RESPONSE',
        'Model indicated tool_calls finish_reason without any tool_calls entries.',
      )
    }

    const directReply = extractRequiredTextReply(firstCompletion, params.language, 1)
    return {
      reply: directReply,
      inferencesUsed: 1,
      toolExecuted: false,
    }
  }

  // Validate single allowlisted searchFlights tool call and its Zod arguments.
  let validatedToolCall
  try {
    validatedToolCall = validateSingleToolCall(rawToolCalls)
  } catch (error) {
    if (error instanceof ToolValidationError) {
      console.error(
        JSON.stringify({
          event: 'llm_tool_call_rejected',
          model: GEMMA_MODEL_ID,
          language: params.language,
          reason: error.reason,
        }),
      )
      throw new LlmServiceError('INVALID_UPSTREAM_RESPONSE', 'Invalid model tool call.')
    }
    throw error
  }

  // Execute at most one allowlisted tool call per request.
  let toolResult
  try {
    toolResult = await executeAllowlistedToolCall(validatedToolCall, flightProvider)
  } catch {
    throw new LlmServiceError('PROVIDER_UNAVAILABLE', 'Flight search service failed.')
  }

  console.info(
    JSON.stringify({
      event: 'tool_search_flights_executed',
      ok: toolResult.ok,
      status: toolResult.ok ? toolResult.status : toolResult.errorCode,
      flightCount: toolResult.flights.length,
    }),
  )

  // Inference #2: reserve quota independently at the per-inference boundary.
  // If daily quota is exhausted right after verified tool execution, return a concise
  // deterministic localized summary without making a second AI.run call.
  try {
    await params.reserveQuota?.()
  } catch (error) {
    if (error instanceof UsageQuotaError && error.code === 'DAILY_LIMIT_EXCEEDED') {
      console.warn(
        JSON.stringify({
          event: 'llm_second_inference_quota_fallback',
          language: params.language,
        }),
      )
      return {
        reply: formatDeterministicFlightSummary(toolResult, params.language),
        inferencesUsed: 1,
        toolExecuted: true,
        usedQuotaFallback: true,
      }
    }
    throw error
  }

  const rawAssistantContent = firstChoice?.message.content
  const sanitizedAssistantContent =
    typeof rawAssistantContent === 'string'
      ? stripInternalReasoning(rawAssistantContent) || null
      : null

  const assistantToolCallMessage: GemmaMessageParam = {
    role: 'assistant',
    content: sanitizedAssistantContent,
    tool_calls: [
      {
        id: validatedToolCall.id,
        type: 'function',
        function: {
          name: validatedToolCall.name,
          arguments: validatedToolCall.rawArguments,
        },
      },
    ],
  }

  const toolResultMessage: GemmaMessageParam = {
    role: 'tool',
    tool_call_id: validatedToolCall.id,
    content: JSON.stringify(toolResult),
  }

  // Disable further tool calls during final response generation (max 2 inferences total).
  const secondInput: Ai_Cf_Google_Gemma_4_26B_A4B_It_Input = {
    messages: [...params.messages, assistantToolCallMessage, toolResultMessage],
    tools: FLIGHT_TOOLS,
    tool_choice: 'none',
    parallel_tool_calls: false,
    ...GEMMA_GENERATION_CONFIG,
  }

  const secondCompletion = await runValidatedGemmaInference(ai, secondInput, params.language, 2)
  const secondChoice = secondCompletion.choices[0]

  if (
    (secondChoice?.message.tool_calls && secondChoice.message.tool_calls.length > 0) ||
    secondChoice?.message.function_call
  ) {
    console.error(
      JSON.stringify({
        event: 'llm_unexpected_second_tool_call',
        model: GEMMA_MODEL_ID,
        language: params.language,
      }),
    )
    throw new LlmServiceError(
      'INVALID_UPSTREAM_RESPONSE',
      'Unexpected tool call during final response generation.',
    )
  }

  const finalReply = extractRequiredTextReply(secondCompletion, params.language, 2)
  return {
    reply: finalReply,
    inferencesUsed: 2,
    toolExecuted: true,
  }
}
