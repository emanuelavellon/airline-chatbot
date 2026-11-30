import { describe, expect, it } from 'vitest'
import { stripInternalReasoning } from './llmService'
import { truncateExcerpt } from './policyRetrievalService'

describe('stripInternalReasoning (Phase 4.5 marker cleanup)', () => {
  it('removes thought tags and bare dom_thought without damaging Hindi or English prose', () => {
    expect(
      stripInternalReasoning(
        '<thought>internal</thought>कैबिन बैगेज की सीमा आमतौर पर 7 किग्रा है।',
      ),
    ).toBe('कैबिन बैगेज की सीमा आमतौर पर 7 किग्रा है।')

    expect(
      stripInternalReasoning('कैबिन बैगेज की सीमा dom_thought आमतौर पर 7 किग्रा है।'),
    ).toBe('कैबिन बैगेज की सीमा आमतौर पर 7 किग्रा है।')

    expect(
      stripInternalReasoning('<dom_thought>leak</dom_thought>Economy cabin baggage is 7 kg.'),
    ).toBe('Economy cabin baggage is 7 kg.')

    expect(stripInternalReasoning('Keep the word thoughtful intact.')).toBe(
      'Keep the word thoughtful intact.',
    )
  })

  it('strips Gemma channel control tokens without damaging Hindi किग्रा prose', () => {
    expect(
      stripInternalReasoning(
        '<channel|>नमस्ते! अधिकतम वजन 7 किग्रा (15 lb) है।',
      ),
    ).toBe('नमस्ते! अधिकतम वजन 7 किग्रा (15 lb) है।')

    expect(
      stripInternalReasoning(
        '<|channel>thought\nhidden\n<channel|>Economy cabin limit is 7 kg.',
      ),
    ).toBe('Economy cabin limit is 7 kg.')
  })

  it('fixes known Markdown glitches without destructive rewriting (Phase 6.4.2)', () => {
    expect(stripInternalReasoning('Options:\n2.**Airline Policies** apply.')).toBe(
      'Options:\n2. **Airline Policies** apply.',
    )
    expect(stripInternalReasoning('Route BOM $\\rightarrow$ DEL next day.')).toBe(
      'Route BOM → DEL next day.',
    )
  })
})

describe('truncateExcerpt (policy condition preservation)', () => {
  it('prefers condition-bearing sentences when the budget is tight', () => {
    const text = [
      'Air India welcomes you aboard with warm hospitality for every journey.',
      'Cabin baggage allowance is limited to one piece up to 7 kg for economy.',
      'Please arrive early to enjoy lounge access when eligible.',
      'Online check-in opens 48 hours before departure.',
    ].join(' ')

    const { excerpt, truncated } = truncateExcerpt(text, 160)
    expect(truncated).toBe(true)
    expect(excerpt).toContain('7 kg')
    expect(excerpt).toContain('48 hours')
    expect(excerpt.toLowerCase()).not.toContain('lounge access')
  })
})
