import type { ChatStreamStatusPhase } from '../../shared/chatStreamSchema'
import { MAX_USER_MESSAGE_LENGTH } from '../../shared/chatSchema'
import type {
  ChatFlightResults,
  ChatRequest,
  ChatResponse,
  ChatServiceMode,
  ChatSource,
} from '../types/chat'
import { createApiChatService } from './apiChatService'
import { createMockChatService } from './mockChatService'

export const MAX_MESSAGE_LENGTH = MAX_USER_MESSAGE_LENGTH

/** Optional progressive callbacks for streaming transports (Phase 5.2 / 6.3). */
export interface ChatStreamHandlers {
  onStatus?: (phase: ChatStreamStatusPhase) => void
  onTextDelta?: (text: string) => void
  onSources?: (sources: ChatSource[]) => void
  onFlightResults?: (flightResults: ChatFlightResults) => void
}

/**
 * Contract between the UI and the active chat backend.
 * Supports both safe local mock mode and real POST /api/chat/stream inference
 * without silently falling back between them.
 */
export interface ChatService {
  sendMessage(
    request: ChatRequest,
    signal?: AbortSignal,
    handlers?: ChatStreamHandlers,
  ): Promise<ChatResponse>
}

export interface ChatServiceEnv {
  readonly VITE_CHAT_SERVICE_MODE?: string
  readonly PROD?: boolean
}

export function resolveChatServiceMode(env: ChatServiceEnv = import.meta.env): ChatServiceMode {
  const configuredMode = env.VITE_CHAT_SERVICE_MODE?.trim().toLowerCase()
  if (configuredMode === 'api') {
    return 'api'
  }
  if (configuredMode === 'mock') {
    return 'mock'
  }
  return env.PROD ? 'api' : 'mock'
}

export function createChatService(mode: ChatServiceMode): ChatService {
  return mode === 'api' ? createApiChatService() : createMockChatService()
}

export const chatServiceMode: ChatServiceMode = resolveChatServiceMode()
export const chatService: ChatService = createChatService(chatServiceMode)
