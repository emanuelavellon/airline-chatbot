/** Production / offline default when `DAILY_INFERENCE_LIMIT` is unset or invalid. */
export const DAILY_INFERENCE_LIMIT = 300 as const

/** Local `npm run dev:ai` budget (aligned with production; still within clamp max 500). */
export const DEV_AI_DAILY_INFERENCE_LIMIT = 300 as const

/** Inclusive bounds for configurable daily inference units (Gemma + embeds). */
export const MIN_DAILY_INFERENCE_LIMIT = 1 as const
export const MAX_DAILY_INFERENCE_LIMIT = 500 as const

const RESERVE_DAILY_ATTEMPT_SQL = `
INSERT INTO daily_inference_usage (usage_date, attempt_count, updated_at)
VALUES (?, 1, ?)
ON CONFLICT(usage_date) DO UPDATE SET
  attempt_count = daily_inference_usage.attempt_count + 1,
  updated_at = excluded.updated_at
WHERE daily_inference_usage.attempt_count < ?
RETURNING attempt_count
`

export type UsageErrorCode = 'DAILY_LIMIT_EXCEEDED' | 'QUOTA_STORAGE_UNAVAILABLE'

export class UsageQuotaError extends Error {
  readonly code: UsageErrorCode

  constructor(code: UsageErrorCode, message: string) {
    super(message)
    this.name = 'UsageQuotaError'
    this.code = code
  }
}

export interface UsageReservation {
  usageDate: string
  attemptCount: number
  dailyLimit: number
}

export interface ReserveUsageOptions {
  now?: Date
  dailyLimit?: number
}

export function getUtcUsageDate(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10)
}

/**
 * Parse `DAILY_INFERENCE_LIMIT` from env/bindings.
 * Invalid, empty, non-integer, or out-of-bounds values fall back to the production default (50).
 */
export function parseDailyInferenceLimit(raw: unknown): number {
  if (typeof raw === 'number' && Number.isInteger(raw)) {
    if (raw >= MIN_DAILY_INFERENCE_LIMIT && raw <= MAX_DAILY_INFERENCE_LIMIT) {
      return raw
    }
    return DAILY_INFERENCE_LIMIT
  }

  if (typeof raw !== 'string') {
    return DAILY_INFERENCE_LIMIT
  }

  const trimmed = raw.trim()
  if (!trimmed || !/^\d+$/.test(trimmed)) {
    return DAILY_INFERENCE_LIMIT
  }

  const parsed = Number(trimmed)
  if (
    !Number.isInteger(parsed) ||
    parsed < MIN_DAILY_INFERENCE_LIMIT ||
    parsed > MAX_DAILY_INFERENCE_LIMIT
  ) {
    return DAILY_INFERENCE_LIMIT
  }

  return parsed
}

interface UsageRow {
  attempt_count: unknown
}

export async function reserveDailyInferenceAttempt(
  db: D1Database | undefined,
  options: ReserveUsageOptions = {},
): Promise<UsageReservation> {
  const now = options.now ?? new Date()
  const dailyLimit =
    options.dailyLimit !== undefined
      ? parseDailyInferenceLimit(options.dailyLimit)
      : DAILY_INFERENCE_LIMIT
  const usageDate = getUtcUsageDate(now)

  if (!db || !Number.isInteger(dailyLimit) || dailyLimit < 1) {
    throw new UsageQuotaError('QUOTA_STORAGE_UNAVAILABLE', 'Quota storage is unavailable.')
  }

  let row: UsageRow | null
  try {
    row = await db
      .prepare(RESERVE_DAILY_ATTEMPT_SQL)
      .bind(usageDate, now.toISOString(), dailyLimit)
      .first<UsageRow>()
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'quota_reservation_error',
        usageDate,
        errorName: error instanceof Error ? error.name : 'UnknownError',
      }),
    )
    throw new UsageQuotaError('QUOTA_STORAGE_UNAVAILABLE', 'Unable to reserve daily usage quota.')
  }

  if (row === null) {
    console.warn(
      JSON.stringify({
        event: 'quota_limit_reached',
        usageDate,
        dailyLimit,
      }),
    )
    throw new UsageQuotaError('DAILY_LIMIT_EXCEEDED', 'Daily inference limit reached.')
  }

  const attemptCount = row.attempt_count
  if (
    typeof attemptCount !== 'number' ||
    !Number.isInteger(attemptCount) ||
    attemptCount < 1 ||
    attemptCount > dailyLimit
  ) {
    console.error(
      JSON.stringify({
        event: 'quota_invalid_row',
        usageDate,
      }),
    )
    throw new UsageQuotaError('QUOTA_STORAGE_UNAVAILABLE', 'Invalid quota reservation state.')
  }

  return {
    usageDate,
    attemptCount,
    dailyLimit,
  }
}
