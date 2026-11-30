import { describe, expect, it, vi } from 'vitest'
import type { ChatStreamEvent } from '../../shared/chatStreamSchema'
import {
  CHAT_STREAM_API_ENDPOINT,
  ChatClientError,
  consumeChatSseStream,
  createApiChatService,
  isAbortError,
  mapStreamErrorCode,
} from './apiChatService'

function encodeSse(events: ChatStreamEvent[]): string {
  return events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('')
}

function streamResponse(events: ChatStreamEvent[], init: ResponseInit = {}): Response {
  return new Response(encodeSse(events), {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      ...(init.headers ?? {}),
    },
    ...init,
  })
}

function sseBody(events: ChatStreamEvent[]): ReadableStream<Uint8Array> {
  return new Blob([encodeSse(events)], { type: 'text/event-stream' }).stream()
}

describe('mapStreamErrorCode', () => {
  it('maps SSE error codes onto UI ChatErrorCode values', () => {
    expect(mapStreamErrorCode('DAILY_LIMIT_EXCEEDED')).toBe('QUOTA_EXCEEDED')
    expect(mapStreamErrorCode('PROVIDER_QUOTA_EXCEEDED')).toBe('QUOTA_EXCEEDED')
    expect(mapStreamErrorCode('INFERENCE_DISABLED')).toBe('SERVICE_UNAVAILABLE')
    expect(mapStreamErrorCode('INVALID_UPSTREAM_RESPONSE')).toBe('INVALID_RESPONSE')
    expect(mapStreamErrorCode('VALIDATION_ERROR')).toBe('INVALID_INPUT')
  })
})

describe('consumeChatSseStream', () => {
  it('accumulates deltas, surfaces status/sources, and requires delta === done.reply', async () => {
    const statuses: string[] = []
    const deltas: string[] = []
    const body = sseBody([
      { type: 'status', phase: 'started' },
      { type: 'status', phase: 'generating' },
      { type: 'text_delta', text: 'Cabin ' },
      { type: 'text_delta', text: 'baggage' },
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
      {
        type: 'done',
        reply: 'Cabin baggage',
        inferencesUsed: 3,
        sources: [
          {
            id: 'baggage:cabin:0',
            title: 'Cabin Baggage',
            url: 'https://www.airindia.com/in/en/book/baggage.html',
            kind: 'retrieved_reference',
          },
        ],
      },
    ])

    const result = await consumeChatSseStream(body, {
      onStatus: (phase) => statuses.push(phase),
      onTextDelta: (text) => deltas.push(text),
    })

    expect(statuses).toEqual(['started', 'generating'])
    expect(deltas.join('')).toBe('Cabin baggage')
    expect(result).toEqual({
      reply: 'Cabin baggage',
      sources: [
        {
          id: 'baggage:cabin:0',
          title: 'Cabin Baggage',
          url: 'https://www.airindia.com/in/en/book/baggage.html',
          kind: 'retrieved_reference',
        },
      ],
    })
  })

  it('surfaces failure flight_results consistently with done.flightResults without requiring cards', async () => {
    const failureResults = {
      ok: false as const,
      errorCode: 'UNSUPPORTED_ROUTE' as const,
      message: 'No direct simulated route.',
      isSimulated: true as const,
      disclaimer: 'SIMULATED FLIGHT DATA: demo only.',
      referenceTimezone: 'Asia/Kolkata' as const,
      supportedAirports: ['DEL', 'BOM', 'BLR', 'LHR', 'JFK', 'DXB'] as Array<
        'DEL' | 'BOM' | 'BLR' | 'LHR' | 'JFK' | 'DXB'
      >,
      flights: [] as [],
    }

    const received: unknown[] = []
    const body = sseBody([
      { type: 'status', phase: 'searching_flights' },
      { type: 'flight_results', flightResults: failureResults },
      {
        type: 'text_delta',
        text: 'No direct simulated flights. Outside the simulated network.',
      },
      {
        type: 'done',
        reply: 'No direct simulated flights. Outside the simulated network.',
        flightResults: failureResults,
        inferencesUsed: 1,
      },
    ])

    const result = await consumeChatSseStream(body, {
      onFlightResults: (next) => received.push(next),
    })

    expect(received).toEqual([failureResults])
    expect(result.flightResults).toEqual(failureResults)
    expect(result.flightResults?.ok).toBe(false)
  })

  it('surfaces structured flight_results consistently with done.flightResults', async () => {
    const flightResults = {
      ok: true as const,
      status: 'FLIGHTS_FOUND' as const,
      isSimulated: true as const,
      disclaimer: 'SIMULATED FLIGHT DATA: demo only.',
      referenceTimezone: 'Asia/Kolkata' as const,
      currency: 'INR' as const,
      query: {
        origin: {
          code: 'DEL' as const,
          city: 'New Delhi',
          name: 'Indira Gandhi International Airport',
          country: 'India',
          timezone: 'Asia/Kolkata',
        },
        destination: {
          code: 'BOM' as const,
          city: 'Mumbai',
          name: 'Chhatrapati Shivaji Maharaj International Airport',
          country: 'India',
          timezone: 'Asia/Kolkata',
        },
        date: '2099-06-15',
      },
      flights: [
        {
          isSimulated: true as const,
          flightNumber: 'SIM-102',
          origin: 'DEL' as const,
          originCity: 'New Delhi',
          destination: 'BOM' as const,
          destinationCity: 'Mumbai',
          departureDate: '2099-06-15',
          arrivalDate: '2099-06-15',
          departureTime: '09:30',
          arrivalTime: '11:45',
          arrivalDayOffset: 0,
          duration: '2h 15m',
          durationMinutes: 135,
          aircraft: 'Airbus A320neo',
          priceInr: 6200,
          currency: 'INR' as const,
          cabinClass: 'Economy' as const,
          availableSeats: 18,
        },
      ],
    }

    const received: unknown[] = []
    const body = sseBody([
      { type: 'status', phase: 'searching_flights' },
      { type: 'flight_results', flightResults },
      { type: 'text_delta', text: 'Found SIM-102 at 09:30.' },
      {
        type: 'done',
        reply: 'Found SIM-102 at 09:30.',
        flightResults,
        inferencesUsed: 2,
      },
    ])

    const result = await consumeChatSseStream(body, {
      onFlightResults: (next) => received.push(next),
    })

    expect(received).toEqual([flightResults])
    expect(result).toEqual({
      reply: 'Found SIM-102 at 09:30.',
      flightResults,
    })
  })

  it('rejects integrity mismatches and ignores unknown event types', async () => {
    const mismatched = sseBody([
      { type: 'text_delta', text: 'Hello' },
      { type: 'done', reply: 'Hello!', inferencesUsed: 1 },
    ])

    await expect(consumeChatSseStream(mismatched)).rejects.toMatchObject({
      code: 'INVALID_RESPONSE',
    })

    const withUnknown = new Blob([
      'data: {"type":"ping"}\n\n' +
        'data: {"type":"text_delta","text":"Ok"}\n\n' +
        'data: {"type":"done","reply":"Ok","inferencesUsed":1}\n\n',
    ]).stream()

    await expect(consumeChatSseStream(withUnknown)).resolves.toEqual({ reply: 'Ok' })
  })

  it('maps typed stream error events and CANCELLED to abort', async () => {
    const quota = sseBody([
      {
        type: 'error',
        code: 'DAILY_LIMIT_EXCEEDED',
        message: 'Daily inference limit reached.',
      },
    ])

    await expect(consumeChatSseStream(quota)).rejects.toMatchObject({
      name: 'ChatClientError',
      code: 'QUOTA_EXCEEDED',
    })

    const cancelled = sseBody([
      { type: 'error', code: 'CANCELLED', message: 'Request was cancelled.' },
    ])

    await expect(consumeChatSseStream(cancelled)).rejects.toSatisfy(isAbortError)
  })
})

describe('createApiChatService (streaming)', () => {
  it('POSTs to /api/chat/stream and delivers progressive callbacks without artificial delay', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      streamResponse([
        { type: 'status', phase: 'routing' },
        { type: 'text_delta', text: 'Namaste' },
        { type: 'text_delta', text: '!' },
        { type: 'done', reply: 'Namaste!', inferencesUsed: 1 },
      ]),
    )
    const service = createApiChatService({ fetchImpl: fetchMock })
    const deltas: string[] = []
    const phases: string[] = []

    const result = await service.sendMessage(
      { language: 'en', messages: [{ role: 'user', content: 'Hello' }] },
      undefined,
      {
        onStatus: (phase) => phases.push(phase),
        onTextDelta: (text) => deltas.push(text),
      },
    )

    expect(result).toEqual({ reply: 'Namaste!' })
    expect(deltas).toEqual(['Namaste', '!'])
    expect(phases).toEqual(['routing'])

    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe(CHAT_STREAM_API_ENDPOINT)
    expect(init?.method).toBe('POST')
    expect(init?.headers).toMatchObject({
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    })
  })

  it('maps JSON pre-flight failures and preserves AbortSignal cancellation mid-stream', async () => {
    const disabledFetch = vi.fn<typeof fetch>(async () =>
      new Response(JSON.stringify({ error: 'AI inference is currently disabled.' }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      }),
    )

    await expect(
      createApiChatService({ fetchImpl: disabledFetch }).sendMessage({
        language: 'en',
        messages: [{ role: 'user', content: 'Hi' }],
      }),
    ).rejects.toMatchObject({
      name: 'ChatClientError',
      code: 'SERVICE_UNAVAILABLE',
      status: 503,
    })

    const abortController = new AbortController()
    const slowStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          new TextEncoder().encode(
            'data: {"type":"text_delta","text":"partial"}\n\n',
          ),
        )
        abortController.signal.addEventListener(
          'abort',
          () => {
            controller.error(new DOMException('Aborted', 'AbortError'))
          },
          { once: true },
        )
      },
    })

    const pending = createApiChatService({
      fetchImpl: vi.fn(async () =>
        new Response(slowStream, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        }),
      ),
      timeoutMs: 30_000,
    }).sendMessage(
      { language: 'en', messages: [{ role: 'user', content: 'Hi' }] },
      abortController.signal,
    )

    abortController.abort()
    await expect(pending).rejects.toSatisfy(isAbortError)
  })

  it('rejects non-SSE success responses as INVALID_RESPONSE', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      new Response(JSON.stringify({ reply: 'Not a stream' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    )

    await expect(
      createApiChatService({ fetchImpl: fetchMock }).sendMessage({
        language: 'en',
        messages: [{ role: 'user', content: 'Hi' }],
      }),
    ).rejects.toBeInstanceOf(ChatClientError)
  })
})
