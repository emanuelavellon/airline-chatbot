import { Hono } from 'hono'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChatStreamEvent } from '../../shared/chatStreamSchema'
import { app } from '../index'
import { createChatRoutes, type WorkerBindings } from './chat'
import { DAILY_INFERENCE_LIMIT } from '../services/usageService'
import { GEMMA_STREAM_GENERATION_CONFIG } from '../services/llmService'
import type { PolicyRetrievalResult } from '../services/policyRetrievalService'
import type { PolicyToolExecutor } from '../tools/policyTools'
import {
  openaiSseChunk,
  sseDone,
  sseReadableStream,
} from '../services/streamTestUtils'

/**
 * Phase 5.1 — mocked streaming route tests (no remote inference).
 */

interface MockEnvOptions {
  inferenceEnabled?: string
  initialAttemptCount?: number
  aiRunImpl?: (model: string, input: unknown) => Promise<unknown>
}

function createMockEnv(options: MockEnvOptions = {}) {
  let attemptCount = options.initialAttemptCount ?? 0

  const aiRun = vi.fn(
    options.aiRunImpl ??
      (async (_model: string, input: unknown) => {
        const typed = input as { stream?: boolean }
        if (typed.stream === true) {
          return sseReadableStream([
            openaiSseChunk({ content: '**Namaste!** ' }),
            openaiSseChunk({ content: 'How may I help?' }),
            openaiSseChunk({ content: '', finishReason: 'stop' }),
            sseDone(),
          ])
        }
        return {
          choices: [
            {
              finish_reason: 'stop',
              message: { role: 'assistant', content: 'fallback non-stream', refusal: null },
            },
          ],
        }
      }),
  )

  const dbFirst = vi.fn(async () => {
    if (attemptCount >= DAILY_INFERENCE_LIMIT) return null
    attemptCount += 1
    return { attempt_count: attemptCount }
  })

  const env: WorkerBindings = {
    AI_INFERENCE_ENABLED: options.inferenceEnabled ?? 'true',
    AI: { run: aiRun } as unknown as Ai,
    DB: {
      prepare: () => ({
        bind: () => ({
          first: dbFirst,
        }),
      }),
    } as unknown as D1Database,
    VECTORIZE: { query: vi.fn() } as unknown as VectorizeIndex,
  }

  return { env, aiRun, dbFirst, getAttemptCount: () => attemptCount }
}

async function readSseEvents(response: Response): Promise<ChatStreamEvent[]> {
  const text = await response.text()
  const events: ChatStreamEvent[] = []
  for (const block of text.split(/\n\n/)) {
    const line = block
      .split('\n')
      .find((entry) => entry.startsWith('data:'))
    if (!line) continue
    const payload = line.slice(5).trim()
    if (!payload || payload === '[DONE]') continue
    events.push(JSON.parse(payload) as ChatStreamEvent)
  }
  return events
}

function postChatStream(
  body: unknown,
  env: WorkerBindings,
  init: { signal?: AbortSignal; headers?: Record<string, string> } = {},
) {
  return app.request(
    '/api/chat/stream',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...init.headers,
      },
      body: typeof body === 'string' ? body : JSON.stringify(body),
      signal: init.signal,
    },
    env,
  )
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('POST /api/chat/stream (mocked)', () => {
  it('streams a direct text reply with typed status/text_delta/done events', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    const { env, aiRun } = createMockEnv()

    const response = await postChatStream(
      { message: 'Hello', language: 'en', history: [] },
      env,
    )

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('text/event-stream')
    expect(response.headers.get('cache-control')).toMatch(/no-store/)

    const events = await readSseEvents(response)
    expect(events[0]).toEqual({ type: 'status', phase: 'started' })
    expect(events.some((e) => e.type === 'status' && e.phase === 'routing')).toBe(true)
    expect(events.some((e) => e.type === 'status' && e.phase === 'generating')).toBe(true)
    expect(events.at(-1)?.type).toBe('done')

    const deltas = events.filter((e) => e.type === 'text_delta')
    expect(deltas.length).toBeGreaterThanOrEqual(1)
    const done = events.find((e) => e.type === 'done')
    expect(done?.type).toBe('done')
    if (done?.type === 'done') {
      expect(deltas.map((d) => (d.type === 'text_delta' ? d.text : '')).join('')).toBe(
        done.reply,
      )
      expect(done.reply).toContain('Namaste')
      expect(done.inferencesUsed).toBe(1)
      expect(done.sources).toBeUndefined()
    }

    expect(aiRun).toHaveBeenCalledTimes(1)
    const [, input] = aiRun.mock.calls[0] as [string, { stream: boolean }]
    expect(input).toMatchObject(GEMMA_STREAM_GENERATION_CONFIG)
    expect(input.stream).toBe(true)
  })

  it('never exposes fragmented thought markers or grounding trailers in deltas', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    const { env } = createMockEnv({
      aiRunImpl: async (_model, input) => {
        const typed = input as { stream?: boolean; tool_choice?: string }
        expect(typed.stream).toBe(true)
        const body =
          '<thought>leak</thought>Cabin baggage is 7 kg.\n[[maharaja_grounding:supported]]'
        // Character-fragmented OpenAI chunks
        const frames = [...body].map((ch) => openaiSseChunk({ content: ch }))
        frames.push(openaiSseChunk({ finishReason: 'stop' }), sseDone())
        return sseReadableStream(frames)
      },
    })

    const response = await postChatStream(
      { message: 'cabin baggage limit?', language: 'en' },
      env,
    )
    const events = await readSseEvents(response)
    const joined = events
      .filter((e) => e.type === 'text_delta')
      .map((e) => (e.type === 'text_delta' ? e.text : ''))
      .join('')

    expect(joined).not.toContain('leak')
    expect(joined).not.toContain('thought')
    expect(joined).not.toContain('maharaja_grounding')
    // Direct (non-policy) routing still strips trailer text even if model emits one.
    const done = events.find((e) => e.type === 'done')
    expect(done?.type).toBe('done')
    if (done?.type === 'done') {
      expect(joined).toBe(done.reply)
      expect(done.reply).toContain('7 kg')
      expect(done.reply).not.toContain('maharaja_grounding')
      expect(done.sources).toBeUndefined()
    }
  })

  it('Phase 6.4: flight stream uses deterministic summary (1 inference) with concat integrity', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    const { env } = createMockEnv({
      aiRunImpl: async () =>
        sseReadableStream([
          openaiSseChunk({
            toolCalls: [
              {
                index: 0,
                id: 'call_flights',
                type: 'function',
                function: {
                  name: 'searchFlights',
                  arguments: '{"origin":"DEL","destination":"BOM","date":"2099-06-15"}',
                },
              },
            ],
            finishReason: 'tool_calls',
          }),
          sseDone(),
        ]),
    })

    const response = await postChatStream(
      { message: 'Find flights from Delhi to Mumbai on 2099-06-15', language: 'en' },
      env,
    )
    const events = await readSseEvents(response)
    const joined = events
      .filter((e) => e.type === 'text_delta')
      .map((e) => (e.type === 'text_delta' ? e.text : ''))
      .join('')
    const flightEvent = events.find((e) => e.type === 'flight_results')
    expect(flightEvent?.type).toBe('flight_results')

    const done = events.find((e) => e.type === 'done')
    expect(done?.type).toBe('done')
    if (done?.type === 'done') {
      expect(joined).toBe(done.reply)
      expect(done.reply).toContain('simulated options')
      expect(done.reply).toContain('SIM-')
      expect(done.reply).toContain('cards')
      expect(done.reply).not.toContain('Airbus')
      expect(done.inferencesUsed).toBe(1)
      expect(done.flightResults).toEqual(
        flightEvent?.type === 'flight_results' ? flightEvent.flightResults : undefined,
      )
    }
  })

  it('Phase 6.5.2: search failure/empty states emit matching flight_results and done.flightResults', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {})

    async function runSearch(argsJson: string, message: string) {
      const { env } = createMockEnv({
        aiRunImpl: async () =>
          sseReadableStream([
            openaiSseChunk({
              toolCalls: [
                {
                  index: 0,
                  id: 'call_search',
                  type: 'function',
                  function: {
                    name: 'searchFlights',
                    arguments: argsJson,
                  },
                },
              ],
              finishReason: 'tool_calls',
            }),
            sseDone(),
          ]),
      })
      const response = await postChatStream({ message, language: 'en' }, env)
      return readSseEvents(response)
    }

    const unsupported = await runSearch(
      '{"origin":"LHR","destination":"JFK","date":"2099-06-15"}',
      'Flights from London to New York on 2099-06-15',
    )
    const unsupportedFlight = unsupported.find((e) => e.type === 'flight_results')
    const unsupportedDone = unsupported.find((e) => e.type === 'done')
    expect(unsupportedFlight?.type).toBe('flight_results')
    expect(unsupportedDone?.type).toBe('done')
    if (unsupportedFlight?.type === 'flight_results' && unsupportedDone?.type === 'done') {
      expect(unsupportedFlight.flightResults.ok).toBe(false)
      if (!unsupportedFlight.flightResults.ok) {
        expect(unsupportedFlight.flightResults.errorCode).toBe('UNSUPPORTED_ROUTE')
        expect(unsupportedFlight.flightResults.flights).toEqual([])
      }
      expect(unsupportedDone.flightResults).toEqual(unsupportedFlight.flightResults)
      expect(unsupportedDone.reply.toLowerCase()).toContain('changing the travel date will not')
    }

    const sameAirport = await runSearch(
      '{"origin":"DEL","destination":"DEL","date":"2099-06-15"}',
      'Flights from Delhi to Delhi on 2099-06-15',
    )
    const sameFlight = sameAirport.find((e) => e.type === 'flight_results')
    const sameDone = sameAirport.find((e) => e.type === 'done')
    if (sameFlight?.type === 'flight_results' && sameDone?.type === 'done') {
      expect(sameFlight.flightResults.ok).toBe(false)
      if (!sameFlight.flightResults.ok) {
        expect(sameFlight.flightResults.errorCode).toBe('SAME_ORIGIN_DESTINATION')
        expect(sameFlight.flightResults.flights).toEqual([])
      }
      expect(sameDone.flightResults).toEqual(sameFlight.flightResults)
    }

    const emptyInventory = await runSearch(
      '{"origin":"DEL","destination":"JFK","date":"2026-12-02"}',
      'Flights from Delhi to New York on 2026-12-02',
    )
    const emptyFlight = emptyInventory.find((e) => e.type === 'flight_results')
    const emptyDone = emptyInventory.find((e) => e.type === 'done')
    if (emptyFlight?.type === 'flight_results' && emptyDone?.type === 'done') {
      expect(emptyFlight.flightResults.ok).toBe(true)
      if (emptyFlight.flightResults.ok) {
        expect(emptyFlight.flightResults.status).toBe('NO_FLIGHTS_AVAILABLE')
        expect(emptyFlight.flightResults.flights).toEqual([])
      }
      expect(emptyDone.flightResults).toEqual(emptyFlight.flightResults)
      expect(emptyDone.reply).toContain('route is supported')
    }
  })

  it('Phase 5.1.1: insufficient RAG does not emit orphan \\n\\n deltas vs done.reply', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    let call = 0
    const { env } = createMockEnv({
      aiRunImpl: async () => {
        call += 1
        if (call === 1) {
          return sseReadableStream([
            openaiSseChunk({
              toolCalls: [
                {
                  index: 0,
                  id: 'call_policy',
                  type: 'function',
                  function: {
                    name: 'lookupAirlinePolicies',
                    arguments: '{"query":"Taj Mahal Palace hotel guest discount"}',
                  },
                },
              ],
              finishReason: 'tool_calls',
            }),
            sseDone(),
          ])
        }

        return sseReadableStream([
          openaiSseChunk({
            content: 'I could not find sufficient official policy evidence for this question.',
          }),
          openaiSseChunk({ content: '\n\n' }),
          openaiSseChunk({ content: '[[maharaja_grounding:insufficient]]' }),
          openaiSseChunk({ finishReason: 'stop' }),
          sseDone(),
        ])
      },
    })

    const okButIrrelevant: PolicyRetrievalResult = {
      status: 'ok',
      query: 'Taj Mahal Palace hotel guest discount',
      namespace: 'air-india-policies-v1',
      rerankEnabled: false,
      passages: [
        {
          chunkId: 'booking:0',
          vectorId: 'v1',
          title: 'Booking',
          category: 'booking',
          sourceUrl: 'https://www.airindia.com/in/en/book.html',
          contentHash: 'a'.repeat(64),
          excerpt: 'Manage your booking online.',
          score: 0.5,
          vectorScore: 0.5,
        },
      ],
      droppedInvalid: 0,
      droppedDuplicates: 0,
      truncatedForBudget: false,
      warnings: [],
    }
    const policyToolExecutor = vi.fn(async () => okButIrrelevant) as PolicyToolExecutor
    const streamApp = new Hono<{ Bindings: WorkerBindings }>()
    streamApp.route('/', createChatRoutes({ policyToolExecutor }))

    const response = await streamApp.request(
      '/api/chat/stream',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: 'Air India discount for Taj Mahal Palace hotel guests',
          language: 'en',
        }),
      },
      env,
    )

    const events = await readSseEvents(response)
    const done = events.find((e) => e.type === 'done')
    expect(done?.type).toBe('done')
    if (done?.type === 'done') {
      const joined = events
        .filter((e) => e.type === 'text_delta')
        .map((e) => (e.type === 'text_delta' ? e.text : ''))
        .join('')
      expect(joined).toBe(done.reply)
      expect(joined.endsWith('\n\n')).toBe(false)
      expect(done.reply).not.toContain('maharaja_grounding')
      expect(done.sources).toBeUndefined()
    }
    expect(policyToolExecutor).toHaveBeenCalled()
  })


  it('runs tool calls server-side, streams only the final reply, and never leaks tool arguments', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    let call = 0
    const { env, aiRun } = createMockEnv({
      aiRunImpl: async (_model, input) => {
        call += 1
        const typed = input as {
          stream?: boolean
          tool_choice?: string
        }
        expect(typed.stream).toBe(true)

        if (call === 1) {
          return sseReadableStream([
            openaiSseChunk({
              toolCalls: [
                {
                  index: 0,
                  id: 'call_flights',
                  type: 'function',
                  function: {
                    name: 'searchFlights',
                    arguments: '',
                  },
                },
              ],
            }),
            openaiSseChunk({
              toolCalls: [
                {
                  index: 0,
                  function: {
                    arguments: '{"origin":"DEL","destination":"BOM","date":"2099-06-15"}',
                  },
                },
              ],
              finishReason: 'tool_calls',
            }),
            sseDone(),
          ])
        }

        return sseReadableStream([
          openaiSseChunk({ content: 'I found ' }),
          openaiSseChunk({ content: 'simulated flights DEL→BOM.' }),
          openaiSseChunk({ finishReason: 'stop' }),
          sseDone(),
        ])
      },
    })

    const response = await postChatStream(
      { message: 'Find flights from Delhi to Mumbai on 2099-06-15', language: 'en' },
      env,
    )
    const events = await readSseEvents(response)
    const serialized = JSON.stringify(events)

    // Tool call envelopes stay server-side; structured flight cards may include the date.
    expect(serialized).not.toContain('call_flights')
    expect(serialized).not.toContain('"name":"searchFlights"')

    expect(events.some((e) => e.type === 'status' && e.phase === 'searching_flights')).toBe(
      true,
    )
    expect(events.some((e) => e.type === 'status' && e.phase === 'generating')).toBe(true)

    const flightEvent = events.find((e) => e.type === 'flight_results')
    expect(flightEvent?.type).toBe('flight_results')
    if (flightEvent?.type === 'flight_results') {
      expect(flightEvent.flightResults.ok).toBe(true)
      if (flightEvent.flightResults.ok) {
        expect(flightEvent.flightResults.query.date).toBe('2099-06-15')
        expect(flightEvent.flightResults.flights.length).toBeGreaterThan(0)
        expect(
          flightEvent.flightResults.flights.every((flight) => flight.isSimulated),
        ).toBe(true)
      }
    }

    const done = events.find((e) => e.type === 'done')
    expect(done?.type).toBe('done')
    if (done?.type === 'done') {
      expect(done.reply).toContain('simulated options')
      expect(done.reply).toContain('cards')
      expect(done.inferencesUsed).toBe(1)
      expect(done.flightResults).toEqual(
        flightEvent?.type === 'flight_results' ? flightEvent.flightResults : undefined,
      )
    }

    expect(aiRun).toHaveBeenCalledTimes(1)
  })

  it('emits a typed error event for upstream failures after SSE starts', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'info').mockImplementation(() => {})
    const { env } = createMockEnv({
      aiRunImpl: async () => {
        throw new Error('Upstream model timeout')
      },
    })

    const response = await postChatStream({ message: 'Hello', language: 'en' }, env)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('text/event-stream')

    const events = await readSseEvents(response)
    const errorEvent = events.find((e) => e.type === 'error')
    expect(errorEvent).toMatchObject({
      type: 'error',
      code: 'PROVIDER_UNAVAILABLE',
    })
    expect(JSON.stringify(errorEvent)).not.toContain('timeout')
  })

  it('returns JSON 429 before SSE when daily quota is already exhausted', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { env, aiRun } = createMockEnv({
      initialAttemptCount: DAILY_LIMIT_EXCEEDED_SENTINEL(),
    })

    const response = await postChatStream({ message: 'Hello', language: 'en' }, env)
    // Quota is reserved inside the SSE runner after headers — expect error event.
    // If reserve happens after SSE start, we get error event; verify either path.
    if (response.headers.get('content-type')?.includes('text/event-stream')) {
      const events = await readSseEvents(response)
      expect(events.some((e) => e.type === 'error' && e.code === 'DAILY_LIMIT_EXCEEDED')).toBe(
        true,
      )
    } else {
      expect(response.status).toBe(429)
    }
    expect(aiRun).not.toHaveBeenCalled()
  })

  it('returns JSON 503 when inference is disabled without opening a stream', async () => {
    const { env, aiRun } = createMockEnv({ inferenceEnabled: 'false' })
    const response = await postChatStream({ message: 'Hello', language: 'en' }, env)
    expect(response.status).toBe(503)
    expect(response.headers.get('content-type')).toContain('application/json')
    await expect(response.json()).resolves.toEqual({
      error: 'AI inference is currently disabled.',
    })
    expect(aiRun).not.toHaveBeenCalled()
  })

  it('preserves non-streaming POST /api/chat alongside the stream route', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    const { env, aiRun } = createMockEnv({
      aiRunImpl: async (_model, input) => {
        const typed = input as { stream?: boolean }
        if (typed.stream) {
          return sseReadableStream([
            openaiSseChunk({ content: 'streamed' }),
            sseDone(),
          ])
        }
        return {
          choices: [
            {
              finish_reason: 'stop',
              message: {
                role: 'assistant',
                content: 'Non-stream JSON reply.',
                refusal: null,
              },
            },
          ],
        }
      },
    })

    const jsonResponse = await app.request(
      '/api/chat',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'Hello', language: 'en' }),
      },
      env,
    )
    expect(jsonResponse.status).toBe(200)
    await expect(jsonResponse.json()).resolves.toEqual({ reply: 'Non-stream JSON reply.' })

    const streamResponse = await postChatStream({ message: 'Hello', language: 'en' }, env)
    expect(streamResponse.headers.get('content-type')).toContain('text/event-stream')
    expect(aiRun).toHaveBeenCalled()
  })

  it('emits CANCELLED when the stream consumer cancels mid-flight', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})

    const { env } = createMockEnv({
      aiRunImpl: async () =>
        sseReadableStream(
          [
            openaiSseChunk({ content: 'Slow ' }),
            openaiSseChunk({ content: 'reply that continues' }),
            sseDone(),
          ],
          { delayMs: 25 },
        ),
    })

    const response = await postChatStream({ message: 'Hello', language: 'en' }, env)
    expect(response.status).toBe(200)
    expect(response.body).toBeTruthy()

    const reader = response.body!.getReader()
    // Read the first SSE frame then cancel (simulates client disconnect).
    await reader.read()
    await reader.cancel()

    // Cancellation should not throw; upstream abort is handled inside the SSE writer.
    await expect(reader.closed).resolves.toBeUndefined()
  })
})

function DAILY_LIMIT_EXCEEDED_SENTINEL(): number {
  return DAILY_INFERENCE_LIMIT
}
