import type { ChatErrorCode, ChatMessage, Language } from '../types/chat'
import { isAbortError, toChatErrorCode } from './apiChatService'
import { chatService, MAX_MESSAGE_LENGTH, type ChatService } from './chatService'

export interface ChatSessionState {
  readonly messages: ChatMessage[]
  readonly isLoading: boolean
  readonly errorCode: ChatErrorCode | null
}

export interface ChatSessionController {
  getSnapshot(): ChatSessionState
  subscribe(listener: () => void): () => void
  sendMessage(text: string, language: Language): boolean
  retry(language: Language): boolean
  clearError(): void
  clearConversation(): void
  dispose(): void
}

function createMessage(role: ChatMessage['role'], content: string): ChatMessage {
  return {
    id: crypto.randomUUID(),
    role,
    content,
    createdAt: Date.now(),
  }
}

/**
 * Stateful conversation coordinator backing useChat().
 * Enforces synchronous duplicate-submission prevention, non-truncating input
 * validation, AbortController cancellation, and session-version guards so
 * cleared conversations can never receive stale responses.
 */
export function createChatController(service: ChatService = chatService): ChatSessionController {
  let state: ChatSessionState = {
    messages: [],
    isLoading: false,
    errorCode: null,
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

  async function requestReply(history: ChatMessage[], language: Language): Promise<void> {
    const controller = new AbortController()
    const requestVersion = sessionVersion
    activeController = controller

    setState({
      messages: history,
      isLoading: true,
      errorCode: null,
    })

    try {
      const { reply } = await service.sendMessage(
        {
          messages: history.map(({ role, content }) => ({ role, content })),
          language,
        },
        controller.signal,
      )

      if (
        controller.signal.aborted ||
        activeController !== controller ||
        sessionVersion !== requestVersion
      ) {
        return
      }

      activeController = null
      setState({
        messages: [...state.messages, createMessage('assistant', reply)],
        isLoading: false,
        errorCode: null,
      })
    } catch (error) {
      if (
        controller.signal.aborted ||
        isAbortError(error) ||
        activeController !== controller ||
        sessionVersion !== requestVersion
      ) {
        if (activeController === controller) {
          activeController = null
          setState({
            ...state,
            isLoading: false,
          })
        }
        return
      }

      activeController = null
      setState({
        ...state,
        isLoading: false,
        errorCode: toChatErrorCode(error),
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
