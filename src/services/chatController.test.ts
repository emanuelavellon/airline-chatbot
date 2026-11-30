import { afterEach, describe, expect, it, vi } from 'vitest'
import { getTranslations, translations } from '../i18n/translations'
import type { ChatErrorCode, ChatFlightResults, ChatRequest, ChatResponse } from '../types/chat'
import { ChatClientError } from './apiChatService'
import { createChatController } from './chatController'
import {
  createChatService,
  MAX_MESSAGE_LENGTH,
  resolveChatServiceMode,
  type ChatService,
} from './chatService'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('resolveChatServiceMode & service selection', () => {
  it('selects mock mode for default local dev and api mode for dev:ai and production builds', () => {
    // npm run dev
    expect(resolveChatServiceMode({ VITE_CHAT_SERVICE_MODE: 'mock', PROD: false })).toBe('mock')
    expect(resolveChatServiceMode({ PROD: false })).toBe('mock')

    // npm run dev:ai
    expect(resolveChatServiceMode({ VITE_CHAT_SERVICE_MODE: 'api', PROD: false })).toBe('api')

    // npm run build (production)
    expect(resolveChatServiceMode({ PROD: true })).toBe('api')
    expect(resolveChatServiceMode({ VITE_CHAT_SERVICE_MODE: 'api', PROD: true })).toBe('api')
  })

  it('does not silently fall back to mock responses when the real API fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ error: 'AI inference is currently disabled.' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    )

    const apiService = createChatService('api')
    await expect(
      apiService.sendMessage({
        language: 'en',
        messages: [{ role: 'user', content: 'Hello' }],
      }),
    ).rejects.toMatchObject({
      name: 'ChatClientError',
      code: 'SERVICE_UNAVAILABLE',
    })
  })

  it('updates mockNotice accurately per mode while preserving independent demo disclaimers in English and Hindi', () => {
    const enMock = getTranslations('en', 'mock')
    const enApi = getTranslations('en', 'api')
    const hiMock = getTranslations('hi', 'mock')
    const hiApi = getTranslations('hi', 'api')

    expect(enMock.mockNotice).toContain('Mock mode')
    expect(enApi.mockNotice).toContain('AI mode')
    expect(enMock.disclaimer).toContain('not affiliated with Air India')
    expect(enApi.disclaimer).toBe(enMock.disclaimer)

    expect(hiMock.mockNotice).toContain('मॉक मोड')
    expect(hiApi.mockNotice).toContain('AI मोड')
    expect(hiMock.disclaimer).toContain('Air India')
    expect(hiApi.disclaimer).toBe(hiMock.disclaimer)

    const requiredErrorCodes: ChatErrorCode[] = [
      'INVALID_INPUT',
      'QUOTA_EXCEEDED',
      'SERVICE_UNAVAILABLE',
      'INVALID_RESPONSE',
      'NETWORK_ERROR',
      'TIMEOUT',
      'UNEXPECTED_ERROR',
    ]

    for (const code of requiredErrorCodes) {
      expect(translations.en.errors[code].length).toBeGreaterThan(0)
      expect(translations.hi.errors[code].length).toBeGreaterThan(0)
    }
  })
})

describe('createChatController', () => {
  it('appends user and assistant turns in English and Hindi and restores loading state', async () => {
    const requests: ChatRequest[] = []
    const service: ChatService = {
      sendMessage: vi.fn(async (req) => {
        requests.push(req)
        return {
          reply: req.language === 'hi' ? 'नमस्ते! मैं सहायता के लिए तैयार हूँ।' : 'Namaste! Ready to help.',
        }
      }),
    }

    const controller = createChatController(service)

    expect(controller.sendMessage('Hello Maharaja', 'en')).toBe(true)
    await vi.waitFor(() => {
      expect(controller.getSnapshot().isLoading).toBe(false)
    })

    expect(controller.getSnapshot().messages).toHaveLength(2)
    expect(controller.getSnapshot().messages[1]?.content).toBe('Namaste! Ready to help.')

    expect(controller.sendMessage('सामान की जानकारी दें', 'hi')).toBe(true)
    await vi.waitFor(() => {
      expect(controller.getSnapshot().isLoading).toBe(false)
    })

    expect(requests[1]).toEqual({
      language: 'hi',
      messages: [
        { role: 'user', content: 'Hello Maharaja' },
        { role: 'assistant', content: 'Namaste! Ready to help.' },
        { role: 'user', content: 'सामान की जानकारी दें' },
      ],
    })
    expect(controller.getSnapshot().messages).toHaveLength(4)
    expect(controller.getSnapshot().errorCode).toBeNull()
  })

  it('prevents duplicate submissions while a request is in progress', async () => {
    let resolvePending!: (value: ChatResponse) => void
    const service: ChatService = {
      sendMessage: vi.fn(
        () =>
          new Promise<ChatResponse>((resolve) => {
            resolvePending = resolve
          }),
      ),
    }

    const controller = createChatController(service)

    expect(controller.sendMessage('First question', 'en')).toBe(true)
    expect(controller.getSnapshot().isLoading).toBe(true)

    // Synchronous duplicate call while in flight must be rejected
    expect(controller.sendMessage('Duplicate question', 'en')).toBe(false)
    expect(service.sendMessage).toHaveBeenCalledTimes(1)
    expect(controller.getSnapshot().messages).toHaveLength(1)

    resolvePending({ reply: 'First answer' })
    await vi.waitFor(() => {
      expect(controller.getSnapshot().isLoading).toBe(false)
    })
    expect(controller.getSnapshot().messages).toHaveLength(2)
  })

  it('validates oversized and empty input without truncating or calling the service', () => {
    const service: ChatService = {
      sendMessage: vi.fn(),
    }
    const controller = createChatController(service)

    expect(controller.sendMessage('x'.repeat(MAX_MESSAGE_LENGTH + 1), 'en')).toBe(false)
    expect(controller.getSnapshot().errorCode).toBe('INVALID_INPUT')
    expect(controller.getSnapshot().messages).toHaveLength(0)
    expect(service.sendMessage).not.toHaveBeenCalled()

    controller.clearError()
    expect(controller.getSnapshot().errorCode).toBeNull()

    expect(controller.sendMessage('   ', 'hi')).toBe(false)
    expect(controller.getSnapshot().errorCode).toBe('INVALID_INPUT')
    expect(service.sendMessage).not.toHaveBeenCalled()
  })

  it('surfaces typed error codes on failure and supports retry()', async () => {
    let attempt = 0
    const service: ChatService = {
      sendMessage: vi.fn(async () => {
        attempt += 1
        if (attempt === 1) {
          throw new ChatClientError('QUOTA_EXCEEDED', 'Daily limit reached.', 429)
        }
        return { reply: 'Recovered reply' }
      }),
    }

    const controller = createChatController(service)
    controller.sendMessage('Check baggage', 'en')

    await vi.waitFor(() => {
      expect(controller.getSnapshot().isLoading).toBe(false)
    })

    expect(controller.getSnapshot().errorCode).toBe('QUOTA_EXCEEDED')
    expect(controller.getSnapshot().messages).toHaveLength(1)

    expect(controller.retry('en')).toBe(true)
    await vi.waitFor(() => {
      expect(controller.getSnapshot().isLoading).toBe(false)
    })

    expect(controller.getSnapshot().errorCode).toBeNull()
    expect(controller.getSnapshot().messages).toHaveLength(2)
    expect(controller.getSnapshot().messages[1]?.content).toBe('Recovered reply')
  })

  it('prevents stale responses from being appended after clearConversation()', async () => {
    let resolveStale!: (value: ChatResponse) => void
    let capturedSignal: AbortSignal | undefined

    // Deliberately ignores AbortSignal resolution to prove the controller guards against stale microtasks too
    const service: ChatService = {
      sendMessage: vi.fn((_request, signal) => {
        capturedSignal = signal
        return new Promise<ChatResponse>((resolve) => {
          resolveStale = resolve
        })
      }),
    }

    const controller = createChatController(service)
    controller.sendMessage('Question before clearing', 'en')
    expect(controller.getSnapshot().isLoading).toBe(true)

    controller.clearConversation()

    expect(capturedSignal?.aborted).toBe(true)
    expect(controller.getSnapshot()).toEqual({
      messages: [],
      isLoading: false,
      errorCode: null,
      streamPhase: null,
    })

    // Resolve the stale promise after clearing the conversation
    resolveStale({ reply: 'Stale reply from old chat' })
    await Promise.resolve()

    expect(controller.getSnapshot().messages).toEqual([])
    expect(controller.getSnapshot().isLoading).toBe(false)
    expect(controller.getSnapshot().errorCode).toBeNull()
  })

  it('does not create an empty assistant bubble for non-renderable failure flightResults', async () => {
    let resolveDone!: (value: ChatResponse) => void
    let capturedHandlers: Parameters<ChatService['sendMessage']>[2]

    const failureResults: ChatFlightResults = {
      ok: false,
      errorCode: 'UNSUPPORTED_ROUTE',
      message: 'No direct simulated route.',
      isSimulated: true,
      disclaimer: 'SIMULATED FLIGHT DATA: demo only.',
      referenceTimezone: 'Asia/Kolkata',
      supportedAirports: ['DEL', 'BOM', 'BLR', 'LHR', 'JFK', 'DXB'],
      flights: [],
    }

    const service: ChatService = {
      sendMessage: vi.fn((_request, _signal, handlers) => {
        capturedHandlers = handlers
        return new Promise<ChatResponse>((resolve) => {
          resolveDone = resolve
        })
      }),
    }

    const controller = createChatController(service)
    expect(controller.sendMessage('London to New York on 2099-06-15', 'en')).toBe(true)

    capturedHandlers?.onFlightResults?.(failureResults)
    // Failure payloads must not open an empty assistant bubble.
    expect(controller.getSnapshot().messages).toHaveLength(1)
    expect(controller.getSnapshot().streamPhase).toBe('started')

    capturedHandlers?.onTextDelta?.(
      'No direct simulated flights operate between these airports. Changing the travel date will not make it available.',
    )
    expect(controller.getSnapshot().messages).toHaveLength(2)
    expect(controller.getSnapshot().messages[1]?.content).toContain('Changing the travel date will not')

    resolveDone({
      reply:
        'No direct simulated flights operate between these airports. Changing the travel date will not make it available.',
      flightResults: failureResults,
    })
    await vi.waitFor(() => {
      expect(controller.getSnapshot().isLoading).toBe(false)
    })
    expect(controller.getSnapshot().messages[1]?.flightResults).toEqual(failureResults)
  })

  it('attaches structured flightResults before the first text delta', async () => {
    let resolveDone!: (value: ChatResponse) => void
    let capturedHandlers: Parameters<ChatService['sendMessage']>[2]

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

    const service: ChatService = {
      sendMessage: vi.fn((_request, _signal, handlers) => {
        capturedHandlers = handlers
        return new Promise<ChatResponse>((resolve) => {
          resolveDone = resolve
        })
      }),
    }

    const controller = createChatController(service)
    expect(controller.sendMessage('DEL to BOM on 2099-06-15', 'en')).toBe(true)

    capturedHandlers?.onFlightResults?.(flightResults)
    expect(controller.getSnapshot().messages).toHaveLength(2)
    expect(controller.getSnapshot().messages[1]?.content).toBe('')
    expect(controller.getSnapshot().messages[1]?.flightResults).toEqual(flightResults)
    expect(controller.getSnapshot().streamPhase).toBe('searching_flights')

    capturedHandlers?.onTextDelta?.('Found SIM-102 at 09:30.')
    expect(controller.getSnapshot().messages[1]?.content).toBe('Found SIM-102 at 09:30.')
    expect(controller.getSnapshot().messages[1]?.flightResults).toEqual(flightResults)

    resolveDone({ reply: 'Found SIM-102 at 09:30.', flightResults })
    await vi.waitFor(() => {
      expect(controller.getSnapshot().isLoading).toBe(false)
    })
    expect(controller.getSnapshot().messages[1]?.flightResults).toEqual(flightResults)
    // History sent to the service must remain text-only (no client-authored flight facts).
    expect(service.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        messages: [{ role: 'user', content: 'DEL to BOM on 2099-06-15' }],
      }),
      expect.anything(),
      expect.anything(),
    )
  })

  it('renders assistant text progressively from stream deltas and supports cancel()', async () => {
    let resolveDone!: (value: ChatResponse) => void
    let capturedHandlers: Parameters<ChatService['sendMessage']>[2]

    const service: ChatService = {
      sendMessage: vi.fn((_request, _signal, handlers) => {
        capturedHandlers = handlers
        return new Promise<ChatResponse>((resolve) => {
          resolveDone = resolve
        })
      }),
    }

    const controller = createChatController(service)
    expect(controller.sendMessage('Stream please', 'en')).toBe(true)
    expect(controller.getSnapshot().streamPhase).toBe('started')

    capturedHandlers?.onStatus?.('routing')
    expect(controller.getSnapshot().streamPhase).toBe('routing')
    expect(controller.getSnapshot().messages).toHaveLength(1)

    capturedHandlers?.onTextDelta?.('Hel')
    expect(controller.getSnapshot().messages).toHaveLength(2)
    expect(controller.getSnapshot().messages[1]?.content).toBe('Hel')
    expect(controller.getSnapshot().streamPhase).toBeNull()

    capturedHandlers?.onTextDelta?.('lo')
    expect(controller.getSnapshot().messages[1]?.content).toBe('Hello')

    resolveDone({ reply: 'Hello' })
    await vi.waitFor(() => {
      expect(controller.getSnapshot().isLoading).toBe(false)
    })
    expect(controller.getSnapshot().messages[1]?.content).toBe('Hello')

    // Cancel path: abort mid-stream drops the partial assistant turn.
    let abortSignal: AbortSignal | undefined
    let resolveSecond!: (value: ChatResponse) => void
    const cancellable: ChatService = {
      sendMessage: vi.fn((_request, signal, handlers) => {
        abortSignal = signal
        queueMicrotask(() => handlers?.onTextDelta?.('partial'))
        return new Promise<ChatResponse>((resolve, reject) => {
          resolveSecond = resolve
          signal?.addEventListener(
            'abort',
            () => reject(new DOMException('Aborted', 'AbortError')),
            { once: true },
          )
        })
      }),
    }

    const cancellableController = createChatController(cancellable)
    cancellableController.sendMessage('Cancel me', 'en')
    await vi.waitFor(() => {
      expect(cancellableController.getSnapshot().messages.at(-1)?.content).toBe('partial')
    })

    cancellableController.cancel()
    expect(abortSignal?.aborted).toBe(true)

    await vi.waitFor(() => {
      expect(cancellableController.getSnapshot().isLoading).toBe(false)
    })
    expect(cancellableController.getSnapshot().messages).toHaveLength(1)
    expect(cancellableController.getSnapshot().messages[0]?.role).toBe('user')
    expect(cancellableController.getSnapshot().errorCode).toBeNull()

    // Stale resolve after cancel must not re-append.
    resolveSecond({ reply: 'should not appear' })
    await Promise.resolve()
    expect(cancellableController.getSnapshot().messages).toHaveLength(1)
  })
})
