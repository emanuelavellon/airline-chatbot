import { Hono } from 'hono'
import {
  chatRequestSchema,
  chatResponseSchema,
  MAX_REQUEST_BODY_BYTES,
} from '../../shared/chatSchema'
import { createMockFlightProvider, type FlightProvider } from '../services/flightProvider'
import {
  buildModelMessages,
  generateChatReply,
  LlmServiceError,
} from '../services/llmService'
import { reserveDailyInferenceAttempt, UsageQuotaError } from '../services/usageService'

export type WorkerBindings = Omit<Env, 'AI_INFERENCE_ENABLED'> & {
  AI_INFERENCE_ENABLED?: string
}

export interface ChatRouteOptions {
  readonly flightProvider?: FlightProvider
  readonly now?: () => Date
}

export function isInferenceEnabled(flag: unknown): boolean {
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

export function createChatRoutes(options: ChatRouteOptions = {}) {
  const routes = new Hono<{ Bindings: WorkerBindings }>()

  routes.post('/api/chat', async (c) => {
    c.header('Cache-Control', 'no-store')

    // 1. Verify request body size and JSON content type.
    const contentLengthHeader = c.req.header('content-length')
    if (contentLengthHeader !== undefined) {
      const declaredLength = Number(contentLengthHeader)
      if (!Number.isFinite(declaredLength) || declaredLength < 0 || !Number.isInteger(declaredLength)) {
        return c.json({ error: 'Invalid Content-Length header.' }, 400)
      }
      if (declaredLength > MAX_REQUEST_BODY_BYTES) {
        return c.json({ error: 'Request body exceeds the 64 KiB limit.' }, 413)
      }
    }

    if (!isJsonContentType(c.req.header('content-type'))) {
      return c.json({ error: 'Content-Type must be application/json.' }, 415)
    }

    const bodyResult = await readRequestBodyWithLimit(c.req.raw, MAX_REQUEST_BODY_BYTES)
    if (!bodyResult.ok) {
      return c.json({ error: bodyResult.error }, bodyResult.status)
    }

    // 2. Parse and validate the request using Zod.
    let rawJson: unknown
    try {
      rawJson = JSON.parse(bodyResult.text)
    } catch {
      return c.json({ error: 'Malformed JSON body.' }, 400)
    }

    const parsedRequest = chatRequestSchema.safeParse(rawJson)
    if (!parsedRequest.success) {
      return c.json(
        {
          error: 'Invalid chat request.',
          issues: parsedRequest.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        },
        400,
      )
    }

    // 3. Check whether inference is explicitly enabled.
    if (!isInferenceEnabled(c.env.AI_INFERENCE_ENABLED)) {
      return c.json({ error: 'AI inference is currently disabled.' }, 503)
    }

    // 4. Build model messages and execute bounded chat generation (1 or 2 inferences,
    //    with atomic D1 quota reserved independently before each AI.run invocation).
    const requestNow = options.now ? options.now() : new Date()
    const messages = buildModelMessages(parsedRequest.data, { now: requestNow })
    const flightProvider = options.flightProvider ?? createMockFlightProvider({ now: requestNow })

    let replyText: string
    try {
      const result = await generateChatReply(c.env.AI, {
        messages,
        language: parsedRequest.data.language,
        flightProvider,
        reserveQuota: () => reserveDailyInferenceAttempt(c.env.DB, { now: requestNow }),
      })
      replyText = result.reply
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

    // 5. Validate and return the normalized { reply } response.
    const parsedResponse = chatResponseSchema.safeParse({ reply: replyText })
    if (!parsedResponse.success) {
      return c.json({ error: 'Received an invalid response from the AI service.' }, 502)
    }

    return c.json(parsedResponse.data, 200)
  })

  return routes
}

export const chatRoutes = createChatRoutes()
