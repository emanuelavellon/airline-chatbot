import { describe, expect, it } from 'vitest'
import { computeLatencyPercentiles } from './latency'

describe('computeLatencyPercentiles', () => {
  it('computes mean, P50, P90, and P95 with nearest-rank', () => {
    const values = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
    const result = computeLatencyPercentiles(values)
    expect(result.count).toBe(10)
    expect(result.mean).toBe(5.5)
    expect(result.p50).toBe(5)
    expect(result.p90).toBe(9)
    expect(result.p95).toBe(10)
  })

  it('returns nulls for an empty series', () => {
    expect(computeLatencyPercentiles([])).toEqual({
      count: 0,
      p50: null,
      p90: null,
      p95: null,
      mean: null,
    })
  })
})
