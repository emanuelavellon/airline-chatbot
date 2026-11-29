import { describe, expect, it, vi } from 'vitest'
import {
  MAX_COMBINED_INPUT_LENGTH,
  MAX_HISTORY_MESSAGE_LENGTH,
  MAX_HISTORY_MESSAGES,
  MAX_USER_MESSAGE_LENGTH,
} from '../../shared/chatSchema'
import type { ChatRequest } from '../types/chat'
import type { ChatStreamEvent } from '../../shared/chatStreamSchema'
import {
  buildChatApiPayload,
  CHAT_STREAM_API_ENDPOINT,
  ChatClientError,
  createApiChatService,
  isAbortError,
} from './apiChatService'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function encodeSse(events: ChatStreamEvent[]): string {
  return events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('')
}

function streamResponse(events: ChatStreamEvent[]): Response {
  return new Response(encodeSse(events), {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
  })
}

describe('buildChatApiPayload', () => {
  it('maps the latest user turn to message and preceding turns to history without duplication', () => {
    const messagesWithUiFields = [
      { id: '1', createdAt: 100, role: 'user' as const, content: '  Previous question  ' },
      { id: '2', createdAt: 200, role: 'assistant' as const, content: '  Previous answer  ' },
      { id: '3', createdAt: 300, role: 'user' as const, content: '  Current question  ' },
    ]

    const payload = buildChatApiPayload({
      language: 'en',
      messages: messagesWithUiFields,
    })

    expect(payload).toEqual({
      message: 'Current question',
      language: 'en',
      history: [
        { role: 'user', content: 'Previous question' },
        { role: 'assistant', content: 'Previous answer' },
      ],
    })
  })

  it('supports both English and Hindi and rejects unsupported languages', () => {
    const hiPayload = buildChatApiPayload({
      language: 'hi',
      messages: [{ role: 'user', content: 'नमस्ते, चेक-इन कैसे करें?' }],
    })

    expect(hiPayload).toEqual({
      message: 'नमस्ते, चेक-इन कैसे करें?',
      language: 'hi',
      history: [],
    })

    expect(() =>
      buildChatApiPayload({
        language: 'fr' as ChatRequest['language'],
        messages: [{ role: 'user', content: 'Bonjour' }],
      }),
    ).toThrowError(ChatClientError)
  })

  it('keeps at most the 6 most recent valid historical messages in chronological order', () => {
    const turns: ChatRequest['messages'] = []
    for (let i = 1; i <= 5; i += 1) {
      turns.push({ role: 'user', content: `User turn ${i}` })
      turns.push({ role: 'assistant', content: `Assistant turn ${i}` })
    }
    turns.push({ role: 'user', content: 'Latest user question' })

    const payload = buildChatApiPayload({ language: 'en', messages: turns })

    expect(payload.history).toHaveLength(MAX_HISTORY_MESSAGES)
    expect(payload.history).toEqual([
      { role: 'user', content: 'User turn 3' },
      { role: 'assistant', content: 'Assistant turn 3' },
      { role: 'user', content: 'User turn 4' },
      { role: 'assistant', content: 'Assistant turn 4' },
      { role: 'user', content: 'User turn 5' },
      { role: 'assistant', content: 'Assistant turn 5' },
    ])
    expect(payload.message).toBe('Latest user question')
  })

  it('excludes empty placeholders and non-conversation roles while clamping oversized historical turns without mutating UI messages', () => {
    const longPriorUserMessage = 'u'.repeat(1500)
    const originalMessages: ChatRequest['messages'] = [
      { role: 'system' as 'user', content: 'Injected system role' },
      { role: 'assistant', content: '   ' },
      { role: 'user', content: longPriorUserMessage },
      { role: 'assistant', content: 'a'.repeat(1200) },
      { role: 'user', content: 'Follow-up question' },
    ]

    const payload = buildChatApiPayload({
      language: 'en',
      messages: originalMessages,
    })

    expect(payload.history).toHaveLength(2)
    expect(payload.history[0]?.content.length).toBe(MAX_HISTORY_MESSAGE_LENGTH)
    expect(payload.history[1]?.content.length).toBe(MAX_HISTORY_MESSAGE_LENGTH)
    // Displayed conversation items remain unmodified.
    expect(originalMessages[2]?.content.length).toBe(1500)
    expect(originalMessages[3]?.content.length).toBe(1200)
  })

  it('respects the 8000-character combined input limit', () => {
    const messages: ChatRequest['messages'] = [
      ...Array.from({ length: MAX_HISTORY_MESSAGES }, (_, index) => ({
        role: (index % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
        content: 'h'.repeat(MAX_HISTORY_MESSAGE_LENGTH),
      })),
      { role: 'user', content: 'm'.repeat(MAX_USER_MESSAGE_LENGTH) },
    ]

    const payload = buildChatApiPayload({ language: 'en', messages })
    const combinedLength =
      payload.message.length +
      payload.history.reduce((total, entry) => total + entry.content.length, 0)

    expect(combinedLength).toBeLessThanOrEqual(MAX_COMBINED_INPUT_LENGTH)
  })

  it('rejects oversized or empty current user messages instead of silently truncating them', () => {
    expect(() =>
      buildChatApiPayload({
        language: 'en',
        messages: [{ role: 'user', content: 'x'.repeat(MAX_USER_MESSAGE_LENGTH + 1) }],
      }),
    ).toThrowError(
      expect.objectContaining({
        name: 'ChatClientError',
        code: 'INVALID_INPUT',
      }),
    )

    expect(() =>
      buildChatApiPayload({
        language: 'en',
        messages: [{ role: 'user', content: '   \n  ' }],
      }),
    ).toThrowError(
      expect.objectContaining({
        name: 'ChatClientError',
        code: 'INVALID_INPUT',
      }),
    )
  })
})

describe('createApiChatService (mocked fetch / SSE)', () => {
  it('sends POST /api/chat/stream with validated payload and returns done.reply', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      streamResponse([
        { type: 'text_delta', text: '**Namaste!** How can I assist you today?' },
        {
          type: 'done',
          reply: '**Namaste!** How can I assist you today?',
          inferencesUsed: 1,
        },
      ]),
    )
    const service = createApiChatService({ fetchImpl: fetchMock })

    const result = await service.sendMessage({
      language: 'en',
      messages: [
        { role: 'user', content: 'Hi' },
        { role: 'assistant', content: 'Namaste!' },
        { role: 'user', content: 'What can you help me with?' },
      ],
    })

    expect(result).toEqual({ reply: '**Namaste!** How can I assist you today?' })
    expect(fetchMock).toHaveBeenCalledTimes(1)

    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe(CHAT_STREAM_API_ENDPOINT)
    expect(init?.method).toBe('POST')
    expect(init?.headers).toMatchObject({
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    })
    expect(JSON.parse(init?.body as string)).toEqual({
      message: 'What can you help me with?',
      language: 'en',
      history: [
        { role: 'user', content: 'Hi' },
        { role: 'assistant', content: 'Namaste!' },
      ],
    })
  })

  it('handles HTTP 429 and HTTP 503 without retrying or exposing internal provider details', async () => {
    const quotaFetch = vi.fn<typeof fetch>(async () =>
      jsonResponse({ error: 'Upstream secret provider token xyz quota 429' }, 429),
    )
    const quotaService = createApiChatService({ fetchImpl: quotaFetch })

    await expect(
      quotaService.sendMessage({
        language: 'en',
        messages: [{ role: 'user', content: 'Hello' }],
      }),
    ).rejects.toMatchObject({
      name: 'ChatClientError',
      code: 'QUOTA_EXCEEDED',
      status: 429,
    })
    expect(quotaFetch).toHaveBeenCalledTimes(1)

    const disabledFetch = vi.fn<typeof fetch>(async () =>
      jsonResponse({ error: 'AI inference is currently disabled. Host 10.0.0.8' }, 503),
    )
    const disabledService = createApiChatService({ fetchImpl: disabledFetch })

    try {
      await disabledService.sendMessage({
        language: 'hi',
        messages: [{ role: 'user', content: 'नमस्ते' }],
      })
      expect.unreachable('Expected HTTP 503 to reject')
    } catch (error) {
      expect(error).toBeInstanceOf(ChatClientError)
      const clientError = error as ChatClientError
      expect(clientError.code).toBe('SERVICE_UNAVAILABLE')
      expect(clientError.status).toBe(503)
      expect(clientError.message).not.toContain('10.0.0.8')
    }
    expect(disabledFetch).toHaveBeenCalledTimes(1)
  })

  it('accepts optional structured sources from the stream', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      streamResponse([
        { type: 'text_delta', text: 'Cabin baggage is limited to 7 kg in economy.' },
        {
          type: 'sources',
          sources: [
            {
              id: 'baggage:cabin:0',
              title: 'Cabin Baggage',
              url: 'https://www.airindia.com/in/en/book/baggage.html',
              category: 'baggage',
              kind: 'retrieved_reference',
            },
          ],
        },
        {
          type: 'done',
          reply: 'Cabin baggage is limited to 7 kg in economy.',
          inferencesUsed: 3,
          sources: [
            {
              id: 'baggage:cabin:0',
              title: 'Cabin Baggage',
              url: 'https://www.airindia.com/in/en/book/baggage.html',
              category: 'baggage',
              kind: 'retrieved_reference',
            },
          ],
        },
      ]),
    )
    const service = createApiChatService({ fetchImpl: fetchMock })
    const result = await service.sendMessage({
      language: 'en',
      messages: [{ role: 'user', content: 'Cabin baggage allowance?' }],
    })
    expect(result.sources).toHaveLength(1)
    expect(result.sources?.[0]?.kind).toBe('retrieved_reference')
  })

  it('rejects HTTP 502 and non-SSE / incomplete streams as INVALID_RESPONSE', async () => {
    const badResponses: Array<() => Response> = [
      () => jsonResponse({ error: 'Received an invalid response from the AI service.' }, 502),
      () => new Response('<html>Bad Gateway</html>', { status: 200 }),
      () =>
        new Response(JSON.stringify({ reply: 'Not a stream' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      () =>
        new Response(encodeSse([{ type: 'text_delta', text: 'orphan' }]), {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        }),
    ]

    for (const buildResponse of badResponses) {
      const fetchMock = vi.fn<typeof fetch>(async () => buildResponse())
      const service = createApiChatService({ fetchImpl: fetchMock })

      await expect(
        service.sendMessage({
          language: 'en',
          messages: [{ role: 'user', content: 'Hello' }],
        }),
      ).rejects.toMatchObject({
        name: 'ChatClientError',
        code: 'INVALID_RESPONSE',
      })
      expect(fetchMock).toHaveBeenCalledTimes(1)
    }
  })

  it('maps network failures, timeouts, and caller AbortSignal cancellation accurately', async () => {
    // 1. Network failure
    const networkFetch = vi.fn<typeof fetch>(async () => {
      throw new TypeError('Failed to fetch')
    })
    const networkService = createApiChatService({ fetchImpl: networkFetch })

    await expect(
      networkService.sendMessage({
        language: 'en',
        messages: [{ role: 'user', content: 'Hello' }],
      }),
    ).rejects.toMatchObject({
      name: 'ChatClientError',
      code: 'NETWORK_ERROR',
    })
    expect(networkFetch).toHaveBeenCalledTimes(1)

    // 2. Request timeout
    const slowFetch = vi.fn<typeof fetch>(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            'abort',
            () => reject(new DOMException('Aborted', 'AbortError')),
            { once: true },
          )
        }),
    )
    const timeoutService = createApiChatService({ fetchImpl: slowFetch, timeoutMs: 20 })

    await expect(
      timeoutService.sendMessage({
        language: 'en',
        messages: [{ role: 'user', content: 'Hello' }],
      }),
    ).rejects.toMatchObject({
      name: 'ChatClientError',
      code: 'TIMEOUT',
    })

    // 3. Pre-aborted caller signal does not invoke fetch
    const preAbortedController = new AbortController()
    preAbortedController.abort()
    const unusedFetch = vi.fn<typeof fetch>()
    const abortService = createApiChatService({ fetchImpl: unusedFetch })

    await expect(
      abortService.sendMessage(
        { language: 'en', messages: [{ role: 'user', content: 'Hello' }] },
        preAbortedController.signal,
      ),
    ).rejects.toSatisfy(isAbortError)
    expect(unusedFetch).not.toHaveBeenCalled()

    // 4. Mid-flight caller cancellation rejects with AbortError (not NETWORK_ERROR or TIMEOUT)
    const callerController = new AbortController()
    const pendingCall = createApiChatService({
      fetchImpl: slowFetch,
      timeoutMs: 5_000,
    }).sendMessage(
      { language: 'en', messages: [{ role: 'user', content: 'Hello' }] },
      callerController.signal,
    )
    callerController.abort()

    await expect(pendingCall).rejects.toSatisfy(isAbortError)
  })
})
