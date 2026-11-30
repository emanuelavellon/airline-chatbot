/**
 * Phase 6.2.2 — Offline regrade of saved live observations (no remote inference).
 *
 * Never mutates the original baseline report. Applies the current dataset
 * expectations + deterministic checks to each saved observation and reports
 * original vs regraded summaries separately.
 */

import {
  runDeterministicChecks,
  summarizeDeterministicChecks,
  type DeterministicCheckResult,
  type StreamObservation,
} from './checks'
import { computeLatencyPercentiles, type LatencyPercentiles } from './latency'
import type { LlmEvalDataset } from './schema'
import type { EvaluatedTurnResult, LlmEvalReport } from './runner'

export type RegradedTurnResult = {
  caseId: string
  turnId: string
  evaluate: boolean
  originalDeterministicPassed: boolean | null
  originalFailedIds: string[]
  regradedDeterministicPassed: boolean | null
  regradedFailedIds: string[]
  regradedChecks: DeterministicCheckResult[]
  changed: boolean
}

export type OfflineRegradeReport = {
  phase: '6.2.2'
  generatedAt: string
  mode: 'offline-regrade'
  sourceBaselinePath: string
  datasetVersion: string
  gradingDisclaimer: string
  note: string
  original: {
    deterministicPassCount: number
    deterministicFailCount: number
    deterministicSkipCount: number
    failedCaseIds: string[]
  }
  regraded: {
    deterministicPassCount: number
    deterministicFailCount: number
    deterministicSkipCount: number
    failedCaseIds: string[]
  }
  latencyFromOriginalObservations: {
    ttftMs: LatencyPercentiles
    totalLatencyMs: LatencyPercentiles
  }
  turns: RegradedTurnResult[]
  warnings: string[]
  limitations: string[]
}

function asObservation(raw: unknown): StreamObservation | null {
  if (!raw || typeof raw !== 'object') return null
  return raw as StreamObservation
}

function originalFailedIds(turn: EvaluatedTurnResult): string[] {
  return turn.deterministicSummary?.failedIds ?? []
}

export function regradeSavedLlmEvalReport(
  baseline: LlmEvalReport,
  dataset: LlmEvalDataset,
  sourceBaselinePath: string,
): OfflineRegradeReport {
  const caseById = new Map(dataset.cases.map((item) => [item.id, item]))
  const turns: RegradedTurnResult[] = []
  const ttfts: number[] = []
  const totals: number[] = []

  let originalPass = 0
  let originalFail = 0
  let originalSkip = 0
  let regradedPass = 0
  let regradedFail = 0
  let regradedSkip = 0
  const originalFailedCaseIds = new Set<string>()
  const regradedFailedCaseIds = new Set<string>()

  for (const caseItem of baseline.cases) {
    const datasetCase = caseById.get(caseItem.caseId)
    for (const turn of caseItem.turns) {
      if (turn.observation?.ttftMs != null) ttfts.push(turn.observation.ttftMs)
      if (turn.observation) totals.push(turn.observation.totalLatencyMs)

      if (!turn.evaluate) {
        originalSkip += 1
        regradedSkip += 1
        turns.push({
          caseId: caseItem.caseId,
          turnId: turn.turnId,
          evaluate: false,
          originalDeterministicPassed: null,
          originalFailedIds: [],
          regradedDeterministicPassed: null,
          regradedFailedIds: [],
          regradedChecks: [],
          changed: false,
        })
        continue
      }

      const originalPassed = turn.deterministicSummary?.passed ?? null
      if (originalPassed === true) originalPass += 1
      else if (originalPassed === false) {
        originalFail += 1
        originalFailedCaseIds.add(caseItem.caseId)
      } else {
        originalSkip += 1
      }

      const datasetTurn = datasetCase?.turns.find((item) => item.id === turn.turnId)
      const expectations = datasetTurn?.expectations
      const observation = asObservation(turn.observation)

      if (!expectations || !observation) {
        regradedSkip += 1
        turns.push({
          caseId: caseItem.caseId,
          turnId: turn.turnId,
          evaluate: true,
          originalDeterministicPassed: originalPassed,
          originalFailedIds: originalFailedIds(turn),
          regradedDeterministicPassed: null,
          regradedFailedIds: ['missing_expectations_or_observation'],
          regradedChecks: [],
          changed: true,
        })
        continue
      }

      const regradedChecks = runDeterministicChecks(observation, expectations)
      const summary = summarizeDeterministicChecks(regradedChecks)
      if (summary.passed) regradedPass += 1
      else {
        regradedFail += 1
        regradedFailedCaseIds.add(caseItem.caseId)
      }

      const originalIds = originalFailedIds(turn)
      const changed =
        originalPassed !== summary.passed ||
        originalIds.join('|') !== summary.failedIds.join('|')

      turns.push({
        caseId: caseItem.caseId,
        turnId: turn.turnId,
        evaluate: true,
        originalDeterministicPassed: originalPassed,
        originalFailedIds: originalIds,
        regradedDeterministicPassed: summary.passed,
        regradedFailedIds: summary.failedIds,
        regradedChecks,
        changed,
      })
    }
  }

  return {
    phase: '6.2.2',
    generatedAt: new Date().toISOString(),
    mode: 'offline-regrade',
    sourceBaselinePath,
    datasetVersion: dataset.version,
    gradingDisclaimer: dataset.gradingDisclaimer,
    note:
      'Offline regrade only. Original live observations are unchanged. Deterministic results are not verified semantic accuracy.',
    original: {
      deterministicPassCount: originalPass,
      deterministicFailCount: originalFail,
      deterministicSkipCount: originalSkip,
      failedCaseIds: [...originalFailedCaseIds],
    },
    regraded: {
      deterministicPassCount: regradedPass,
      deterministicFailCount: regradedFail,
      deterministicSkipCount: regradedSkip,
      failedCaseIds: [...regradedFailedCaseIds],
    },
    latencyFromOriginalObservations: {
      ttftMs: computeLatencyPercentiles(ttfts),
      totalLatencyMs: computeLatencyPercentiles(totals),
    },
    turns,
    warnings: [
      'Baseline observations retain any historical marker leaks; regrade detects them with updated checks.',
      'This report does not rewrite done.reply / text_delta fields from the baseline.',
    ],
    limitations: [
      'No remote inference and no LLM-as-judge.',
      'Keyword / marker checks remain non-semantic.',
      'Production sanitizer fixes apply to future live streams, not retroactively to saved deltas.',
    ],
  }
}

export function renderOfflineRegradeMarkdown(report: OfflineRegradeReport): string {
  const lines: string[] = []
  lines.push('# LLM Evaluation Offline Regrade — Phase 6.2.2')
  lines.push('')
  lines.push(`- Generated at: \`${report.generatedAt}\``)
  lines.push(`- Source baseline: \`${report.sourceBaselinePath}\``)
  lines.push(`- Dataset version: \`${report.datasetVersion}\``)
  lines.push('')
  lines.push(report.note)
  lines.push('')
  lines.push('## Original vs regraded (deterministic only)')
  lines.push('')
  lines.push('| Side | Pass | Fail | Skip | Failed cases |')
  lines.push('|------|-----:|-----:|-----:|--------------|')
  lines.push(
    `| Original | ${report.original.deterministicPassCount} | ${report.original.deterministicFailCount} | ${report.original.deterministicSkipCount} | ${report.original.failedCaseIds.join(', ') || '—'} |`,
  )
  lines.push(
    `| Regraded | ${report.regraded.deterministicPassCount} | ${report.regraded.deterministicFailCount} | ${report.regraded.deterministicSkipCount} | ${report.regraded.failedCaseIds.join(', ') || '—'} |`,
  )
  lines.push('')
  lines.push('## Latency from original observations')
  lines.push('')
  lines.push('| Metric | Count | Mean | P50 | P90 | P95 |')
  lines.push('|--------|------:|-----:|----:|----:|----:|')
  const fmt = (value: number | null) => (value === null ? 'n/a' : `${value.toFixed(1)} ms`)
  lines.push(
    `| TTFT | ${report.latencyFromOriginalObservations.ttftMs.count} | ${fmt(report.latencyFromOriginalObservations.ttftMs.mean)} | ${fmt(report.latencyFromOriginalObservations.ttftMs.p50)} | ${fmt(report.latencyFromOriginalObservations.ttftMs.p90)} | ${fmt(report.latencyFromOriginalObservations.ttftMs.p95)} |`,
  )
  lines.push(
    `| Total latency | ${report.latencyFromOriginalObservations.totalLatencyMs.count} | ${fmt(report.latencyFromOriginalObservations.totalLatencyMs.mean)} | ${fmt(report.latencyFromOriginalObservations.totalLatencyMs.p50)} | ${fmt(report.latencyFromOriginalObservations.totalLatencyMs.p90)} | ${fmt(report.latencyFromOriginalObservations.totalLatencyMs.p95)} |`,
  )
  lines.push('')
  lines.push('## Changed turns')
  lines.push('')
  const changed = report.turns.filter((turn) => turn.changed && turn.evaluate)
  if (changed.length === 0) {
    lines.push('_No deterministic outcome changes._')
  } else {
    for (const turn of changed) {
      lines.push(
        `- \`${turn.caseId}/${turn.turnId}\`: original=${String(turn.originalDeterministicPassed)} failed=[${turn.originalFailedIds.join(', ')}] → regraded=${String(turn.regradedDeterministicPassed)} failed=[${turn.regradedFailedIds.join(', ')}]`,
      )
    }
  }
  lines.push('')
  lines.push('## Limitations')
  lines.push('')
  for (const limitation of report.limitations) {
    lines.push(`- ${limitation}`)
  }
  lines.push('')
  return `${lines.join('\n')}\n`
}
