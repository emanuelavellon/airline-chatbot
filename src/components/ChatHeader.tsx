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
    <header className="elevation-1 z-10 flex items-center gap-2 bg-white/90 px-2 py-2.5 backdrop-blur-md sm:gap-3 sm:px-5">
      <button
        ref={menuButtonRef}
        type="button"
        onClick={onOpenMenu}
        aria-label={t.openMenu}
        aria-controls="sidebar"
        aria-expanded={isMenuOpen}
        className="state-layer rounded-full p-2.5 text-burgundy-800 lg:hidden"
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
            className="mt-0.5 block max-w-[12rem] truncate rounded-full bg-burgundy-50 px-2.5 py-0.5 text-[0.68rem] font-semibold tracking-wide text-burgundy-800 sm:max-w-none sm:w-fit"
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
        className="state-layer rounded-full p-2.5 text-burgundy-800 disabled:cursor-not-allowed disabled:opacity-30"
      >
        <Trash className="size-5" aria-hidden="true" />
      </button>
    </header>
  )
}
