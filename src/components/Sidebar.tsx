import { MessageSquare, Plus, Sparkles, X } from 'lucide-react'
import type { RefObject } from 'react'
import { PRODUCT_NAME, PRODUCT_TAGLINE } from '../config/brand'
import { SUGGESTIONS } from '../config/suggestions'
import type { Translations } from '../i18n/translations'
import type { Language } from '../types/chat'
import { BrandMark } from './BrandMark'

interface SidebarProps {
  isOpen: boolean
  isDesktop: boolean
  isLoading?: boolean
  /** Hide suggestions on empty state to avoid duplicating the welcome cards. */
  showSuggestions?: boolean
  language: Language
  onClose: () => void
  onNewChat: () => void
  onSuggestionClick: (text: string) => void
  closeButtonRef: RefObject<HTMLButtonElement | null>
  t: Translations
}

export function Sidebar({
  isOpen,
  isDesktop,
  isLoading = false,
  showSuggestions = true,
  language,
  onClose,
  onNewChat,
  onSuggestionClick,
  closeButtonRef,
  t,
}: SidebarProps) {
  const isDrawer = !isDesktop

  return (
    <>
      {isDrawer && isOpen && (
        <div
          className="fixed inset-0 z-30 bg-burgundy-950/45 backdrop-blur-[2px]"
          onClick={onClose}
          aria-hidden="true"
        />
      )}

      <aside
        id="sidebar"
        aria-label={PRODUCT_NAME}
        role={isDrawer && isOpen ? 'dialog' : undefined}
        aria-modal={isDrawer && isOpen ? true : undefined}
        inert={isDrawer && !isOpen}
        className={`fixed inset-y-0 left-0 z-40 flex w-[17.5rem] flex-col bg-burgundy-900 text-ivory-50 elevation-3 transition-transform duration-200 motion-reduce:transition-none lg:static lg:translate-x-0 lg:elevation-1 ${
          isOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex items-center gap-3 px-5 pt-5 pb-4">
          <BrandMark className="size-10" />
          <div className="min-w-0 flex-1">
            <p className="font-serif text-lg leading-tight font-semibold text-gold-200">
              {PRODUCT_NAME}
            </p>
            <p className="truncate text-xs text-ivory-100/65">{PRODUCT_TAGLINE}</p>
          </div>
          {isDrawer && (
            <button
              ref={closeButtonRef}
              type="button"
              onClick={onClose}
              aria-label={t.closeMenu}
              className="state-layer rounded-full p-2.5 text-ivory-100"
            >
              <X className="size-5" aria-hidden="true" />
            </button>
          )}
        </div>

        <div className="px-4 pb-2">
          <button
            type="button"
            onClick={onNewChat}
            className="state-layer elevation-1 flex w-full items-center justify-center gap-2 rounded-full bg-gold-400 px-4 py-3 text-sm font-semibold text-burgundy-950 transition hover:bg-gold-300"
          >
            <Plus className="size-4" aria-hidden="true" />
            {t.newChat}
          </button>
        </div>

        {showSuggestions ? (
          <nav aria-labelledby="suggestions-heading" className="flex-1 overflow-y-auto px-3 py-4">
            <h2
              id="suggestions-heading"
              className="mb-2 flex items-center gap-2 px-3 text-[0.7rem] font-semibold tracking-[0.08em] text-gold-300 uppercase"
            >
              <Sparkles className="size-3.5" aria-hidden="true" />
              {t.suggestedQuestions}
            </h2>
            <ul className="space-y-1">
              {SUGGESTIONS.map(({ id, text }) => (
                <li key={id}>
                  <button
                    type="button"
                    disabled={isLoading}
                    onClick={() => onSuggestionClick(text[language])}
                    className="state-layer flex w-full items-start gap-3 rounded-2xl px-3 py-2.5 text-left text-sm text-ivory-100/90 transition disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <MessageSquare
                      className="mt-0.5 size-4 shrink-0 text-gold-400"
                      aria-hidden="true"
                    />
                    <span className="leading-snug">{text[language]}</span>
                  </button>
                </li>
              ))}
            </ul>
          </nav>
        ) : (
          <div className="flex-1" />
        )}
      </aside>
    </>
  )
}
