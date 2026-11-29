import {
  COLLECTOR_USER_AGENT,
  FETCH_MAX_ATTEMPTS,
  FETCH_RETRY_BASE_DELAY_MS,
  REQUEST_TIMEOUT_MS,
  ROBOTS_TXT_URL,
} from './constants'
import { parseRobotsTxt, type RobotsAnalysis } from './robots'
import {
  assertApprovedAirIndiaUrl,
  resolveApprovedRedirect,
} from './urlGuard'

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms)
  })
}

export type FetchPageSuccess = {
  ok: true
  finalUrl: string
  status: number
  html: string
  redirected: boolean
}

export type FetchPageFailure = {
  ok: false
  status?: number
  errorMessage: string
  code:
    | 'URL_NOT_APPROVED'
    | 'REDIRECT_NOT_APPROVED'
    | 'FETCH_FAILED'
    | 'HTTP_ERROR'
    | 'EMPTY_BODY'
}

export type FetchPageResult = FetchPageSuccess | FetchPageFailure

const DEFAULT_HEADERS: Record<string, string> = {
  Accept: 'text/html,application/xhtml+xml;q=0.9,text/plain;q=0.8,*/*;q=0.7',
  'Accept-Language': 'en-IN,en;q=0.9',
  'User-Agent': COLLECTOR_USER_AGENT,
}

async function fetchApprovedPageOnce(
  rawUrl: string,
  maxRedirects: number,
  timeoutMs: number,
): Promise<FetchPageResult> {
  let current = assertApprovedAirIndiaUrl(rawUrl)
  if (!current.ok) {
    return {
      ok: false,
      errorMessage: current.reason,
      code: 'URL_NOT_APPROVED',
    }
  }

  let redirected = false

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const requestUrl = current.url.toString()
    let response: Response
    try {
      response = await fetch(requestUrl, {
        method: 'GET',
        redirect: 'manual',
        headers: DEFAULT_HEADERS,
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return {
        ok: false,
        errorMessage: `Fetch failed for ${requestUrl}: ${message}`,
        code: 'FETCH_FAILED',
      }
    }

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const next = resolveApprovedRedirect(
        requestUrl,
        response.headers.get('location'),
      )
      if (!next.ok) {
        return {
          ok: false,
          status: response.status,
          errorMessage: next.reason,
          code: 'REDIRECT_NOT_APPROVED',
        }
      }
      current = next
      redirected = true
      continue
    }

    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        errorMessage: `HTTP ${response.status} for ${requestUrl}`,
        code: 'HTTP_ERROR',
      }
    }

    const html = await response.text()
    if (html.trim().length === 0) {
      return {
        ok: false,
        status: response.status,
        errorMessage: `Empty response body for ${requestUrl}`,
        code: 'EMPTY_BODY',
      }
    }

    return {
      ok: true,
      finalUrl: requestUrl,
      status: response.status,
      html,
      redirected,
    }
  }

  return {
    ok: false,
    errorMessage: `Too many redirects while fetching ${rawUrl}`,
    code: 'REDIRECT_NOT_APPROVED',
  }
}

/**
 * Fetch an approved Air India URL with manual redirect handling so every hop
 * is re-validated against the host allowlist. Retries transient failures.
 * Does not bypass access controls.
 */
export async function fetchApprovedPage(
  rawUrl: string,
  options?: {
    maxRedirects?: number
    maxAttempts?: number
    timeoutMs?: number
  },
): Promise<FetchPageResult> {
  const maxRedirects = options?.maxRedirects ?? 5
  const maxAttempts = options?.maxAttempts ?? FETCH_MAX_ATTEMPTS
  const timeoutMs = options?.timeoutMs ?? REQUEST_TIMEOUT_MS
  let lastFailure: FetchPageFailure | null = null

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const result = await fetchApprovedPageOnce(rawUrl, maxRedirects, timeoutMs)
    if (result.ok) {
      return result
    }

    lastFailure = result
    const retryable =
      result.code === 'FETCH_FAILED' ||
      result.code === 'HTTP_ERROR' ||
      result.code === 'EMPTY_BODY'
    if (!retryable || attempt === maxAttempts) {
      return result
    }

    await sleep(FETCH_RETRY_BASE_DELAY_MS * attempt)
  }

  return (
    lastFailure ?? {
      ok: false,
      errorMessage: `Fetch failed for ${rawUrl}`,
      code: 'FETCH_FAILED',
    }
  )
}

export async function fetchRobotsAnalysis(
  userAgent: string = COLLECTOR_USER_AGENT,
  options?: { maxAttempts?: number; timeoutMs?: number },
): Promise<RobotsAnalysis> {
  const result = await fetchApprovedPage(ROBOTS_TXT_URL, options)
  if (!result.ok) {
    throw new Error(`Unable to fetch robots.txt: ${result.errorMessage}`)
  }
  return parseRobotsTxt(result.html, userAgent)
}
