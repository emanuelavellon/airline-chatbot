export const DAILY_INFERENCE_LIMIT = 50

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

interface UsageRow {
  attempt_count: unknown
}

export async function reserveDailyInferenceAttempt(
  db: D1Database | undefined,
  options: ReserveUsageOptions = {},
): Promise<UsageReservation> {
  const now = options.now ?? new Date()
  const dailyLimit = options.dailyLimit ?? DAILY_INFERENCE_LIMIT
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
