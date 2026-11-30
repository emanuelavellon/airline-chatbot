import { CircleExclamationPoint, RotateCcw } from 'lucide-react'
import { useEffect, useRef } from 'react'
import type { ChatStreamStatusPhase } from '../../shared/chatStreamSchema'
import type { Translations } from '../i18n/translations'
import type { ChatErrorCode, ChatMessage, Language } from '../types/chat'
import { MessageBubble } from './MessageBubble'
import { TypingIndicator } from './TypingIndicator'

interface MessageListProps {
  messages: ChatMessage[]
  isLoading: boolean
  streamPhase: ChatStreamStatusPhase | null
  isStreamingAssistant: boolean
  hasError: boolean
  errorCode: ChatErrorCode | null
  canRetry: boolean
  onRetry: () => void
  language: Language
  t: Translations
}

export function MessageList({
  messages,
  isLoading,
  streamPhase,
  isStreamingAssistant,
  hasError,
  errorCode,
  canRetry,
  onRetry,
  language,
  t,
}: MessageListProps) {
  const bottomRef = useRef<HTMLDivElement>(null)
  const errorText = errorCode ? t.errors[errorCode] : t.errorMessage
  const showTyping = isLoading && !isStreamingAssistant
  const statusLabel =
    streamPhase !== null ? t.streamStatus[streamPhase] : t.thinking

  useEffect(() => {
    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    bottomRef.current?.scrollIntoView({
      behavior: prefersReducedMotion ? 'auto' : 'smooth',
      block: 'end',
    })
  }, [messages, isLoading, hasError, streamPhase])

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 py-6 sm:px-6">
      <div role="log" aria-live="polite" aria-relevant="additions" className="flex flex-col gap-5">
        {messages.map((message) => (
          <MessageBubble
            key={message.id}
            message={message}
            userLabel={t.userMessageLabel}
            assistantLabel={t.assistantMessageLabel}
            language={language}
            knowledgeBaseCopy={{
              title: t.knowledgeBaseReferencesTitle,
              indexedNotice: t.knowledgeBaseIndexedNotice,
              referenceKindLabel: t.knowledgeBaseReferenceKind,
              openSource: t.knowledgeBaseOpenSource,
            }}
            flightResultsCopy={{
              title: t.flightResultsTitle,
              simulatedBadge: t.flightSimulatedBadge,
              simulatedNotice: t.flightSimulatedNotice,
              emptyNotice: t.flightEmptyNotice,
              departure: t.flightDeparture,
              arrival: t.flightArrival,
              duration: t.flightDuration,
              cabin: t.flightCabin,
              aircraft: t.flightAircraft,
              fare: t.flightFare,
              seats: t.flightSeats,
              nextDay: t.flightNextDay,
              cabinLabels: {
                Economy: t.flightCabinEconomy,
                'Premium Economy': t.flightCabinPremiumEconomy,
                Business: t.flightCabinBusiness,
              },
            }}
          />
        ))}
      </div>

      {showTyping && <TypingIndicator label={statusLabel} />}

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
