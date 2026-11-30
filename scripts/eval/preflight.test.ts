import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_LLM_EVAL_ENDPOINT } from './constants'
import {
  assertLiveEvalEndpointHealthy,
  deriveHealthUrlFromChatEndpoint,
  EvalInfrastructureError,
  isConnectivityFailure,
  toInfrastructureError,
} from './preflight'

describe('deriveHealthUrlFromChatEndpoint', () => {
  it('maps the default chat stream URL to /api/health on the same origin', () => {
    expect(deriveHealthUrlFromChatEndpoint(DEFAULT_LLM_EVAL_ENDPOINT)).toBe(
      'http://localhost:5173/api/health',
    )
  })

  it('preserves custom hosts and strips the stream path', () => {
    expect(
      deriveHealthUrlFromChatEndpoint('http://127.0.0.1:5173/api/chat/stream?x=1'),
    ).toBe('http://127.0.0.1:5173/api/health')
  })

  it('rejects unparseable endpoints as infrastructure failures', () => {
    expect(() => deriveHealthUrlFromChatEndpoint('not-a-url')).toThrow(EvalInfrastructureError)
  })
})

describe('assertLiveEvalEndpointHealthy', () => {
  it('passes when health returns HTTP 200 with status ok', async () => {
    const fetchImpl = vi.fn(async () =>
      Response.json({ status: 'ok', service: 'maharaja-api', version: '0.1.0' }),
    ) as unknown as typeof fetch

    const result = await assertLiveEvalEndpointHealthy({
      chatEndpoint: DEFAULT_LLM_EVAL_ENDPOINT,
      fetchImpl,
    })

    expect(result.ok).toBe(true)
    expect(result.healthUrl).toBe('http://localhost:5173/api/health')
    expect(result.statusCode).toBe(200)
    expect(fetchImpl).toHaveBeenCalledOnce()
  })

  it('fails fast on connection refused with actionable localhost diagnostics', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError('fetch failed', {
        cause: new Error('connect ECONNREFUSED 127.0.0.1:5173'),
      })
    }) as unknown as typeof fetch

    await expect(
      assertLiveEvalEndpointHealthy({
        chatEndpoint: 'http://127.0.0.1:5173/api/chat/stream',
        fetchImpl,
      }),
    ).rejects.toMatchObject({
      name: 'EvalInfrastructureError',
      kind: 'infrastructure',
      diagnostics: {
        reason: 'transport_connectivity_failure',
      },
    })

    try {
      await assertLiveEvalEndpointHealthy({
        chatEndpoint: 'http://127.0.0.1:5173/api/chat/stream',
        fetchImpl,
      })
    } catch (error) {
      expect(error).toBeInstanceOf(EvalInfrastructureError)
      if (error instanceof EvalInfrastructureError) {
        expect(error.diagnostics.hints.some((hint) => hint.includes('localhost'))).toBe(true)
        expect(error.message).not.toMatch(/semantic accuracy/i)
      }
    }
  })

  it('fails fast when health returns a non-OK status', async () => {
    const fetchImpl = vi.fn(async () => new Response('down', { status: 503 })) as unknown as typeof fetch

    await expect(
      assertLiveEvalEndpointHealthy({
        chatEndpoint: DEFAULT_LLM_EVAL_ENDPOINT,
        fetchImpl,
      }),
    ).rejects.toBeInstanceOf(EvalInfrastructureError)
  })
})

describe('connectivity classification', () => {
  it('detects fetch failed / ECONNREFUSED as connectivity failures', () => {
    expect(
      isConnectivityFailure(
        new TypeError('fetch failed', { cause: new Error('connect ECONNREFUSED 127.0.0.1:5173') }),
      ),
    ).toBe(true)
    expect(isConnectivityFailure(new Error('model timed out after generation'))).toBe(false)
  })

  it('wraps connectivity errors without presenting them as model failures', () => {
    const wrapped = toInfrastructureError(
      new TypeError('fetch failed'),
      DEFAULT_LLM_EVAL_ENDPOINT,
    )
    expect(wrapped.kind).toBe('infrastructure')
    expect(wrapped.message).toContain(DEFAULT_LLM_EVAL_ENDPOINT)
    expect(wrapped.diagnostics.hints.length).toBeGreaterThan(0)
  })
})

describe('default endpoint host', () => {
  it('uses localhost rather than 127.0.0.1', () => {
    expect(DEFAULT_LLM_EVAL_ENDPOINT).toBe('http://localhost:5173/api/chat/stream')
    expect(DEFAULT_LLM_EVAL_ENDPOINT).not.toContain('127.0.0.1')
  })
})
