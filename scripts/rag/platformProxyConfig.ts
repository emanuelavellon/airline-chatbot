/**
 * Shared getPlatformProxy configuration for RAG CLIs.
 *
 * Important: Vite's `@cloudflare/vite-plugin` remote binding overrides do NOT
 * apply to standalone `tsx` scripts. Those scripts must pass an explicit
 * Wrangler config that sets `remote: true` on AI + VECTORIZE while keeping DB local.
 *
 * @see https://developers.cloudflare.com/workers/local-development/
 * @see https://developers.cloudflare.com/workers/wrangler/api/
 */

import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

export const DEFAULT_WRANGLER_CONFIG = 'wrangler.jsonc' as const
export const LIVE_RAG_WRANGLER_CONFIG = 'wrangler.rag-live.jsonc' as const

export type PlatformProxyMode = 'offline-local' | 'live-remote-ai-vectorize'

export type ResolvedPlatformProxyOptions = {
  configPath: string
  persist: true
  remoteBindings: boolean
}

type WranglerBindingProbe = {
  vars?: { AI_INFERENCE_ENABLED?: string }
  ai?: { binding?: string; remote?: boolean }
  vectorize?: Array<{ binding?: string; index_name?: string; remote?: boolean }>
  d1_databases?: Array<{ binding?: string; remote?: boolean }>
}

function stripJsonc(raw: string): string {
  // Remove // line comments and trailing commas for a lightweight JSONC parse.
  return raw
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/,\s*([\]}])/g, '$1')
}

export function resolveFromProjectRoot(relativePath: string): string {
  return path.resolve(PROJECT_ROOT, relativePath)
}

export function loadWranglerBindingProbe(configRelativePath: string): WranglerBindingProbe {
  const absolutePath = resolveFromProjectRoot(configRelativePath)
  const raw = readFileSync(absolutePath, 'utf8')
  return JSON.parse(stripJsonc(raw)) as WranglerBindingProbe
}

/**
 * Assert the effective live Wrangler config wires AI + VECTORIZE remotely and DB locally.
 */
export function assertLiveRemoteBindingConfig(
  configRelativePath: string = LIVE_RAG_WRANGLER_CONFIG,
): {
  configPath: string
  aiRemote: true
  vectorizeRemote: true
  d1Remote: false
} {
  const probe = loadWranglerBindingProbe(configRelativePath)
  const vectorize = probe.vectorize?.[0]

  if (probe.ai?.binding !== 'AI' || probe.ai.remote !== true) {
    throw new Error(
      `${configRelativePath}: ai binding must be { binding: "AI", remote: true } for live RAG.`,
    )
  }
  if (
    vectorize?.binding !== 'VECTORIZE' ||
    vectorize.index_name !== 'air-india-policies' ||
    vectorize.remote !== true
  ) {
    throw new Error(
      `${configRelativePath}: VECTORIZE must target air-india-policies with remote: true for live RAG.`,
    )
  }
  if (probe.d1_databases?.[0]?.binding !== 'DB' || probe.d1_databases[0].remote !== false) {
    throw new Error(
      `${configRelativePath}: DB must remain local (remote: false) during live RAG operations.`,
    )
  }

  return {
    configPath: resolveFromProjectRoot(configRelativePath),
    aiRemote: true,
    vectorizeRemote: true,
    d1Remote: false,
  }
}

/**
 * Assert the default offline Wrangler config does not force VECTORIZE remote.
 */
export function assertOfflineDefaultDoesNotForceVectorizeRemote(
  configRelativePath: string = DEFAULT_WRANGLER_CONFIG,
): void {
  const probe = loadWranglerBindingProbe(configRelativePath)
  const vectorize = probe.vectorize?.[0]
  if (vectorize?.remote === true) {
    throw new Error(
      `${configRelativePath}: offline default must not set VECTORIZE.remote=true (use ${LIVE_RAG_WRANGLER_CONFIG} for live).`,
    )
  }
  if (probe.d1_databases?.[0]?.remote !== false) {
    throw new Error(`${configRelativePath}: DB should stay remote:false in the default config.`)
  }
}

/**
 * Build getPlatformProxy options for RAG CLIs.
 * Live mode uses wrangler.rag-live.jsonc so AI/VECTORIZE are remote and DB stays local.
 */
export function buildRagPlatformProxyOptions(
  mode: PlatformProxyMode,
): ResolvedPlatformProxyOptions {
  if (mode === 'live-remote-ai-vectorize') {
    const live = assertLiveRemoteBindingConfig()
    return {
      configPath: live.configPath,
      persist: true,
      // Still required so Wrangler enables the remote-bindings proxy session.
      remoteBindings: true,
    }
  }

  assertOfflineDefaultDoesNotForceVectorizeRemote()
  return {
    configPath: resolveFromProjectRoot(DEFAULT_WRANGLER_CONFIG),
    persist: true,
    remoteBindings: false,
  }
}
