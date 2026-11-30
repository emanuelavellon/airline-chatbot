import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { createChatController } from '../services/chatController'
import { chatService, type ChatService } from '../services/chatService'
import type { Language } from '../types/chat'

export function useChat(language: Language, service: ChatService = chatService) {
  const [controller] = useState(() => createChatController(service))
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot)

  useEffect(() => () => controller.dispose(), [controller])

  const sendMessage = useCallback(
    (text: string): boolean => controller.sendMessage(text, language),
    [controller, language],
  )

  const retry = useCallback((): boolean => controller.retry(language), [controller, language])

  const cancel = useCallback(() => controller.cancel(), [controller])

  const clearError = useCallback(() => controller.clearError(), [controller])

  const clearConversation = useCallback(() => controller.clearConversation(), [controller])

  const hasError = state.errorCode !== null
  const canRetry =
    hasError && state.errorCode !== 'INVALID_INPUT' && state.messages.at(-1)?.role === 'user'

  const lastMessage = state.messages.at(-1)
  const assistantHasVisibleContent =
    lastMessage?.role === 'assistant' &&
    (lastMessage.content.trim().length > 0 ||
      lastMessage.flightResults?.ok === true ||
      (lastMessage.sources?.length ?? 0) > 0)
  // Keep localized processing indicators until visible text or structured content appears.
  const isStreamingAssistant = state.isLoading && assistantHasVisibleContent

  return {
    messages: state.messages,
    isLoading: state.isLoading,
    streamPhase: state.streamPhase,
    isStreamingAssistant,
    hasError,
    errorCode: state.errorCode,
    canRetry,
    sendMessage,
    retry,
    cancel,
    clearError,
    clearConversation,
  }
}
