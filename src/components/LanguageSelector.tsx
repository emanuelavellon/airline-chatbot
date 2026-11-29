import { Languages } from 'lucide-react'
import { LANGUAGE_NAMES } from '../i18n/translations'
import type { Language } from '../types/chat'

interface LanguageSelectorProps {
  language: Language
  label: string
  onChange: (language: Language) => void
}

const LANGUAGES: Language[] = ['en', 'hi']

export function LanguageSelector({ language, label, onChange }: LanguageSelectorProps) {
  return (
    <div className="flex items-center gap-2">
      <Languages className="hidden size-4 text-gold-600 sm:block" aria-hidden="true" />
      <div
        role="group"
        aria-label={label}
        className="flex rounded-full border border-ivory-200 bg-ivory-100 p-0.5"
      >
        {LANGUAGES.map((code) => {
          const isActive = code === language
          return (
            <button
              key={code}
              type="button"
              lang={code}
              aria-pressed={isActive}
              onClick={() => onChange(code)}
              className={`rounded-full px-3 py-1 text-sm font-medium transition-colors ${
                isActive
                  ? 'bg-burgundy-800 text-ivory-50 shadow-sm'
                  : 'text-burgundy-800 hover:bg-ivory-200'
              }`}
            >
              {LANGUAGE_NAMES[code]}
            </button>
          )
        })}
      </div>
    </div>
  )
}
