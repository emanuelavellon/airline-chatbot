import { describe, expect, it } from 'vitest'
import type { ChatRequest } from '../types/chat'
import { createMockChatService, detectTopic, MOCK_ERROR_TRIGGER } from './mockChatService'

const service = createMockChatService({ delayMs: 0 })

function request(content: string, language: ChatRequest['language'] = 'en'): ChatRequest {
  return { messages: [{ role: 'user', content }], language }
}

describe('detectTopic', () => {
  it('detects English and Hindi keywords', () => {
    expect(detectTopic('What is the baggage allowance?')).toBe('baggage')
    expect(detectTopic('मेरा सामान कितना हो सकता है?')).toBe('baggage')
    expect(detectTopic('Find a flight to Mumbai')).toBe('flights')
    expect(detectTopic('How does web check-in work?')).toBe('checkin')
    expect(detectTopic('Hi!')).toBe('greeting')
  })

  it('does not treat words containing "hi" as greetings', () => {
    expect(detectTopic('Tell me about Delhi')).toBe('general')
  })
})

describe('createMockChatService', () => {
  it('replies in the requested language', async () => {
    const english = await service.sendMessage(request('hello', 'en'))
    const hindi = await service.sendMessage(request('hello', 'hi'))

    expect(english.reply).toContain('Namaste')
    expect(hindi.reply).toContain('नमस्ते')
  })

  it('uses the latest user message', async () => {
    const { reply } = await service.sendMessage({
      language: 'en',
      messages: [
        { role: 'user', content: 'hello' },
        { role: 'assistant', content: 'Namaste!' },
        { role: 'user', content: 'Tell me about baggage' },
      ],
    })

    expect(reply).toContain('baggage')
  })

  it('never returns prices or allowances in mock mode', async () => {
    const { reply } = await service.sendMessage(request('What is the baggage allowance?'))

    expect(reply).not.toMatch(/\d+\s?(kg|₹|inr|usd)/i)
  })

  it('throws when the error trigger is used', async () => {
    await expect(service.sendMessage(request(MOCK_ERROR_TRIGGER))).rejects.toThrow()
  })

  it('rejects when the request is aborted', async () => {
    const slowService = createMockChatService({ delayMs: 1000 })
    const controller = new AbortController()
    const pending = slowService.sendMessage(request('hello'), controller.signal)
    controller.abort()

    await expect(pending).rejects.toThrow('Request aborted')
  })
})
