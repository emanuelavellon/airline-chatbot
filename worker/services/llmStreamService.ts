/**
 * Phase 5.1 — Streaming chat orchestration.
 *
 * Reuses the same tools, prompts, quota reservations, grounding gate, and
 * source derivation as `generateChatReply`, without extra inference calls.
 *
 * Streaming strategy (verified against Cloudflare Gemma 4 docs + Ai.run types):
 * - `stream: true` is supported with tools; Ai.run returns `ReadableStream` SSE.
 * - Tool-routing turn (`tool_choice: auto`): upstream is streamed for cancellation
 *   and genuine chunk capture, but client text is withheld until we know the
 *   turn is text-only (tool args must never leak). Text-only routing then
 *   replays model chunks through the sanitizer (delayed, not simulated).
 * - Final reply after policy tools (`tool_choice: none`): live client text_delta emission.
 * - Flight search/details replies are deterministic EN/HI summaries (Phase 6.4; no second Gemma).
 * - Policy quota-fallback summaries are deterministic (not model-streamed).
 */

import type { ChatLanguage, ChatSource } from '../../shared/chatSchema'
import type {
  ChatStreamErrorCode,
  ChatStreamEvent,
  ChatStreamStatusPhase,
} from '../../shared/chatStreamSchema'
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
import { formatDeterministicPolicySummary } from '../tools/policyTools'
import { groundTextOnlyFlightReply } from './flightGroundingGuard'
import {
  parseAndStripGroundingStatus,
  resolvePolicyChatSources,
} from './groundingStatus'
import { mockFlightProvider } from './flightProvider'
import {
  GEMMA_MODEL_ID,
  GEMMA_STREAM_GENERATION_CONFIG,
  LlmServiceError,
  historyTextFromMessages,
  stripInternalReasoning,
  type GemmaMessages,
  type GenerateReplyParams,
  type GenerateReplyResult,
} from './llmService'
import { StreamTextSanitizer } from './streamSanitize'
import { UsageQuotaError } from './usageService'
import {
  consumeWorkersAiSseStream,
  streamWorkersAiTextDeltas,
  WorkersAiStreamError,
  type StreamedToolCallAccumulator,
} from './workersAiStream'

type GemmaMessageParam = GemmaMessages[number]

export type StreamEmit = (event: ChatStreamEvent) => void

export interface GenerateChatReplyStreamParams extends GenerateReplyParams {
  readonly emit: StreamEmit
  readonly signal?: AbortSignal
}

const QUOTA_ERROR_PATTERN =
  /\b(429|quota|rate[\s_-]*limit|too many requests|neurons|capacity exceeded|3036|4006)\b/i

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

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) {
    throw new LlmServiceError('PROVIDER_UNAVAILABLE', 'Request was cancelled.')
  }
}

function mapStreamError(error: unknown): {
  code: ChatStreamErrorCode
  message: string
} {
  if (error instanceof UsageQuotaError) {
    if (error.code === 'DAILY_LIMIT_EXCEEDED') {
      return {
        code: 'DAILY_LIMIT_EXCEEDED',
        message: 'Daily inference limit reached. Please try again tomorrow (UTC).',
      }
    }
    return {
      code: 'QUOTA_SERVICE_UNAVAILABLE',
      message: 'Quota protection service is unavailable.',
    }
  }

  if (error instanceof LlmServiceError) {
    if (error.code === 'PROVIDER_QUOTA_EXCEEDED') {
      return {
        code: 'PROVIDER_QUOTA_EXCEEDED',
        message: 'AI provider quota exceeded. Please try again later.',
      }
    }
    if (error.code === 'INVALID_UPSTREAM_RESPONSE') {
      return {
        code: 'INVALID_UPSTREAM_RESPONSE',
        message: 'Received an invalid response from the AI service.',
      }
    }
    if (error.message.includes('cancelled') || error.message.includes('aborted')) {
      return { code: 'CANCELLED', message: 'Request was cancelled.' }
    }
    return {
      code: 'PROVIDER_UNAVAILABLE',
      message: 'AI service is temporarily unavailable.',
    }
  }

  if (error instanceof WorkersAiStreamError) {
    if (/abort/i.test(error.message)) {
      return { code: 'CANCELLED', message: 'Request was cancelled.' }
    }
    return {
      code: 'INVALID_UPSTREAM_RESPONSE',
      message: 'Received an invalid response from the AI service.',
    }
  }

  return { code: 'INTERNAL_ERROR', message: 'Internal server error' }
}

export function emitMappedStreamError(emit: StreamEmit, error: unknown): ChatStreamErrorCode {
  const mapped = mapStreamError(error)
  emit({ type: 'error', code: mapped.code, message: mapped.message })
  return mapped.code
}

async function runGemmaStream(
  ai: Ai,
  input: Ai_Cf_Google_Gemma_4_26B_A4B_It_Input & { stream: true },
  language: ChatLanguage,
  inferenceStep: 1 | 2,
): Promise<ReadableStream<Uint8Array>> {
  const startedAt = Date.now()
  try {
    const stream = await ai.run(GEMMA_MODEL_ID, input)
    console.info(
      JSON.stringify({
        event: 'llm_stream_opened',
        model: GEMMA_MODEL_ID,
        language,
        inferenceStep,
        latencyMs: Date.now() - startedAt,
      }),
    )
    return stream
  } catch (error) {
    const code = isProviderQuotaError(error)
      ? 'PROVIDER_QUOTA_EXCEEDED'
      : 'PROVIDER_UNAVAILABLE'
    console.error(
      JSON.stringify({
        event: 'llm_stream_open_failed',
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
}

function toolCallsToRawUnknown(toolCalls: StreamedToolCallAccumulator[]): unknown[] {
  return toolCalls.map((tc) => ({
    id: tc.id,
    type: 'function',
    function: {
      name: tc.name,
      arguments: tc.arguments,
    },
  }))
}

function emitStatus(emit: StreamEmit, phase: ChatStreamStatusPhase): void {
  emit({ type: 'status', phase })
}

function emitTextThroughSanitizer(
  emit: StreamEmit,
  sanitizer: StreamTextSanitizer,
  delta: string,
): void {
  const safe = sanitizer.push(delta)
  if (safe) {
    emit({ type: 'text_delta', text: safe })
  }
}

function finishSanitizerToClient(
  emit: StreamEmit,
  sanitizer: StreamTextSanitizer,
): { reply: string } {
  const flushed = sanitizer.finish()
  if (flushed.emit) {
    emit({ type: 'text_delta', text: flushed.emit })
  }
  // Canonical reply is the emitted stream itself (concat(text_delta) === done.reply).
  if (!flushed.visibleReply) {
    throw new LlmServiceError('INVALID_UPSTREAM_RESPONSE', 'Empty AI completion content.')
  }
  return { reply: flushed.visibleReply }
}

async function streamFinalTextGeneration(options: {
  ai: Ai
  messages: GemmaMessages
  language: ChatLanguage
  emit: StreamEmit
  signal?: AbortSignal
  expectGroundingTrailer: boolean
  policyResult?: Parameters<typeof resolvePolicyChatSources>[0]['policyResult']
}): Promise<{ reply: string; sources?: ChatSource[] }> {
  emitStatus(options.emit, 'generating')

  const input = {
    messages: options.messages,
    tools: CHAT_TOOLS,
    tool_choice: 'none' as const,
    parallel_tool_calls: false,
    ...GEMMA_STREAM_GENERATION_CONFIG,
  }

  const upstream = await runGemmaStream(options.ai, input, options.language, 2)
  const sanitizer = new StreamTextSanitizer()

  const streamed = await streamWorkersAiTextDeltas(upstream, {
    signal: options.signal,
    onDelta: (delta) => emitTextThroughSanitizer(options.emit, sanitizer, delta),
  })

  if (streamed.toolCalls.length > 0) {
    throw new LlmServiceError(
      'INVALID_UPSTREAM_RESPONSE',
      'Unexpected tool call during final response generation.',
    )
  }

  const { reply } = finishSanitizerToClient(options.emit, sanitizer)

  if (!options.expectGroundingTrailer || !options.policyResult) {
    return { reply }
  }

  emitStatus(options.emit, 'resolving_sources')
  // Grounding status from raw model text; client-visible reply is emitted-only.
  const { groundingStatus } = parseAndStripGroundingStatus(
    stripInternalReasoning(sanitizer.getRawAccumulated() || streamed.content),
  )
  const sources = resolvePolicyChatSources({
    policyResult: options.policyResult,
    groundingStatus,
  })

  if (sources && sources.length > 0) {
    options.emit({ type: 'sources', sources })
  }

  console.info(
    JSON.stringify({
      event: 'policy_grounding_resolved',
      retrievalStatus: options.policyResult.status,
      passageCount: options.policyResult.passages.length,
      groundingStatus,
      sourcesAttached: Boolean(sources?.length),
      streaming: true,
    }),
  )

  return { reply, sources }
}

/**
 * Streaming variant of `generateChatReply`. Emits typed SSE events via `emit`.
 * Does not emit the terminal `done`/`error` itself when throwing — callers map errors.
 */
export async function generateChatReplyStream(
  ai: Ai | undefined,
  params: GenerateChatReplyStreamParams,
): Promise<GenerateReplyResult> {
  if (!ai) {
    throw new LlmServiceError('PROVIDER_UNAVAILABLE', 'AI binding is unavailable.')
  }

  const flightProvider = params.flightProvider ?? mockFlightProvider
  const { emit, signal } = params
  let inferencesUsed = 0

  emitStatus(emit, 'started')
  throwIfAborted(signal)

  await params.reserveQuota?.()
  inferencesUsed += 1
  throwIfAborted(signal)

  emitStatus(emit, 'routing')

  const firstInput = {
    messages: params.messages,
    tools: CHAT_TOOLS,
    tool_choice: 'auto' as const,
    parallel_tool_calls: false,
    ...GEMMA_STREAM_GENERATION_CONFIG,
  }

  const firstStream = await runGemmaStream(ai, firstInput, params.language, 1)
  const firstResult = await consumeWorkersAiSseStream(firstStream, { signal })

  console.info(
    JSON.stringify({
      event: 'llm_stream_routing_completed',
      model: GEMMA_MODEL_ID,
      language: params.language,
      finishReason: firstResult.finishReason,
      hasToolCalls: firstResult.toolCalls.length > 0,
      contentChunks: firstResult.contentChunks.length,
    }),
  )

  if (firstResult.toolCalls.length === 0) {
    if (firstResult.finishReason === 'tool_calls') {
      throw new LlmServiceError(
        'INVALID_UPSTREAM_RESPONSE',
        'Model indicated tool_calls finish_reason without any tool_calls entries.',
      )
    }

    // Text-only routing: sanitize chunks, then ground identity via provider or
    // attribute clarification — concat(text_delta) === done.reply.
    const sanitizer = new StreamTextSanitizer()
    for (const chunk of firstResult.contentChunks) {
      throwIfAborted(signal)
      sanitizer.push(chunk)
    }
    const flushed = sanitizer.finish()
    if (!flushed.visibleReply) {
      throw new LlmServiceError('INVALID_UPSTREAM_RESPONSE', 'Empty AI completion content.')
    }

    const lastUserMessage = [...params.messages]
      .reverse()
      .find((message) => message.role === 'user' && typeof message.content === 'string')
    const userMessage =
      typeof lastUserMessage?.content === 'string' ? lastUserMessage.content : ''

    const grounded = await groundTextOnlyFlightReply({
      language: params.language,
      userMessage,
      modelReply: flushed.visibleReply,
      historyText: historyTextFromMessages(params.messages),
      flightProvider,
    })

    if (grounded.resolvedViaProvider) {
      emitStatus(emit, 'looking_up_flight')
    }
    emitStatus(emit, 'generating')
    if (grounded.flightResults) {
      emit({ type: 'flight_results', flightResults: grounded.flightResults })
    }
    emit({ type: 'text_delta', text: grounded.reply })

    const result: GenerateReplyResult = {
      reply: grounded.reply,
      ...(grounded.flightResults ? { flightResults: grounded.flightResults } : {}),
      inferencesUsed,
      toolExecuted: grounded.resolvedViaProvider,
      ...(grounded.resolvedViaProvider ? { toolName: 'getFlightDetails' as const } : {}),
    }
    emit({
      type: 'done',
      reply: result.reply,
      ...(result.flightResults ? { flightResults: result.flightResults } : {}),
      inferencesUsed: result.inferencesUsed,
    })
    return result
  }

  let validatedToolCall
  try {
    validatedToolCall = validateSingleChatToolCall(toolCallsToRawUnknown(firstResult.toolCalls))
  } catch (error) {
    if (error instanceof ToolValidationError) {
      console.error(
        JSON.stringify({
          event: 'llm_tool_call_rejected',
          model: GEMMA_MODEL_ID,
          language: params.language,
          reason: error.reason,
          streaming: true,
        }),
      )
      throw new LlmServiceError('INVALID_UPSTREAM_RESPONSE', 'Invalid model tool call.')
    }
    throw error
  }

  if (validatedToolCall.kind === 'flight') {
    emitStatus(emit, 'searching_flights')
  } else if (validatedToolCall.kind === 'flight_details') {
    emitStatus(emit, 'looking_up_flight')
  } else {
    emitStatus(emit, 'retrieving_policies')
  }

  let executed
  try {
    executed = await executeChatToolCall(validatedToolCall, {
      flightProvider,
      policyToolExecutor: params.policyToolExecutor,
    })
  } catch (error) {
    if (error instanceof UsageQuotaError) throw error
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

  if (executed.kind === 'policy') {
    inferencesUsed += 1
    console.info(
      JSON.stringify({
        event: 'tool_lookup_airline_policies_executed',
        status: executed.policyResult.status,
        passageCount: executed.policyResult.passages.length,
        rerankEnabled: executed.policyResult.rerankEnabled,
        streaming: true,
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
        streaming: true,
      }),
    )

    emitStatus(emit, 'generating')
    const detailsReply = formatDeterministicFlightDetails(
      executed.detailsResult,
      params.language,
    )
    const detailsFlights = executed.detailsResult.ok
      ? toChatFlightResults(executed.detailsResult.asSearchResult)
      : undefined
    if (detailsFlights) {
      emit({ type: 'flight_results', flightResults: detailsFlights })
    }
    emit({ type: 'text_delta', text: detailsReply })
    const detailsResult: GenerateReplyResult = {
      reply: detailsReply,
      ...(detailsFlights ? { flightResults: detailsFlights } : {}),
      inferencesUsed,
      toolExecuted: true,
      toolName: 'getFlightDetails',
    }
    emit({
      type: 'done',
      reply: detailsResult.reply,
      ...(detailsResult.flightResults ? { flightResults: detailsResult.flightResults } : {}),
      inferencesUsed: detailsResult.inferencesUsed,
    })
    return detailsResult
  } else {
    console.info(
      JSON.stringify({
        event: 'tool_search_flights_executed',
        ok: executed.flightResult.ok,
        status: executed.flightResult.ok
          ? executed.flightResult.status
          : executed.flightResult.errorCode,
        flightCount: executed.flightResult.flights.length,
        streaming: true,
      }),
    )

    // Phase 6.4 / 6.5.2 — deterministic EN/HI summary (1 inference; no second Gemma).
    // Emit the same validated flightResults on flight_results and done for both
    // success and failure payloads. Clients must not render cards when ok:false.
    emitStatus(emit, 'generating')
    const flightResults = toChatFlightResults(executed.flightResult)
    emit({ type: 'flight_results', flightResults })
    const searchReply = formatDeterministicFlightSummary(executed.flightResult, params.language)
    emit({ type: 'text_delta', text: searchReply })
    const searchResult: GenerateReplyResult = {
      reply: searchReply,
      flightResults,
      inferencesUsed,
      toolExecuted: true,
      toolName: 'searchFlights',
    }
    emit({
      type: 'done',
      reply: searchResult.reply,
      flightResults: searchResult.flightResults,
      inferencesUsed: searchResult.inferencesUsed,
    })
    return searchResult
  }

  // Policy path only: final Gemma inference with quota reservation.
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
          streaming: true,
        }),
      )
      emitStatus(emit, 'generating')
      const fallbackReply = formatDeterministicPolicySummary(
        executed.policyResult,
        params.language,
      )

      emit({ type: 'text_delta', text: fallbackReply })
      const result: GenerateReplyResult = {
        reply: fallbackReply,
        inferencesUsed,
        toolExecuted: true,
        toolName: 'lookupAirlinePolicies',
        usedQuotaFallback: true,
      }
      emit({
        type: 'done',
        reply: result.reply,
        inferencesUsed: result.inferencesUsed,
      })
      return result
    }
    throw error
  }

  const sanitizedAssistantContent =
    firstResult.content.trim().length > 0
      ? stripInternalReasoning(firstResult.content) || null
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

  const followUpMessages: GemmaMessages = [
    ...params.messages,
    assistantToolCallMessage,
    toolResultMessage,
  ]

  const { reply, sources } = await streamFinalTextGeneration({
    ai,
    messages: followUpMessages,
    language: params.language,
    emit,
    signal,
    expectGroundingTrailer: true,
    policyResult: executed.policyResult,
  })

  const result: GenerateReplyResult = {
    reply,
    sources,
    inferencesUsed,
    toolExecuted: true,
    toolName: 'lookupAirlinePolicies',
  }
  emit({
    type: 'done',
    reply: result.reply,
    sources: result.sources,
    inferencesUsed: result.inferencesUsed,
  })
  return result
}

export { mapStreamError }
