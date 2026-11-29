/**
 * Phase 4.5 — Derive structured chat sources from validated RAG passages.
 * Sources are built server-side only (never from model-invented URLs).
 */

import {
  MAX_CHAT_SOURCES,
  chatSourceSchema,
  type ChatSource,
} from '../../shared/chatSchema'
import type { PolicyRetrievalResult, RetrievedPolicyPassage } from './policyRetrievalService'

/** Official Air India documentation hosts allowed for knowledge-base references. */
const OFFICIAL_SOURCE_HOST_SUFFIXES = ['airindia.com'] as const

export function isOfficialSourceUrl(url: string): boolean {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  if (parsed.protocol !== 'https:') {
    return false
  }
  const hostname = parsed.hostname.toLowerCase()
  return OFFICIAL_SOURCE_HOST_SUFFIXES.some(
    (suffix) => hostname === suffix || hostname.endsWith(`.${suffix}`),
  )
}

function normalizeSourceUrl(url: string): string | null {
  if (!isOfficialSourceUrl(url)) {
    return null
  }
  try {
    const parsed = new URL(url)
    parsed.hash = ''
    // Stable key for dedupe: origin + pathname without trailing slash (except root).
    let pathname = parsed.pathname
    if (pathname.length > 1 && pathname.endsWith('/')) {
      pathname = pathname.slice(0, -1)
    }
    return `${parsed.origin}${pathname}${parsed.search}`
  } catch {
    return null
  }
}

/**
 * Build candidate sources from a successful Vectorize/D1 retrieval.
 * Callers must still gate on explicit policy grounding status (`supported`)
 * via `resolvePolicyChatSources` — retrieval `ok` alone is not enough.
 */
export function buildChatSourcesFromPolicyResult(
  result: PolicyRetrievalResult | null | undefined,
): ChatSource[] | undefined {
  if (!result || result.status !== 'ok' || result.passages.length === 0) {
    return undefined
  }
  return buildChatSourcesFromPassages(result.passages)
}

export function buildChatSourcesFromPassages(
  passages: readonly RetrievedPolicyPassage[],
): ChatSource[] | undefined {
  const seenUrls = new Set<string>()
  const sources: ChatSource[] = []

  for (const passage of passages) {
    const normalizedUrl = normalizeSourceUrl(passage.sourceUrl)
    if (!normalizedUrl || seenUrls.has(normalizedUrl)) {
      continue
    }
    seenUrls.add(normalizedUrl)

    const candidate: ChatSource = {
      id: passage.chunkId,
      title: passage.title.trim(),
      url: normalizedUrl,
      category: passage.category.trim() || undefined,
      // Retrieved from the pre-indexed knowledge base — not claim-level verified citations.
      kind: 'retrieved_reference',
    }

    const parsed = chatSourceSchema.safeParse(candidate)
    if (!parsed.success) {
      continue
    }
    sources.push(parsed.data)
    if (sources.length >= MAX_CHAT_SOURCES) {
      break
    }
  }

  return sources.length > 0 ? sources : undefined
}

/**
 * Reject model-invented URLs: only keep sources that already appear in the
 * server-derived allowlist from validated passages.
 */
export function filterSourcesAgainstAllowlist(
  candidates: readonly ChatSource[],
  allowlist: readonly ChatSource[],
): ChatSource[] {
  const allowedUrls = new Set(allowlist.map((source) => source.url))
  return candidates.filter(
    (source) =>
      source.kind === 'retrieved_reference' &&
      allowedUrls.has(source.url) &&
      isOfficialSourceUrl(source.url),
  )
}
