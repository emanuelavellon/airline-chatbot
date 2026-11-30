/**
 * Phase 6.1 / 6.2.1 — LLM evaluation runner over POST /api/chat/stream (or mock transport).
 * Infrastructure failures are separated from model-quality outcomes and stop the run.
 */

import type { ChatHistoryMessage } from '../../shared/chatSchema'
import {
  runDeterministicChecks,
  summarizeDeterministicChecks,
  type DeterministicCheckResult,
  type StreamObservation,
} from './checks'
import {
  assertWithinBudget,
  estimateDatasetInferences,
  type BudgetEstimate,
} from './budget'
import {
  EvalInfrastructureError,
  formatInfrastructureFailureMessage,
  isEvalInfrastructureError,
  type LiveHealthCheckResult,
} from './preflight'
import type {
  LlmEvalCase,
  LlmEvalDataset,
  LlmEvalManualRubric,
  LlmEvalTurn,
} from './schema'
import type { EvalStreamTransport } from './streamClient'

export type LlmEvalMode = 'mocked' | 'live'

export type EvalFailureKind = 'infrastructure' | 'model' | null

export type ManualReviewPlaceholder = {
  status: 'pending_human_review' | 'not_applicable_infrastructure'
  semanticAccuracy: null
  relevance: null
  grounding: null
  rubric: LlmEvalManualRubric
  note: string
}

export type EvaluatedTurnResult = {
  turnId: string
  userMessage: string
  evaluate: boolean
  estimatedInferences: number
  observation: StreamObservation | null
  deterministicChecks: DeterministicCheckResult[]
  deterministicSummary: {
    passed: boolean
    passedCount: number
    failedCount: number
    failedIds: string[]
  } | null
  manualReview: ManualReviewPlaceholder | null
  error: string | null
  failureKind: EvalFailureKind
  skippedDueToInfrastructure: boolean
}

export type EvaluatedCaseResult = {
  caseId: string
  category: LlmEvalCase['category']
  language: LlmEvalCase['language']
  description: string
  expectationProvenance: string
  tags: string[]
  turns: EvaluatedTurnResult[]
  /** null when no graded turns, or only infrastructure skips remain. */
  deterministicPassed: boolean | null
  abortedDueToInfrastructure: boolean
}

export type LlmEvalReport = {
  /** Mirrors the dataset phase under evaluation (historical reports may still say "6.1"). */
  phase: LlmEvalDataset['phase']
  generatedAt: string
  mode: LlmEvalMode
  endpoint: string | null
  datasetVersion: string
  gradingDisclaimer: string
  budget: BudgetEstimate
  preflight: LiveHealthCheckResult | null
  abortedDueToInfrastructure: boolean
  infrastructureError: {
    message: string
    diagnostics: EvalInfrastructureError['diagnostics']
  } | null
  metrics: {
    caseCount: number
    evaluatedTurnCount: number
    deterministicPassCount: number
    deterministicFailCount: number
    deterministicSkipCount: number
    infrastructureErrorCount: number
    modelErrorCount: number
    errorCount: number
    meanTtftMs: number | null
    meanTotalLatencyMs: number | null
    totalInferencesUsed: number
    streamIntegrityPassCount: number
    streamIntegrityFailCount: number
  }
  cases: EvaluatedCaseResult[]
  warnings: string[]
  limitations: string[]
}

export type RunLlmEvaluationOptions = {
  dataset: LlmEvalDataset
  mode: LlmEvalMode
  transport: EvalStreamTransport
  budget: number
  endpoint?: string
  caseIds?: readonly string[]
  /** When true, refuse to start if estimate exceeds budget (always for live). */
  enforceBudget?: boolean
  /** Live-only health check result (already verified by CLI). */
  preflight?: LiveHealthCheckResult | null
}

const MANUAL_REVIEW_NOTE =
  'Human scoring required. Deterministic keyword/structural checks are not verified semantic accuracy, relevance, or grounding.'

const INFRASTRUCTURE_REVIEW_NOTE =
  'Not applicable: infrastructure/connectivity failure. Do not score semantic accuracy, relevance, or grounding.'

function buildHistoryAfterTurn(
  history: ChatHistoryMessage[],
  userMessage: string,
  assistantReply: string,
): ChatHistoryMessage[] {
  const next: ChatHistoryMessage[] = [
    ...history,
    { role: 'user' as const, content: userMessage.slice(0, 1000) },
    { role: 'assistant' as const, content: assistantReply.slice(0, 1000) },
  ]
  return next.slice(-6)
}

function infrastructureSkippedTurn(
  turn: LlmEvalTurn,
  reason: string,
): EvaluatedTurnResult {
  return {
    turnId: turn.id,
    userMessage: turn.userMessage,
    evaluate: turn.evaluate,
    estimatedInferences: turn.estimatedInferences,
    observation: null,
    deterministicChecks: [],
    deterministicSummary: null,
    manualReview:
      turn.evaluate && turn.manualRubric
        ? {
            status: 'not_applicable_infrastructure',
            semanticAccuracy: null,
            relevance: null,
            grounding: null,
            rubric: turn.manualRubric,
            note: INFRASTRUCTURE_REVIEW_NOTE,
          }
        : null,
    error: reason,
    failureKind: 'infrastructure',
    skippedDueToInfrastructure: true,
  }
}

type CaseRunOutcome = {
  result: EvaluatedCaseResult
  stopRun: boolean
  infrastructureError: EvalInfrastructureError | null
}

async function runCase(
  caseItem: LlmEvalCase,
  transport: EvalStreamTransport,
  alreadyAborted: boolean,
  abortReason: string | null,
): Promise<CaseRunOutcome> {
  if (alreadyAborted) {
    return {
      result: {
        caseId: caseItem.id,
        category: caseItem.category,
        language: caseItem.language,
        description: caseItem.description,
        expectationProvenance: caseItem.expectationProvenance,
        tags: caseItem.tags,
        turns: caseItem.turns.map((turn) =>
          infrastructureSkippedTurn(
            turn,
            abortReason ?? 'Skipped after persistent infrastructure failure.',
          ),
        ),
        deterministicPassed: null,
        abortedDueToInfrastructure: true,
      },
      stopRun: true,
      infrastructureError: null,
    }
  }

  let history: ChatHistoryMessage[] = [...caseItem.historySeed]
  const turnResults: EvaluatedTurnResult[] = []
  let infrastructureError: EvalInfrastructureError | null = null

  for (const turn of caseItem.turns) {
    if (infrastructureError) {
      turnResults.push(
        infrastructureSkippedTurn(
          turn,
          'Skipped after persistent infrastructure failure in this evaluation run.',
        ),
      )
      continue
    }

    const turnResult = await runTurn(caseItem, turn, history, transport)
    turnResults.push(turnResult)

    if (turnResult.failureKind === 'infrastructure') {
      infrastructureError = new EvalInfrastructureError(
        turnResult.error ?? 'Infrastructure failure',
        {
          chatEndpoint: '(transport)',
          healthUrl: '(n/a mid-run)',
          reason: 'transport_connectivity_failure',
          hints: [
            'Evaluation stopped to avoid scoring unavailable responses as model failures.',
            'Verify `npm run dev:ai` and prefer http://localhost:5173 over http://127.0.0.1:5173 on macOS.',
          ],
        },
      )
      continue
    }

    const reply = turnResult.observation?.doneReply
    if (reply) {
      history = buildHistoryAfterTurn(history, turn.userMessage, reply)
    }
  }

  const evaluated = turnResults.filter(
    (turn) =>
      turn.evaluate &&
      turn.deterministicSummary &&
      turn.failureKind !== 'infrastructure' &&
      !turn.skippedDueToInfrastructure,
  )
  const deterministicPassed =
    evaluated.length === 0
      ? null
      : evaluated.every((turn) => turn.deterministicSummary?.passed === true)

  return {
    result: {
      caseId: caseItem.id,
      category: caseItem.category,
      language: caseItem.language,
      description: caseItem.description,
      expectationProvenance: caseItem.expectationProvenance,
      tags: caseItem.tags,
      turns: turnResults,
      deterministicPassed,
      abortedDueToInfrastructure: infrastructureError !== null,
    },
    stopRun: infrastructureError !== null,
    infrastructureError,
  }
}

async function runTurn(
  caseItem: LlmEvalCase,
  turn: LlmEvalTurn,
  history: ChatHistoryMessage[],
  transport: EvalStreamTransport,
): Promise<EvaluatedTurnResult> {
  try {
    const observation = await transport.sendTurn({
      message: turn.userMessage,
      language: caseItem.language,
      history,
      caseId: caseItem.id,
      turnId: turn.id,
    })

    if (!turn.evaluate || !turn.expectations) {
      return {
        turnId: turn.id,
        userMessage: turn.userMessage,
        evaluate: false,
        estimatedInferences: turn.estimatedInferences,
        observation,
        deterministicChecks: [],
        deterministicSummary: null,
        manualReview: null,
        error: observation.errorCode
          ? `${observation.errorCode}: ${observation.errorMessage ?? ''}`
          : null,
        failureKind: observation.errorCode ? 'model' : null,
        skippedDueToInfrastructure: false,
      }
    }

    // Provider/model HTTP errors still get deterministic structural failure recording,
    // but connectivity-unavailable empty replies are handled via thrown infrastructure errors.
    const deterministicChecks = runDeterministicChecks(observation, turn.expectations)
    const deterministicSummary = summarizeDeterministicChecks(deterministicChecks)
    const manualReview: ManualReviewPlaceholder = {
      status: 'pending_human_review',
      semanticAccuracy: null,
      relevance: null,
      grounding: null,
      rubric: turn.manualRubric!,
      note: MANUAL_REVIEW_NOTE,
    }

    return {
      turnId: turn.id,
      userMessage: turn.userMessage,
      evaluate: true,
      estimatedInferences: turn.estimatedInferences,
      observation,
      deterministicChecks,
      deterministicSummary,
      manualReview,
      error: observation.errorCode
        ? `${observation.errorCode}: ${observation.errorMessage ?? ''}`
        : null,
      failureKind: observation.errorCode ? 'model' : null,
      skippedDueToInfrastructure: false,
    }
  } catch (error) {
    if (isEvalInfrastructureError(error)) {
      return {
        turnId: turn.id,
        userMessage: turn.userMessage,
        evaluate: turn.evaluate,
        estimatedInferences: turn.estimatedInferences,
        observation: null,
        deterministicChecks: [],
        deterministicSummary: null,
        manualReview:
          turn.evaluate && turn.manualRubric
            ? {
                status: 'not_applicable_infrastructure',
                semanticAccuracy: null,
                relevance: null,
                grounding: null,
                rubric: turn.manualRubric,
                note: INFRASTRUCTURE_REVIEW_NOTE,
              }
            : null,
        error: formatInfrastructureFailureMessage(error),
        failureKind: 'infrastructure',
        skippedDueToInfrastructure: false,
      }
    }

    return {
      turnId: turn.id,
      userMessage: turn.userMessage,
      evaluate: turn.evaluate,
      estimatedInferences: turn.estimatedInferences,
      observation: null,
      deterministicChecks: [],
      deterministicSummary: turn.evaluate
        ? { passed: false, passedCount: 0, failedCount: 1, failedIds: ['transport_exception'] }
        : null,
      manualReview:
        turn.evaluate && turn.manualRubric
          ? {
              status: 'pending_human_review',
              semanticAccuracy: null,
              relevance: null,
              grounding: null,
              rubric: turn.manualRubric,
              note: MANUAL_REVIEW_NOTE,
            }
          : null,
      error: error instanceof Error ? error.message : 'Unknown evaluation transport error.',
      failureKind: 'model',
      skippedDueToInfrastructure: false,
    }
  }
}

function aggregateMetrics(cases: readonly EvaluatedCaseResult[]): LlmEvalReport['metrics'] {
  let evaluatedTurnCount = 0
  let deterministicPassCount = 0
  let deterministicFailCount = 0
  let deterministicSkipCount = 0
  let infrastructureErrorCount = 0
  let modelErrorCount = 0
  let errorCount = 0
  let totalInferencesUsed = 0
  let streamIntegrityPassCount = 0
  let streamIntegrityFailCount = 0
  const ttfts: number[] = []
  const latencies: number[] = []

  for (const caseItem of cases) {
    for (const turn of caseItem.turns) {
      if (turn.failureKind === 'infrastructure' || turn.skippedDueToInfrastructure) {
        infrastructureErrorCount += 1
        if (turn.error) {
          errorCount += 1
        }
        deterministicSkipCount += 1
        continue
      }

      if (turn.error) {
        errorCount += 1
        modelErrorCount += 1
      }
      if (turn.observation?.inferencesUsed != null) {
        totalInferencesUsed += turn.observation.inferencesUsed
      }
      if (turn.observation?.ttftMs != null) {
        ttfts.push(turn.observation.ttftMs)
      }
      if (turn.observation) {
        latencies.push(turn.observation.totalLatencyMs)
      }

      if (!turn.evaluate) {
        deterministicSkipCount += 1
        continue
      }

      evaluatedTurnCount += 1
      if (turn.deterministicSummary?.passed) {
        deterministicPassCount += 1
      } else {
        deterministicFailCount += 1
      }

      const integrity = turn.deterministicChecks.find((check) => check.id === 'stream_integrity')
      if (integrity) {
        if (integrity.passed) streamIntegrityPassCount += 1
        else streamIntegrityFailCount += 1
      }
    }
  }

  const mean = (values: number[]): number | null =>
    values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length

  return {
    caseCount: cases.length,
    evaluatedTurnCount,
    deterministicPassCount,
    deterministicFailCount,
    deterministicSkipCount,
    infrastructureErrorCount,
    modelErrorCount,
    errorCount,
    meanTtftMs: mean(ttfts),
    meanTotalLatencyMs: mean(latencies),
    totalInferencesUsed,
    streamIntegrityPassCount,
    streamIntegrityFailCount,
  }
}

export async function runLlmEvaluation(
  options: RunLlmEvaluationOptions,
): Promise<LlmEvalReport> {
  const caseFilter =
    options.caseIds && options.caseIds.length > 0
      ? new Set(options.caseIds)
      : undefined

  const budget = estimateDatasetInferences(options.dataset, options.budget, caseFilter)
  const enforceBudget = options.enforceBudget ?? options.mode === 'live'
  if (enforceBudget) {
    assertWithinBudget(budget)
  }

  const selectedCases = caseFilter
    ? options.dataset.cases.filter((item) => caseFilter.has(item.id))
    : options.dataset.cases

  const warnings: string[] = []
  if (!budget.withinBudget) {
    warnings.push(
      `Estimated inferences ${budget.estimatedInferences} exceed budget ${budget.budget} (enforcement disabled for this run).`,
    )
  }
  if (options.mode === 'mocked') {
    warnings.push(
      'Mocked mode uses synthetic SSE payloads derived from expectations. It does not measure real model quality or live TTFT.',
    )
  }

  const cases: EvaluatedCaseResult[] = []
  let abortedDueToInfrastructure = false
  let infrastructureError: EvalInfrastructureError | null = null
  let abortReason: string | null = null

  for (const caseItem of selectedCases) {
    const outcome = await runCase(
      caseItem,
      options.transport,
      abortedDueToInfrastructure,
      abortReason,
    )
    cases.push(outcome.result)

    if (outcome.stopRun && outcome.infrastructureError) {
      abortedDueToInfrastructure = true
      infrastructureError = outcome.infrastructureError
      abortReason = formatInfrastructureFailureMessage(outcome.infrastructureError)
      warnings.push(
        'Evaluation aborted after infrastructure/connectivity failure. Remaining turns were not scored as model quality failures.',
      )
    } else if (outcome.stopRun && abortedDueToInfrastructure) {
      // already aborting subsequent cases
    }
  }

  if (abortedDueToInfrastructure) {
    warnings.push(
      'Infrastructure failures are distinct from model evaluation failures and must not be read as semantic accuracy results.',
    )
  }

  return {
    phase: options.dataset.phase,
    generatedAt: new Date().toISOString(),
    mode: options.mode,
    endpoint: options.endpoint ?? null,
    datasetVersion: options.dataset.version,
    gradingDisclaimer: options.dataset.gradingDisclaimer,
    budget,
    preflight: options.preflight ?? null,
    abortedDueToInfrastructure,
    infrastructureError: infrastructureError
      ? {
          message: infrastructureError.message,
          diagnostics: infrastructureError.diagnostics,
        }
      : null,
    metrics: aggregateMetrics(cases),
    cases,
    warnings,
    limitations: [
      'No LLM-as-judge and no paid external evaluation APIs.',
      'Keyword anchors are deterministic substring checks only.',
      'Manual rubrics for semantic accuracy, relevance, and grounding remain pending_human_review.',
      'Tool usage is inferred from SSE status phases (searching_flights / retrieving_policies), not raw tool-call payloads.',
      'Live runs consume the same Workers AI daily quota as chat (DAILY_INFERENCE_LIMIT).',
      'Live runs require a successful GET /api/health preflight on the same origin as the chat stream endpoint.',
      'On macOS prefer http://localhost:5173 over http://127.0.0.1:5173 when Vite binds IPv6 localhost only.',
      'UI, RAG ranking, and production prompts are intentionally unchanged in Phase 6.1 / 6.2.1.',
    ],
  }
}
