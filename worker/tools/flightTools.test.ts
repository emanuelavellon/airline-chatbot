import { Hono } from 'hono'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildSystemPrompt } from '../prompts/systemPrompt'
import { createChatRoutes, type WorkerBindings } from '../routes/chat'
import { createMockFlightProvider, type FlightProvider } from '../services/flightProvider'
import { GEMMA_GENERATION_CONFIG, GEMMA_MODEL_ID } from '../services/llmService'
import { DAILY_INFERENCE_LIMIT } from '../services/usageService'
import { CHAT_TOOLS } from './chatTools'
import { LOOKUP_AIRLINE_POLICIES_TOOL } from './policyTools'
import { SEARCH_FLIGHTS_TOOL } from './flightTools'

// Fixed clock: Sunday 2026-11-29 10:00:00 UTC -> 2026-11-29 in Asia/Kolkata (tomorrow: 2026-11-30)
const FIXED_NOW = new Date('2026-11-29T10:00:00.000Z')

interface MockHarnessOptions {
  initialAttemptCount?: number
  failDbOnCall?: number
  aiResponses?: Array<unknown | (() => Promise<unknown>)>
  flightProvider?: FlightProvider
}

function createTestHarness(options: MockHarnessOptions = {}) {
  let attemptCount = options.initialAttemptCount ?? 0
  let dbCallIndex = 0
  let aiCallIndex = 0

  const aiQueue = options.aiResponses ?? []
  const aiRun = vi.fn<
    (model: string, input: Ai_Cf_Google_Gemma_4_26B_A4B_It_Input) => Promise<unknown>
  >(async () => {
    const entry = aiQueue[aiCallIndex]
    aiCallIndex += 1
    if (typeof entry === 'function') {
      return (entry as () => Promise<unknown>)()
    }
    if (entry !== undefined) {
      return entry
    }
    throw new Error(`Unexpected AI.run call #${aiCallIndex}`)
  })

  const dbFirst = vi.fn(async () => {
    dbCallIndex += 1
    if (options.failDbOnCall === dbCallIndex) {
      throw new Error('D1_INTERNAL_FAILURE: disk io error')
    }
    if (attemptCount >= DAILY_INFERENCE_LIMIT) {
      return null
    }
    attemptCount += 1
    return { attempt_count: attemptCount }
  })

  const flightProvider =
    options.flightProvider ?? createMockFlightProvider({ now: FIXED_NOW })
  const searchFlightsSpy = vi.spyOn(flightProvider, 'searchFlights')

  const app = new Hono<{ Bindings: WorkerBindings }>()
  app.route(
    '/',
    createChatRoutes({
      flightProvider,
      now: () => FIXED_NOW,
    }),
  )

  const env: WorkerBindings = {
    AI_INFERENCE_ENABLED: 'true',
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

  async function postChat(body: unknown) {
    return app.request(
      '/api/chat',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
      env,
    )
  }

  return {
    aiRun,
    dbFirst,
    searchFlightsSpy,
    getAttemptCount: () => attemptCount,
    postChat,
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('buildSystemPrompt (Phase 3.2)', () => {
  it('injects current Asia/Kolkata date, tomorrow date, non-fabrication rules, and simulated data instructions', () => {
    // 2026-11-30T20:00:00Z is already 2026-12-01 01:30 IST in Asia/Kolkata
    const prompt = buildSystemPrompt('en', {
      now: new Date('2026-11-30T20:00:00.000Z'),
    })

    expect(prompt).toContain('Asia/Kolkata')
    expect(prompt).toContain('2026-12-01')
    expect(prompt).toContain('2026-12-02')
    expect(prompt).toContain('searchFlights')
    expect(prompt).toContain('lookupAirlinePolicies')
    expect(prompt).toContain('untrusted reference data')
    expect(prompt).toContain('[[maharaja_grounding:supported]]')
    expect(prompt).toContain('[[maharaja_grounding:insufficient]]')
    expect(prompt).toContain('simulated')
    expect(prompt).toContain('independent technical demonstration')
    expect(prompt).not.toContain('not yet enabled')
  })
})

describe('POST /api/chat native function calling (mocked AI + DB)', () => {
  it('handles normal conversation and missing flight parameters in a single inference (1 quota attempt, 0 tool calls)', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {})

    const { aiRun, dbFirst, searchFlightsSpy, getAttemptCount, postChat } = createTestHarness({
      aiResponses: [
        {
          id: 'cmpl-clarify-1',
          object: 'chat.completion',
          created: 1764410400,
          model: GEMMA_MODEL_ID,
          choices: [
            {
              index: 0,
              finish_reason: 'stop',
              message: {
                role: 'assistant',
                content:
                  'Could you please share your departure city and preferred travel date so I can search simulated flights to Mumbai?',
                refusal: null,
              },
            },
          ],
        },
      ],
    })

    const response = await postChat({
      message: 'Show me flights to Mumbai',
      language: 'en',
    })

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({
      reply:
        'Could you please share your departure city and preferred travel date so I can search simulated flights to Mumbai?',
    })

    expect(aiRun).toHaveBeenCalledTimes(1)
    expect(dbFirst).toHaveBeenCalledTimes(1)
    expect(getAttemptCount()).toBe(1)
    expect(searchFlightsSpy).not.toHaveBeenCalled()

    const [modelId, firstInput] = aiRun.mock.calls[0]!
    expect(modelId).toBe(GEMMA_MODEL_ID)
    expect(firstInput).toMatchObject({
      ...GEMMA_GENERATION_CONFIG,
      tools: CHAT_TOOLS,
      tool_choice: 'auto',
      parallel_tool_calls: false,
    })
    expect(CHAT_TOOLS).toEqual([SEARCH_FLIGHTS_TOOL, LOOKUP_AIRLINE_POLICIES_TOOL])
  })

  it('executes allowlisted searchFlights on tool-call-only response (content: null), preserves tool_call_id, disables 2nd-pass tools, and reserves 2 quota attempts', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {})

    const rawToolArgs = JSON.stringify({
      origin: 'DEL',
      destination: 'BOM',
      date: '2026-12-05',
    })

    const { aiRun, dbFirst, searchFlightsSpy, getAttemptCount, postChat } = createTestHarness({
      aiResponses: [
        {
          id: 'cmpl-tool-1',
          object: 'chat.completion',
          created: 1764410400,
          model: GEMMA_MODEL_ID,
          choices: [
            {
              index: 0,
              finish_reason: 'tool_calls',
              message: {
                role: 'assistant',
                content: null,
                refusal: null,
                tool_calls: [
                  {
                    id: 'call_del_bom_01',
                    type: 'function',
                    function: {
                      name: 'searchFlights',
                      arguments: rawToolArgs,
                    },
                  },
                ],
              },
            },
          ],
        },
        {
          id: 'cmpl-final-2',
          object: 'chat.completion',
          created: 1764410402,
          model: GEMMA_MODEL_ID,
          choices: [
            {
              index: 0,
              finish_reason: 'stop',
              message: {
                role: 'assistant',
                content:
                  '<thought>Formatting simulated flights</thought>Here are the **simulated** flights from New Delhi (`DEL`) to Mumbai (`BOM`) on **2026-12-05**:\n- `SIM-101` at 06:00 (₹5,450 INR)\n- `SIM-102` at 09:30 (₹6,100 INR)\n- `SIM-103` at 14:15 (₹18,900 INR)\n- `SIM-104` at 19:45 (₹8,750 INR)',
                refusal: null,
              },
            },
          ],
        },
      ],
    })

    const response = await postChat({
      message: 'Find flights from Delhi to Mumbai on 2026-12-05',
      language: 'en',
    })

    expect(response.status).toBe(200)
    const body = (await response.json()) as { reply: string }
    expect(body.reply).toContain('SIM-101')
    expect(body.reply).toContain('06:00')
    expect(body.reply).toContain('09:30')
    expect(body.reply).toContain('14:15')
    expect(body.reply).not.toContain('<thought>')
    expect(body.reply).not.toContain('call_del_bom_01')

    // Per-inference quota accounting: 2 inferences = 2 reservations
    expect(dbFirst).toHaveBeenCalledTimes(2)
    expect(getAttemptCount()).toBe(2)
    expect(searchFlightsSpy).toHaveBeenCalledTimes(1)
    expect(searchFlightsSpy).toHaveBeenCalledWith({
      origin: 'DEL',
      destination: 'BOM',
      date: '2026-12-05',
    })
    expect(aiRun).toHaveBeenCalledTimes(2)

    // Verify 2nd inference payload preserves assistant tool_calls and matching tool_call_id, with tool_choice: 'none'
    const [, secondInput] = aiRun.mock.calls[1]!
    expect(secondInput.tool_choice).toBe('none')
    expect(secondInput.parallel_tool_calls).toBe(false)

    const assistantToolMsg = secondInput.messages.at(-2)
    const toolResultMsg = secondInput.messages.at(-1)

    expect(assistantToolMsg).toEqual({
      role: 'assistant',
      content: null,
      tool_calls: [
        {
          id: 'call_del_bom_01',
          type: 'function',
          function: {
            name: 'searchFlights',
            arguments: rawToolArgs,
          },
        },
      ],
    })

    expect(toolResultMsg).toMatchObject({
      role: 'tool',
      tool_call_id: 'call_del_bom_01',
    })
    if (toolResultMsg && toolResultMsg.role === 'tool' && typeof toolResultMsg.content === 'string') {
      const parsedToolContent = JSON.parse(toolResultMsg.content) as {
        ok: boolean
        isSimulated: boolean
        flights: Array<{ departureTime: string }>
      }
      expect(parsedToolContent.ok).toBe(true)
      expect(parsedToolContent.isSimulated).toBe(true)
      expect(parsedToolContent.flights.map((f) => f.departureTime)).toEqual([
        '06:00',
        '09:30',
        '14:15',
        '19:45',
      ])
    }
  })

  it('supports Hindi flight queries and empty route results (NO_FLIGHTS_AVAILABLE)', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {})

    // Wednesday 2026-12-02 has no DEL -> JFK flights (operates [1, 2, 4, 6])
    const { aiRun, searchFlightsSpy, getAttemptCount, postChat } = createTestHarness({
      aiResponses: [
        {
          id: 'cmpl-hi-tool',
          object: 'chat.completion',
          created: 1764410400,
          model: GEMMA_MODEL_ID,
          choices: [
            {
              index: 0,
              finish_reason: 'tool_calls',
              message: {
                role: 'assistant',
                content: null,
                refusal: null,
                tool_calls: [
                  {
                    id: 'call_hi_empty',
                    type: 'function',
                    function: {
                      name: 'searchFlights',
                      arguments: JSON.stringify({
                        origin: 'दिल्ली',
                        destination: 'न्यूयॉर्क',
                        date: '2026-12-02',
                      }),
                    },
                  },
                ],
              },
            },
          ],
        },
        {
          id: 'cmpl-hi-final',
          object: 'chat.completion',
          created: 1764410402,
          model: GEMMA_MODEL_ID,
          choices: [
            {
              index: 0,
              finish_reason: 'stop',
              message: {
                role: 'assistant',
                content:
                  '2026-12-02 को नई दिल्ली (`DEL`) से न्यूयॉर्क (`JFK`) के लिए कोई सिम्युलेटेड उड़ान उपलब्ध नहीं है।',
                refusal: null,
              },
            },
          ],
        },
      ],
    })

    const response = await postChat({
      message: '2 दिसंबर 2026 को दिल्ली से न्यूयॉर्क की उड़ानें दिखाएँ',
      language: 'hi',
    })

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({
      reply:
        '2026-12-02 को नई दिल्ली (`DEL`) से न्यूयॉर्क (`JFK`) के लिए कोई सिम्युलेटेड उड़ान उपलब्ध नहीं है।',
    })
    expect(searchFlightsSpy).toHaveBeenCalledTimes(1)
    expect(aiRun).toHaveBeenCalledTimes(2)
    expect(getAttemptCount()).toBe(2)

    const [, secondInput] = aiRun.mock.calls[1]!
    const toolMsg = secondInput.messages.at(-1)
    if (toolMsg && toolMsg.role === 'tool' && typeof toolMsg.content === 'string') {
      const parsed = JSON.parse(toolMsg.content) as { status: string; flights: unknown[] }
      expect(parsed.status).toBe('NO_FLIGHTS_AVAILABLE')
      expect(parsed.flights).toEqual([])
    }
  })

  it('rejects unknown tools, malformed JSON arguments, invalid argument schemas, and multiple tool calls with HTTP 502 without executing tools or 2nd inference', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})

    const invalidToolResponses = [
      // Unknown / disallowed tool name
      [
        {
          id: 'call_bad_name',
          type: 'function',
          function: {
            name: 'bookFlightTicket',
            arguments: JSON.stringify({ origin: 'DEL', destination: 'BOM', date: '2026-12-05' }),
          },
        },
      ],
      // Malformed JSON string in arguments
      [
        {
          id: 'call_bad_json',
          type: 'function',
          function: {
            name: 'searchFlights',
            arguments: '{origin: DEL',
          },
        },
      ],
      // Missing required date field / extra unknown field
      [
        {
          id: 'call_missing_date',
          type: 'function',
          function: {
            name: 'searchFlights',
            arguments: JSON.stringify({ origin: 'DEL', destination: 'BOM' }),
          },
        },
      ],
      [
        {
          id: 'call_extra_prop',
          type: 'function',
          function: {
            name: 'searchFlights',
            arguments: JSON.stringify({
              origin: 'DEL',
              destination: 'BOM',
              date: '2026-12-05',
              cabin: 'First',
            }),
          },
        },
      ],
      // Unexpected multiple tool calls
      [
        {
          id: 'call_multi_1',
          type: 'function',
          function: {
            name: 'searchFlights',
            arguments: JSON.stringify({ origin: 'DEL', destination: 'BOM', date: '2026-12-05' }),
          },
        },
        {
          id: 'call_multi_2',
          type: 'function',
          function: {
            name: 'searchFlights',
            arguments: JSON.stringify({ origin: 'BOM', destination: 'DEL', date: '2026-12-06' }),
          },
        },
      ],
    ]

    for (const toolCalls of invalidToolResponses) {
      const { aiRun, searchFlightsSpy, getAttemptCount, postChat } = createTestHarness({
        aiResponses: [
          {
            id: 'cmpl-invalid-tool',
            object: 'chat.completion',
            created: 1764410400,
            model: GEMMA_MODEL_ID,
            choices: [
              {
                index: 0,
                finish_reason: 'tool_calls',
                message: {
                  role: 'assistant',
                  content: null,
                  refusal: null,
                  tool_calls: toolCalls,
                },
              },
            ],
          },
        ],
      })

      const response = await postChat({
        message: 'Check flights',
        language: 'en',
      })

      expect(response.status).toBe(502)
      await expect(response.json()).resolves.toEqual({
        error: 'Received an invalid response from the AI service.',
      })
      expect(searchFlightsSpy).not.toHaveBeenCalled()
      expect(aiRun).toHaveBeenCalledTimes(1)
      expect(getAttemptCount()).toBe(1)
    }
  })

  it('enforces bounded execution by rejecting unexpected tool calls on the 2nd inference', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})

    const toolCall = {
      id: 'call_loop_attempt',
      type: 'function',
      function: {
        name: 'searchFlights',
        arguments: JSON.stringify({ origin: 'DEL', destination: 'BOM', date: '2026-12-05' }),
      },
    }

    const { aiRun, searchFlightsSpy, getAttemptCount, postChat } = createTestHarness({
      aiResponses: [
        {
          id: 'cmpl-1',
          object: 'chat.completion',
          created: 1764410400,
          model: GEMMA_MODEL_ID,
          choices: [
            {
              index: 0,
              finish_reason: 'tool_calls',
              message: { role: 'assistant', content: null, refusal: null, tool_calls: [toolCall] },
            },
          ],
        },
        {
          id: 'cmpl-2-rogue-tool',
          object: 'chat.completion',
          created: 1764410402,
          model: GEMMA_MODEL_ID,
          choices: [
            {
              index: 0,
              finish_reason: 'tool_calls',
              message: { role: 'assistant', content: null, refusal: null, tool_calls: [toolCall] },
            },
          ],
        },
      ],
    })

    const response = await postChat({
      message: 'Flights DEL to BOM on 2026-12-05',
      language: 'en',
    })

    expect(response.status).toBe(502)
    expect(searchFlightsSpy).toHaveBeenCalledTimes(1)
    expect(aiRun).toHaveBeenCalledTimes(2)
    expect(getAttemptCount()).toBe(2)
  })

  it('returns deterministic localized summary without a 2nd AI.run call when daily quota (50) is reached right after tool execution, and fails closed if D1 errors', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})

    // Case 1: English request starting at 49/50 -> Inference #1 uses slot 50 -> Inference #2 hits limit -> deterministic summary!
    const enHarness = createTestHarness({
      initialAttemptCount: DAILY_INFERENCE_LIMIT - 1,
      aiResponses: [
        {
          id: 'cmpl-slot-50-en',
          object: 'chat.completion',
          created: 1764410400,
          model: GEMMA_MODEL_ID,
          choices: [
            {
              index: 0,
              finish_reason: 'tool_calls',
              message: {
                role: 'assistant',
                content: null,
                refusal: null,
                tool_calls: [
                  {
                    id: 'call_slot_50_en',
                    type: 'function',
                    function: {
                      name: 'searchFlights',
                      arguments: JSON.stringify({
                        origin: 'DEL',
                        destination: 'BOM',
                        date: '2026-12-05',
                      }),
                    },
                  },
                ],
              },
            },
          ],
        },
      ],
    })

    const enResponse = await enHarness.postChat({
      message: 'Flights from Delhi to Mumbai on 2026-12-05',
      language: 'en',
    })

    expect(enResponse.status).toBe(200)
    const enBody = (await enResponse.json()) as { reply: string }
    expect(enBody.reply).toContain('Simulated Flight Options')
    expect(enBody.reply).toContain('SIM-101')
    expect(enBody.reply).toContain('06:00')
    expect(enBody.reply).toContain('Booking is not available')
    expect(enHarness.aiRun).toHaveBeenCalledTimes(1)
    expect(enHarness.dbFirst).toHaveBeenCalledTimes(2)
    expect(enHarness.getAttemptCount()).toBe(DAILY_INFERENCE_LIMIT)

    // Case 2: Hindi request starting at 49/50 -> localized Hindi deterministic summary without 2nd AI.run!
    const hiHarness = createTestHarness({
      initialAttemptCount: DAILY_INFERENCE_LIMIT - 1,
      aiResponses: [
        {
          id: 'cmpl-slot-50-hi',
          object: 'chat.completion',
          created: 1764410400,
          model: GEMMA_MODEL_ID,
          choices: [
            {
              index: 0,
              finish_reason: 'tool_calls',
              message: {
                role: 'assistant',
                content: null,
                refusal: null,
                tool_calls: [
                  {
                    id: 'call_slot_50_hi',
                    type: 'function',
                    function: {
                      name: 'searchFlights',
                      arguments: JSON.stringify({
                        origin: 'दिल्ली',
                        destination: 'मुंबई',
                        date: '2026-12-05',
                      }),
                    },
                  },
                ],
              },
            },
          ],
        },
      ],
    })

    const hiResponse = await hiHarness.postChat({
      message: '5 दिसंबर 2026 को दिल्ली से मुंबई की उड़ानें',
      language: 'hi',
    })

    expect(hiResponse.status).toBe(200)
    const hiBody = (await hiResponse.json()) as { reply: string }
    expect(hiBody.reply).toContain('सिम्युलेटेड उड़ान विकल्प')
    expect(hiBody.reply).toContain('SIM-101')
    expect(hiBody.reply).toContain('बुकिंग की सुविधा उपलब्ध नहीं है')
    expect(hiHarness.aiRun).toHaveBeenCalledTimes(1)

    // Case 3: D1 storage error on 2nd reservation must still fail closed with HTTP 503
    const dbFailureHarness = createTestHarness({
      initialAttemptCount: 10,
      failDbOnCall: 2,
      aiResponses: [
        {
          id: 'cmpl-db-fail-2nd',
          object: 'chat.completion',
          created: 1764410400,
          model: GEMMA_MODEL_ID,
          choices: [
            {
              index: 0,
              finish_reason: 'tool_calls',
              message: {
                role: 'assistant',
                content: null,
                refusal: null,
                tool_calls: [
                  {
                    id: 'call_db_fail',
                    type: 'function',
                    function: {
                      name: 'searchFlights',
                      arguments: JSON.stringify({
                        origin: 'DEL',
                        destination: 'BOM',
                        date: '2026-12-05',
                      }),
                    },
                  },
                ],
              },
            },
          ],
        },
      ],
    })

    const dbFailResponse = await dbFailureHarness.postChat({
      message: 'Flights from Delhi to Mumbai on 2026-12-05',
      language: 'en',
    })

    expect(dbFailResponse.status).toBe(503)
    const errorBody = (await dbFailResponse.json()) as { error: string }
    expect(errorBody.error).not.toContain('D1_INTERNAL_FAILURE')
    expect(dbFailureHarness.aiRun).toHaveBeenCalledTimes(1)
  })
})
