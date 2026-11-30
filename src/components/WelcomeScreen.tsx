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
      className="mx-auto flex w-full max-w-4xl flex-col items-center px-4 py-10 text-center sm:px-6 sm:py-14"
    >
      <div className="elevation-1 flex size-20 items-center justify-center rounded-full bg-white">
        <BrandMark className="size-14" />
      </div>

      <p className="mt-7 font-serif text-4xl font-semibold tracking-tight text-burgundy-800 sm:text-5xl">
        {t.welcomeGreeting} <span aria-hidden="true">🙏</span>
      </p>
      <div className="mx-auto mt-3 h-px w-20 bg-linear-to-r from-transparent via-gold-400 to-transparent" />

      <h1
        id="welcome-title"
        className="mt-4 text-xl font-medium tracking-tight text-burgundy-950 sm:text-2xl"
      >
        {t.welcomeTitle}
      </h1>
      <p className="mt-2 max-w-md text-sm leading-relaxed text-burgundy-900/65 sm:text-[0.95rem]">
        {t.welcomeBody}
      </p>

      <ul className="mt-9 grid w-full grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4">
        {SUGGESTIONS.map(({ id, icon: Icon, text }) => (
          <li key={id}>
            <button
              type="button"
              onClick={() => onSuggestionClick(text[language])}
              className="state-layer elevation-1 group flex h-full w-full flex-col items-center gap-3 rounded-2xl bg-white px-4 py-5 text-center text-sm font-medium text-burgundy-900 transition duration-200 hover:elevation-2"
            >
              <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-burgundy-50 text-crimson-600 transition group-hover:bg-burgundy-800 group-hover:text-gold-200">
                <Icon className="size-5" aria-hidden="true" />
              </span>
              <span className="leading-snug">{text[language]}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
