import { afterEach, describe, expect, it } from 'vitest'
import {
  CHAT_CONCURRENCY_LIMIT,
  getInFlightChatCountForTests,
  releaseChatSlot,
  resetChatSlotForTests,
  tryAcquireChatSlot,
} from './requestGuard'

afterEach(() => {
  resetChatSlotForTests()
})

describe('requestGuard (Phase 6.4)', () => {
  it('allows up to the isolate concurrency limit then rejects', () => {
    for (let i = 0; i < CHAT_CONCURRENCY_LIMIT; i += 1) {
      expect(tryAcquireChatSlot()).toBe(true)
    }
    expect(tryAcquireChatSlot()).toBe(false)
    expect(getInFlightChatCountForTests()).toBe(CHAT_CONCURRENCY_LIMIT)

    releaseChatSlot()
    expect(tryAcquireChatSlot()).toBe(true)
    expect(getInFlightChatCountForTests()).toBe(CHAT_CONCURRENCY_LIMIT)
  })
})
