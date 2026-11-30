import type { ChatMessage, Language } from '../types/chat'
import { BrandMark } from './BrandMark'
import { FlightResults, type FlightResultsCopy } from './FlightResults'
import {
  KnowledgeBaseReferences,
  type KnowledgeBaseReferenceCopy,
} from './KnowledgeBaseReferences'
import { MarkdownContent } from './MarkdownContent'

interface MessageBubbleProps {
  message: ChatMessage
  userLabel: string
  assistantLabel: string
  language: Language
  knowledgeBaseCopy: KnowledgeBaseReferenceCopy
  flightResultsCopy: FlightResultsCopy
}

export function MessageBubble({
  message,
  userLabel,
  assistantLabel,
  language,
  knowledgeBaseCopy,
  flightResultsCopy,
}: MessageBubbleProps) {
  if (message.role === 'user') {
    return (
      <article className="flex justify-end" aria-label={userLabel}>
        {/* User input is untrusted, so it is rendered as plain text, never as Markdown. */}
        <p className="max-w-[85%] rounded-2xl rounded-tr-sm bg-burgundy-800 px-4 py-2.5 text-[0.95rem] leading-relaxed break-words whitespace-pre-wrap text-ivory-50 shadow-sm sm:max-w-[75%]">
          {message.content}
        </p>
      </article>
    )
  }

  const sources = message.sources ?? []
  const flightResults = message.flightResults
  const hasText = message.content.trim().length > 0
  const hasRenderableFlights = flightResults?.ok === true
  const hasSources = sources.length > 0

  // Avoid empty assistant chrome while waiting for visible text or structured content.
  if (!hasText && !hasRenderableFlights && !hasSources) {
    return null
  }

  return (
    <article className="flex items-start gap-3" aria-label={assistantLabel}>
      <BrandMark className="size-8 shrink-0" />
      <div className="max-w-[85%] min-w-0 rounded-2xl rounded-tl-sm border border-ivory-200 bg-white px-4 py-3 text-burgundy-950 shadow-sm sm:max-w-[75%]">
        {hasText ? <MarkdownContent content={message.content} /> : null}
        {hasRenderableFlights && flightResults ? (
          <FlightResults
            flightResults={flightResults}
            language={language}
            copy={flightResultsCopy}
          />
        ) : null}
        {hasSources ? (
          <KnowledgeBaseReferences
            sources={sources}
            language={language}
            copy={knowledgeBaseCopy}
          />
        ) : null}
      </div>
    </article>
  )
}
