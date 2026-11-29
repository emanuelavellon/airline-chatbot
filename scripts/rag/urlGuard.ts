import { APPROVED_HOSTS, OFFICIAL_ORIGIN } from './constants'

export type UrlGuardResult =
  | { ok: true; url: URL }
  | { ok: false; reason: string }

/**
 * Restricts requests and redirects to approved official Air India HTTPS URLs.
 */
export function assertApprovedAirIndiaUrl(rawUrl: string): UrlGuardResult {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    return { ok: false, reason: `Invalid URL: ${rawUrl}` }
  }

  if (parsed.protocol !== 'https:') {
    return {
      ok: false,
      reason: `Only HTTPS is allowed for official fetches (got ${parsed.protocol}).`,
    }
  }

  if (!(APPROVED_HOSTS as ReadonlyArray<string>).includes(parsed.hostname)) {
    return {
      ok: false,
      reason: `Host "${parsed.hostname}" is not an approved Air India host.`,
    }
  }

  if (parsed.username || parsed.password) {
    return { ok: false, reason: 'URLs with credentials are not allowed.' }
  }

  parsed.hash = ''
  return { ok: true, url: parsed }
}

/**
 * Resolves a possibly relative redirect Location against the current request URL
 * and re-validates the destination against the approved-host allowlist.
 */
export function resolveApprovedRedirect(
  currentUrl: string,
  locationHeader: string | null,
): UrlGuardResult {
  if (!locationHeader || locationHeader.trim().length === 0) {
    return { ok: false, reason: 'Redirect response missing Location header.' }
  }

  let absolute: URL
  try {
    absolute = new URL(locationHeader, currentUrl)
  } catch {
    return {
      ok: false,
      reason: `Unable to resolve redirect Location: ${locationHeader}`,
    }
  }

  return assertApprovedAirIndiaUrl(absolute.toString())
}

export function toOfficialAbsoluteUrl(pathnameOrUrl: string): string {
  const guarded = assertApprovedAirIndiaUrl(
    pathnameOrUrl.startsWith('http')
      ? pathnameOrUrl
      : new URL(pathnameOrUrl, OFFICIAL_ORIGIN).toString(),
  )
  if (!guarded.ok) {
    throw new Error(guarded.reason)
  }
  return guarded.url.toString()
}

export function getUrlPathname(rawUrl: string): string {
  const guarded = assertApprovedAirIndiaUrl(rawUrl)
  if (!guarded.ok) {
    throw new Error(guarded.reason)
  }
  return guarded.url.pathname
}
