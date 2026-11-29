import type { ChatMessage, Language } from '../types/chat'
import { BrandMark } from './BrandMark'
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
}

export function MessageBubble({
  message,
  userLabel,
  assistantLabel,
  language,
  knowledgeBaseCopy,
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

  return (
    <article className="flex items-start gap-3" aria-label={assistantLabel}>
      <BrandMark className="size-8 shrink-0" />
      <div className="max-w-[85%] min-w-0 rounded-2xl rounded-tl-sm border border-ivory-200 bg-white px-4 py-3 text-burgundy-950 shadow-sm sm:max-w-[75%]">
        <MarkdownContent content={message.content} />
        {sources.length > 0 ? (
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
