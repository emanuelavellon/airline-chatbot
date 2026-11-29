/**
 * Bounded retries for transient Vectorize failures.
 * Permanent validation/authorization errors are never retried.
 */

import {
  VECTORIZE_MAX_RETRIES,
  VECTORIZE_RETRY_BASE_DELAY_MS,
  VECTORIZE_RETRY_MAX_DELAY_MS,
  VECTORIZE_TRANSIENT_STATUS_CODES,
} from '../schemas/ragIngestSchema'
import { VectorStoreError } from './vectorStoreService'

export type ErrorKind =
  | 'transient'
  | 'quota_exhausted'
  | 'permanent'
  | 'ambiguous_transient'

export type ClassifiedError = {
  kind: ErrorKind
  status: number | null
  retryAfterMs: number | null
  message: string
}

export class QuotaExhaustedError extends Error {
  readonly status: number | null

  constructor(message: string, status: number | null = 429) {
    super(message)
    this.name = 'QuotaExhaustedError'
    this.status = status
  }
}

export class RetryExhaustedError extends Error {
  readonly attempts: number
  readonly lastError: unknown

  constructor(message: string, attempts: number, lastError: unknown) {
    super(message)
    this.name = 'RetryExhaustedError'
    this.attempts = attempts
    this.lastError = lastError
  }
}

const TRANSIENT_STATUS = new Set<number>(VECTORIZE_TRANSIENT_STATUS_CODES)

const PERMANENT_VECTOR_STORE_CODES = new Set([
  'BINDING_UNAVAILABLE',
  'EMPTY_BATCH',
  'BATCH_TOO_LARGE',
  'INVALID_VECTOR_ID',
  'INVALID_METADATA',
  'METADATA_TOO_LARGE',
  'DIMENSION_MISMATCH',
  'NAMESPACE_MISMATCH',
  'DELETE_NOT_ALLOWED',
  'INVALID_QUERY_RESPONSE',
])

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : null
}

function readStatus(error: unknown): number | null {
  const record = asRecord(error)
  if (!record) {
    return null
  }
  for (const key of ['status', 'statusCode', 'httpStatus', 'code'] as const) {
    const value = record[key]
    if (typeof value === 'number' && Number.isFinite(value)) {
      return value
    }
    if (typeof value === 'string' && /^\d{3}$/.test(value)) {
      return Number.parseInt(value, 10)
    }
  }
  const message = error instanceof Error ? error.message : String(error)
  const match = message.match(/\b(429|500|502|503|504|401|403|400)\b/)
  return match ? Number.parseInt(match[1]!, 10) : null
}

function readRetryAfterMs(error: unknown): number | null {
  const record = asRecord(error)
  if (record) {
    const direct = record.retryAfterMs ?? record.retry_after_ms
    if (typeof direct === 'number' && Number.isFinite(direct) && direct >= 0) {
      return direct
    }
    const headers = asRecord(record.headers)
    const retryAfter = headers?.['retry-after'] ?? headers?.['Retry-After'] ?? record.retryAfter
    if (typeof retryAfter === 'number' && Number.isFinite(retryAfter)) {
      return retryAfter > 1000 ? retryAfter : retryAfter * 1000
    }
    if (typeof retryAfter === 'string') {
      const asSeconds = Number.parseFloat(retryAfter)
      if (Number.isFinite(asSeconds)) {
        return Math.max(0, asSeconds * 1000)
      }
    }
  }
  const message = error instanceof Error ? error.message : String(error)
  const match = message.match(/retry-after[=:\s]+(\d+(?:\.\d+)?)/i)
  if (match) {
    return Math.max(0, Number.parseFloat(match[1]!) * 1000)
  }
  return null
}

function looksLikeQuotaExhausted(message: string, status: number | null): boolean {
  if (/quota|daily limit|neuron.*exhausted|resource exhausted|billing/i.test(message)) {
    return true
  }
  return status === 429 && /limit|exceeded|exhausted/i.test(message)
}

function looksLikeAuthOrValidation(message: string, status: number | null): boolean {
  if (status === 400 || status === 401 || status === 403 || status === 404) {
    return true
  }
  return /unauthorized|forbidden|invalid.*(id|metadata|vector|request)|not allowed|authentication/i.test(
    message,
  )
}

/**
 * Classify Vectorize / binding errors for retry policy decisions.
 */
export function classifyVectorizeError(error: unknown): ClassifiedError {
  const record = asRecord(error)
  const message =
    error instanceof Error
      ? error.message
      : typeof record?.message === 'string'
        ? record.message
        : String(error)
  const status = readStatus(error)
  const retryAfterMs = readRetryAfterMs(error)

  if (error instanceof VectorStoreError && PERMANENT_VECTOR_STORE_CODES.has(error.code)) {
    return { kind: 'permanent', status, retryAfterMs: null, message }
  }

  if (looksLikeQuotaExhausted(message, status)) {
    return { kind: 'quota_exhausted', status, retryAfterMs, message }
  }

  if (looksLikeAuthOrValidation(message, status)) {
    return { kind: 'permanent', status, retryAfterMs: null, message }
  }

  if (status !== null && TRANSIENT_STATUS.has(status)) {
    // 500-class upserts may have partially applied; callers should reconcile IDs.
    if (status === 500) {
      return { kind: 'ambiguous_transient', status, retryAfterMs, message }
    }
    return { kind: 'transient', status, retryAfterMs, message }
  }

  if (/VECTOR_UPSERT_ERROR|VECTOR_GET_ERROR|Status\s*\+\s*5\d\d|ECONNRESET|ETIMEDOUT|network/i.test(message)) {
    return {
      kind: /Status\s*\+\s*500|\b500\b/.test(message) ? 'ambiguous_transient' : 'transient',
      status,
      retryAfterMs,
      message,
    }
  }

  return { kind: 'permanent', status, retryAfterMs: null, message }
}

export function computeBackoffMs(options: {
  attempt: number
  retryAfterMs?: number | null
  baseDelayMs?: number
  maxDelayMs?: number
  random?: () => number
}): number {
  if (options.retryAfterMs != null && options.retryAfterMs >= 0) {
    return Math.min(
      options.retryAfterMs,
      options.maxDelayMs ?? VECTORIZE_RETRY_MAX_DELAY_MS,
    )
  }
  const base = options.baseDelayMs ?? VECTORIZE_RETRY_BASE_DELAY_MS
  const max = options.maxDelayMs ?? VECTORIZE_RETRY_MAX_DELAY_MS
  const random = options.random ?? Math.random
  const exp = Math.min(max, base * 2 ** Math.max(0, options.attempt - 1))
  const jitter = exp * (0.5 + random() * 0.5)
  return Math.min(max, Math.floor(jitter))
}

export async function withVectorizeRetries<T>(options: {
  operation: (attempt: number) => Promise<T>
  /**
   * Optional reconciliation hook for ambiguous failures (e.g. HTTP 500 upsert).
   * Return a value to treat the operation as successful without re-issuing the write.
   */
  reconcile?: (attempt: number, error: unknown) => Promise<T | null>
  maxRetries?: number
  sleepFn?: (ms: number) => Promise<void>
  random?: () => number
  onRetry?: (info: {
    attempt: number
    delayMs: number
    classification: ClassifiedError
  }) => void
}): Promise<T> {
  const maxRetries = options.maxRetries ?? VECTORIZE_MAX_RETRIES
  const sleepFn =
    options.sleepFn ??
    ((ms: number) =>
      new Promise<void>((resolve) => {
        setTimeout(resolve, ms)
      }))
  let lastError: unknown

  for (let attempt = 1; attempt <= maxRetries + 1; attempt += 1) {
    try {
      return await options.operation(attempt)
    } catch (error) {
      lastError = error
      const classification = classifyVectorizeError(error)

      if (classification.kind === 'quota_exhausted') {
        throw new QuotaExhaustedError(classification.message, classification.status)
      }

      if (classification.kind === 'permanent') {
        throw error
      }

      if (classification.kind === 'ambiguous_transient' && options.reconcile) {
        const reconciled = await options.reconcile(attempt, error)
        if (reconciled !== null) {
          return reconciled
        }
      }

      if (attempt > maxRetries) {
        break
      }

      const delayMs = computeBackoffMs({
        attempt,
        retryAfterMs: classification.retryAfterMs,
        random: options.random,
      })
      options.onRetry?.({ attempt, delayMs, classification })
      await sleepFn(delayMs)
    }
  }

  throw new RetryExhaustedError(
    `Vectorize operation failed after ${maxRetries} retries.`,
    maxRetries + 1,
    lastError,
  )
}
