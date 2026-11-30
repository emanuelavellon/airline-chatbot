import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_LLM_EVAL_DATASET_PATH,
  DEFAULT_LLM_EVAL_LIVE_BASELINE_JSON_PATH,
} from './constants'
import { regradeSavedLlmEvalReport } from './regrade'
import type { LlmEvalReport } from './runner'
import { parseLlmEvalDataset } from './schema'

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

describe('regradeSavedLlmEvalReport', () => {
  it('preserves original outcomes and regrades hindi-cabin-baggage offline', async () => {
    const baseline = JSON.parse(
      await readFile(path.join(PROJECT_ROOT, DEFAULT_LLM_EVAL_LIVE_BASELINE_JSON_PATH), 'utf8'),
    ) as LlmEvalReport
    const dataset = parseLlmEvalDataset(
      JSON.parse(
        await readFile(path.join(PROJECT_ROOT, DEFAULT_LLM_EVAL_DATASET_PATH), 'utf8'),
      ) as unknown,
    )

    expect(baseline.mode).toBe('live')
    expect(baseline.metrics.deterministicPassCount).toBe(19)
    expect(baseline.metrics.deterministicFailCount).toBe(1)

    const report = regradeSavedLlmEvalReport(
      baseline,
      dataset,
      DEFAULT_LLM_EVAL_LIVE_BASELINE_JSON_PATH,
    )

    expect(report.original.deterministicPassCount).toBe(19)
    expect(report.original.deterministicFailCount).toBe(1)
    expect(report.original.failedCaseIds).toEqual(['hindi-cabin-baggage'])

    const hindi = report.turns.find(
      (turn) => turn.caseId === 'hindi-cabin-baggage' && turn.turnId === 't1',
    )
    expect(hindi).toBeDefined()
    expect(hindi?.originalFailedIds).toEqual(['must_contain_any_group_0'])
    // Updated keyword synonyms accept किग्रा, but channel leak is now detected.
    expect(hindi?.regradedFailedIds).not.toContain('must_contain_any_group_0')
    expect(hindi?.regradedFailedIds).toContain('marker_channel_close')
    expect(hindi?.changed).toBe(true)

    // Baseline observations must remain readable with the leak still present.
    const baselineHindi = baseline.cases
      .find((item) => item.caseId === 'hindi-cabin-baggage')
      ?.turns.find((turn) => turn.turnId === 't1')
    expect(baselineHindi?.observation?.doneReply?.startsWith('<channel|>')).toBe(true)

    expect(report.latencyFromOriginalObservations.ttftMs.count).toBe(21)
    expect(report.latencyFromOriginalObservations.ttftMs.p50).not.toBeNull()
    expect(report.latencyFromOriginalObservations.ttftMs.p90).not.toBeNull()
    expect(report.latencyFromOriginalObservations.ttftMs.p95).not.toBeNull()
    expect(report.latencyFromOriginalObservations.totalLatencyMs.mean).toBeCloseTo(
      baseline.metrics.meanTotalLatencyMs ?? 0,
      5,
    )
  })
})
