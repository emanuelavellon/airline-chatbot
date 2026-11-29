import { CircleExclamationPoint, RotateCcw } from 'lucide-react'
import { useEffect, useRef } from 'react'
import type { Translations } from '../i18n/translations'
import type { ChatErrorCode, ChatMessage } from '../types/chat'
import { MessageBubble } from './MessageBubble'
import { TypingIndicator } from './TypingIndicator'

interface MessageListProps {
  messages: ChatMessage[]
  isLoading: boolean
  hasError: boolean
  errorCode: ChatErrorCode | null
  canRetry: boolean
  onRetry: () => void
  t: Translations
}

export function MessageList({
  messages,
  isLoading,
  hasError,
  errorCode,
  canRetry,
  onRetry,
  t,
}: MessageListProps) {
  const bottomRef = useRef<HTMLDivElement>(null)
  const errorText = errorCode ? t.errors[errorCode] : t.errorMessage

  useEffect(() => {
    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    bottomRef.current?.scrollIntoView({
      behavior: prefersReducedMotion ? 'auto' : 'smooth',
      block: 'end',
    })
  }, [messages, isLoading, hasError])

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 py-6 sm:px-6">
      <div role="log" aria-live="polite" aria-relevant="additions" className="flex flex-col gap-5">
        {messages.map((message) => (
          <MessageBubble
            key={message.id}
            message={message}
            userLabel={t.userMessageLabel}
            assistantLabel={t.assistantMessageLabel}
          />
        ))}
      </div>

      {isLoading && <TypingIndicator label={t.thinking} />}

      {hasError && !isLoading && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 rounded-xl border border-crimson-500/30 bg-burgundy-50 px-4 py-3 text-sm text-burgundy-900"
        >
          <CircleExclamationPoint className="size-5 shrink-0 text-crimson-600" aria-hidden="true" />
          <span className="flex-1">{errorText}</span>
          {canRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex items-center gap-1.5 rounded-full bg-burgundy-800 px-3 py-1.5 font-medium text-ivory-50 hover:bg-burgundy-900"
            >
              <RotateCcw className="size-4" aria-hidden="true" />
              {t.retry}
            </button>
          )}
        </div>
      )}

      <div ref={bottomRef} />
    </div>
  )
}
