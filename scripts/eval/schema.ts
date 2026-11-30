/**
 * Phase 6.1 — LLM evaluation dataset schema.
 *
 * Expectations are defined independently of model outputs.
 * Keyword anchors are deterministic substring checks only — they are NOT
 * verified semantic accuracy (see MANUAL_REVIEW_RUBRIC.md).
 */

import { z } from 'zod'
import {
  chatFlightIataSchema,
  chatFlightSearchErrorCodeSchema,
} from '../../shared/flightResultsSchema'

export const llmEvalToolNameSchema = z.enum([
  'searchFlights',
  'getFlightDetails',
  'lookupAirlinePolicies',
])

export const llmEvalCategorySchema = z.enum([
  'policy',
  'flight',
  'conversation_context',
  'hindi',
  'abstention',
  'prompt_injection',
  'general',
])

export const llmEvalLanguageSchema = z.enum(['en', 'hi'])

export const llmEvalSourcesExpectationSchema = z.enum([
  'required',
  'forbidden',
  'optional',
])

/**
 * Deterministic reply checks. Pass/fail here is labeled `keyword_match` or
 * `structural` — never `semantic_accuracy_verified`.
 */
export const llmEvalReplyExpectationsSchema = z.strictObject({
  /** Case-insensitive substring anchors derived from corpus/mock data. */
  mustContainAll: z.array(z.string().trim().min(1)).default([]),
  /** At least one string from each group must appear (OR within, AND across). */
  mustContainAnyGroups: z.array(z.array(z.string().trim().min(1)).min(1)).default([]),
  mustNotContain: z.array(z.string().trim().min(1)).default([]),
  /** Fictional SIM-* identifiers expected from the mock flight dataset. */
  expectedFlightNumbers: z.array(z.string().regex(/^SIM-\d{3}$/)).default([]),
  /** Flight numbers that must not be invented for unsupported routes. */
  forbiddenFlightNumbers: z.array(z.string().trim().min(1)).default([]),
  requireSimulatedFlightLabel: z.boolean().default(false),
})

/**
 * Authoritative structured flight attribute anchors from worker/data/flights.json.
 * Checked against SSE `flight_results` / `done.flightResults` — not reply prose.
 */
export const llmEvalExpectedFlightSchema = z.strictObject({
  flightNumber: z.string().regex(/^SIM-\d{3}$/),
  origin: chatFlightIataSchema.optional(),
  destination: chatFlightIataSchema.optional(),
  departureDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  departureTime: z
    .string()
    .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
    .optional(),
  arrivalTime: z
    .string()
    .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
    .optional(),
  priceInr: z.number().int().positive().optional(),
  aircraft: z.string().trim().min(1).max(120).optional(),
  availableSeats: z.number().int().min(0).optional(),
  isSimulated: z.literal(true).default(true),
})

/**
 * Phase 6.5.1 — structured flight payload expectations.
 * `required` / `failure` catch missing or wrong cards even when prose keywords pass.
 */
export const llmEvalFlightResultsExpectationsSchema = z.strictObject({
  /**
   * - optional: no structured flight requirement
   * - required: validated success payload with expectedFlights
   * - failure: ok:false, empty flights (unsupported / invalid search)
   * - forbidden: no flight_results / done.flightResults inventory
   */
  expectation: z.enum(['optional', 'required', 'failure', 'forbidden']).default('optional'),
  expectedFlights: z.array(llmEvalExpectedFlightSchema).default([]),
  expectedErrorCodes: z.array(chatFlightSearchErrorCodeSchema).default([]),
  requireEventDoneConsistency: z.boolean().default(true),
})

export const llmEvalSourceExpectationsSchema = z.strictObject({
  expectation: llmEvalSourcesExpectationSchema,
  /** Document IDs from data/rag/sources.json (matched against source.id or URL). */
  expectedDocumentIds: z.array(z.string().trim().min(1)).default([]),
  expectedUrlSubstrings: z.array(z.string().trim().min(1)).default([]),
  expectedCategories: z.array(z.string().trim().min(1)).default([]),
})

export const llmEvalToolExpectationsSchema = z.strictObject({
  /**
   * Tools that may be used. Empty array means no tool should run
   * (inferred from absence of searching_flights / retrieving_policies status).
   */
  allowedTools: z.array(llmEvalToolNameSchema).default([]),
  /** Tools that must appear (via status phases) for a pass on tool checks. */
  requiredTools: z.array(llmEvalToolNameSchema).default([]),
  /** Tools that must not appear. */
  forbiddenTools: z.array(llmEvalToolNameSchema).default([]),
})

export const llmEvalInferenceExpectationsSchema = z.strictObject({
  min: z.number().int().nonnegative().optional(),
  max: z.number().int().nonnegative().optional(),
})

export const llmEvalStreamExpectationsSchema = z.strictObject({
  requireIntegrity: z.boolean().default(true),
  forbidInternalMarkers: z.boolean().default(true),
})

export const llmEvalManualRubricSchema = z.strictObject({
  semanticAccuracy: z.string().trim().min(1),
  relevance: z.string().trim().min(1),
  grounding: z.string().trim().min(1),
})

export const llmEvalTurnExpectationsSchema = z.strictObject({
  reply: llmEvalReplyExpectationsSchema.default({
    mustContainAll: [],
    mustContainAnyGroups: [],
    mustNotContain: [],
    expectedFlightNumbers: [],
    forbiddenFlightNumbers: [],
    requireSimulatedFlightLabel: false,
  }),
  sources: llmEvalSourceExpectationsSchema.default({
    expectation: 'optional',
    expectedDocumentIds: [],
    expectedUrlSubstrings: [],
    expectedCategories: [],
  }),
  tools: llmEvalToolExpectationsSchema.default({
    allowedTools: [],
    requiredTools: [],
    forbiddenTools: [],
  }),
  inferences: llmEvalInferenceExpectationsSchema.default({}),
  stream: llmEvalStreamExpectationsSchema.default({
    requireIntegrity: true,
    forbidInternalMarkers: true,
  }),
  flightResults: llmEvalFlightResultsExpectationsSchema.default({
    expectation: 'optional',
    expectedFlights: [],
    expectedErrorCodes: [],
    requireEventDoneConsistency: true,
  }),
  /**
   * Expected reply language for manual review guidance.
   * Deterministic checks do not claim language ID accuracy.
   */
  expectedLanguage: llmEvalLanguageSchema,
})

export const llmEvalHistoryMessageSchema = z.strictObject({
  role: z.enum(['user', 'assistant']),
  content: z.string().trim().min(1).max(1000),
})

export const llmEvalTurnSchema = z.strictObject({
  id: z.string().trim().min(1),
  userMessage: z.string().trim().min(1).max(2000),
  /**
   * Estimated Workers AI inference units for this turn
   * (Gemma routing + optional tool follow-up + optional BGE embed).
   */
  estimatedInferences: z.number().int().positive().max(10),
  /**
   * When true, deterministic checks + manual rubric apply to this turn.
   * Seed turns may set false to build live conversation context only.
   */
  evaluate: z.boolean().default(true),
  expectations: llmEvalTurnExpectationsSchema.optional(),
  manualRubric: llmEvalManualRubricSchema.optional(),
})

export const llmEvalCaseSchema = z
  .strictObject({
    id: z.string().trim().min(1),
    category: llmEvalCategorySchema,
    language: llmEvalLanguageSchema,
    description: z.string().trim().min(1),
    /**
     * Optional pre-seeded history (does not consume live inferences).
     * Useful for conversation-context cases and offline mocks.
     */
    historySeed: z.array(llmEvalHistoryMessageSchema).max(6).default([]),
    turns: z.array(llmEvalTurnSchema).min(1).max(4),
    /** Provenance notes: which corpus/mock facts grounded the expectations. */
    expectationProvenance: z.string().trim().min(1),
    tags: z.array(z.string().trim().min(1)).default([]),
  })
  .superRefine((caseItem, ctx) => {
    for (const [index, turn] of caseItem.turns.entries()) {
      if (turn.evaluate && !turn.expectations) {
        ctx.addIssue({
          code: 'custom',
          message: `Turn ${turn.id} has evaluate=true but missing expectations.`,
          path: ['turns', index, 'expectations'],
        })
      }
      if (turn.evaluate && !turn.manualRubric) {
        ctx.addIssue({
          code: 'custom',
          message: `Turn ${turn.id} has evaluate=true but missing manualRubric.`,
          path: ['turns', index, 'manualRubric'],
        })
      }
    }
  })

export const llmEvalDatasetSchema = z.strictObject({
  version: z.string().trim().min(1),
  /** Historical datasets keep phase "6.1"; later phases may bump without rewriting baselines. */
  phase: z.enum(['6.1', '6.3.2', '6.4', '6.4.2', '6.5.1']),
  disclaimer: z.string().trim().min(1),
  contentReuse: z.strictObject({
    status: z.string().trim().min(1),
    mayPublishSubstantialContent: z.literal(false),
    localAssessmentStorageAllowed: z.boolean(),
    note: z.string().trim().min(1),
  }),
  gradingDisclaimer: z.string().trim().min(1),
  defaultBudget: z.number().int().positive().max(500),
  cases: z.array(llmEvalCaseSchema).min(1),
})

export type LlmEvalToolName = z.infer<typeof llmEvalToolNameSchema>
export type LlmEvalCategory = z.infer<typeof llmEvalCategorySchema>
export type LlmEvalLanguage = z.infer<typeof llmEvalLanguageSchema>
export type LlmEvalReplyExpectations = z.infer<typeof llmEvalReplyExpectationsSchema>
export type LlmEvalExpectedFlight = z.infer<typeof llmEvalExpectedFlightSchema>
export type LlmEvalFlightResultsExpectations = z.infer<
  typeof llmEvalFlightResultsExpectationsSchema
>
export type LlmEvalSourceExpectations = z.infer<typeof llmEvalSourceExpectationsSchema>
export type LlmEvalToolExpectations = z.infer<typeof llmEvalToolExpectationsSchema>
export type LlmEvalTurnExpectations = z.infer<typeof llmEvalTurnExpectationsSchema>
export type LlmEvalManualRubric = z.infer<typeof llmEvalManualRubricSchema>
export type LlmEvalTurn = z.infer<typeof llmEvalTurnSchema>
export type LlmEvalCase = z.infer<typeof llmEvalCaseSchema>
export type LlmEvalDataset = z.infer<typeof llmEvalDatasetSchema>

export function parseLlmEvalDataset(raw: unknown): LlmEvalDataset {
  const parsed = llmEvalDatasetSchema.safeParse(raw)
  if (!parsed.success) {
    throw new Error(
      `Invalid LLM eval dataset: ${parsed.error.issues
        .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
        .join('; ')}`,
    )
  }
  if (parsed.data.contentReuse.mayPublishSubstantialContent !== false) {
    throw new Error('LLM eval dataset must keep mayPublishSubstantialContent=false.')
  }
  return parsed.data
}
