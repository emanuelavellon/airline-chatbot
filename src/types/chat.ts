export type Language = 'en' | 'hi'

export type MessageRole = 'user' | 'assistant'

export type ChatServiceMode = 'mock' | 'api'

export type ChatErrorCode =
  | 'INVALID_INPUT'
  | 'QUOTA_EXCEEDED'
  | 'SERVICE_UNAVAILABLE'
  | 'INVALID_RESPONSE'
  | 'NETWORK_ERROR'
  | 'TIMEOUT'
  | 'UNEXPECTED_ERROR'

export interface ChatMessage {
  id: string
  role: MessageRole
  content: string
  createdAt: number
}

/** Conversation context passed from the UI to the active ChatService implementation. */
export interface ChatRequest {
  messages: Array<Pick<ChatMessage, 'role' | 'content'>>
  language: Language
}

/** Normalized assistant reply returned by a ChatService implementation. */
export interface ChatResponse {
  reply: string
}
