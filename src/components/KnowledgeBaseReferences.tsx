import { ChevronDown, Library } from 'lucide-react'
import { useId, useState } from 'react'
import type { ChatSource, Language } from '../types/chat'

export interface KnowledgeBaseReferenceCopy {
  title: string
  indexedNotice: string
  referenceKindLabel: string
  openSource: string
}

interface KnowledgeBaseReferencesProps {
  sources: ChatSource[]
  language: Language
  copy: KnowledgeBaseReferenceCopy
}

/**
 * Compact collapsible panel for server-derived knowledge-base references.
 * Shown only when the assistant response includes validated sources.
 */
export function KnowledgeBaseReferences({
  sources,
  language,
  copy,
}: KnowledgeBaseReferencesProps) {
  const panelId = useId()
  const [open, setOpen] = useState(false)

  if (sources.length === 0) {
    return null
  }

  // Prefer retrieved references; verified citations are reserved for a later phase.
  const visibleSources = sources.filter((source) => source.kind === 'retrieved_reference')
  if (visibleSources.length === 0) {
    return null
  }

  return (
    <div className="mt-3 border-t border-ivory-200 pt-2.5" lang={language}>
      <button
        type="button"
        className="flex w-full items-center gap-2 rounded-lg px-1 py-1.5 text-left text-[0.8rem] font-medium text-burgundy-800 transition-colors hover:bg-ivory-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-400"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((current) => !current)}
      >
        <Library className="size-3.5 shrink-0 text-gold-500" aria-hidden="true" />
        <span className="min-w-0 flex-1">
          {copy.title}
          <span className="ml-1.5 font-normal text-burgundy-700/70">({visibleSources.length})</span>
        </span>
        <ChevronDown
          className={`size-3.5 shrink-0 text-burgundy-700/60 transition-transform duration-200 ${open ? 'rotate-180' : ''}`}
          aria-hidden="true"
        />
      </button>

      <div
        id={panelId}
        hidden={!open}
        className="overflow-hidden"
      >
        <p className="mt-1 px-1 text-[0.72rem] leading-snug text-burgundy-700/75">
          {copy.indexedNotice}
        </p>
        <ul className="mt-2 space-y-1.5 px-1 pb-0.5">
          {visibleSources.map((source) => (
            <li key={source.id} className="min-w-0">
              <a
                href={source.url}
                target="_blank"
                rel="noopener noreferrer"
                className="group block rounded-md border border-transparent px-1.5 py-1 transition-colors hover:border-ivory-200 hover:bg-ivory-50"
                aria-label={`${copy.openSource}: ${source.title}`}
              >
                <span className="block truncate text-[0.82rem] font-medium text-crimson-600 underline-offset-2 group-hover:underline">
                  {source.title}
                </span>
                <span className="mt-0.5 block truncate text-[0.68rem] text-burgundy-700/55">
                  {copy.referenceKindLabel}
                  {source.category ? ` · ${source.category.replaceAll('_', ' ')}` : ''}
                </span>
              </a>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
