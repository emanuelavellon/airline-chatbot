/**
 * Phase 6.1 — SSE chat stream client for evaluation (Node / Vitest).
 * Observes TTFT, latency, integrity, phases, sources, and inferencesUsed.
 * Does not modify the production React chat client.
 */

import {
  chatRequestSchema,
  type ChatHistoryMessage,
  type ChatLanguage,
  type ChatSource,
} from '../../shared/chatSchema'
import {
  chatStreamEventSchema,
  type ChatStreamStatusPhase,
} from '../../shared/chatStreamSchema'
import type { ChatFlightResults } from '../../shared/flightResultsSchema'
import type { StreamObservation } from './checks'
import { DEFAULT_LLM_EVAL_TIMEOUT_MS } from './constants'
import { isConnectivityFailure, toInfrastructureError } from './preflight'

export type EvalChatTurnRequest = {
  message: string
  language: ChatLanguage
  history: ChatHistoryMessage[]
  /** Dataset identifiers used by the mock transport; ignored by HTTP live transport. */
  caseId?: string
  turnId?: string
}

export type EvalStreamTransport = {
  sendTurn(
    request: EvalChatTurnRequest,
    signal?: AbortSignal,
  ): Promise<StreamObservation>
}

function createAbortError(): Error {
  const error = new Error('Request aborted')
  error.name = 'AbortError'
  return error
}

function isEventStreamContentType(value: string | null): boolean {
  return typeof value === 'string' && /^text\/event-stream\b/i.test(value)
}

/**
 * Minimal SSE JSON parser for Node ReadableStream / fetch bodies.
 * Mirrors src/services/sseParser.ts behaviour for LF/CRLF frames.
 */
export async function* parseEvalSseJsonStream(
  stream: ReadableStream<Uint8Array>,
  signal?: AbortSignal,
): AsyncGenerator<unknown> {
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  const throwIfAborted = () => {
    if (signal?.aborted) {
      throw createAbortError()
    }
  }

  try {
    throwIfAborted()
    while (true) {
      throwIfAborted()
      const { done, value } = await reader.read()
      if (done) {
        buffer += decoder.decode()
        break
      }
      buffer += decoder.decode(value, { stream: true })

      while (true) {
        const crlf = buffer.indexOf('\r\n\r\n')
        const lf = buffer.indexOf('\n\n')
        let splitAt = -1
        let sepLen = 0
        if (crlf !== -1 && (lf === -1 || crlf <= lf)) {
          splitAt = crlf
          sepLen = 4
        } else if (lf !== -1) {
          splitAt = lf
          sepLen = 2
        }
        if (splitAt === -1) {
          break
        }

        const rawEvent = buffer.slice(0, splitAt)
        buffer = buffer.slice(splitAt + sepLen)

        const dataLines: string[] = []
        for (const line of rawEvent.split(/\r?\n/)) {
          if (!line || line.startsWith(':')) continue
          if (line.startsWith('data:')) {
            const valuePart = line.slice(5)
            dataLines.push(valuePart.startsWith(' ') ? valuePart.slice(1) : valuePart)
          }
        }
        if (dataLines.length > 0) {
          yield JSON.parse(dataLines.join('\n')) as unknown
        }
      }
    }

    if (buffer.trim()) {
      const dataLines: string[] = []
      for (const line of buffer.split(/\r?\n/)) {
        if (!line || line.startsWith(':')) continue
        if (line.startsWith('data:')) {
          const valuePart = line.slice(5)
          dataLines.push(valuePart.startsWith(' ') ? valuePart.slice(1) : valuePart)
        }
      }
      if (dataLines.length > 0) {
        yield JSON.parse(dataLines.join('\n')) as unknown
      }
    }
  } finally {
    reader.releaseLock()
  }
}

export function encodeSseEvents(
  events: ReadonlyArray<Record<string, unknown>>,
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder()
  const chunks = events.map((event) => encoder.encode(`data: ${JSON.stringify(event)}\n\n`))
  let index = 0
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (index >= chunks.length) {
        controller.close()
        return
      }
      controller.enqueue(chunks[index])
      index += 1
    },
  })
}

export async function observeChatSseStream(
  body: ReadableStream<Uint8Array>,
  signal?: AbortSignal,
  timing: { startedAtMs: number } = { startedAtMs: Date.now() },
): Promise<StreamObservation> {
  const statusPhases: ChatStreamStatusPhase[] = []
  const textDeltas: string[] = []
  let concatenatedText = ''
  let sourcesFromEvent: ChatSource[] | undefined
  let flightResultsFromEvent: ChatFlightResults | undefined
  let doneReply: string | null = null
  let doneSources: ChatSource[] | undefined
  let doneFlightResults: ChatFlightResults | undefined
  let inferencesUsed: number | null = null
  let errorCode: string | null = null
  let errorMessage: string | null = null
  let firstDeltaAtMs: number | null = null
  let eventCount = 0

  try {
    for await (const raw of parseEvalSseJsonStream(body, signal)) {
      if (signal?.aborted) {
        throw createAbortError()
      }
      eventCount += 1

      const parsed = chatStreamEventSchema.safeParse(raw)
      if (!parsed.success) {
        if (
          raw !== null &&
          typeof raw === 'object' &&
          'type' in raw &&
          typeof (raw as { type: unknown }).type === 'string'
        ) {
          continue
        }
        errorCode = 'INVALID_UPSTREAM_RESPONSE'
        errorMessage = 'Malformed SSE event during evaluation.'
        break
      }

      const event = parsed.data
      switch (event.type) {
        case 'status':
          statusPhases.push(event.phase)
          break
        case 'text_delta':
          if (firstDeltaAtMs === null) {
            firstDeltaAtMs = Date.now()
          }
          textDeltas.push(event.text)
          concatenatedText += event.text
          break
        case 'sources':
          sourcesFromEvent = event.sources
          break
        case 'flight_results':
          flightResultsFromEvent = event.flightResults
          break
        case 'done':
          doneReply = event.reply
          doneSources = event.sources
          doneFlightResults = event.flightResults
          inferencesUsed = event.inferencesUsed
          break
        case 'error':
          errorCode = event.code
          errorMessage = event.message
          break
      }

      if (errorCode || doneReply !== null) {
        // Keep reading briefly? Prefer stop after terminal events for metrics clarity.
        if (errorCode || doneReply !== null) {
          break
        }
      }
    }
  } catch (error) {
    if (error instanceof SyntaxError) {
      errorCode = 'INVALID_UPSTREAM_RESPONSE'
      errorMessage = 'Malformed SSE JSON during evaluation.'
    } else if (error instanceof Error && error.name === 'AbortError') {
      throw error
    } else {
      errorCode = 'INTERNAL_ERROR'
      errorMessage = error instanceof Error ? error.message : 'Unknown stream error.'
    }
  }

  const finishedAtMs = Date.now()
  const streamIntegrityOk =
    doneReply !== null && concatenatedText === doneReply && errorCode === null

  return {
    statusPhases,
    textDeltas,
    concatenatedText,
    sourcesFromEvent,
    flightResultsFromEvent,
    doneReply,
    doneSources,
    doneFlightResults,
    inferencesUsed,
    errorCode,
    errorMessage,
    ttftMs: firstDeltaAtMs === null ? null : firstDeltaAtMs - timing.startedAtMs,
    totalLatencyMs: finishedAtMs - timing.startedAtMs,
    textDeltaCount: textDeltas.length,
    eventCount,
    streamIntegrityOk,
    startedAtMs: timing.startedAtMs,
    firstDeltaAtMs,
    finishedAtMs,
  }
}

function emptyFailedObservation(
  startedAtMs: number,
  errorCode: string,
  errorMessage: string,
): StreamObservation {
  return {
    statusPhases: [],
    textDeltas: [],
    concatenatedText: '',
    sourcesFromEvent: undefined,
    flightResultsFromEvent: undefined,
    doneReply: null,
    doneSources: undefined,
    doneFlightResults: undefined,
    inferencesUsed: null,
    errorCode,
    errorMessage,
    ttftMs: null,
    totalLatencyMs: Date.now() - startedAtMs,
    textDeltaCount: 0,
    eventCount: 0,
    streamIntegrityOk: false,
    startedAtMs,
    firstDeltaAtMs: null,
    finishedAtMs: Date.now(),
  }
}

export type HttpEvalTransportOptions = {
  endpoint: string
  fetchImpl?: typeof fetch
  timeoutMs?: number
}

export function createHttpEvalTransport(
  options: HttpEvalTransportOptions,
): EvalStreamTransport {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  const timeoutMs = options.timeoutMs ?? DEFAULT_LLM_EVAL_TIMEOUT_MS

  return {
    async sendTurn(request, outerSignal) {
      const payload = chatRequestSchema.parse({
        message: request.message,
        language: request.language,
        history: request.history,
      })

      const controller = new AbortController()
      const onAbort = () => controller.abort()
      outerSignal?.addEventListener('abort', onAbort, { once: true })
      const timeoutId = setTimeout(() => controller.abort(), timeoutMs)
      const startedAtMs = Date.now()

      try {
        if (outerSignal?.aborted) {
          throw createAbortError()
        }

        let response: Response
        try {
          response = await fetchImpl(options.endpoint, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Accept: 'text/event-stream',
            },
            body: JSON.stringify(payload),
            signal: controller.signal,
          })
        } catch (error) {
          if (outerSignal?.aborted || (error instanceof Error && error.name === 'AbortError')) {
            throw error
          }
          if (isConnectivityFailure(error)) {
            throw toInfrastructureError(error, options.endpoint)
          }
          throw error
        }

        if (!response.ok) {
          return emptyFailedObservation(
            startedAtMs,
            response.status === 429
              ? 'DAILY_LIMIT_EXCEEDED'
              : response.status === 503
                ? 'INFERENCE_DISABLED'
                : 'INTERNAL_ERROR',
            `HTTP ${response.status} from chat stream endpoint.`,
          )
        }

        if (!isEventStreamContentType(response.headers.get('Content-Type')) || !response.body) {
          return emptyFailedObservation(
            startedAtMs,
            'INVALID_UPSTREAM_RESPONSE',
            'Expected text/event-stream body from chat endpoint.',
          )
        }

        return await observeChatSseStream(response.body, controller.signal, { startedAtMs })
      } finally {
        clearTimeout(timeoutId)
        outerSignal?.removeEventListener('abort', onAbort)
      }
    },
  }
}
