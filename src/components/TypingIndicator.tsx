import { BrandMark } from './BrandMark'

interface TypingIndicatorProps {
  label: string
}

export function TypingIndicator({ label }: TypingIndicatorProps) {
  return (
    <div className="flex items-start gap-3" role="status">
      <BrandMark className="size-8 shrink-0" />
      <div className="flex items-center gap-3 rounded-2xl rounded-tl-sm border border-ivory-200 bg-white px-4 py-3 shadow-sm">
        <span className="flex gap-1" aria-hidden="true">
          {[0, 150, 300].map((delay) => (
            <span
              key={delay}
              className="size-2 animate-typing rounded-full bg-crimson-600 motion-reduce:animate-none"
              style={{ animationDelay: `${delay}ms` }}
            />
          ))}
        </span>
        <span className="text-sm text-burgundy-800/70">{label}</span>
      </div>
    </div>
  )
}
