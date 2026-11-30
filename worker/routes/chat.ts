import { Hono } from 'hono'
import {
  chatRequestSchema,
  chatResponseSchema,
  MAX_REQUEST_BODY_BYTES,
  type ChatRequest,
} from '../../shared/chatSchema'
import { createChunkContentStore } from '../services/chunkContentStore'
import { createEmbeddingService } from '../services/embeddingService'
import { createMockFlightProvider, type FlightProvider } from '../services/flightProvider'
import {
  buildModelMessages,
  generateChatReply,
  LlmServiceError,
} from '../services/llmService'
import {
  emitMappedStreamError,
  generateChatReplyStream,
} from '../services/llmStreamService'
import { createSseResponse } from '../services/sseResponse'
import { createVectorStoreService } from '../services/vectorStoreService'
import {
  parseDailyInferenceLimit,
  reserveDailyInferenceAttempt,
  UsageQuotaError,
} from '../services/usageService'
import {
  createPolicyToolExecutor,
  type PolicyToolExecutor,
} from '../tools/policyTools'
import { releaseChatSlot, tryAcquireChatSlot } from '../services/requestGuard'

export type WorkerBindings = Omit<Env, 'AI_INFERENCE_ENABLED'> & {
  AI_INFERENCE_ENABLED?: string
  POLICY_RETRIEVAL_RERANK_ENABLED?: string
  DAILY_INFERENCE_LIMIT?: string
}

export interface ChatRouteOptions {
  readonly flightProvider?: FlightProvider
  readonly policyToolExecutor?: PolicyToolExecutor
  readonly now?: () => Date
}

export function isInferenceEnabled(flag: unknown): boolean {
  return typeof flag === 'string' && flag.trim().toLowerCase() === 'true'
}

export function isPolicyRerankEnabled(flag: unknown): boolean {
  return typeof flag === 'string' && flag.trim().toLowerCase() === 'true'
}

function isJsonContentType(headerValue: string | undefined): boolean {
  if (!headerValue) return false
  return /^application\/json\b/i.test(headerValue.trim())
}

type BodyReadResult =
  | { ok: true; text: string }
  | { ok: false; status: 400 | 413; error: string }

async function readRequestBodyWithLimit(
  request: Request,
  maxBytes: number,
): Promise<BodyReadResult> {
  const contentLengthHeader = request.headers.get('content-length')
  if (contentLengthHeader !== null) {
    const parsedLength = Number(contentLengthHeader)
    if (!Number.isFinite(parsedLength) || parsedLength < 0 || !Number.isInteger(parsedLength)) {
      return { ok: false, status: 400, error: 'Invalid Content-Length header.' }
    }
    if (parsedLength > maxBytes) {
      return { ok: false, status: 413, error: 'Request body exceeds the 64 KiB limit.' }
    }
  }

  if (!request.body) {
    return { ok: false, status: 400, error: 'Request body is required.' }
  }

  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let totalBytes = 0

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      totalBytes += value.byteLength
      if (totalBytes > maxBytes) {
        await reader.cancel()
        return { ok: false, status: 413, error: 'Request body exceeds the 64 KiB limit.' }
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }

  const combined = new Uint8Array(totalBytes)
  let offset = 0
  for (const chunk of chunks) {
    combined.set(chunk, offset)
    offset += chunk.byteLength
  }

  const text = new TextDecoder().decode(combined)
  return { ok: true, text }
}

type ParsedChatBody =
  | { ok: true; data: ChatRequest }
  | { ok: false; response: Response }

async function parseChatRequestBody(c: {
  req: { header: (name: string) => string | undefined; raw: Request }
}): Promise<ParsedChatBody> {
  const contentLengthHeader = c.req.header('content-length')
  if (contentLengthHeader !== undefined) {
    const declaredLength = Number(contentLengthHeader)
    if (!Number.isFinite(declaredLength) || declaredLength < 0 || !Number.isInteger(declaredLength)) {
      return {
        ok: false,
        response: Response.json({ error: 'Invalid Content-Length header.' }, { status: 400 }),
      }
    }
    if (declaredLength > MAX_REQUEST_BODY_BYTES) {
      return {
        ok: false,
        response: Response.json(
          { error: 'Request body exceeds the 64 KiB limit.' },
          { status: 413 },
        ),
      }
    }
  }

  if (!isJsonContentType(c.req.header('content-type'))) {
    return {
      ok: false,
      response: Response.json(
        { error: 'Content-Type must be application/json.' },
        { status: 415 },
      ),
    }
  }

  const bodyResult = await readRequestBodyWithLimit(c.req.raw, MAX_REQUEST_BODY_BYTES)
  if (!bodyResult.ok) {
    return {
      ok: false,
      response: Response.json({ error: bodyResult.error }, { status: bodyResult.status }),
    }
  }

  let rawJson: unknown
  try {
    rawJson = JSON.parse(bodyResult.text)
  } catch {
    return {
      ok: false,
      response: Response.json({ error: 'Malformed JSON body.' }, { status: 400 }),
    }
  }

  const parsedRequest = chatRequestSchema.safeParse(rawJson)
  if (!parsedRequest.success) {
    // Do not expose raw Zod issue paths/messages to public clients.
    console.warn(
      JSON.stringify({
        event: 'chat_request_validation_failed',
        issueCount: parsedRequest.error.issues.length,
      }),
    )
    return {
      ok: false,
      response: Response.json({ error: 'Invalid chat request.' }, { status: 400 }),
    }
  }

  return { ok: true, data: parsedRequest.data }
}

function buildDefaultPolicyToolExecutor(
  env: WorkerBindings,
  requestNow: Date,
  dailyLimit: number,
): PolicyToolExecutor {
  return createPolicyToolExecutor({
    embeddingService: createEmbeddingService(env.AI),
    vectorStoreService: createVectorStoreService(env.VECTORIZE),
    chunkContentStore: createChunkContentStore(env.DB),
    rerank: isPolicyRerankEnabled(env.POLICY_RETRIEVAL_RERANK_ENABLED),
    reserveQuota: () =>
      reserveDailyInferenceAttempt(env.DB, { now: requestNow, dailyLimit }),
  })
}

function jsonErrorHeaders(): HeadersInit {
  return { 'Cache-Control': 'no-store' }
}

export function createChatRoutes(options: ChatRouteOptions = {}) {
  const routes = new Hono<{ Bindings: WorkerBindings }>()

  routes.post('/api/chat', async (c) => {
    c.header('Cache-Control', 'no-store')

    if (!tryAcquireChatSlot()) {
      return c.json({ error: 'Too many concurrent chat requests. Please try again shortly.' }, 429)
    }

    try {
      const parsedBody = await parseChatRequestBody(c)
      if (!parsedBody.ok) {
        const status = parsedBody.response.status as 400 | 413 | 415
        const payload = await parsedBody.response.json()
        return c.json(payload, status)
      }

      if (!isInferenceEnabled(c.env.AI_INFERENCE_ENABLED)) {
        return c.json({ error: 'AI inference is currently disabled.' }, 503)
      }

      const requestNow = options.now ? options.now() : new Date()
      const dailyLimit = parseDailyInferenceLimit(c.env.DAILY_INFERENCE_LIMIT)
      const messages = buildModelMessages(parsedBody.data, { now: requestNow })
      const flightProvider = options.flightProvider ?? createMockFlightProvider({ now: requestNow })
      const policyToolExecutor =
        options.policyToolExecutor ??
        buildDefaultPolicyToolExecutor(c.env, requestNow, dailyLimit)

      let replyText: string
      let sources: Awaited<ReturnType<typeof generateChatReply>>['sources']
      let flightResults: Awaited<ReturnType<typeof generateChatReply>>['flightResults']
      try {
        const result = await generateChatReply(c.env.AI, {
          messages,
          language: parsedBody.data.language,
          flightProvider,
          policyToolExecutor,
          reserveQuota: () =>
            reserveDailyInferenceAttempt(c.env.DB, { now: requestNow, dailyLimit }),
        })
        replyText = result.reply
        sources = result.sources
        flightResults = result.flightResults
      } catch (error) {
        if (error instanceof UsageQuotaError) {
          if (error.code === 'DAILY_LIMIT_EXCEEDED') {
            return c.json(
              { error: 'Daily inference limit reached. Please try again tomorrow (UTC).' },
              429,
            )
          }
          return c.json({ error: 'Quota protection service is unavailable.' }, 503)
        }

        if (error instanceof LlmServiceError) {
          if (error.code === 'PROVIDER_QUOTA_EXCEEDED') {
            return c.json({ error: 'AI provider quota exceeded. Please try again later.' }, 429)
          }
          if (error.code === 'INVALID_UPSTREAM_RESPONSE') {
            return c.json({ error: 'Received an invalid response from the AI service.' }, 502)
          }
          return c.json({ error: 'AI service is temporarily unavailable.' }, 503)
        }

        throw error
      }

      const parsedResponse = chatResponseSchema.safeParse({
        reply: replyText,
        ...(sources && sources.length > 0 ? { sources } : {}),
        ...(flightResults ? { flightResults } : {}),
      })
      if (!parsedResponse.success) {
        return c.json({ error: 'Received an invalid response from the AI service.' }, 502)
      }

      return c.json(parsedResponse.data, 200)
    } finally {
      releaseChatSlot()
    }
  })

  /**
   * Phase 5.1 — SSE streaming chat.
   * Pre-flight validation failures remain JSON (same as /api/chat).
   * After SSE headers are sent, failures are typed `error` events.
   */
  routes.post('/api/chat/stream', async (c) => {
    if (!tryAcquireChatSlot()) {
      return Response.json(
        { error: 'Too many concurrent chat requests. Please try again shortly.' },
        { status: 429, headers: jsonErrorHeaders() },
      )
    }

    let slotReleased = false
    const releaseSlotOnce = () => {
      if (slotReleased) return
      slotReleased = true
      releaseChatSlot()
    }

    try {
      const parsedBody = await parseChatRequestBody(c)
      if (!parsedBody.ok) {
        releaseSlotOnce()
        const headers = new Headers(parsedBody.response.headers)
        headers.set('Cache-Control', 'no-store')
        return new Response(parsedBody.response.body, {
          status: parsedBody.response.status,
          headers,
        })
      }

      if (!isInferenceEnabled(c.env.AI_INFERENCE_ENABLED)) {
        releaseSlotOnce()
        return Response.json(
          { error: 'AI inference is currently disabled.' },
          { status: 503, headers: jsonErrorHeaders() },
        )
      }

      const requestNow = options.now ? options.now() : new Date()
      const dailyLimit = parseDailyInferenceLimit(c.env.DAILY_INFERENCE_LIMIT)
      const messages = buildModelMessages(parsedBody.data, { now: requestNow })
      const flightProvider = options.flightProvider ?? createMockFlightProvider({ now: requestNow })
      const policyToolExecutor =
        options.policyToolExecutor ??
        buildDefaultPolicyToolExecutor(c.env, requestNow, dailyLimit)

      return createSseResponse(
        async (writer, signal) => {
          try {
            await generateChatReplyStream(c.env.AI, {
              messages,
              language: parsedBody.data.language,
              flightProvider,
              policyToolExecutor,
              reserveQuota: () =>
                reserveDailyInferenceAttempt(c.env.DB, { now: requestNow, dailyLimit }),
              emit: (event) => writer.write(event),
              signal,
            })
          } catch (error) {
            if (signal.aborted) {
              writer.write({
                type: 'error',
                code: 'CANCELLED',
                message: 'Request was cancelled.',
              })
              return
            }
            emitMappedStreamError((event) => writer.write(event), error)
          } finally {
            releaseSlotOnce()
          }
        },
        { signal: c.req.raw.signal },
      )
    } catch (error) {
      releaseSlotOnce()
      throw error
    }
  })

  return routes
}

export const chatRoutes = createChatRoutes()
