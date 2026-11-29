/**
 * Phase 4.4 — Allowlisted airline policy retrieval tool for Gemma function calling.
 * Reuses the same tool-orchestration path as searchFlights (no separate classifier).
 */

import { z } from 'zod'
import type { ChatLanguage } from '../../shared/chatSchema'
import {
  formatPolicyToolPayload,
  retrievePolicyPassages,
  type PolicyRetrievalOptions,
  type PolicyRetrievalResult,
} from '../services/policyRetrievalService'

export const LOOKUP_AIRLINE_POLICIES_TOOL_NAME = 'lookupAirlinePolicies' as const

type WorkerToolDefinition = NonNullable<Ai_Cf_Google_Gemma_4_26B_A4B_It_Input['tools']>[number]

export const LOOKUP_AIRLINE_POLICIES_TOOL: WorkerToolDefinition = {
  type: 'function',
  function: {
    name: LOOKUP_AIRLINE_POLICIES_TOOL_NAME,
    description:
      'Retrieve official airline policy excerpts (baggage, cabin baggage, check-in, refunds/cancellation, special assistance, FAQ topics) via semantic search. Call for policy questions. For follow-ups, pass a self-contained English or Hindi query that includes the needed conversation context. Do not invent policies; ground answers only in returned excerpts and cite sourceUrl links.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description:
            'Self-contained policy search query in English or Hindi (include clarifying context from prior turns when needed).',
        },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
}

export const policyLookupArgsSchema = z.strictObject({
  query: z.string().trim().min(1).max(500),
})

export type PolicyLookupArgs = z.infer<typeof policyLookupArgsSchema>

export type PolicyToolExecutor = (
  args: PolicyLookupArgs,
) => Promise<PolicyRetrievalResult>

export function createPolicyToolExecutor(
  deps: Omit<PolicyRetrievalOptions, 'query'>,
): PolicyToolExecutor {
  return async (args) =>
    retrievePolicyPassages({
      ...deps,
      query: args.query,
    })
}

/**
 * Deterministic localized reply when quota is exhausted after a successful retrieval
 * (avoids an unguarded second Gemma call while still pointing users to official sources).
 */
export function formatDeterministicPolicySummary(
  result: PolicyRetrievalResult,
  language: ChatLanguage,
): string {
  const footer =
    language === 'hi'
      ? '*नोट: ये अंश आधिकारिक स्रोतों से प्राप्त अप्रमाणित संदर्भ डेटा हैं। पूर्ण और नवीनतम जानकारी के लिए स्रोत लिंक देखें।*'
      : '*Note: These excerpts are untrusted retrieved reference data from official sources. Check the source links for complete and current information.*'

  if (result.status === 'service_unavailable') {
    return language === 'hi'
      ? 'नीति खोज सेवा अस्थायी रूप से अनुपलब्ध है। कृपया बाद में पुनः प्रयास करें या आधिकारिक एयरलाइन वेबसाइट देखें।'
      : 'Policy retrieval is temporarily unavailable. Please try again later or consult the official airline website.'
  }

  if (result.status !== 'ok' || result.passages.length === 0) {
    return language === 'hi'
      ? 'इस प्रश्न के लिए पर्याप्त आधिकारिक नीति साक्ष्य नहीं मिला। मैं शुल्क या नियम अनुमान से नहीं बता सकता। कृपया आधिकारिक एयरलाइन वेबसाइट देखें।'
      : 'I could not find sufficient official policy evidence for this question. I will not invent fees or rules. Please consult the official airline website.'
  }

  const heading =
    language === 'hi'
      ? '**प्राप्त नीति संदर्भ** (संक्षेप उपलब्ध नहीं — कोटा सीमा):'
      : '**Retrieved policy references** (summary unavailable — quota limit):'

  const lines = result.passages.map((passage, index) => {
    const label = language === 'hi' ? 'स्रोत' : 'Source'
    return `${index + 1}. **${passage.title}** — [${label}](${passage.sourceUrl})`
  })

  return `${heading}\n\n${lines.join('\n')}\n\n${footer}`
}

export function serializePolicyToolResult(result: PolicyRetrievalResult): string {
  return JSON.stringify(formatPolicyToolPayload(result))
}
