/**
 * Phase 4.5 fix — Separate Vectorize retrieval success from answer grounding.
 *
 * The model emits a language-independent machine trailer in the same generation
 * call (no extra inference). Sources are attached only when grounding is
 * explicitly `supported`. Missing/invalid trailers fail closed (omit sources).
 *
 * Trailer is stripped before the reply reaches clients / streaming consumers.
 */

import type { ChatSource } from '../../shared/chatSchema'
import {
  buildChatSourcesFromPolicyResult,
} from './chatSourcesService'
import type { PolicyRetrievalResult } from './policyRetrievalService'

export const POLICY_GROUNDING_STATUSES = ['supported', 'insufficient'] as const
export type PolicyGroundingStatus = (typeof POLICY_GROUNDING_STATUSES)[number]

/** Machine trailer — English tokens on purpose so EN/HI replies share one parser. */
export const POLICY_GROUNDING_TRAILER_PATTERN =
  /(?:\r?\n|\s)*\[\[maharaja_grounding:(supported|insufficient)\]\]\s*$/i

export type ParsedGroundingReply = {
  /** User-visible reply with the trailer removed. */
  reply: string
  /**
   * Explicit grounding decision from the generation call.
   * `null` means missing/malformed — fail closed for sources.
   */
  groundingStatus: PolicyGroundingStatus | null
}

/**
 * Parse and strip the policy grounding trailer from a model reply.
 * Does not inspect refusal keywords — status comes only from the trailer.
 */
export function parseAndStripGroundingStatus(rawReply: string): ParsedGroundingReply {
  const trimmed = rawReply.trim()
  const match = POLICY_GROUNDING_TRAILER_PATTERN.exec(trimmed)
  if (!match) {
    return { reply: trimmed, groundingStatus: null }
  }

  const statusToken = match[1]!.toLowerCase()
  const groundingStatus: PolicyGroundingStatus | null =
    statusToken === 'supported' || statusToken === 'insufficient' ? statusToken : null

  const reply = trimmed.slice(0, match.index).trim()
  return {
    reply: reply.length > 0 ? reply : trimmed,
    groundingStatus,
  }
}

/**
 * Attach structured sources only for supported policy answers that also have
 * validated retrieval passages. Retrieval `ok` alone is not enough.
 */
export function resolvePolicyChatSources(options: {
  policyResult: PolicyRetrievalResult
  groundingStatus: PolicyGroundingStatus | null
}): ChatSource[] | undefined {
  if (options.groundingStatus !== 'supported') {
    return undefined
  }
  if (options.policyResult.status !== 'ok') {
    return undefined
  }
  return buildChatSourcesFromPolicyResult(options.policyResult)
}

/** Prompt fragment instructing the model to emit the trailer (policy turns only). */
export function policyGroundingTrailerInstructions(): string {
  return [
    '  - After every policy answer that used `lookupAirlinePolicies`, end the reply with exactly one machine trailer on its own final line:',
    '    `[[maharaja_grounding:supported]]` when the excerpts directly answer the user question with usable policy facts, OR',
    '    `[[maharaja_grounding:insufficient]]` when excerpts are missing, unrelated, only tangentially related, or you must abstain.',
    '  - Retrieval may return passages that are still irrelevant (for example hotel-guest discounts when only booking/refund pages matched). In that case abstain and use `insufficient`.',
    '  - Never invent the trailer value to match retrieval status. Never put the trailer in flight or general conversation replies. Never mention the trailer wording to the user.',
  ].join('\n')
}
