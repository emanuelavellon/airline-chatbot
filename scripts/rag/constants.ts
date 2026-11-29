/**
 * Shared constants for the local Air India document-collection pipeline.
 * Requests stay on the official public website and within free-tier tooling.
 */

export const OFFICIAL_HOST = 'www.airindia.com' as const
export const OFFICIAL_ORIGIN = `https://${OFFICIAL_HOST}` as const

/** Explicit allowlist of hosts that may be requested or followed via redirects. */
export const APPROVED_HOSTS = [OFFICIAL_HOST] as const

export const ROBOTS_TXT_URL = `${OFFICIAL_ORIGIN}/robots.txt` as const
export const TERMS_OF_USE_URL =
  `${OFFICIAL_ORIGIN}/in/en/terms-and-condition.html` as const

/**
 * Identifiable User-Agent for this educational technical assessment.
 * Never spoof a browser UA to bypass access controls.
 */
export const COLLECTOR_USER_AGENT =
  'Maharaja-AI-Assessment/0.1 (+local-educational-assessment; respectful-fetch)' as const

/** Minimum delay between consecutive HTTP requests to the official host. */
export const REQUEST_INTERVAL_MS = 1_500

/** Per-request timeout for HTML and robots.txt fetches. */
export const REQUEST_TIMEOUT_MS = 45_000

/** Short connectivity probe before falling back to local HTML snapshots. */
export const CONNECTIVITY_PROBE_TIMEOUT_MS = 8_000

/** How many times to retry a failed official-site fetch before failing closed. */
export const FETCH_MAX_ATTEMPTS = 3

/** Base delay used for exponential backoff between fetch retries. */
export const FETCH_RETRY_BASE_DELAY_MS = 2_000

/** Soft minimum extracted character count before a document is flagged incomplete. */
export const MIN_MEANINGFUL_CHAR_COUNT = 120

/** Soft minimum section count before a document is flagged incomplete. */
export const MIN_SECTION_COUNT = 1

/**
 * Boilerplate markers removed from extracted text when they appear as whole
 * headings or near-duplicate footer/nav blocks.
 */
export const BOILERPLATE_HEADING_PATTERNS: ReadonlyArray<RegExp> = [
  /^more popular flights$/i,
  /^about us$/i,
  /^book\s*&\s*manage$/i,
  /^where we fly$/i,
  /^prepare to travel$/i,
  /^air india experience$/i,
  /^maharaja club$/i,
  /^you are being redirected$/i,
  /^skip to main content$/i,
]

/** Interactive / booking widgets that must never be queried for live passenger data. */
export const INTERACTIVE_WIDGET_SELECTORS: ReadonlyArray<string> = [
  'form',
  '.airindia-checkIn',
  '.airindia-flightstatus',
  '.ibeLoader',
  '[class*="checkIn"]',
  '[class*="flightstatus"]',
  '[class*="flight-status"]',
]

export const DATA_RAG_DIR = 'data/rag' as const
export const DEFAULT_SOURCES_PATH = `${DATA_RAG_DIR}/sources.json` as const
export const DEFAULT_DOCUMENTS_PATH = `${DATA_RAG_DIR}/documents.json` as const
export const DEFAULT_REPORT_PATH = `${DATA_RAG_DIR}/extraction-report.json` as const
export const CONTENT_REUSE_NOTES_PATH = `${DATA_RAG_DIR}/CONTENT_REUSE.md` as const
/** Optional local HTML snapshots (`{sourceId}.html` + `robots.txt`) for offline replay. */
export const DEFAULT_HTML_CACHE_DIR = `${DATA_RAG_DIR}/.html-cache` as const

/* -------------------------------------------------------------------------- */
/* Phase 4.2 — structure-aware chunking limits (centralized, configurable)    */
/* -------------------------------------------------------------------------- */

/** Preferred chunk body size before heading context is added. */
export const CHUNK_TARGET_CHARS = 1_800

/** Ordinary maximum chunk body size; larger values are oversized warnings. */
export const CHUNK_MAX_CHARS = 2_400

/** Character overlap between consecutive split parts of the same section. */
export const CHUNK_OVERLAP_CHARS = 200

/**
 * Near-duplicate Jaccard threshold over normalized word tokens.
 * Exact duplicates are removed; near-duplicates are reported only.
 */
export const CHUNK_NEAR_DUPLICATE_JACCARD = 0.92

export const DEFAULT_CHUNKS_PATH = `${DATA_RAG_DIR}/chunks.json` as const
export const DEFAULT_CHUNKING_REPORT_PATH =
  `${DATA_RAG_DIR}/chunking-report.json` as const
export const DEFAULT_RETRIEVAL_EVAL_FIXTURES_PATH =
  `${DATA_RAG_DIR}/retrieval-eval-fixtures.json` as const
export const DEFAULT_RETRIEVAL_EVAL_REPORT_PATH =
  `${DATA_RAG_DIR}/retrieval-eval-report.json` as const
