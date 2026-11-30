import type { ChatStreamStatusPhase } from '../../shared/chatStreamSchema'
import type {
  ChatErrorCode,
  ChatFlightResults,
  ChatMessage,
  ChatSource,
  Language,
} from '../types/chat'
import { isAbortError, toChatErrorCode } from './apiChatService'
import { chatService, MAX_MESSAGE_LENGTH, type ChatService } from './chatService'

export interface ChatSessionState {
  readonly messages: ChatMessage[]
  readonly isLoading: boolean
  readonly errorCode: ChatErrorCode | null
  /** Latest SSE status phase while waiting for the first text delta; null once text starts. */
  readonly streamPhase: ChatStreamStatusPhase | null
}

export interface ChatSessionController {
  getSnapshot(): ChatSessionState
  subscribe(listener: () => void): () => void
  sendMessage(text: string, language: Language): boolean
  retry(language: Language): boolean
  /** Abort the in-flight stream; keeps the user turn so retry remains available. */
  cancel(): void
  clearError(): void
  clearConversation(): void
  dispose(): void
}

function createMessage(
  role: ChatMessage['role'],
  content: string,
  extras?: {
    sources?: ChatMessage['sources']
    flightResults?: ChatMessage['flightResults']
  },
): ChatMessage {
  return {
    id: crypto.randomUUID(),
    role,
    content,
    createdAt: Date.now(),
    ...(extras?.sources && extras.sources.length > 0 ? { sources: extras.sources } : {}),
    ...(extras?.flightResults ? { flightResults: extras.flightResults } : {}),
  }
}

function withSources(message: ChatMessage, sources: ChatSource[]): ChatMessage {
  return sources.length > 0 ? { ...message, sources } : { ...message, sources: undefined }
}

function withFlightResults(
  message: ChatMessage,
  flightResults: ChatFlightResults | undefined,
): ChatMessage {
  return flightResults ? { ...message, flightResults } : { ...message, flightResults: undefined }
}

/**
 * Stateful conversation coordinator backing useChat().
 * Enforces synchronous duplicate-submission prevention, non-truncating input
 * validation, AbortController cancellation, progressive stream updates, and
 * session-version guards so cleared conversations can never receive stale responses.
 */
export function createChatController(service: ChatService = chatService): ChatSessionController {
  let state: ChatSessionState = {
    messages: [],
    isLoading: false,
    errorCode: null,
    streamPhase: null,
  }

  let activeController: AbortController | null = null
  let sessionVersion = 0
  const listeners = new Set<() => void>()

  function setState(next: ChatSessionState) {
    state = next
    for (const listener of listeners) {
      listener()
    }
  }

  function isStale(
    controller: AbortController,
    requestVersion: number,
  ): boolean {
    return (
      controller.signal.aborted ||
      activeController !== controller ||
      sessionVersion !== requestVersion
    )
  }

  async function requestReply(history: ChatMessage[], language: Language): Promise<void> {
    const controller = new AbortController()
    const requestVersion = sessionVersion
    activeController = controller

    let assistantId: string | null = null
    let receivedDelta = false

    setState({
      messages: history,
      isLoading: true,
      errorCode: null,
      streamPhase: 'started',
    })

    try {
      const { reply, sources, flightResults } = await service.sendMessage(
        {
          messages: history.map(({ role, content }) => ({ role, content })),
          language,
        },
        controller.signal,
        {
          onStatus(phase) {
            if (isStale(controller, requestVersion) || receivedDelta) return
            setState({
              ...state,
              streamPhase: phase,
            })
          },
          onTextDelta(text) {
            if (isStale(controller, requestVersion)) return
            receivedDelta = true

            if (assistantId === null) {
              const assistant = createMessage('assistant', text)
              assistantId = assistant.id
              setState({
                messages: [...history, assistant],
                isLoading: true,
                errorCode: null,
                streamPhase: null,
              })
              return
            }

            setState({
              messages: state.messages.map((message) =>
                message.id === assistantId
                  ? { ...message, content: message.content + text }
                  : message,
              ),
              isLoading: true,
              errorCode: null,
              streamPhase: null,
            })
          },
          onSources(nextSources) {
            if (isStale(controller, requestVersion) || assistantId === null) return
            setState({
              ...state,
              messages: state.messages.map((message) =>
                message.id === assistantId ? withSources(message, nextSources) : message,
              ),
            })
          },
          onFlightResults(nextFlights) {
            if (isStale(controller, requestVersion)) return
            // Only materialize an assistant bubble when structured content is
            // visually renderable (ok:true). Failure payloads stay pending until
            // text arrives so we never show an empty white bubble.
            const isRenderable = nextFlights.ok === true
            if (assistantId === null) {
              if (!isRenderable) {
                return
              }
              const assistant = createMessage('assistant', '', { flightResults: nextFlights })
              assistantId = assistant.id
              setState({
                messages: [...history, assistant],
                isLoading: true,
                errorCode: null,
                streamPhase: 'searching_flights',
              })
              return
            }
            setState({
              ...state,
              messages: state.messages.map((message) =>
                message.id === assistantId ? withFlightResults(message, nextFlights) : message,
              ),
            })
          },
        },
      )

      if (isStale(controller, requestVersion)) {
        return
      }

      activeController = null

      if (!receivedDelta) {
        // Mock / non-streaming transports: append the full reply at once.
        setState({
          messages: [
            ...state.messages,
            createMessage('assistant', reply, { sources, flightResults }),
          ],
          isLoading: false,
          errorCode: null,
          streamPhase: null,
        })
        return
      }

      // Finalize progressive message with canonical done.reply + sources + flights.
      setState({
        messages: state.messages.map((message) => {
          if (message.id !== assistantId) return message
          return withFlightResults(
            withSources({ ...message, content: reply }, sources ?? []),
            flightResults,
          )
        }),
        isLoading: false,
        errorCode: null,
        streamPhase: null,
      })
    } catch (error) {
      if (isStale(controller, requestVersion) || isAbortError(error)) {
        if (activeController === controller) {
          activeController = null
          // Drop incomplete assistant text; keep the user turn for retry.
          setState({
            messages: history,
            isLoading: false,
            errorCode: null,
            streamPhase: null,
          })
        }
        return
      }

      activeController = null
      setState({
        messages: history,
        isLoading: false,
        errorCode: toChatErrorCode(error),
        streamPhase: null,
      })
    }
  }

  return {
    getSnapshot() {
      return state
    },

    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },

    sendMessage(text: string, language: Language): boolean {
      if (state.isLoading || activeController !== null) {
        return false
      }

      if (text.length > MAX_MESSAGE_LENGTH) {
        setState({
          ...state,
          errorCode: 'INVALID_INPUT',
        })
        return false
      }

      const content = text.trim()
      if (!content) {
        setState({
          ...state,
          errorCode: 'INVALID_INPUT',
        })
        return false
      }

      const nextMessages = [...state.messages, createMessage('user', content)]
      void requestReply(nextMessages, language)
      return true
    },

    retry(language: Language): boolean {
      if (state.isLoading || activeController !== null || state.messages.at(-1)?.role !== 'user') {
        return false
      }

      void requestReply(state.messages, language)
      return true
    },

    cancel() {
      const pending = activeController
      if (!pending) return
      pending.abort()
    },

    clearError() {
      if (state.errorCode === null) return
      setState({
        ...state,
        errorCode: null,
      })
    },

    clearConversation() {
      sessionVersion += 1
      const pending = activeController
      activeController = null
      pending?.abort()

      setState({
        messages: [],
        isLoading: false,
        errorCode: null,
        streamPhase: null,
      })
    },

    dispose() {
      sessionVersion += 1
      const pending = activeController
      activeController = null
      pending?.abort()
    },
  }
}
