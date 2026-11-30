/**
 * Phase 6.1 / 6.2.1 / 6.5.2 — LLM evaluation CLI.
 *
 * Offline (default, no remote inference):
 *   npm run eval:llm
 *
 * Live (explicit gates; consumes Workers AI quota via chat endpoint):
 *   LLM_EVAL_LIVE=true npm run eval:llm -- --live
 *
 * Targeted subset (Phase 6.5.2):
 *   npm run eval:llm:estimate -- --case flight-del-bom-list,hindi-flight-del-bom
 *   LLM_EVAL_LIVE=true LLM_EVAL_BUDGET=11 npm run eval:llm -- --live \
 *     --case flight-unsupported-lhr-jfk,hindi-flight-del-bom,... \
 *     --report-name llm-eval-report-phase-6.5.2
 *
 * Filtered runs write `data/eval/llm-eval-targeted-report.{json,md}` by default
 * (or `--report-name`) so full-suite / baseline reports are not overwritten.
 *
 * Note (macOS): prefer `localhost` over `127.0.0.1` — Vite may refuse IPv4 while
 * `http://localhost:5173/api/health` returns 200.
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { estimateDatasetInferences, parseLlmEvalBudget } from './budget'
import {
  parseCaseFilterArgs,
  resolveEvalReportBasename,
  validateCaseFilter,
} from './caseFilter'
import {
  DATA_EVAL_DIR,
  DEFAULT_LLM_EVAL_BUDGET,
  DEFAULT_LLM_EVAL_DATASET_PATH,
  DEFAULT_LLM_EVAL_ENDPOINT,
  DEFAULT_LLM_EVAL_HEALTH_TIMEOUT_MS,
  LLM_EVAL_BUDGET_ENV,
  LLM_EVAL_ENDPOINT_ENV,
  LLM_EVAL_LIVE_ENV,
} from './constants'
import { createMockEvalTransport } from './mockTransport'
import {
  assertLiveEvalEndpointHealthy,
  formatInfrastructureFailureMessage,
  isEvalInfrastructureError,
} from './preflight'
import { renderLlmEvalMarkdown, serializeLlmEvalReportJson } from './report'
import { runLlmEvaluation } from './runner'
import { parseLlmEvalDataset } from './schema'
import { createHttpEvalTransport } from './streamClient'

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

function resolveFromRoot(relativePath: string): string {
  return path.resolve(PROJECT_ROOT, relativePath)
}

function parseArgs(argv: string[]): {
  live: boolean
  caseIds: string[]
  isFiltered: boolean
  estimateOnly: boolean
  reportNameOverride: string | undefined
} {
  const live = argv.includes('--live')
  const estimateOnly = argv.includes('--estimate-only')
  const { caseIds, isFiltered } = parseCaseFilterArgs(argv)

  let reportNameOverride: string | undefined
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--report-name') {
      const value = argv[index + 1]
      if (!value || value.startsWith('--')) {
        throw new Error('--report-name requires a basename value.')
      }
      reportNameOverride = value
      index += 1
    }
  }

  return { live, caseIds, isFiltered, estimateOnly, reportNameOverride }
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2)
  const { live, caseIds: requestedCaseIds, isFiltered, estimateOnly, reportNameOverride } =
    parseArgs(argv)

  const datasetPath = resolveFromRoot(DEFAULT_LLM_EVAL_DATASET_PATH)
  const reportBasename = resolveEvalReportBasename({
    isFiltered,
    reportNameOverride,
  })
  const reportJsonRelative = `${DATA_EVAL_DIR}/${reportBasename}.json`
  const reportMdRelative = `${DATA_EVAL_DIR}/${reportBasename}.md`
  const reportJsonPath = resolveFromRoot(reportJsonRelative)
  const reportMdPath = resolveFromRoot(reportMdRelative)

  const raw = JSON.parse(await readFile(datasetPath, 'utf8')) as unknown
  const dataset = parseLlmEvalDataset(raw)

  const knownIds = dataset.cases.map((item) => item.id)
  const caseIds = validateCaseFilter(requestedCaseIds, knownIds)

  const budget = parseLlmEvalBudget(
    process.env[LLM_EVAL_BUDGET_ENV] ?? dataset.defaultBudget,
    dataset.defaultBudget || DEFAULT_LLM_EVAL_BUDGET,
  )

  const caseFilter = caseIds.length > 0 ? new Set(caseIds) : undefined
  const estimate = estimateDatasetInferences(dataset, budget, caseFilter)

  console.log(
    JSON.stringify(
      {
        phase: '6.5.2',
        modeRequested: live ? 'live' : 'mocked',
        datasetPath: DEFAULT_LLM_EVAL_DATASET_PATH,
        datasetVersion: dataset.version,
        defaultEndpoint: DEFAULT_LLM_EVAL_ENDPOINT,
        caseFilter: caseIds.length > 0 ? caseIds : null,
        reportJsonPath: reportJsonRelative,
        reportMdPath: reportMdRelative,
        estimate,
      },
      null,
      2,
    ),
  )

  if (estimateOnly) {
    return
  }

  if (!live) {
    const transport = createMockEvalTransport({ cases: dataset.cases })
    const report = await runLlmEvaluation({
      dataset,
      mode: 'mocked',
      transport,
      budget,
      caseIds,
      enforceBudget: false,
    })

    await mkdir(path.dirname(reportJsonPath), { recursive: true })
    await writeFile(reportJsonPath, serializeLlmEvalReportJson(report), 'utf8')
    await writeFile(reportMdPath, renderLlmEvalMarkdown(report), 'utf8')
    console.log(
      JSON.stringify(
        {
          mode: report.mode,
          metrics: report.metrics,
          caseFilter: caseIds.length > 0 ? caseIds : null,
          reportJsonPath: reportJsonRelative,
          reportMdPath: reportMdRelative,
          warnings: report.warnings,
        },
        null,
        2,
      ),
    )
    return
  }

  if (process.env[LLM_EVAL_LIVE_ENV] !== 'true') {
    throw new Error(
      `Refusing live LLM evaluation. Set ${LLM_EVAL_LIVE_ENV}=true after explicit approval.`,
    )
  }

  const endpoint =
    process.env[LLM_EVAL_ENDPOINT_ENV]?.trim() || DEFAULT_LLM_EVAL_ENDPOINT

  console.warn(
    JSON.stringify({
      event: 'llm_eval_live_budget_gate',
      estimatedInferences: estimate.estimatedInferences,
      budget,
      endpoint,
      caseFilter: caseIds.length > 0 ? caseIds : null,
      note: 'Live eval reuses chat endpoint quota (DAILY_INFERENCE_LIMIT). Do not reset D1 counters.',
    }),
  )

  let preflight
  try {
    preflight = await assertLiveEvalEndpointHealthy({
      chatEndpoint: endpoint,
      timeoutMs: DEFAULT_LLM_EVAL_HEALTH_TIMEOUT_MS,
    })
  } catch (error) {
    if (isEvalInfrastructureError(error)) {
      console.error(formatInfrastructureFailureMessage(error))
      process.exitCode = 1
      return
    }
    throw error
  }

  console.log(
    JSON.stringify(
      {
        event: 'llm_eval_live_preflight_ok',
        healthUrl: preflight.healthUrl,
        statusCode: preflight.statusCode,
        latencyMs: preflight.latencyMs,
      },
      null,
      2,
    ),
  )

  const transport = createHttpEvalTransport({ endpoint })
  const report = await runLlmEvaluation({
    dataset,
    mode: 'live',
    transport,
    budget,
    endpoint,
    caseIds,
    enforceBudget: true,
    preflight,
  })

  await mkdir(path.dirname(reportJsonPath), { recursive: true })
  await writeFile(reportJsonPath, serializeLlmEvalReportJson(report), 'utf8')
  await writeFile(reportMdPath, renderLlmEvalMarkdown(report), 'utf8')

  console.log(
    JSON.stringify(
      {
        mode: report.mode,
        metrics: report.metrics,
        budget: report.budget,
        caseFilter: caseIds.length > 0 ? caseIds : null,
        abortedDueToInfrastructure: report.abortedDueToInfrastructure,
        reportJsonPath: reportJsonRelative,
        reportMdPath: reportMdRelative,
        warnings: report.warnings,
      },
      null,
      2,
    ),
  )

  if (
    report.abortedDueToInfrastructure ||
    report.metrics.deterministicFailCount > 0 ||
    report.metrics.modelErrorCount > 0
  ) {
    process.exitCode = 1
  }
}

const isDirectRun =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (isDirectRun) {
  main().catch((error: unknown) => {
    if (isEvalInfrastructureError(error)) {
      console.error(formatInfrastructureFailureMessage(error))
    } else {
      console.error(error instanceof Error ? error.message : error)
    }
    process.exitCode = 1
  })
}
