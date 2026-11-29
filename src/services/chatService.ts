import { MAX_USER_MESSAGE_LENGTH } from '../../shared/chatSchema'
import type { ChatRequest, ChatResponse, ChatServiceMode } from '../types/chat'
import { createApiChatService } from './apiChatService'
import { createMockChatService } from './mockChatService'

export const MAX_MESSAGE_LENGTH = MAX_USER_MESSAGE_LENGTH

/**
 * Contract between the UI and the active chat backend.
 * Supports both safe local mock mode and real POST /api/chat inference
 * without silently falling back between them.
 */
export interface ChatService {
  sendMessage(request: ChatRequest, signal?: AbortSignal): Promise<ChatResponse>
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
