import type {
  ChatFlightResults as SharedChatFlightResults,
  ChatSource as SharedChatSource,
  ChatSimulatedFlight as SharedChatSimulatedFlight,
} from '../../shared/chatSchema'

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

/** Knowledge-base reference attached to an assistant message (server-derived). */
export type ChatSource = SharedChatSource

/** Structured simulated flight inventory from validated searchFlights (server-authored). */
export type ChatFlightResults = SharedChatFlightResults
export type ChatSimulatedFlight = SharedChatSimulatedFlight

export interface ChatMessage {
  id: string
  role: MessageRole
  content: string
  createdAt: number
  /** Optional structured sources; present only for grounded policy answers. */
  sources?: ChatSource[]
  /**
   * Optional structured flights from searchFlights.
   * UI-only attachment — never sent back as authoritative tool input.
   */
  flightResults?: ChatFlightResults
}

/** Conversation context passed from the UI to the active ChatService implementation. */
export interface ChatRequest {
  messages: Array<Pick<ChatMessage, 'role' | 'content'>>
  language: Language
}

/** Normalized assistant reply returned by a ChatService implementation. */
export interface ChatResponse {
  reply: string
  sources?: ChatSource[]
  flightResults?: ChatFlightResults
}
