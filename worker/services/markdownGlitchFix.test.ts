import { describe, expect, it } from 'vitest'
import { StreamTextSanitizer } from './streamSanitize'
import {
  fixKnownMarkdownGlitches,
  markdownGlitchHoldbackLength,
} from './markdownGlitchFix'

describe('fixKnownMarkdownGlitches (Phase 6.4.2)', () => {
  it('inserts a space after ordered-list markers before bold', () => {
    expect(fixKnownMarkdownGlitches('2.**Airline Policies** apply.')).toBe(
      '2. **Airline Policies** apply.',
    )
  })

  it('replaces LaTeX-style arrows without rewriting surrounding prose', () => {
    expect(fixKnownMarkdownGlitches('BOM $\\rightarrow$ DEL overnight.')).toBe(
      'BOM → DEL overnight.',
    )
    expect(fixKnownMarkdownGlitches('BOM $\\to$ DEL')).toBe('BOM → DEL')
    expect(fixKnownMarkdownGlitches('Keep **bold** and `code` intact.')).toBe(
      'Keep **bold** and `code` intact.',
    )
  })

  it('holds incomplete glitch suffixes across stream chunks', () => {
    expect(markdownGlitchHoldbackLength('item 2.')).toBe(2)
    expect(markdownGlitchHoldbackLength('item 2.*')).toBe(3)
    expect(markdownGlitchHoldbackLength('route $')).toBe(1)

    const sanitizer = new StreamTextSanitizer()
    expect(sanitizer.push('See 2.')).toBe('See ')
    expect(sanitizer.push('**Airline**')).toContain('2. **Airline**')
    const finished = sanitizer.finish()
    expect(finished.visibleReply).toContain('2. **Airline**')
    expect(finished.visibleReply).not.toContain('2.**Airline**')
  })
})
