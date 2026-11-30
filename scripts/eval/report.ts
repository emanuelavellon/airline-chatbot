/**
 * Phase 6.1 / 6.2.1 — Machine-readable JSON + human-readable Markdown reports.
 */

import type { LlmEvalReport } from './runner'

function formatMs(value: number | null): string {
  if (value === null || Number.isNaN(value)) {
    return 'n/a'
  }
  return `${value.toFixed(1)} ms`
}

export function renderLlmEvalMarkdown(report: LlmEvalReport): string {
  const lines: string[] = []

  lines.push(`# LLM Evaluation Report — Phase ${report.phase}`)
  lines.push('')
  lines.push(`- Generated at: \`${report.generatedAt}\``)
  lines.push(`- Mode: **${report.mode}**`)
  lines.push(`- Dataset version: \`${report.datasetVersion}\``)
  if (report.endpoint) {
    lines.push(`- Endpoint: \`${report.endpoint}\``)
  }
  if (report.preflight) {
    lines.push(
      `- Preflight health: ok (\`${report.preflight.healthUrl}\`, HTTP ${report.preflight.statusCode}, ${formatMs(report.preflight.latencyMs)})`,
    )
  }
  if (report.abortedDueToInfrastructure) {
    lines.push('- **Aborted due to infrastructure failure** (not a model-quality result)')
  }
  lines.push('')
  lines.push('## Grading disclaimer')
  lines.push('')
  lines.push(report.gradingDisclaimer)
  lines.push('')

  if (report.infrastructureError) {
    lines.push('## Infrastructure failure')
    lines.push('')
    lines.push(report.infrastructureError.message)
    lines.push('')
    lines.push(`- reason: \`${report.infrastructureError.diagnostics.reason}\``)
    lines.push(`- healthUrl: \`${report.infrastructureError.diagnostics.healthUrl}\``)
    lines.push(`- chatEndpoint: \`${report.infrastructureError.diagnostics.chatEndpoint}\``)
    for (const hint of report.infrastructureError.diagnostics.hints) {
      lines.push(`- hint: ${hint}`)
    }
    lines.push('')
    lines.push(
      'Unavailable responses must **not** be interpreted as semantic accuracy, relevance, or grounding failures.',
    )
    lines.push('')
  }

  lines.push('## Budget')
  lines.push('')
  lines.push(`| Metric | Value |`)
  lines.push(`|--------|------:|`)
  lines.push(`| Cases | ${report.budget.caseCount} |`)
  lines.push(`| Turns | ${report.budget.turnCount} |`)
  lines.push(`| Evaluated turns | ${report.budget.evaluatedTurnCount} |`)
  lines.push(`| Estimated inferences | ${report.budget.estimatedInferences} |`)
  lines.push(`| Budget | ${report.budget.budget} |`)
  lines.push(`| Within budget | ${report.budget.withinBudget ? 'yes' : 'NO'} |`)
  lines.push(`| Headroom | ${report.budget.remainingHeadroom} |`)
  lines.push('')
  lines.push('## Aggregate metrics')
  lines.push('')
  lines.push(`| Metric | Value |`)
  lines.push(`|--------|------:|`)
  lines.push(`| Deterministic pass | ${report.metrics.deterministicPassCount} |`)
  lines.push(`| Deterministic fail (model) | ${report.metrics.deterministicFailCount} |`)
  lines.push(`| Deterministic skip | ${report.metrics.deterministicSkipCount} |`)
  lines.push(`| Infrastructure errors | ${report.metrics.infrastructureErrorCount} |`)
  lines.push(`| Model errors | ${report.metrics.modelErrorCount} |`)
  lines.push(`| Errors (all) | ${report.metrics.errorCount} |`)
  lines.push(`| Mean TTFT | ${formatMs(report.metrics.meanTtftMs)} |`)
  lines.push(`| Mean total latency | ${formatMs(report.metrics.meanTotalLatencyMs)} |`)
  lines.push(`| Total inferencesUsed | ${report.metrics.totalInferencesUsed} |`)
  lines.push(`| Stream integrity pass | ${report.metrics.streamIntegrityPassCount} |`)
  lines.push(`| Stream integrity fail | ${report.metrics.streamIntegrityFailCount} |`)
  lines.push('')
  lines.push('## Cases')
  lines.push('')

  for (const caseItem of report.cases) {
    const det =
      caseItem.abortedDueToInfrastructure
        ? 'INFRA'
        : caseItem.deterministicPassed === null
          ? 'n/a'
          : caseItem.deterministicPassed
            ? 'PASS'
            : 'FAIL'
    lines.push(`### \`${caseItem.caseId}\` (${det})`)
    lines.push('')
    lines.push(`- Category: \`${caseItem.category}\` · Language: \`${caseItem.language}\``)
    lines.push(`- ${caseItem.description}`)
    lines.push(`- Provenance: ${caseItem.expectationProvenance}`)
    lines.push('')

    for (const turn of caseItem.turns) {
      const infraTag =
        turn.failureKind === 'infrastructure' || turn.skippedDueToInfrastructure
          ? ' [infrastructure — not model quality]'
          : ''
      lines.push(
        `#### Turn \`${turn.turnId}\`${turn.evaluate ? '' : ' (seed / not graded)'}${infraTag}`,
      )
      lines.push('')
      lines.push(`- User: ${turn.userMessage}`)
      if (turn.observation) {
        lines.push(
          `- TTFT: ${formatMs(turn.observation.ttftMs)} · Total: ${formatMs(turn.observation.totalLatencyMs)} · inferencesUsed: ${turn.observation.inferencesUsed ?? 'n/a'} · deltas: ${turn.observation.textDeltaCount} · integrity: ${turn.observation.streamIntegrityOk ? 'ok' : 'FAIL'}`,
        )
        lines.push(
          `- Status phases: ${turn.observation.statusPhases.join(' → ') || '(none)'}`,
        )
        if (turn.observation.doneReply) {
          const preview = turn.observation.doneReply.replace(/\s+/g, ' ').slice(0, 220)
          lines.push(`- Reply preview: ${preview}${turn.observation.doneReply.length > 220 ? '…' : ''}`)
        }
      }
      if (turn.error) {
        lines.push(`- Error (${turn.failureKind ?? 'unknown'}): ${turn.error}`)
      }
      if (turn.deterministicSummary) {
        lines.push(
          `- Deterministic: ${turn.deterministicSummary.passed ? 'PASS' : 'FAIL'} (${turn.deterministicSummary.passedCount} passed / ${turn.deterministicSummary.failedCount} failed)`,
        )
        if (turn.deterministicSummary.failedIds.length > 0) {
          lines.push(`- Failed checks: ${turn.deterministicSummary.failedIds.join(', ')}`)
        }
        lines.push(
          '- Check kinds present are keyword_match / structural / stream_integrity / tool_phase / inference_count / source_presence / marker_leak — **not** verified semantic accuracy.',
        )
      }
      if (turn.manualReview) {
        lines.push(`- Manual review: \`${turn.manualReview.status}\``)
        lines.push(`  - Semantic accuracy rubric: ${turn.manualReview.rubric.semanticAccuracy}`)
        lines.push(`  - Relevance rubric: ${turn.manualReview.rubric.relevance}`)
        lines.push(`  - Grounding rubric: ${turn.manualReview.rubric.grounding}`)
      }
      lines.push('')
    }
  }

  if (report.warnings.length > 0) {
    lines.push('## Warnings')
    lines.push('')
    for (const warning of report.warnings) {
      lines.push(`- ${warning}`)
    }
    lines.push('')
  }

  lines.push('## Limitations')
  lines.push('')
  for (const limitation of report.limitations) {
    lines.push(`- ${limitation}`)
  }
  lines.push('')

  return `${lines.join('\n')}\n`
}

export function serializeLlmEvalReportJson(report: LlmEvalReport): string {
  return `${JSON.stringify(report, null, 2)}\n`
}
