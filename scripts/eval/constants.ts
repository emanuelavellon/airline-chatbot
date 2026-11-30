/**
 * Phase 6.1 / 6.2.1 — LLM evaluation framework constants.
 */

export const DATA_EVAL_DIR = 'data/eval' as const

export const DEFAULT_LLM_EVAL_DATASET_PATH = `${DATA_EVAL_DIR}/llm-eval-dataset.json` as const
export const DEFAULT_LLM_EVAL_REPORT_JSON_PATH = `${DATA_EVAL_DIR}/llm-eval-report.json` as const
export const DEFAULT_LLM_EVAL_REPORT_MD_PATH = `${DATA_EVAL_DIR}/llm-eval-report.md` as const
export const LLM_EVAL_MANUAL_RUBRIC_PATH = `${DATA_EVAL_DIR}/MANUAL_REVIEW_RUBRIC.md` as const

/** Immutable Phase 6.2.1 live baseline (never overwritten by mocked/live runners). */
export const DEFAULT_LLM_EVAL_LIVE_BASELINE_JSON_PATH =
  `${DATA_EVAL_DIR}/baselines/phase-6.2.1-live-baseline.json` as const
export const DEFAULT_LLM_EVAL_LIVE_BASELINE_MD_PATH =
  `${DATA_EVAL_DIR}/baselines/phase-6.2.1-live-baseline.md` as const
export const DEFAULT_LLM_EVAL_REGRADE_JSON_PATH =
  `${DATA_EVAL_DIR}/llm-eval-regrade-report.json` as const
export const DEFAULT_LLM_EVAL_REGRADE_MD_PATH =
  `${DATA_EVAL_DIR}/llm-eval-regrade-report.md` as const

/**
 * Default live chat SSE endpoint when running against `npm run dev:ai`.
 * Prefer `localhost` over `127.0.0.1` — on macOS Vite often binds IPv6 ::1 for
 * localhost while IPv4 127.0.0.1 is connection-refused.
 */
export const DEFAULT_LLM_EVAL_ENDPOINT = 'http://localhost:5173/api/chat/stream' as const

/** Derived from the chat endpoint origin; used for live-only preflight. */
export const DEFAULT_LLM_EVAL_HEALTH_PATH = '/api/health' as const

/** Wall-clock timeout per streamed turn (ms). */
export const DEFAULT_LLM_EVAL_TIMEOUT_MS = 90_000 as const

/** Live health-check timeout (ms). */
export const DEFAULT_LLM_EVAL_HEALTH_TIMEOUT_MS = 5_000 as const

/**
 * Default evaluation inference budget (Gemma + BGE units, same accounting as chat).
 * Live runs refuse to start when estimated consumption exceeds the configured budget.
 */
export const DEFAULT_LLM_EVAL_BUDGET = 50 as const

export const MIN_LLM_EVAL_BUDGET = 1 as const
export const MAX_LLM_EVAL_BUDGET = 500 as const

/** Env gate required for live remote inference evaluation. */
export const LLM_EVAL_LIVE_ENV = 'LLM_EVAL_LIVE' as const

/** Optional override for the evaluation inference budget. */
export const LLM_EVAL_BUDGET_ENV = 'LLM_EVAL_BUDGET' as const

/** Optional override for the chat stream endpoint URL. */
export const LLM_EVAL_ENDPOINT_ENV = 'LLM_EVAL_ENDPOINT' as const
