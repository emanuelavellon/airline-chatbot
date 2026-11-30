import { describe, expect, it, vi } from 'vitest'
import {
  DAILY_INFERENCE_LIMIT,
  DEV_AI_DAILY_INFERENCE_LIMIT,
  MAX_DAILY_INFERENCE_LIMIT,
  MIN_DAILY_INFERENCE_LIMIT,
  getUtcUsageDate,
  parseDailyInferenceLimit,
  reserveDailyInferenceAttempt,
  UsageQuotaError,
} from './usageService'

/**
 * Mocked in-memory D1 simulation for unit tests (does not invoke Cloudflare or remote resources).
 * Simulates SQLite's single-statement atomic UPSERT + WHERE attempt_count < limit RETURNING attempt_count.
 */
function createSimulatedD1(initialCounts: Record<string, number> = {}) {
  const counts = new Map<string, number>(Object.entries(initialCounts))
  const capturedQueries: Array<{ sql: string; params: unknown[] }> = []

  const db = {
    prepare(sql: string) {
      return {
        bind(...params: unknown[]) {
          return {
            async first<T>() {
              capturedQueries.push({ sql, params })
              const [usageDate, , limit] = params as [string, string, number]
              const current = counts.get(usageDate) ?? 0
              if (current >= limit) {
                return null
              }
              const next = current + 1
              counts.set(usageDate, next)
              return { attempt_count: next } as T
            },
          }
        },
      }
    },
  } as unknown as D1Database

  return { db, counts, capturedQueries }
}

describe('parseDailyInferenceLimit', () => {
  it('accepts bounded positive integers and string digits', () => {
    expect(parseDailyInferenceLimit(50)).toBe(50)
    expect(parseDailyInferenceLimit(300)).toBe(DAILY_INFERENCE_LIMIT)
    expect(parseDailyInferenceLimit(DEV_AI_DAILY_INFERENCE_LIMIT)).toBe(
      DEV_AI_DAILY_INFERENCE_LIMIT,
    )
    expect(parseDailyInferenceLimit('150')).toBe(150)
    expect(parseDailyInferenceLimit(' 75 ')).toBe(75)
    expect(parseDailyInferenceLimit(MIN_DAILY_INFERENCE_LIMIT)).toBe(1)
    expect(parseDailyInferenceLimit(MAX_DAILY_INFERENCE_LIMIT)).toBe(500)
  })

  it('falls back to the production default for invalid or out-of-bounds values', () => {
    expect(parseDailyInferenceLimit(undefined)).toBe(DAILY_INFERENCE_LIMIT)
    expect(parseDailyInferenceLimit(null)).toBe(DAILY_INFERENCE_LIMIT)
    expect(parseDailyInferenceLimit('')).toBe(DAILY_INFERENCE_LIMIT)
    expect(parseDailyInferenceLimit('abc')).toBe(DAILY_INFERENCE_LIMIT)
    expect(parseDailyInferenceLimit('50.5')).toBe(DAILY_INFERENCE_LIMIT)
    expect(parseDailyInferenceLimit('-10')).toBe(DAILY_INFERENCE_LIMIT)
    expect(parseDailyInferenceLimit('0')).toBe(DAILY_INFERENCE_LIMIT)
    expect(parseDailyInferenceLimit(0)).toBe(DAILY_INFERENCE_LIMIT)
    expect(parseDailyInferenceLimit(MAX_DAILY_INFERENCE_LIMIT + 1)).toBe(DAILY_INFERENCE_LIMIT)
    expect(parseDailyInferenceLimit('1000')).toBe(DAILY_INFERENCE_LIMIT)
  })
})

describe('usageService (mocked D1 unit tests)', () => {
  it('computes UTC-based usage dates across timezone boundaries', () => {
    expect(getUtcUsageDate(new Date('2026-11-28T23:59:59.999Z'))).toBe('2026-11-28')
    expect(getUtcUsageDate(new Date('2026-11-29T00:00:00.000Z'))).toBe('2026-11-29')
  })

  it('reserves up to DAILY_INFERENCE_LIMIT attempts and rejects the next', async () => {
    const { db, capturedQueries } = createSimulatedD1()
    const fixedNow = new Date('2026-11-28T12:00:00.000Z')

    for (let i = 1; i <= DAILY_INFERENCE_LIMIT; i += 1) {
      const reservation = await reserveDailyInferenceAttempt(db, { now: fixedNow })
      expect(reservation).toEqual({
        usageDate: '2026-11-28',
        attemptCount: i,
        dailyLimit: DAILY_INFERENCE_LIMIT,
      })
    }

    expect(capturedQueries[0]?.sql).toContain('ON CONFLICT(usage_date) DO UPDATE')
    expect(capturedQueries[0]?.sql).toContain('WHERE daily_inference_usage.attempt_count < ?')

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await expect(reserveDailyInferenceAttempt(db, { now: fixedNow })).rejects.toMatchObject({
      name: 'UsageQuotaError',
      code: 'DAILY_LIMIT_EXCEEDED',
    })
    warnSpy.mockRestore()
  })

  it('resets automatically at UTC midnight', async () => {
    const { db } = createSimulatedD1({ '2026-11-28': DAILY_INFERENCE_LIMIT })
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

    await expect(
      reserveDailyInferenceAttempt(db, { now: new Date('2026-11-28T23:59:59Z') }),
    ).rejects.toBeInstanceOf(UsageQuotaError)

    const nextDay = await reserveDailyInferenceAttempt(db, {
      now: new Date('2026-11-29T00:00:00Z'),
    })
    expect(nextDay.usageDate).toBe('2026-11-29')
    expect(nextDay.attemptCount).toBe(1)

    warnSpy.mockRestore()
  })

  it('enforces atomic reservation under concurrent requests at the quota boundary', async () => {
    const { db, counts } = createSimulatedD1({
      '2026-11-28': DAILY_INFERENCE_LIMIT - 2,
    })
    const fixedNow = new Date('2026-11-28T18:30:00Z')
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

    const results = await Promise.allSettled(
      Array.from({ length: 10 }, () => reserveDailyInferenceAttempt(db, { now: fixedNow })),
    )

    const fulfilled = results.filter((r) => r.status === 'fulfilled')
    const rejected = results.filter((r) => r.status === 'rejected')

    expect(fulfilled).toHaveLength(2)
    expect(rejected).toHaveLength(8)
    expect(counts.get('2026-11-28')).toBe(DAILY_INFERENCE_LIMIT)

    warnSpy.mockRestore()
  })

  it('fails closed when D1 is missing, throws, or returns an invalid row', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    await expect(reserveDailyInferenceAttempt(undefined)).rejects.toMatchObject({
      code: 'QUOTA_STORAGE_UNAVAILABLE',
    })

    const failingDb = {
      prepare: () => ({
        bind: () => ({
          first: async () => {
            throw new Error('SQLITE_ERROR: no such table: daily_inference_usage')
          },
        }),
      }),
    } as unknown as D1Database

    await expect(reserveDailyInferenceAttempt(failingDb)).rejects.toMatchObject({
      code: 'QUOTA_STORAGE_UNAVAILABLE',
    })

    const corruptedDb = {
      prepare: () => ({
        bind: () => ({
          first: async () => ({ attempt_count: 'not-a-number' }),
        }),
      }),
    } as unknown as D1Database

    await expect(reserveDailyInferenceAttempt(corruptedDb)).rejects.toMatchObject({
      code: 'QUOTA_STORAGE_UNAVAILABLE',
    })

    errorSpy.mockRestore()
  })

  it('respects a configured dailyLimit without resetting existing counters', async () => {
    const configuredLimit = 150
    const { db, counts, capturedQueries } = createSimulatedD1({ '2026-11-29': 44 })
    const fixedNow = new Date('2026-11-29T12:00:00.000Z')

    const reservation = await reserveDailyInferenceAttempt(db, {
      now: fixedNow,
      dailyLimit: configuredLimit,
    })
    expect(reservation).toEqual({
      usageDate: '2026-11-29',
      attemptCount: 45,
      dailyLimit: configuredLimit,
    })
    expect(counts.get('2026-11-29')).toBe(45)
    expect(capturedQueries.at(-1)?.params[2]).toBe(configuredLimit)

    // Existing counter continues under the configured ceiling (no reset).
    for (let count = 46; count <= configuredLimit; count += 1) {
      const next = await reserveDailyInferenceAttempt(db, {
        now: fixedNow,
        dailyLimit: configuredLimit,
      })
      expect(next.attemptCount).toBe(count)
    }

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await expect(
      reserveDailyInferenceAttempt(db, { now: fixedNow, dailyLimit: configuredLimit }),
    ).rejects.toMatchObject({ code: 'DAILY_LIMIT_EXCEEDED' })
    warnSpy.mockRestore()
  })

  it('falls back to the default limit when an invalid dailyLimit option is provided', async () => {
    const { db, capturedQueries } = createSimulatedD1()
    const fixedNow = new Date('2026-11-29T12:00:00.000Z')

    const reservation = await reserveDailyInferenceAttempt(db, {
      now: fixedNow,
      dailyLimit: 0,
    })
    expect(reservation.dailyLimit).toBe(DAILY_INFERENCE_LIMIT)
    expect(capturedQueries[0]?.params[2]).toBe(DAILY_INFERENCE_LIMIT)
  })
})
