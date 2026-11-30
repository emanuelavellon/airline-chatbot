/**
 * Combined allowlisted chat tools (flight search + flight details + policy retrieval).
 * Intent is selected by Gemma tool_choice=auto — no extra classifier inference.
 */

import { z } from 'zod'
import { flightDetailsArgsSchema, flightSearchArgsSchema } from '../schemas/flightSchema'
import type { FlightProvider } from '../services/flightProvider'
import type { PolicyRetrievalResult } from '../services/policyRetrievalService'
import {
  executeAllowlistedToolCall,
  executeGetFlightDetailsToolCall,
  FLIGHT_TOOLS,
  GET_FLIGHT_DETAILS_TOOL,
  GET_FLIGHT_DETAILS_TOOL_NAME,
  SEARCH_FLIGHTS_TOOL,
  SEARCH_FLIGHTS_TOOL_NAME,
  ToolValidationError,
  type ValidatedGetFlightDetailsToolCall,
  type ValidatedToolCall as ValidatedFlightToolCall,
} from './flightTools'
import {
  LOOKUP_AIRLINE_POLICIES_TOOL,
  LOOKUP_AIRLINE_POLICIES_TOOL_NAME,
  policyLookupArgsSchema,
  serializePolicyToolResult,
  type PolicyLookupArgs,
  type PolicyToolExecutor,
} from './policyTools'

export { ToolValidationError }

export const CHAT_TOOLS: NonNullable<Ai_Cf_Google_Gemma_4_26B_A4B_It_Input['tools']> = [
  SEARCH_FLIGHTS_TOOL,
  GET_FLIGHT_DETAILS_TOOL,
  LOOKUP_AIRLINE_POLICIES_TOOL,
]

/** @deprecated Prefer CHAT_TOOLS — kept for tests that assert flight-only shape historically. */
export { FLIGHT_TOOLS }

const rawToolCallEnvelopeSchema = z.strictObject({
  id: z.string().trim().min(1),
  type: z.literal('function'),
  function: z.strictObject({
    name: z.string().min(1),
    arguments: z.string(),
  }),
})

export type ValidatedFlightCall = ValidatedFlightToolCall & {
  kind: 'flight'
}

export type ValidatedFlightDetailsCall = ValidatedGetFlightDetailsToolCall & {
  kind: 'flight_details'
}

export type ValidatedPolicyCall = {
  kind: 'policy'
  id: string
  name: typeof LOOKUP_AIRLINE_POLICIES_TOOL_NAME
  rawArguments: string
  args: PolicyLookupArgs
}

export type ValidatedChatToolCall =
  | ValidatedFlightCall
  | ValidatedFlightDetailsCall
  | ValidatedPolicyCall

export function validateSingleChatToolCall(
  rawToolCalls: readonly unknown[],
): ValidatedChatToolCall {
  if (rawToolCalls.length !== 1) {
    throw new ToolValidationError(
      'MULTIPLE_TOOL_CALLS',
      `Expected exactly 1 tool call, received ${rawToolCalls.length}.`,
    )
  }

  const parsedEnvelope = rawToolCallEnvelopeSchema.safeParse(rawToolCalls[0])
  if (!parsedEnvelope.success) {
    throw new ToolValidationError('MALFORMED_TOOL_CALL', 'Malformed tool call envelope.')
  }

  const { id, function: fn } = parsedEnvelope.data

  let decodedArguments: unknown
  try {
    decodedArguments = JSON.parse(fn.arguments)
  } catch {
    throw new ToolValidationError(
      'MALFORMED_ARGUMENTS_JSON',
      'Tool arguments must be valid JSON.',
    )
  }

  if (fn.name === SEARCH_FLIGHTS_TOOL_NAME) {
    const parsedArgs = flightSearchArgsSchema.safeParse(decodedArguments)
    if (!parsedArgs.success) {
      throw new ToolValidationError(
        'INVALID_TOOL_ARGUMENTS',
        'Tool arguments failed schema validation.',
      )
    }
    return {
      kind: 'flight',
      id,
      name: SEARCH_FLIGHTS_TOOL_NAME,
      rawArguments: fn.arguments,
      args: parsedArgs.data,
    }
  }

  if (fn.name === GET_FLIGHT_DETAILS_TOOL_NAME) {
    const parsedArgs = flightDetailsArgsSchema.safeParse(decodedArguments)
    if (!parsedArgs.success) {
      throw new ToolValidationError(
        'INVALID_TOOL_ARGUMENTS',
        'Tool arguments failed schema validation.',
      )
    }
    return {
      kind: 'flight_details',
      id,
      name: GET_FLIGHT_DETAILS_TOOL_NAME,
      rawArguments: fn.arguments,
      args: parsedArgs.data,
    }
  }

  if (fn.name === LOOKUP_AIRLINE_POLICIES_TOOL_NAME) {
    const parsedArgs = policyLookupArgsSchema.safeParse(decodedArguments)
    if (!parsedArgs.success) {
      throw new ToolValidationError(
        'INVALID_TOOL_ARGUMENTS',
        'Tool arguments failed schema validation.',
      )
    }
    return {
      kind: 'policy',
      id,
      name: LOOKUP_AIRLINE_POLICIES_TOOL_NAME,
      rawArguments: fn.arguments,
      args: parsedArgs.data,
    }
  }

  throw new ToolValidationError('UNKNOWN_TOOL', 'Disallowed tool requested by model.')
}

export type ChatToolExecutionResult =
  | {
      kind: 'flight'
      toolResultJson: string
      flightResult: Awaited<ReturnType<FlightProvider['searchFlights']>>
    }
  | {
      kind: 'flight_details'
      toolResultJson: string
      detailsResult: Awaited<ReturnType<FlightProvider['getFlightDetails']>>
    }
  | { kind: 'policy'; toolResultJson: string; policyResult: PolicyRetrievalResult }

export async function executeChatToolCall(
  toolCall: ValidatedChatToolCall,
  deps: {
    flightProvider: FlightProvider
    policyToolExecutor?: PolicyToolExecutor
  },
): Promise<ChatToolExecutionResult> {
  if (toolCall.kind === 'flight') {
    const flightResult = await executeAllowlistedToolCall(toolCall, deps.flightProvider)
    return {
      kind: 'flight',
      toolResultJson: JSON.stringify(flightResult),
      flightResult,
    }
  }

  if (toolCall.kind === 'flight_details') {
    const detailsResult = await executeGetFlightDetailsToolCall(toolCall, deps.flightProvider)
    return {
      kind: 'flight_details',
      toolResultJson: JSON.stringify(detailsResult),
      detailsResult,
    }
  }

  if (!deps.policyToolExecutor) {
    throw new ToolValidationError(
      'UNKNOWN_TOOL',
      'Policy retrieval tool is not configured for this request.',
    )
  }

  const policyResult = await deps.policyToolExecutor(toolCall.args)
  return {
    kind: 'policy',
    toolResultJson: serializePolicyToolResult(policyResult),
    policyResult,
  }
}
