import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_WRANGLER_CONFIG,
  LIVE_RAG_WRANGLER_CONFIG,
  assertLiveRemoteBindingConfig,
  assertOfflineDefaultDoesNotForceVectorizeRemote,
  buildRagPlatformProxyOptions,
  loadWranglerBindingProbe,
} from './platformProxyConfig'

describe('RAG getPlatformProxy remote binding configuration', () => {
  it('keeps offline wrangler.jsonc from forcing VECTORIZE remote', () => {
    expect(() => assertOfflineDefaultDoesNotForceVectorizeRemote()).not.toThrow()
    const probe = loadWranglerBindingProbe(DEFAULT_WRANGLER_CONFIG)
    expect(probe.vectorize?.[0]?.remote).not.toBe(true)
    expect(probe.d1_databases?.[0]?.remote).toBe(false)
    expect(probe.ai?.remote).not.toBe(true)
  })

  it('configures live wrangler.rag-live.jsonc with AI+VECTORIZE remote and DB local', () => {
    const live = assertLiveRemoteBindingConfig()
    expect(live.aiRemote).toBe(true)
    expect(live.vectorizeRemote).toBe(true)
    expect(live.d1Remote).toBe(false)
    expect(path.basename(live.configPath)).toBe(LIVE_RAG_WRANGLER_CONFIG)

    const probe = loadWranglerBindingProbe(LIVE_RAG_WRANGLER_CONFIG)
    expect(probe.ai).toEqual({ binding: 'AI', remote: true })
    expect(probe.vectorize?.[0]).toMatchObject({
      binding: 'VECTORIZE',
      index_name: 'air-india-policies',
      remote: true,
    })
    expect(probe.d1_databases?.[0]).toMatchObject({
      binding: 'DB',
      remote: false,
    })
  })

  it('keeps production chat inference disabled in the live RAG Wrangler config', () => {
    const probe = loadWranglerBindingProbe(LIVE_RAG_WRANGLER_CONFIG)
    expect(probe.vars?.AI_INFERENCE_ENABLED).toBe('false')
  })

  it('builds live getPlatformProxy options that point at wrangler.rag-live.jsonc', () => {
    const options = buildRagPlatformProxyOptions('live-remote-ai-vectorize')
    expect(path.basename(options.configPath)).toBe(LIVE_RAG_WRANGLER_CONFIG)
    expect(options.persist).toBe(true)
    expect(options.remoteBindings).toBe(true)
  })

  it('builds offline getPlatformProxy options that point at default wrangler.jsonc', () => {
    const options = buildRagPlatformProxyOptions('offline-local')
    expect(path.basename(options.configPath)).toBe(DEFAULT_WRANGLER_CONFIG)
    expect(options.persist).toBe(true)
    expect(options.remoteBindings).toBe(false)
  })

  it('rejects the offline default as a live config (missing binding remote:true)', () => {
    // Offline default intentionally omits AI/VECTORIZE remote:true.
    expect(() => assertLiveRemoteBindingConfig(DEFAULT_WRANGLER_CONFIG)).toThrow(
      /ai binding must be \{ binding: "AI", remote: true \}/,
    )
  })
})

