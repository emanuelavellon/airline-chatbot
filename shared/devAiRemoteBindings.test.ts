import { describe, expect, it } from 'vitest'
import {
  applyDevAiRemoteBindingOverrides,
  DEV_AI_DAILY_INFERENCE_LIMIT_VAR,
  sanitizeUpstreamErrorMessage,
  type DevAiWranglerBindingConfig,
} from './devAiRemoteBindings'

function baseOfflineConfig(): DevAiWranglerBindingConfig {
  return {
    ai: { binding: 'AI' },
    vectorize: [
      {
        binding: 'VECTORIZE',
        index_name: 'air-india-policies',
      },
    ],
    d1_databases: [
      {
        binding: 'DB',
        remote: false,
      },
    ],
    vars: {
      AI_INFERENCE_ENABLED: 'false',
      POLICY_RETRIEVAL_RERANK_ENABLED: 'false',
      DAILY_INFERENCE_LIMIT: '300',
    },
  }
}

describe('applyDevAiRemoteBindingOverrides', () => {
  it('mutates the existing VECTORIZE binding in place (no duplicate array entry)', () => {
    const config = baseOfflineConfig()
    const beforeRef = config.vectorize![0]

    const result = applyDevAiRemoteBindingOverrides(config)

    expect(config.vectorize).toHaveLength(1)
    expect(config.vectorize![0]).toBe(beforeRef)
    expect(config.vectorize![0]).toEqual({
      binding: 'VECTORIZE',
      index_name: 'air-india-policies',
      remote: true,
    })
    expect(config.ai).toEqual({ binding: 'AI', remote: true })
    expect(config.d1_databases?.[0]?.remote).toBe(false)
    expect(config.vars?.AI_INFERENCE_ENABLED).toBe('true')
    expect(config.vars?.POLICY_RETRIEVAL_RERANK_ENABLED).toBe('false')
    expect(config.vars?.DAILY_INFERENCE_LIMIT).toBe(DEV_AI_DAILY_INFERENCE_LIMIT_VAR)
    expect(config.vars?.DAILY_INFERENCE_LIMIT).toBe('300')
    expect(result).toEqual({
      aiRemote: true,
      vectorizeRemote: true,
      d1RemainsLocal: true,
      vectorizeBindingCount: 1,
    })
  })

  it('documents why returning a concatenated vectorize array is incorrect', () => {
    // Simulates the broken Phase 4.4 vite override (defu concatenates arrays).
    const offline = baseOfflineConfig()
    const brokenMerge = {
      ...offline,
      vectorize: [
        {
          binding: 'VECTORIZE',
          index_name: 'air-india-policies',
          remote: true,
        },
        ...(offline.vectorize ?? []),
      ],
    }

    expect(brokenMerge.vectorize).toHaveLength(2)
    expect(brokenMerge.vectorize.some((entry) => entry.remote !== true)).toBe(true)

    const fixed = baseOfflineConfig()
    applyDevAiRemoteBindingOverrides(fixed)
    expect(fixed.vectorize).toHaveLength(1)
    expect(fixed.vectorize?.every((entry) => entry.remote === true)).toBe(true)
  })

  it('preserves an explicit POLICY_RETRIEVAL_RERANK_ENABLED override', () => {
    const config = baseOfflineConfig()
    config.vars!.POLICY_RETRIEVAL_RERANK_ENABLED = 'true'
    applyDevAiRemoteBindingOverrides(config)
    expect(config.vars?.POLICY_RETRIEVAL_RERANK_ENABLED).toBe('true')
  })
})

describe('sanitizeUpstreamErrorMessage', () => {
  it('redacts bearer tokens and long hex blobs while keeping useful error text', () => {
    const sanitized = sanitizeUpstreamErrorMessage(
      'Vectorize query failed: Bearer abc.def.ghi status 400 code deadbeefdeadbeefdeadbeefdeadbeefdeadbeef',
    )
    expect(sanitized).toContain('Vectorize query failed')
    expect(sanitized).toContain('[REDACTED]')
    expect(sanitized).toContain('[REDACTED_HEX]')
    expect(sanitized).not.toContain('abc.def.ghi')
    expect(sanitized).not.toContain('deadbeefdeadbeefdeadbeefdeadbeefdeadbeef')
  })
})
