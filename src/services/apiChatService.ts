import {
  chatRequestSchema,
  languageSchema,
  MAX_COMBINED_INPUT_LENGTH,
  MAX_HISTORY_MESSAGE_LENGTH,
  MAX_HISTORY_MESSAGES,
  MAX_USER_MESSAGE_LENGTH,
  type ChatFlightResults,
  type ChatHistoryMessage,
  type ChatRequest as ApiChatRequest,
  type ChatResponse as ApiChatResponse,
  type ChatSource,
} from '../../shared/chatSchema'
import {
  chatStreamEventSchema,
  type ChatStreamErrorCode,
  type ChatStreamStatusPhase,
} from '../../shared/chatStreamSchema'
import type { ChatErrorCode, ChatRequest } from '../types/chat'
import type { ChatService, ChatStreamHandlers } from './chatService'
import { parseSseJsonStream } from './sseParser'

/** Legacy non-streaming endpoint (kept for reference / optional callers). */
export const CHAT_API_ENDPOINT = '/api/chat'
/** Phase 5.2 — primary chat transport for the React UI. */
export const CHAT_STREAM_API_ENDPOINT = '/api/chat/stream'
export const DEFAULT_CHAT_TIMEOUT_MS = 45_000
/** Streaming turns include tool routing + TTFT; allow a longer wall clock. */
export const DEFAULT_CHAT_STREAM_TIMEOUT_MS = 90_000

export class ChatClientError extends Error {
  readonly code: ChatErrorCode
  readonly status?: number

  constructor(code: ChatErrorCode, message: string, status?: number) {
    super(message)
    this.name = 'ChatClientError'
    this.code = code
    this.status = status
  }
}

export function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === 'AbortError') ||
    (error instanceof Error && error.name === 'AbortError')
  )
}

export function toChatErrorCode(error: unknown): ChatErrorCode {
  if (error instanceof ChatClientError) {
    return error.code
  }
  return 'UNEXPECTED_ERROR'
}

function createAbortError(): DOMException {
  return new DOMException('Request aborted', 'AbortError')
}

function mapStatusToErrorCode(status: number): ChatErrorCode {
  if (status === 400 || status === 413 || status === 415) {
    return 'INVALID_INPUT'
  }
  if (status === 429) {
    return 'QUOTA_EXCEEDED'
  }
  if (status === 502) {
    return 'INVALID_RESPONSE'
  }
  if (status === 503) {
    return 'SERVICE_UNAVAILABLE'
  }
  if (status === 504) {
    return 'TIMEOUT'
  }
  return 'UNEXPECTED_ERROR'
}

export function mapStreamErrorCode(code: ChatStreamErrorCode): ChatErrorCode {
  switch (code) {
    case 'VALIDATION_ERROR':
      return 'INVALID_INPUT'
    case 'DAILY_LIMIT_EXCEEDED':
    case 'PROVIDER_QUOTA_EXCEEDED':
      return 'QUOTA_EXCEEDED'
    case 'INFERENCE_DISABLED':
    case 'QUOTA_SERVICE_UNAVAILABLE':
    case 'PROVIDER_UNAVAILABLE':
      return 'SERVICE_UNAVAILABLE'
    case 'INVALID_UPSTREAM_RESPONSE':
      return 'INVALID_RESPONSE'
    case 'CANCELLED':
    case 'INTERNAL_ERROR':
    default:
      return 'UNEXPECTED_ERROR'
  }
}

/**
 * Converts UI conversation turns into a validated POST /api/chat payload.
 * - Validates the current user message without silently truncating it.
 * - Excludes empty/non-turn items and strips UI-only fields.
 * - Clamps historical turns to 1000 chars, up to 6 turns, within the 8000-char combined limit.
 */
export function buildChatApiPayload(request: ChatRequest): ApiChatRequest {
  const parsedLanguage = languageSchema.safeParse(request.language)
  if (!parsedLanguage.success) {
    throw new ChatClientError('INVALID_INPUT', 'Unsupported language selection.')
  }

  if (!Array.isArray(request.messages) || request.messages.length === 0) {
    throw new ChatClientError('INVALID_INPUT', 'At least one user message is required.')
  }

  const currentEntry = request.messages.at(-1)
  if (!currentEntry || currentEntry.role !== 'user' || typeof currentEntry.content !== 'string') {
    throw new ChatClientError('INVALID_INPUT', 'The latest conversation entry must be a user message.')
  }

  if (currentEntry.content.length > MAX_USER_MESSAGE_LENGTH) {
    throw new ChatClientError(
      'INVALID_INPUT',
      `Message must be at most ${MAX_USER_MESSAGE_LENGTH} characters.`,
    )
  }

  const message = currentEntry.content.trim()
  if (!message) {
    throw new ChatClientError('INVALID_INPUT', 'Message must not be empty.')
  }

  const validHistory: ChatHistoryMessage[] = []
  for (const entry of request.messages.slice(0, -1)) {
    if (!entry || (entry.role !== 'user' && entry.role !== 'assistant')) {
      continue
    }
    if (typeof entry.content !== 'string') {
      continue
    }

    const trimmed = entry.content.trim()
    if (!trimmed) {
      continue
    }

    const boundedContent =
      trimmed.length > MAX_HISTORY_MESSAGE_LENGTH
        ? trimmed.slice(0, MAX_HISTORY_MESSAGE_LENGTH).trim()
        : trimmed

    if (!boundedContent) {
      continue
    }

    validHistory.push({
      role: entry.role,
      content: boundedContent,
    })
  }

  const recentHistory = validHistory.slice(-MAX_HISTORY_MESSAGES)

  const remainingBudget = MAX_COMBINED_INPUT_LENGTH - message.length
  const selectedReversed: ChatHistoryMessage[] = []
  let usedHistoryChars = 0

  for (let index = recentHistory.length - 1; index >= 0; index -= 1) {
    const item = recentHistory[index]
    if (!item) continue
    if (usedHistoryChars + item.content.length > remainingBudget) {
      break
    }
    selectedReversed.push(item)
    usedHistoryChars += item.content.length
  }

  const history = selectedReversed.reverse()

  const validatedPayload = chatRequestSchema.safeParse({
    message,
    language: parsedLanguage.data,
    history,
  })

  if (!validatedPayload.success) {
    throw new ChatClientError('INVALID_INPUT', 'Invalid chat request payload.')
  }

  return validatedPayload.data
}

function isEventStreamContentType(value: string | null): boolean {
  return typeof value === 'string' && /^text\/event-stream\b/i.test(value)
}

/**
 * Consume a typed chat SSE body. Unknown event `type` values are ignored
 * (forward compatibility). Known malformed payloads raise INVALID_RESPONSE.
 */
export async function consumeChatSseStream(
  body: ReadableStream<Uint8Array>,
  handlers: ChatStreamHandlers = {},
  signal?: AbortSignal,
): Promise<ApiChatResponse> {
  let accumulated = ''
  let sources: ChatSource[] | undefined
  let flightResults: ChatFlightResults | undefined
  let doneReply: string | null = null
  let doneSources: ChatSource[] | undefined
  let doneFlightResults: ChatFlightResults | undefined
  let sawDone = false

  try {
    for await (const raw of parseSseJsonStream(body, { signal })) {
      if (signal?.aborted) {
        throw createAbortError()
      }

      const parsed = chatStreamEventSchema.safeParse(raw)
      if (!parsed.success) {
        if (
          raw !== null &&
          typeof raw === 'object' &&
          'type' in raw &&
          typeof (raw as { type: unknown }).type === 'string'
        ) {
          // Forward-compatible: ignore unknown event types.
          continue
        }
        throw new ChatClientError('INVALID_RESPONSE', 'Malformed SSE event from chat stream.')
      }

      const event = parsed.data
      switch (event.type) {
        case 'status':
          handlers.onStatus?.(event.phase as ChatStreamStatusPhase)
          break
        case 'text_delta':
          accumulated += event.text
          handlers.onTextDelta?.(event.text)
          break
        case 'sources':
          sources = event.sources
          handlers.onSources?.(event.sources)
          break
        case 'flight_results':
          flightResults = event.flightResults
          handlers.onFlightResults?.(event.flightResults)
          break
        case 'done':
          sawDone = true
          doneReply = event.reply
          doneSources = event.sources
          doneFlightResults = event.flightResults
          break
        case 'error': {
          if (event.code === 'CANCELLED') {
            throw createAbortError()
          }
          const code = mapStreamErrorCode(event.code)
          throw new ChatClientError(code, event.message)
        }
      }
    }
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new ChatClientError('INVALID_RESPONSE', 'Malformed SSE JSON from chat stream.')
    }
    throw error
  }

  if (!sawDone || doneReply === null) {
    throw new ChatClientError('INVALID_RESPONSE', 'Chat stream ended without a done event.')
  }

  if (accumulated !== doneReply) {
    throw new ChatClientError(
      'INVALID_RESPONSE',
      'Stream text integrity check failed (deltas do not match done.reply).',
    )
  }

  const finalSources = doneSources ?? sources
  const finalFlights = doneFlightResults ?? flightResults
  return {
    reply: doneReply,
    ...(finalSources && finalSources.length > 0 ? { sources: finalSources } : {}),
    ...(finalFlights ? { flightResults: finalFlights } : {}),
  }
}

export interface ApiChatServiceOptions {
  fetchImpl?: typeof fetch
  timeoutMs?: number
  endpoint?: string
}

export function createApiChatService({
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_CHAT_STREAM_TIMEOUT_MS,
  endpoint = CHAT_STREAM_API_ENDPOINT,
}: ApiChatServiceOptions = {}): ChatService {
  return {
    async sendMessage(
      request: ChatRequest,
      signal?: AbortSignal,
      handlers: ChatStreamHandlers = {},
    ): Promise<ApiChatResponse> {
      if (signal?.aborted) {
        throw createAbortError()
      }

      const payload = buildChatApiPayload(request)

      const requestController = new AbortController()
      let didTimeout = false

      const handleCallerAbort = () => {
        requestController.abort()
      }
      signal?.addEventListener('abort', handleCallerAbort, { once: true })

      const timeoutId = setTimeout(() => {
        didTimeout = true
        requestController.abort()
      }, timeoutMs)

      try {
        let response: Response
        try {
          response = await fetchImpl(endpoint, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Accept: 'text/event-stream',
            },
            body: JSON.stringify(payload),
            signal: requestController.signal,
          })
        } catch (error) {
          if (signal?.aborted) {
            throw createAbortError()
          }
          if (didTimeout) {
            throw new ChatClientError('TIMEOUT', 'Chat request timed out.')
          }
          if (isAbortError(error)) {
            throw error
          }
          throw new ChatClientError('NETWORK_ERROR', 'Network failure while contacting chat API.')
        }

        // Pre-flight failures remain JSON (same contract as Phase 5.1).
        if (!response.ok) {
          const errorCode = mapStatusToErrorCode(response.status)
          throw new ChatClientError(
            errorCode,
            `Chat API request failed with HTTP ${response.status}.`,
            response.status,
          )
        }

        if (!isEventStreamContentType(response.headers.get('Content-Type'))) {
          throw new ChatClientError(
            'INVALID_RESPONSE',
            'Expected text/event-stream from chat stream API.',
          )
        }

        if (!response.body) {
          throw new ChatClientError('INVALID_RESPONSE', 'Chat stream response had no body.')
        }

        try {
          return await consumeChatSseStream(response.body, handlers, requestController.signal)
        } catch (error) {
          if (signal?.aborted) {
            throw createAbortError()
          }
          if (didTimeout) {
            throw new ChatClientError('TIMEOUT', 'Chat request timed out while reading stream.')
          }
          if (isAbortError(error) || error instanceof ChatClientError) {
            throw error
          }
          throw new ChatClientError('INVALID_RESPONSE', 'Failed while reading chat stream.')
        }
      } finally {
        clearTimeout(timeoutId)
        signal?.removeEventListener('abort', handleCallerAbort)
      }
    },
  }
}
