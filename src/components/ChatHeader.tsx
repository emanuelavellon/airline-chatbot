import { Menu, Trash } from 'lucide-react'
import type { RefObject } from 'react'
import { PRODUCT_NAME, PRODUCT_TAGLINE } from '../config/brand'
import type { Translations } from '../i18n/translations'
import type { Language } from '../types/chat'
import { BrandMark } from './BrandMark'
import { LanguageSelector } from './LanguageSelector'

interface ChatHeaderProps {
  language: Language
  onLanguageChange: (language: Language) => void
  onClearConversation: () => void
  canClear: boolean
  onOpenMenu: () => void
  menuButtonRef: RefObject<HTMLButtonElement | null>
  isMenuOpen: boolean
  t: Translations
}

export function ChatHeader({
  language,
  onLanguageChange,
  onClearConversation,
  canClear,
  onOpenMenu,
  menuButtonRef,
  isMenuOpen,
  t,
}: ChatHeaderProps) {
  return (
    <header className="flex items-center gap-3 border-b border-ivory-200 bg-white/80 px-3 py-3 backdrop-blur sm:px-6">
      <button
        ref={menuButtonRef}
        type="button"
        onClick={onOpenMenu}
        aria-label={t.openMenu}
        aria-controls="sidebar"
        aria-expanded={isMenuOpen}
        className="rounded-lg p-2 text-burgundy-800 hover:bg-ivory-100 lg:hidden"
      >
        <Menu className="size-5" aria-hidden="true" />
      </button>

      <div className="flex min-w-0 flex-1 items-center gap-3">
        <BrandMark className="size-10 shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="font-serif text-lg leading-tight font-semibold text-burgundy-900">
            <span className="block truncate sm:inline">{PRODUCT_NAME}</span>
            <span className="hidden sm:inline">
              {' '}
              <span className="text-gold-500">—</span>{' '}
              <span className="font-sans text-base font-medium text-burgundy-800">
                {PRODUCT_TAGLINE}
              </span>
            </span>
          </p>
          <p
            title={t.disclaimer}
            className="mt-0.5 block max-w-[12rem] truncate rounded-full border border-gold-300 bg-gold-200/40 px-2 py-px text-[0.68rem] font-semibold tracking-wide text-gold-600 sm:max-w-none sm:w-fit"
          >
            {t.demoBadge}
          </p>
        </div>
      </div>

      <LanguageSelector language={language} label={t.languageLabel} onChange={onLanguageChange} />

      <button
        type="button"
        onClick={onClearConversation}
        disabled={!canClear}
        aria-label={t.clearConversation}
        title={t.clearConversation}
        className="rounded-lg p-2 text-burgundy-800 hover:bg-burgundy-50 hover:text-crimson-600 disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent"
      >
        <Trash className="size-5" aria-hidden="true" />
      </button>
    </header>
  )
}
