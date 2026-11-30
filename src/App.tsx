import { useEffect, useRef, useState } from 'react'
import { ChatHeader } from './components/ChatHeader'
import { ChatInput } from './components/ChatInput'
import { MessageList } from './components/MessageList'
import { Sidebar } from './components/Sidebar'
import { WelcomeScreen } from './components/WelcomeScreen'
import { useChat } from './hooks/useChat'
import { useMediaQuery } from './hooks/useMediaQuery'
import { getTranslations } from './i18n/translations'
import { chatServiceMode } from './services/chatService'
import type { Language } from './types/chat'

/** Waits a frame so the main content is no longer inert when the drawer closes. */
function focusAfterRender(element: HTMLElement | null) {
  requestAnimationFrame(() => element?.focus())
}

export default function App() {
  const [language, setLanguage] = useState<Language>('en')
  const [isSidebarOpen, setIsSidebarOpen] = useState(false)
  const isDesktop = useMediaQuery('(min-width: 1024px)')
  const {
    messages,
    isLoading,
    streamPhase,
    isStreamingAssistant,
    hasError,
    errorCode,
    canRetry,
    sendMessage,
    retry,
    cancel,
    clearError,
    clearConversation,
  } = useChat(language)

  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const menuButtonRef = useRef<HTMLButtonElement>(null)
  const closeButtonRef = useRef<HTMLButtonElement>(null)

  const t = getTranslations(language, chatServiceMode)
  const isDrawerOpen = !isDesktop && isSidebarOpen

  useEffect(() => {
    document.documentElement.lang = language
  }, [language])

  useEffect(() => {
    if (!isDrawerOpen) return
    closeButtonRef.current?.focus()

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      setIsSidebarOpen(false)
      focusAfterRender(menuButtonRef.current)
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [isDrawerOpen])

  function closeSidebar() {
    setIsSidebarOpen(false)
    focusAfterRender(menuButtonRef.current)
  }

  function focusInput() {
    focusAfterRender(textareaRef.current)
  }

  function handleNewChat() {
    clearConversation()
    setIsSidebarOpen(false)
    focusInput()
  }

  function handleSuggestion(text: string) {
    if (isLoading) return
    sendMessage(text)
    setIsSidebarOpen(false)
    focusInput()
  }

  const inputError =
    messages.length === 0 && errorCode !== null ? t.errors[errorCode] : null

  const hasConversation = messages.length > 0 || isLoading

  return (
    <div className="flex h-dvh overflow-hidden bg-ivory-100">
      <a
        href="#chat-input"
        className="sr-only z-50 rounded-full bg-burgundy-900 px-4 py-2 text-ivory-50 focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        {t.skipToInput}
      </a>

      <Sidebar
        isOpen={isDesktop || isSidebarOpen}
        isDesktop={isDesktop}
        isLoading={isLoading}
        showSuggestions={hasConversation}
        language={language}
        onClose={closeSidebar}
        onNewChat={handleNewChat}
        onSuggestionClick={handleSuggestion}
        closeButtonRef={closeButtonRef}
        t={t}
      />

      <div className="flex min-w-0 flex-1 flex-col bg-ivory-50" inert={isDrawerOpen}>
        <ChatHeader
          language={language}
          onLanguageChange={setLanguage}
          onClearConversation={handleNewChat}
          canClear={hasConversation}
          onOpenMenu={() => setIsSidebarOpen(true)}
          menuButtonRef={menuButtonRef}
          isMenuOpen={isDrawerOpen}
          t={t}
        />

        <main className="flex-1 overflow-y-auto">
          {messages.length === 0 ? (
            <WelcomeScreen language={language} onSuggestionClick={handleSuggestion} t={t} />
          ) : (
            <MessageList
              messages={messages}
              isLoading={isLoading}
              streamPhase={streamPhase}
              isStreamingAssistant={isStreamingAssistant}
              hasError={hasError}
              errorCode={errorCode}
              canRetry={canRetry}
              onRetry={retry}
              language={language}
              t={t}
            />
          )}
        </main>

        <ChatInput
          onSend={sendMessage}
          onStop={cancel}
          isLoading={isLoading}
          inputError={inputError}
          onClearInputError={clearError}
          textareaRef={textareaRef}
          t={t}
        />
      </div>
    </div>
  )
}
