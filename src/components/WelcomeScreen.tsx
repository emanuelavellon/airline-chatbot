import { Info } from 'lucide-react'
import { SUGGESTIONS } from '../config/suggestions'
import type { Translations } from '../i18n/translations'
import type { Language } from '../types/chat'
import { BrandMark } from './BrandMark'

interface WelcomeScreenProps {
  language: Language
  onSuggestionClick: (text: string) => void
  t: Translations
}

export function WelcomeScreen({ language, onSuggestionClick, t }: WelcomeScreenProps) {
  return (
    <section
      aria-labelledby="welcome-title"
      className="mx-auto flex w-full max-w-3xl flex-col items-center px-4 py-10 text-center sm:px-6 sm:py-16"
    >
      <BrandMark className="size-16 drop-shadow-sm" />

      <p className="mt-6 font-serif text-4xl font-semibold tracking-tight text-burgundy-800 sm:text-5xl">
        {t.welcomeGreeting} <span aria-hidden="true">🙏</span>
      </p>
      <div className="mx-auto mt-3 h-px w-24 bg-linear-to-r from-transparent via-gold-400 to-transparent" />

      <h1 id="welcome-title" className="mt-4 text-xl font-semibold text-burgundy-950 sm:text-2xl">
        {t.welcomeTitle}
      </h1>
      <p className="mt-2 max-w-lg text-burgundy-900/70">{t.welcomeBody}</p>

      <ul className="mt-8 grid w-full gap-3 sm:grid-cols-2">
        {SUGGESTIONS.map(({ id, icon: Icon, text }) => (
          <li key={id}>
            <button
              type="button"
              onClick={() => onSuggestionClick(text[language])}
              className="group flex h-full w-full items-center gap-3 rounded-xl border border-ivory-200 bg-white px-4 py-3 text-left text-sm font-medium text-burgundy-900 shadow-sm transition hover:border-gold-300 hover:shadow-md"
            >
              <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-burgundy-50 text-crimson-600 transition group-hover:bg-burgundy-800 group-hover:text-gold-200">
                <Icon className="size-5" aria-hidden="true" />
              </span>
              {text[language]}
            </button>
          </li>
        ))}
      </ul>

      <p className="mt-8 flex max-w-xl items-start gap-2 rounded-xl border border-gold-300/60 bg-gold-200/30 px-4 py-3 text-left text-xs text-burgundy-900">
        <Info className="mt-0.5 size-4 shrink-0 text-gold-600" aria-hidden="true" />
        <span>
          {t.disclaimer} {t.mockNotice}
        </span>
      </p>
    </section>
  )
}
