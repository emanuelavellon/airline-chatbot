import {
  chatRequestSchema,
  chatResponseSchema,
  languageSchema,
  MAX_COMBINED_INPUT_LENGTH,
  MAX_HISTORY_MESSAGE_LENGTH,
  MAX_HISTORY_MESSAGES,
  MAX_USER_MESSAGE_LENGTH,
  type ChatHistoryMessage,
  type ChatRequest as ApiChatRequest,
  type ChatResponse as ApiChatResponse,
} from '../../shared/chatSchema'
import type { ChatErrorCode, ChatRequest } from '../types/chat'
import type { ChatService } from './chatService'

export const CHAT_API_ENDPOINT = '/api/chat'
export const DEFAULT_CHAT_TIMEOUT_MS = 30_000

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

export interface ApiChatServiceOptions {
  fetchImpl?: typeof fetch
  timeoutMs?: number
  endpoint?: string
}

export function createApiChatService({
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_CHAT_TIMEOUT_MS,
  endpoint = CHAT_API_ENDPOINT,
}: ApiChatServiceOptions = {}): ChatService {
  return {
    async sendMessage(request: ChatRequest, signal?: AbortSignal): Promise<ApiChatResponse> {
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
              Accept: 'application/json',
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

        if (!response.ok) {
          const errorCode = mapStatusToErrorCode(response.status)
          throw new ChatClientError(
            errorCode,
            `Chat API request failed with HTTP ${response.status}.`,
            response.status,
          )
        }

        let rawResponse: unknown
        try {
          rawResponse = await response.json()
        } catch (error) {
          if (signal?.aborted) {
            throw createAbortError()
          }
          if (didTimeout) {
            throw new ChatClientError('TIMEOUT', 'Chat request timed out while reading response.')
          }
          if (isAbortError(error)) {
            throw error
          }
          throw new ChatClientError('INVALID_RESPONSE', 'Malformed JSON response from chat API.')
        }

        const parsedResponse = chatResponseSchema.safeParse(rawResponse)
        if (!parsedResponse.success) {
          throw new ChatClientError('INVALID_RESPONSE', 'Invalid response payload from chat API.')
        }

        return parsedResponse.data
      } finally {
        clearTimeout(timeoutId)
        signal?.removeEventListener('abort', handleCallerAbort)
      }
    },
  }
}
