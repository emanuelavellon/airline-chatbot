/**
 * Minimal robots.txt parser for User-agent groups.
 * Does not bypass Disallow rules; fails closed when robots.txt cannot be read.
 */

export type RobotsRuleSet = {
  allow: string[]
  disallow: string[]
}

export type RobotsAnalysis = {
  raw: string
  matchedUserAgent: string
  rules: RobotsRuleSet
  fetchedAt: string
}

function normalizePathPrefix(value: string): string {
  const trimmed = value.trim()
  if (trimmed.length === 0) {
    return '/'
  }
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`
}

/**
 * Parse robots.txt and select the most specific matching User-agent group.
 * Preference order: exact case-insensitive match, then `*`.
 */
export function parseRobotsTxt(raw: string, userAgent: string): RobotsAnalysis {
  const lines = raw.split(/\r?\n/)
  const groups: Array<{ agents: string[]; allow: string[]; disallow: string[] }> = []
  let current: { agents: string[]; allow: string[]; disallow: string[] } | null = null

  for (const line of lines) {
    const withoutComment = line.replace(/#.*$/, '').trim()
    if (withoutComment.length === 0) {
      continue
    }

    const separatorIndex = withoutComment.indexOf(':')
    if (separatorIndex <= 0) {
      continue
    }

    const field = withoutComment.slice(0, separatorIndex).trim().toLowerCase()
    const value = withoutComment.slice(separatorIndex + 1).trim()

    if (field === 'user-agent') {
      const agent = value.toLowerCase()
      if (!current || current.allow.length > 0 || current.disallow.length > 0) {
        current = { agents: [agent], allow: [], disallow: [] }
        groups.push(current)
      } else {
        current.agents.push(agent)
      }
      continue
    }

    if (!current) {
      continue
    }

    if (field === 'allow') {
      current.allow.push(normalizePathPrefix(value))
    } else if (field === 'disallow') {
      // Empty Disallow means "allow all" for that group — skip empty values.
      if (value.length > 0) {
        current.disallow.push(normalizePathPrefix(value))
      }
    }
  }

  const ua = userAgent.toLowerCase()
  const exact =
    groups.find((group) => group.agents.some((agent) => agent === ua)) ??
    groups.find((group) =>
      group.agents.some((agent) => agent !== '*' && ua.startsWith(agent)),
    )
  const wildcard = groups.find((group) => group.agents.includes('*'))
  const selected = exact ?? wildcard ?? { agents: ['*'], allow: [], disallow: [] }

  return {
    raw,
    matchedUserAgent: exact ? userAgent : '*',
    rules: { allow: selected.allow, disallow: selected.disallow },
    fetchedAt: new Date().toISOString(),
  }
}

function pathMatchesRule(pathname: string, rulePath: string): boolean {
  if (rulePath === '/') {
    return true
  }
  return pathname === rulePath || pathname.startsWith(rulePath)
}

/**
 * Returns true when robots.txt allows fetching the given pathname.
 * Longest matching Allow/Disallow rule wins; ties prefer Allow.
 */
export function isPathAllowedByRobots(
  pathname: string,
  rules: RobotsRuleSet,
): boolean {
  const normalizedPath = pathname.startsWith('/') ? pathname : `/${pathname}`

  type Match = { type: 'allow' | 'disallow'; length: number }
  const matches: Match[] = []

  for (const allow of rules.allow) {
    if (pathMatchesRule(normalizedPath, allow)) {
      matches.push({ type: 'allow', length: allow.length })
    }
  }
  for (const disallow of rules.disallow) {
    if (pathMatchesRule(normalizedPath, disallow)) {
      matches.push({ type: 'disallow', length: disallow.length })
    }
  }

  if (matches.length === 0) {
    return true
  }

  matches.sort((a, b) => {
    if (b.length !== a.length) {
      return b.length - a.length
    }
    // RFC 9309: for equal length, Allow wins over Disallow.
    if (a.type === b.type) {
      return 0
    }
    return a.type === 'allow' ? -1 : 1
  })

  return matches[0]?.type === 'allow'
}
