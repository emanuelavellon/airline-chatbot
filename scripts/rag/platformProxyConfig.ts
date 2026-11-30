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
/** Phase 7.1.2.2 — remote D1 only (no AI / Vectorize bindings). */
export const REMOTE_D1_SYNC_WRANGLER_CONFIG = 'wrangler.d1-remote-sync.jsonc' as const

export type PlatformProxyMode =
  | 'offline-local'
  | 'live-remote-ai-vectorize'
  | 'remote-d1-sync'

export type ResolvedPlatformProxyOptions = {
  configPath: string
  persist: true
  remoteBindings: boolean
}

type WranglerBindingProbe = {
  vars?: { AI_INFERENCE_ENABLED?: string }
  ai?: { binding?: string; remote?: boolean }
  vectorize?: Array<{ binding?: string; index_name?: string; remote?: boolean }>
  d1_databases?: Array<{
    binding?: string
    database_name?: string
    database_id?: string
    remote?: boolean
  }>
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
 * Assert the D1 remote-sync Wrangler config targets existing air-india-db remotely
 * and does not expose AI / Vectorize bindings (no embed / Vectorize mutation path).
 */
export function assertRemoteD1SyncBindingConfig(
  configRelativePath: string = REMOTE_D1_SYNC_WRANGLER_CONFIG,
): {
  configPath: string
  d1Remote: true
  aiAbsent: true
  vectorizeAbsent: true
} {
  const probe = loadWranglerBindingProbe(configRelativePath)
  const db = probe.d1_databases?.[0]

  if (probe.ai !== undefined) {
    throw new Error(
      `${configRelativePath}: AI binding must be omitted for D1 corpus sync (no embeddings).`,
    )
  }
  if (probe.vectorize !== undefined && (probe.vectorize?.length ?? 0) > 0) {
    throw new Error(
      `${configRelativePath}: VECTORIZE binding must be omitted for D1 corpus sync (no re-embed).`,
    )
  }
  if (
    db?.binding !== 'DB' ||
    db.database_name !== 'air-india-db' ||
    db.database_id !== '542772bf-c421-4a40-bd1a-4b5eda070bfa' ||
    db.remote !== true
  ) {
    throw new Error(
      `${configRelativePath}: DB must bind existing air-india-db with remote: true (do not create a new database).`,
    )
  }
  if (probe.vars?.AI_INFERENCE_ENABLED !== 'false') {
    throw new Error(
      `${configRelativePath}: AI_INFERENCE_ENABLED must remain "false" during D1 corpus sync.`,
    )
  }

  return {
    configPath: resolveFromProjectRoot(configRelativePath),
    d1Remote: true,
    aiAbsent: true,
    vectorizeAbsent: true,
  }
}

/**
 * Build getPlatformProxy options for RAG CLIs.
 * Live mode uses wrangler.rag-live.jsonc so AI/VECTORIZE are remote and DB stays local.
 * Remote D1 sync uses wrangler.d1-remote-sync.jsonc (DB remote only).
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

  if (mode === 'remote-d1-sync') {
    const remoteD1 = assertRemoteD1SyncBindingConfig()
    return {
      configPath: remoteD1.configPath,
      persist: true,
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
