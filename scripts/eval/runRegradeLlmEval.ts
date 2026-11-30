/**
 * Phase 6.2.2 — Offline regrade CLI (no remote inference).
 *
 *   npm run eval:llm:regrade
 *
 * Reads the preserved live baseline and current dataset expectations.
 * Writes a separate regrade report; never mutates the baseline.
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  DEFAULT_LLM_EVAL_DATASET_PATH,
  DEFAULT_LLM_EVAL_LIVE_BASELINE_JSON_PATH,
  DEFAULT_LLM_EVAL_REGRADE_JSON_PATH,
  DEFAULT_LLM_EVAL_REGRADE_MD_PATH,
  LLM_EVAL_BASELINE_PATH_ENV,
  PHASE_6_5_LLM_EVAL_LIVE_BASELINE_JSON_PATH,
} from './constants'
import { regradeSavedLlmEvalReport, renderOfflineRegradeMarkdown } from './regrade'
import type { LlmEvalReport } from './runner'
import { parseLlmEvalDataset } from './schema'

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

function resolveFromRoot(relativePath: string): string {
  return path.resolve(PROJECT_ROOT, relativePath)
}

function resolveBaselineRelativePath(): string {
  const override = process.env[LLM_EVAL_BASELINE_PATH_ENV]?.trim()
  if (override) {
    return override
  }
  // Prefer Phase 6.5 live baseline when present; fall back to Phase 6.2.1.
  return PHASE_6_5_LLM_EVAL_LIVE_BASELINE_JSON_PATH
}

async function main(): Promise<void> {
  const baselineRelative = resolveBaselineRelativePath()
  const baselinePath = resolveFromRoot(baselineRelative)
  const datasetPath = resolveFromRoot(DEFAULT_LLM_EVAL_DATASET_PATH)
  const reportJsonPath = resolveFromRoot(DEFAULT_LLM_EVAL_REGRADE_JSON_PATH)
  const reportMdPath = resolveFromRoot(DEFAULT_LLM_EVAL_REGRADE_MD_PATH)

  const baseline = JSON.parse(await readFile(baselinePath, 'utf8')) as LlmEvalReport
  if (baseline.mode !== 'live') {
    throw new Error(
      `Expected a live baseline at ${baselineRelative} (override via ${LLM_EVAL_BASELINE_PATH_ENV}; fallback ${DEFAULT_LLM_EVAL_LIVE_BASELINE_JSON_PATH}), got mode=${String(baseline.mode)}`,
    )
  }

  const dataset = parseLlmEvalDataset(
    JSON.parse(await readFile(datasetPath, 'utf8')) as unknown,
  )

  const report = regradeSavedLlmEvalReport(baseline, dataset, baselineRelative)

  await mkdir(path.dirname(reportJsonPath), { recursive: true })
  await writeFile(reportJsonPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  await writeFile(reportMdPath, renderOfflineRegradeMarkdown(report), 'utf8')

  console.log(
    JSON.stringify(
      {
        phase: report.phase,
        mode: report.mode,
        sourceBaselinePath: report.sourceBaselinePath,
        original: report.original,
        regraded: report.regraded,
        latencyFromOriginalObservations: report.latencyFromOriginalObservations,
        changedTurns: report.turns.filter((turn) => turn.changed && turn.evaluate).length,
        reportJsonPath: DEFAULT_LLM_EVAL_REGRADE_JSON_PATH,
        reportMdPath: DEFAULT_LLM_EVAL_REGRADE_MD_PATH,
      },
      null,
      2,
    ),
  )
}

const isDirectRun =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (isDirectRun) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
