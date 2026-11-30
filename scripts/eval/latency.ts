/**
 * Phase 6.2.2 — Latency percentile helpers from saved evaluation observations.
 */

export type LatencyPercentiles = {
  count: number
  p50: number | null
  p90: number | null
  p95: number | null
  mean: number | null
}

function percentileNearestRank(sortedAscending: readonly number[], percentile: number): number | null {
  if (sortedAscending.length === 0) return null
  if (percentile <= 0) return sortedAscending[0] ?? null
  if (percentile >= 100) return sortedAscending[sortedAscending.length - 1] ?? null
  const rank = Math.ceil((percentile / 100) * sortedAscending.length)
  const index = Math.min(sortedAscending.length, Math.max(1, rank)) - 1
  return sortedAscending[index] ?? null
}

export function computeLatencyPercentiles(values: readonly number[]): LatencyPercentiles {
  const cleaned = values.filter((value) => Number.isFinite(value) && value >= 0)
  if (cleaned.length === 0) {
    return { count: 0, p50: null, p90: null, p95: null, mean: null }
  }
  const sorted = [...cleaned].sort((a, b) => a - b)
  const mean = sorted.reduce((sum, value) => sum + value, 0) / sorted.length
  return {
    count: sorted.length,
    p50: percentileNearestRank(sorted, 50),
    p90: percentileNearestRank(sorted, 90),
    p95: percentileNearestRank(sorted, 95),
    mean,
  }
}
