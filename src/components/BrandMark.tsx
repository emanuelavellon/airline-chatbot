interface BrandMarkProps {
  className?: string
}

/** Original monogram for the demo. Intentionally not the Air India logo. */
export function BrandMark({ className = 'size-10' }: BrandMarkProps) {
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden="true" focusable="false">
      <circle cx="24" cy="24" r="23" fill="#6e1424" />
      <circle cx="24" cy="24" r="20" fill="none" stroke="#cfa75a" strokeWidth="1.5" />
      <path
        d="M14 32V17l10 9 10-9v15"
        fill="none"
        stroke="#f0dfb4"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="24" cy="11.5" r="1.8" fill="#cfa75a" />
    </svg>
  )
}
