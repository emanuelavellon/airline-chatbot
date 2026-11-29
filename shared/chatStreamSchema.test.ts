import { describe, expect, it } from 'vitest'
import { chatStreamEventSchema } from './chatStreamSchema'

describe('chatStreamEventSchema', () => {
  it('accepts the Phase 5.1 typed SSE event shapes', () => {
    const events = [
      { type: 'status', phase: 'started' },
      { type: 'text_delta', text: 'Hello' },
      {
        type: 'sources',
        sources: [
          {
            id: 'baggage:cabin:0',
            title: 'Cabin Baggage',
            url: 'https://www.airindia.com/in/en/book/baggage.html',
            kind: 'retrieved_reference',
          },
        ],
      },
      { type: 'done', reply: 'Hello', inferencesUsed: 1 },
      { type: 'error', code: 'CANCELLED', message: 'Request was cancelled.' },
    ]

    for (const event of events) {
      expect(chatStreamEventSchema.safeParse(event).success).toBe(true)
    }
  })

  it('rejects unknown event types and empty text deltas', () => {
    expect(chatStreamEventSchema.safeParse({ type: 'ping' }).success).toBe(false)
    expect(chatStreamEventSchema.safeParse({ type: 'text_delta', text: '' }).success).toBe(
      false,
    )
  })
})
