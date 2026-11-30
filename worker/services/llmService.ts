import { z } from 'zod'
import type {
  ChatFlightResults,
  ChatLanguage,
  ChatRequest,
  ChatSource,
} from '../../shared/chatSchema'
import { buildSystemPrompt } from '../prompts/systemPrompt'
import {
  CHAT_TOOLS,
  executeChatToolCall,
  ToolValidationError,
  validateSingleChatToolCall,
} from '../tools/chatTools'
import {
  formatDeterministicFlightDetails,
  formatDeterministicFlightSummary,
  toChatFlightResults,
} from '../tools/flightTools'
import { formatDeterministicPolicySummary, type PolicyToolExecutor } from '../tools/policyTools'
import { groundTextOnlyFlightReply } from './flightGroundingGuard'
import {
  parseAndStripGroundingStatus,
  resolvePolicyChatSources,
} from './groundingStatus'
import { mockFlightProvider, type FlightProvider } from './flightProvider'
import {
  discardIncompleteInternalMarkerSuffix,
  stripCompleteInternalMarkers,
} from './internalMarkers'
import { fixKnownMarkdownGlitches } from './markdownGlitchFix'
import { UsageQuotaError } from './usageService'

export const GEMMA_MODEL_ID = '@cf/google/gemma-4-26b-a4b-it' as const

/** Shared Gemma sampling knobs (stream flag set per call site). */
export const GEMMA_GENERATION_BASE = {
  max_completion_tokens: 512,
  temperature: 0.3,
  n: 1,
  chat_template_kwargs: {
    enable_thinking: false,
  },
} as const

/** Non-streaming generation config used by POST /api/chat. */
export const GEMMA_GENERATION_CONFIG = {
  ...GEMMA_GENERATION_BASE,
  stream: false,
} as const

/** Streaming generation config used by POST /api/chat/stream. */
export const GEMMA_STREAM_GENERATION_CONFIG = {
  ...GEMMA_GENERATION_BASE,
  stream: true,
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

/**
 * Remove leaked model reasoning / control markers without damaging legitimate prose.
 * Handles thought tags, bare `dom_thought`, and Gemma channel tokens
 * (`<|channel>` / `<channel|>` / `<|think|>`).
 */
export function stripInternalReasoning(rawContent: string): string {
  const cleaned = discardIncompleteInternalMarkerSuffix(stripCompleteInternalMarkers(rawContent))
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
  // Phase 6.4.2 — fix known Markdown glitches after marker cleanup (non-destructive).
  return fixKnownMarkdownGlitches(cleaned)
}

/** Concatenate prior user/assistant turns for grounding-guard context (not inventory). */
export function historyTextFromMessages(messages: GemmaMessages): string {
  return messages
    .filter((message) => message.role === 'user' || message.role === 'assistant')
    .map((message) => (typeof message.content === 'string' ? message.content : ''))
    .filter((content) => content.length > 0)
    .join('\n')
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
  /** Executes lookupAirlinePolicies (includes embedding quota reservation inside). */
  policyToolExecutor?: PolicyToolExecutor
  reserveQuota?: () => Promise<unknown>
}

export interface GenerateReplyResult {
  reply: string
  /** Server-derived knowledge-base references (omit when not applicable). */
  sources?: ChatSource[]
  /**
   * Phase 6.3 — validated simulated flight payload from searchFlights.
   * Never derived from model Markdown; omit when the flight tool did not run.
   */
  flightResults?: ChatFlightResults
  /** Total daily-quota units reserved (Gemma + query embeddings). */
  inferencesUsed: number
  toolExecuted: boolean
  toolName?: 'searchFlights' | 'getFlightDetails' | 'lookupAirlinePolicies'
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
  let inferencesUsed = 0

  // Inference #1: reserve quota independently before invoking Workers AI.
  await params.reserveQuota?.()
  inferencesUsed += 1

  const firstInput: Ai_Cf_Google_Gemma_4_26B_A4B_It_Input = {
    messages: params.messages,
    tools: CHAT_TOOLS,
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
    const lastUserMessage = [...params.messages]
      .reverse()
      .find((message) => message.role === 'user' && typeof message.content === 'string')
    const userMessage =
      typeof lastUserMessage?.content === 'string' ? lastUserMessage.content : ''

    const grounded = await groundTextOnlyFlightReply({
      language: params.language,
      userMessage,
      modelReply: directReply,
      historyText: historyTextFromMessages(params.messages),
      flightProvider,
    })

    return {
      reply: grounded.reply,
      ...(grounded.flightResults ? { flightResults: grounded.flightResults } : {}),
      inferencesUsed,
      toolExecuted: grounded.resolvedViaProvider,
      ...(grounded.resolvedViaProvider ? { toolName: 'getFlightDetails' as const } : {}),
    }
  }

  let validatedToolCall
  try {
    validatedToolCall = validateSingleChatToolCall(rawToolCalls)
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

  let executed
  try {
    executed = await executeChatToolCall(validatedToolCall, {
      flightProvider,
      policyToolExecutor: params.policyToolExecutor,
    })
  } catch (error) {
    if (error instanceof UsageQuotaError) {
      // Embedding quota exhausted after Gemma #1 — surface as HTTP 429 via the route.
      throw error
    }
    if (error instanceof ToolValidationError) {
      throw new LlmServiceError('INVALID_UPSTREAM_RESPONSE', 'Invalid model tool call.')
    }
    throw new LlmServiceError(
      'PROVIDER_UNAVAILABLE',
      validatedToolCall.kind === 'policy'
        ? 'Policy retrieval service failed.'
        : validatedToolCall.kind === 'flight_details'
          ? 'Flight details service failed.'
          : 'Flight search service failed.',
    )
  }

  // Policy retrieval reserves its own embedding quota inside the executor (successful path).
  if (executed.kind === 'policy') {
    inferencesUsed += 1
    console.info(
      JSON.stringify({
        event: 'tool_lookup_airline_policies_executed',
        status: executed.policyResult.status,
        passageCount: executed.policyResult.passages.length,
        rerankEnabled: executed.policyResult.rerankEnabled,
      }),
    )
  } else if (executed.kind === 'flight_details') {
    console.info(
      JSON.stringify({
        event: 'tool_get_flight_details_executed',
        ok: executed.detailsResult.ok,
        status: executed.detailsResult.ok
          ? executed.detailsResult.flight.flightNumber
          : executed.detailsResult.errorCode,
      }),
    )

    // Prefer deterministic grounded attributes (1 inference total; no second Gemma).
    const reply = formatDeterministicFlightDetails(executed.detailsResult, params.language)
    return {
      reply,
      ...(executed.detailsResult.ok
        ? { flightResults: toChatFlightResults(executed.detailsResult.asSearchResult) }
        : {}),
      inferencesUsed,
      toolExecuted: true,
      toolName: 'getFlightDetails',
    }
  } else {
    console.info(
      JSON.stringify({
        event: 'tool_search_flights_executed',
        ok: executed.flightResult.ok,
        status: executed.flightResult.ok
          ? executed.flightResult.status
          : executed.flightResult.errorCode,
        flightCount: executed.flightResult.flights.length,
      }),
    )

    // Phase 6.4 — deterministic EN/HI summary (1 inference; no second Gemma).
    return {
      reply: formatDeterministicFlightSummary(executed.flightResult, params.language),
      flightResults: toChatFlightResults(executed.flightResult),
      inferencesUsed,
      toolExecuted: true,
      toolName: 'searchFlights',
    }
  }

  // Final Gemma inference (policy path only): reserve quota independently.
  // If daily quota is exhausted after a verified policy retrieval, return a
  // concise deterministic localized summary without a second AI.run call.
  try {
    await params.reserveQuota?.()
    inferencesUsed += 1
  } catch (error) {
    if (error instanceof UsageQuotaError && error.code === 'DAILY_LIMIT_EXCEEDED') {
      console.warn(
        JSON.stringify({
          event: 'llm_second_inference_quota_fallback',
          language: params.language,
          tool: 'policy',
        }),
      )
      // Quota fallback has no model grounding trailer — fail closed (omit sources).
      return {
        reply: formatDeterministicPolicySummary(executed.policyResult, params.language),
        inferencesUsed,
        toolExecuted: true,
        toolName: 'lookupAirlinePolicies',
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
    content: executed.toolResultJson,
  }

  // Disable further tool calls during final response generation.
  const secondInput: Ai_Cf_Google_Gemma_4_26B_A4B_It_Input = {
    messages: [...params.messages, assistantToolCallMessage, toolResultMessage],
    tools: CHAT_TOOLS,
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

  // Retrieval success ≠ sufficient evidence. Attach sources only when the same
  // generation call explicitly marks grounding as supported.
  const { reply, groundingStatus } = parseAndStripGroundingStatus(finalReply)
  const sources = resolvePolicyChatSources({
    policyResult: executed.policyResult,
    groundingStatus,
  })

  console.info(
    JSON.stringify({
      event: 'policy_grounding_resolved',
      retrievalStatus: executed.policyResult.status,
      passageCount: executed.policyResult.passages.length,
      groundingStatus,
      sourcesAttached: Boolean(sources?.length),
    }),
  )

  return {
    reply,
    sources,
    inferencesUsed,
    toolExecuted: true,
    toolName: 'lookupAirlinePolicies',
  }
}
