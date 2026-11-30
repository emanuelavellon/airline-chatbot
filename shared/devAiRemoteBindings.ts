/**
 * Phase 4.4 fix — apply remote AI + Vectorize overrides for `npm run dev:ai`.
 *
 * The Cloudflare Vite plugin merges programmatic `config` with defu:
 * arrays are *concatenated*, not replaced. Returning a new `vectorize: [...]`
 * therefore leaves the wrangler.jsonc entry (without remote:true) in place,
 * so Miniflare keeps a non-remote Vectorize stub and queries fail at runtime
 * even though AI object merges (`remote: true`) succeed.
 *
 * Mutate the existing binding in place (and do not return a merge object).
 */

/** Local `dev:ai` daily quota (string form for Wrangler vars). Matches production default. */
export const DEV_AI_DAILY_INFERENCE_LIMIT_VAR = '300' as const

export type DevAiWranglerBindingConfig = {
  ai?: { binding?: string; remote?: boolean }
  vectorize?: Array<{
    binding?: string
    index_name?: string
    remote?: boolean
  }>
  d1_databases?: Array<{
    binding?: string
    remote?: boolean
  }>
  // Vite/Wrangler WorkerConfig uses Json values; we only write string vars.
  vars?: Record<string, unknown>
}

export type ApplyDevAiRemoteOverridesResult = {
  aiRemote: boolean
  vectorizeRemote: boolean
  d1RemainsLocal: boolean
  vectorizeBindingCount: number
}

/**
 * Strip credential-like tokens from upstream errors before logging.
 * Keeps Cloudflare error codes / short messages for operators.
 */
export function sanitizeUpstreamErrorMessage(message: string, maxLength = 400): string {
  const withoutSecrets = message
    .replace(/\b(Bearer\s+)[A-Za-z0-9._-]+/gi, '$1[REDACTED]')
    .replace(/\b(api[_-]?key|token|secret|password|authorization)\s*[:=]\s*["']?[^"'\s]+/gi, '$1=[REDACTED]')
    .replace(/\b[A-Fa-f0-9]{32,}\b/g, '[REDACTED_HEX]')
    .replace(/\s+/g, ' ')
    .trim()
  if (withoutSecrets.length <= maxLength) {
    return withoutSecrets
  }
  return `${withoutSecrets.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`
}

/**
 * In-place remote opt-in for local Vite serve (`CLOUDFLARE_REMOTE_AI=true`).
 * Preserves a single VECTORIZE binding and keeps D1 local.
 */
export function applyDevAiRemoteBindingOverrides(
  userConfig: DevAiWranglerBindingConfig,
): ApplyDevAiRemoteOverridesResult {
  userConfig.ai = {
    ...(userConfig.ai ?? {}),
    binding: userConfig.ai?.binding ?? 'AI',
    remote: true,
  }

  const existingVectorize = userConfig.vectorize ?? []
  if (existingVectorize.length === 0) {
    userConfig.vectorize = [
      {
        binding: 'VECTORIZE',
        index_name: 'air-india-policies',
        remote: true,
      },
    ]
  } else {
    // Mutate every existing entry in place — never append a duplicate binding.
    for (const entry of existingVectorize) {
      if (entry.binding === 'VECTORIZE' || entry.binding === undefined) {
        entry.binding = entry.binding ?? 'VECTORIZE'
        entry.index_name = entry.index_name ?? 'air-india-policies'
        entry.remote = true
      }
    }
    userConfig.vectorize = existingVectorize
  }

  // D1 must stay local during dev:ai (do not set remote:true).
  if (userConfig.d1_databases) {
    for (const db of userConfig.d1_databases) {
      if (db.binding === 'DB' || db.binding === undefined) {
        db.remote = false
      }
    }
  }

  const existingRerank = userConfig.vars?.POLICY_RETRIEVAL_RERANK_ENABLED
  userConfig.vars = {
    ...(userConfig.vars ?? {}),
    AI_INFERENCE_ENABLED: 'true',
    POLICY_RETRIEVAL_RERANK_ENABLED:
      typeof existingRerank === 'string' ? existingRerank : 'false',
    // Raise internal D1 quota for local Neurons headroom; does not reset existing counters.
    DAILY_INFERENCE_LIMIT: DEV_AI_DAILY_INFERENCE_LIMIT_VAR,
  }

  const vectorize = userConfig.vectorize ?? []
  return {
    aiRemote: userConfig.ai.remote === true,
    vectorizeRemote: vectorize.every((entry) => entry.remote === true),
    d1RemainsLocal: (userConfig.d1_databases ?? []).every((db) => db.remote === false),
    vectorizeBindingCount: vectorize.length,
  }
}
