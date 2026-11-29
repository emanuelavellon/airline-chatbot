import { describe, expect, it, vi } from 'vitest'
import { VectorStoreError } from './vectorStoreService'
import {
  classifyVectorizeError,
  computeBackoffMs,
  QuotaExhaustedError,
  RetryExhaustedError,
  withVectorizeRetries,
} from './vectorizeRetry'

describe('vectorizeRetry classification', () => {
  it('retries transient 429/5xx and respects Retry-After', () => {
    expect(classifyVectorizeError(new Error('Status + 500'))).toMatchObject({
      kind: 'ambiguous_transient',
      status: 500,
    })
    expect(classifyVectorizeError(new Error('VECTOR_UPSERT_ERROR: Status + 502'))).toMatchObject({
      kind: 'transient',
      status: 502,
    })
    expect(
      classifyVectorizeError({
        message: 'too many requests',
        status: 429,
        headers: { 'retry-after': '2' },
      }),
    ).toMatchObject({
      kind: 'transient',
      status: 429,
      retryAfterMs: 2000,
    })
  })

  it('stops on exhausted quota and permanent validation/auth errors', () => {
    expect(
      classifyVectorizeError(new Error('429 daily neuron quota exhausted')),
    ).toMatchObject({ kind: 'quota_exhausted' })
    expect(
      classifyVectorizeError(new VectorStoreError('INVALID_METADATA', 'bad metadata')),
    ).toMatchObject({ kind: 'permanent' })
    expect(classifyVectorizeError(new Error('unauthorized 401'))).toMatchObject({
      kind: 'permanent',
      status: 401,
    })
  })

  it('applies exponential backoff with jitter and Retry-After preference', () => {
    const withRetryAfter = computeBackoffMs({
      attempt: 1,
      retryAfterMs: 1500,
      random: () => 0,
    })
    expect(withRetryAfter).toBe(1500)

    const first = computeBackoffMs({ attempt: 1, baseDelayMs: 1000, random: () => 0 })
    const third = computeBackoffMs({ attempt: 3, baseDelayMs: 1000, random: () => 0 })
    expect(first).toBeGreaterThanOrEqual(500)
    expect(third).toBeGreaterThan(first)
  })
})

describe('withVectorizeRetries', () => {
  it('retries transient failures then succeeds without re-running side effects beyond the operation', async () => {
    let calls = 0
    const result = await withVectorizeRetries({
      maxRetries: 5,
      sleepFn: async () => undefined,
      random: () => 0,
      operation: async () => {
        calls += 1
        if (calls < 3) {
          throw new Error('VECTOR_UPSERT_ERROR: Status + 503')
        }
        return { ok: true, calls }
      },
    })
    expect(result).toEqual({ ok: true, calls: 3 })
    expect(calls).toBe(3)
  })

  it('reconciles ambiguous 500 failures before retrying the write', async () => {
    let writes = 0
    let reconciles = 0
    const result = await withVectorizeRetries({
      maxRetries: 5,
      sleepFn: async () => undefined,
      operation: async () => {
        writes += 1
        throw new Error('VECTOR_UPSERT_ERROR: Status + 500')
      },
      reconcile: async () => {
        reconciles += 1
        if (reconciles >= 1) {
          return { recovered: true }
        }
        return null
      },
    })
    expect(result).toEqual({ recovered: true })
    expect(writes).toBe(1)
    expect(reconciles).toBe(1)
  })

  it('exhausts retries for persistent transient errors', async () => {
    const operation = vi.fn(async () => {
      throw new Error('Status + 502')
    })
    await expect(
      withVectorizeRetries({
        operation,
        maxRetries: 2,
        sleepFn: async () => undefined,
        random: () => 0,
      }),
    ).rejects.toBeInstanceOf(RetryExhaustedError)
    expect(operation).toHaveBeenCalledTimes(3)
  })

  it('does not retry permanent errors or exhausted quota', async () => {
    await expect(
      withVectorizeRetries({
        maxRetries: 5,
        sleepFn: async () => undefined,
        operation: async () => {
          throw new VectorStoreError('DIMENSION_MISMATCH', 'bad dims')
        },
      }),
    ).rejects.toMatchObject({ code: 'DIMENSION_MISMATCH' })

    await expect(
      withVectorizeRetries({
        maxRetries: 5,
        sleepFn: async () => undefined,
        operation: async () => {
          throw new Error('429 Workers AI daily quota exhausted')
        },
      }),
    ).rejects.toBeInstanceOf(QuotaExhaustedError)
  })
})
