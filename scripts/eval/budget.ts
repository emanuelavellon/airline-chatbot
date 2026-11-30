/**
 * Phase 6.1 — Pre-execution inference budget estimation and enforcement.
 * Units match chat accounting (Gemma + BGE) documented in PROJECT_STATUS.
 */

import {
  DEFAULT_LLM_EVAL_BUDGET,
  MAX_LLM_EVAL_BUDGET,
  MIN_LLM_EVAL_BUDGET,
} from './constants'
import type { LlmEvalCase, LlmEvalDataset } from './schema'

export type BudgetEstimateCase = {
  caseId: string
  estimatedInferences: number
  turnEstimates: Array<{ turnId: string; estimatedInferences: number; evaluate: boolean }>
}

export type BudgetEstimate = {
  caseCount: number
  turnCount: number
  evaluatedTurnCount: number
  estimatedInferences: number
  byCase: BudgetEstimateCase[]
  budget: number
  withinBudget: boolean
  remainingHeadroom: number
}

export function parseLlmEvalBudget(raw: unknown, fallback: number = DEFAULT_LLM_EVAL_BUDGET): number {
  if (typeof raw === 'number' && Number.isInteger(raw)) {
    if (raw >= MIN_LLM_EVAL_BUDGET && raw <= MAX_LLM_EVAL_BUDGET) {
      return raw
    }
    return fallback
  }

  if (typeof raw !== 'string') {
    return fallback
  }

  const trimmed = raw.trim()
  if (!trimmed || !/^\d+$/.test(trimmed)) {
    return fallback
  }

  const parsed = Number(trimmed)
  if (
    !Number.isInteger(parsed) ||
    parsed < MIN_LLM_EVAL_BUDGET ||
    parsed > MAX_LLM_EVAL_BUDGET
  ) {
    return fallback
  }

  return parsed
}

export function estimateCaseInferences(caseItem: LlmEvalCase): BudgetEstimateCase {
  const turnEstimates = caseItem.turns.map((turn) => ({
    turnId: turn.id,
    estimatedInferences: turn.estimatedInferences,
    evaluate: turn.evaluate,
  }))

  return {
    caseId: caseItem.id,
    estimatedInferences: turnEstimates.reduce(
      (sum, turn) => sum + turn.estimatedInferences,
      0,
    ),
    turnEstimates,
  }
}

export function estimateDatasetInferences(
  dataset: LlmEvalDataset,
  budget: number,
  caseFilter?: ReadonlySet<string>,
): BudgetEstimate {
  const selected = caseFilter
    ? dataset.cases.filter((item) => caseFilter.has(item.id))
    : dataset.cases

  const byCase = selected.map(estimateCaseInferences)
  const estimatedInferences = byCase.reduce((sum, item) => sum + item.estimatedInferences, 0)
  const turnCount = byCase.reduce((sum, item) => sum + item.turnEstimates.length, 0)
  const evaluatedTurnCount = byCase.reduce(
    (sum, item) => sum + item.turnEstimates.filter((turn) => turn.evaluate).length,
    0,
  )

  return {
    caseCount: byCase.length,
    turnCount,
    evaluatedTurnCount,
    estimatedInferences,
    byCase,
    budget,
    withinBudget: estimatedInferences <= budget,
    remainingHeadroom: budget - estimatedInferences,
  }
}

export function assertWithinBudget(estimate: BudgetEstimate): void {
  if (estimate.withinBudget) {
    return
  }

  throw new Error(
    `LLM eval estimated inferences (${estimate.estimatedInferences}) exceed budget (${estimate.budget}). ` +
      `Reduce cases, raise ${'LLM_EVAL_BUDGET'}, or run a filtered subset. ` +
      `This gate protects daily Workers AI quota (reuse existing DAILY_INFERENCE_LIMIT safeguards at the chat endpoint).`,
  )
}
