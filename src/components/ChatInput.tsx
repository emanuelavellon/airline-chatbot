import { Info, SendHorizontal, Square } from 'lucide-react'
import { useLayoutEffect, useState, type FormEvent, type KeyboardEvent, type RefObject } from 'react'
import type { Translations } from '../i18n/translations'
import { MAX_MESSAGE_LENGTH } from '../services/chatService'

const MAX_TEXTAREA_HEIGHT_PX = 200
const COUNTER_THRESHOLD = 200

interface ChatInputProps {
  onSend: (text: string) => boolean
  onStop?: () => void
  isLoading: boolean
  inputError?: string | null
  onClearInputError?: () => void
  textareaRef: RefObject<HTMLTextAreaElement | null>
  t: Translations
}

export function ChatInput({
  onSend,
  onStop,
  isLoading,
  inputError = null,
  onClearInputError,
  textareaRef,
  t,
}: ChatInputProps) {
  const [value, setValue] = useState('')
  const remaining = MAX_MESSAGE_LENGTH - value.length
  const isOversized = remaining < 0
  const activeInputError = isOversized ? t.errors.INVALID_INPUT : inputError
  const canSend = value.trim().length > 0 && !isOversized && !isLoading
  const canStop = isLoading && typeof onStop === 'function'

  useLayoutEffect(() => {
    const textarea = textareaRef.current
    if (!textarea) return
    textarea.style.height = 'auto'
    textarea.style.height = `${Math.min(textarea.scrollHeight, MAX_TEXTAREA_HEIGHT_PX)}px`
  }, [value, textareaRef])

  function submit() {
    if (!canSend) return
    const accepted = onSend(value)
    if (accepted) {
      setValue('')
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (canStop) {
      onStop()
      return
    }
    submit()
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // isComposing avoids sending while an IME (e.g. Hindi input) is still composing a word.
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      if (!isLoading) {
        submit()
      }
    }
  }

  return (
    <div className="border-t border-ivory-200 bg-ivory-50/95 px-4 pt-3 pb-4 backdrop-blur sm:px-6">
      <form onSubmit={handleSubmit} className="mx-auto w-full max-w-3xl">
        <div className="flex items-end gap-2 rounded-2xl border border-ivory-200 bg-white p-2 shadow-sm transition focus-within:border-gold-400 focus-within:ring-2 focus-within:ring-gold-300/50">
          <label htmlFor="chat-input" className="sr-only">
            {t.inputLabel}
          </label>
          <textarea
            id="chat-input"
            ref={textareaRef}
            value={value}
            onChange={(event) => {
              setValue(event.target.value)
              onClearInputError?.()
            }}
            onKeyDown={handleKeyDown}
            placeholder={t.inputPlaceholder}
            rows={1}
            aria-invalid={activeInputError !== null}
            aria-describedby="chat-input-hint"
            className="max-h-50 min-h-10 flex-1 resize-none bg-transparent px-2 py-2 text-[0.95rem] text-burgundy-950 placeholder:text-burgundy-900/40 focus:outline-none"
          />
          {canStop ? (
            <button
              type="submit"
              aria-label={t.stop}
              title={t.stop}
              className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-burgundy-800 text-ivory-50 shadow-sm transition hover:bg-burgundy-900"
            >
              <Square className="size-3.5 fill-current" aria-hidden="true" />
            </button>
          ) : (
            <button
              type="submit"
              disabled={!canSend}
              aria-label={t.send}
              title={t.send}
              className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-crimson-600 text-white shadow-sm transition hover:bg-burgundy-800 disabled:cursor-not-allowed disabled:bg-burgundy-900/20 disabled:shadow-none"
            >
              <SendHorizontal className="size-5" aria-hidden="true" />
            </button>
          )}
        </div>

        <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-1 text-xs text-burgundy-900/60">
          <span id="chat-input-hint" className="hidden sm:inline">
            {t.inputHint}
          </span>
          {activeInputError ? (
            <span role="alert" className="font-medium text-crimson-600">
              {activeInputError}
            </span>
          ) : (
            remaining <= COUNTER_THRESHOLD && (
              <span aria-live="polite" className={remaining <= 20 ? 'text-crimson-600' : undefined}>
                {t.charactersLeft(remaining)}
              </span>
            )
          )}
        </div>

        <p className="mt-1 flex items-start gap-1.5 px-1 text-[0.7rem] leading-snug text-burgundy-900/60">
          <Info className="mt-px size-3.5 shrink-0 text-gold-600" aria-hidden="true" />
          <span>{t.disclaimer}</span>
        </p>
      </form>
    </div>
  )
}
