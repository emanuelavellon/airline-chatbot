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
          className="fixed inset-0 z-30 bg-burgundy-950/50 backdrop-blur-sm"
          onClick={onClose}
          aria-hidden="true"
        />
      )}

      <aside
        id="sidebar"
        aria-label={t.suggestedQuestions}
        role={isDrawer && isOpen ? 'dialog' : undefined}
        aria-modal={isDrawer && isOpen ? true : undefined}
        inert={isDrawer && !isOpen}
        className={`fixed inset-y-0 left-0 z-40 flex w-72 flex-col bg-burgundy-900 text-ivory-50 shadow-2xl transition-transform duration-200 motion-reduce:transition-none lg:static lg:translate-x-0 lg:shadow-none ${
          isOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex items-center gap-3 border-b border-white/10 px-5 py-4">
          <BrandMark className="size-9" />
          <div className="flex-1">
            <p className="font-serif text-lg leading-tight font-semibold text-gold-200">{PRODUCT_NAME}</p>
            <p className="text-xs text-ivory-100/70">{PRODUCT_TAGLINE}</p>
          </div>
          {isDrawer && (
            <button
              ref={closeButtonRef}
              type="button"
              onClick={onClose}
              aria-label={t.closeMenu}
              className="rounded-lg p-2 text-ivory-100 hover:bg-white/10"
            >
              <X className="size-5" aria-hidden="true" />
            </button>
          )}
        </div>

        <div className="px-4 pt-4">
          <button
            type="button"
            onClick={onNewChat}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-gold-400/60 bg-gold-400/10 px-4 py-2.5 text-sm font-semibold text-gold-200 transition hover:bg-gold-400/20"
          >
            <Plus className="size-4" aria-hidden="true" />
            {t.newChat}
          </button>
        </div>

        <nav aria-labelledby="suggestions-heading" className="flex-1 overflow-y-auto px-4 py-5">
          <h2
            id="suggestions-heading"
            className="mb-2 flex items-center gap-2 px-1 text-xs font-semibold tracking-wider text-gold-300 uppercase"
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
                  className="flex w-full items-start gap-2.5 rounded-lg px-3 py-2 text-left text-sm text-ivory-100/90 transition hover:bg-white/10 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <MessageSquare className="mt-0.5 size-4 shrink-0 text-gold-400" aria-hidden="true" />
                  {text[language]}
                </button>
              </li>
            ))}
          </ul>
        </nav>

        <div className="border-t border-white/10 px-5 py-4 text-[0.7rem] leading-relaxed text-ivory-100/60">
          <p>{t.disclaimer}</p>
          <p className="mt-2 text-gold-300/80">{t.mockNotice}</p>
        </div>
      </aside>
    </>
  )
}
