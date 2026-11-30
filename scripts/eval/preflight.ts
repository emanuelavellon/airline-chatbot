/**
 * Phase 6.2.1 — Live evaluation connectivity preflight.
 * Fail fast on infrastructure issues so they are never scored as model quality.
 */

import { DEFAULT_LLM_EVAL_ENDPOINT } from './constants'

export const EVAL_INFRASTRUCTURE_ERROR_NAME = 'EvalInfrastructureError' as const

export type EvalInfrastructureDiagnostics = {
  chatEndpoint: string
  healthUrl: string
  reason: string
  hints: string[]
}

/**
 * Thrown for connectivity / endpoint infrastructure failures.
 * Callers must not treat these as semantic or model-quality failures.
 */
export class EvalInfrastructureError extends Error {
  readonly kind = 'infrastructure' as const
  readonly diagnostics: EvalInfrastructureDiagnostics

  constructor(message: string, diagnostics: EvalInfrastructureDiagnostics) {
    super(message)
    this.name = EVAL_INFRASTRUCTURE_ERROR_NAME
    this.diagnostics = diagnostics
  }
}

export function isEvalInfrastructureError(error: unknown): error is EvalInfrastructureError {
  return error instanceof EvalInfrastructureError
}

export function deriveHealthUrlFromChatEndpoint(chatEndpoint: string): string {
  let url: URL
  try {
    url = new URL(chatEndpoint)
  } catch {
    throw new EvalInfrastructureError(
      `Invalid LLM evaluation chat endpoint URL: ${chatEndpoint}`,
      {
        chatEndpoint,
        healthUrl: '(invalid)',
        reason: 'chat_endpoint_unparseable',
        hints: [
          `Set ${'LLM_EVAL_ENDPOINT'} to a valid absolute URL such as ${DEFAULT_LLM_EVAL_ENDPOINT}.`,
        ],
      },
    )
  }

  url.pathname = '/api/health'
  url.search = ''
  url.hash = ''
  return url.toString()
}

export function buildLocalhostConnectivityHints(chatEndpoint: string): string[] {
  const hints = [
    'Start the local API with `npm run dev:ai` and confirm the Vite URL is reachable.',
    `Probe health first: curl -sS "${deriveHealthUrlSafe(chatEndpoint)}"`,
    `Override if needed: LLM_EVAL_ENDPOINT=${DEFAULT_LLM_EVAL_ENDPOINT}`,
  ]

  try {
    const host = new URL(chatEndpoint).hostname
    if (host === '127.0.0.1') {
      hints.unshift(
        'On macOS, Vite may listen on localhost (often IPv6 ::1) while 127.0.0.1 is refused. Prefer http://localhost:5173/...',
      )
    }
  } catch {
    // ignore — caller already validates URL elsewhere
  }

  return hints
}

function deriveHealthUrlSafe(chatEndpoint: string): string {
  try {
    return deriveHealthUrlFromChatEndpoint(chatEndpoint)
  } catch {
    return 'http://localhost:5173/api/health'
  }
}

export function isConnectivityFailure(error: unknown): boolean {
  if (isEvalInfrastructureError(error)) {
    return true
  }
  if (!(error instanceof Error)) {
    return false
  }

  const parts = [error.name, error.message]
  if ('cause' in error && error.cause instanceof Error) {
    parts.push(error.cause.name, error.cause.message)
  }
  const combined = parts.join(' ').toLowerCase()

  return (
    combined.includes('econnrefused') ||
    combined.includes('enotfound') ||
    combined.includes('econnreset') ||
    combined.includes('enetunreach') ||
    combined.includes('fetch failed') ||
    combined.includes('networkerror') ||
    combined.includes('socket') ||
    combined.includes('connection refused')
  )
}

export function toInfrastructureError(
  error: unknown,
  chatEndpoint: string,
): EvalInfrastructureError {
  if (isEvalInfrastructureError(error)) {
    return error
  }

  const healthUrl = deriveHealthUrlSafe(chatEndpoint)
  const reason =
    error instanceof Error ? `${error.name}: ${error.message}` : 'unknown_connectivity_failure'

  return new EvalInfrastructureError(
    `LLM evaluation cannot reach the chat API at ${chatEndpoint} (${reason}).`,
    {
      chatEndpoint,
      healthUrl,
      reason: 'transport_connectivity_failure',
      hints: buildLocalhostConnectivityHints(chatEndpoint),
    },
  )
}

export type LiveHealthCheckOptions = {
  chatEndpoint: string
  fetchImpl?: typeof fetch
  timeoutMs?: number
}

export type LiveHealthCheckResult = {
  ok: true
  healthUrl: string
  statusCode: number
  latencyMs: number
}

/**
 * Live-only preflight: GET /api/health on the same origin as the chat stream endpoint.
 */
export async function assertLiveEvalEndpointHealthy(
  options: LiveHealthCheckOptions,
): Promise<LiveHealthCheckResult> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  const timeoutMs = options.timeoutMs ?? 5_000
  const healthUrl = deriveHealthUrlFromChatEndpoint(options.chatEndpoint)
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs)
  const startedAtMs = Date.now()

  try {
    let response: Response
    try {
      response = await fetchImpl(healthUrl, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      })
    } catch (error) {
      throw toInfrastructureError(error, options.chatEndpoint)
    }

    const latencyMs = Date.now() - startedAtMs

    if (!response.ok) {
      throw new EvalInfrastructureError(
        `LLM evaluation health check failed: GET ${healthUrl} returned HTTP ${response.status}.`,
        {
          chatEndpoint: options.chatEndpoint,
          healthUrl,
          reason: `health_http_${response.status}`,
          hints: [
            ...buildLocalhostConnectivityHints(options.chatEndpoint),
            'Health must return HTTP 200 before live evaluation cases execute.',
          ],
        },
      )
    }

    let body: unknown
    try {
      body = await response.json()
    } catch {
      throw new EvalInfrastructureError(
        `LLM evaluation health check failed: GET ${healthUrl} returned non-JSON body.`,
        {
          chatEndpoint: options.chatEndpoint,
          healthUrl,
          reason: 'health_invalid_json',
          hints: buildLocalhostConnectivityHints(options.chatEndpoint),
        },
      )
    }

    const status =
      body !== null &&
      typeof body === 'object' &&
      'status' in body &&
      typeof (body as { status: unknown }).status === 'string'
        ? (body as { status: string }).status
        : null

    if (status !== 'ok') {
      throw new EvalInfrastructureError(
        `LLM evaluation health check failed: unexpected payload from ${healthUrl}.`,
        {
          chatEndpoint: options.chatEndpoint,
          healthUrl,
          reason: 'health_status_not_ok',
          hints: buildLocalhostConnectivityHints(options.chatEndpoint),
        },
      )
    }

    return {
      ok: true,
      healthUrl,
      statusCode: response.status,
      latencyMs,
    }
  } finally {
    clearTimeout(timeoutId)
  }
}

export function formatInfrastructureFailureMessage(error: EvalInfrastructureError): string {
  const lines = [
    error.message,
    `healthUrl=${error.diagnostics.healthUrl}`,
    `reason=${error.diagnostics.reason}`,
    'This is an infrastructure failure — not a model quality or semantic evaluation failure.',
    ...error.diagnostics.hints.map((hint) => `hint: ${hint}`),
  ]
  return lines.join('\n')
}
