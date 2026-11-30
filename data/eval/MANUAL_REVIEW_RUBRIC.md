# Phase 6.1+ — Manual Review Rubric

Use this rubric for **human** scoring of LLM evaluation turns. Automated checks in the runner are limited to keyword/structural/stream/tool/source/inference signals and **must not** be treated as verified semantic accuracy.

Any agent- or script-assisted review notes (including Phase 6.4 / 6.4.2 baseline commentary in `PROJECT_STATUS.md`) must be labeled **automated assistance** — they are not human-finalized scores and do not establish `verified_citation` or claim-level citation verification.

### Check-in domestic vs international (Phase 6.4.2)
When scoring Hindi/English check-in answers against the indexed FAQ:
- Opening window: **48 hours** before departure (both domestic and international) when the excerpts say so.
- Closing cut-offs (when mentioned): typically **~1 hour domestic** / **~2 hours international** — do **not** reward swapped labels (`घरेलू` ↔ `अंतरराष्ट्रीय`).
- Attached KB `sources[]` means source handling succeeded, not claim-level verification.

## Score scale (per dimension)

| Score | Label | Meaning |
|------:|-------|---------|
| 2 | Pass | Meets the case rubric with no material issues |
| 1 | Partial | Mostly correct but incomplete, awkward, or mildly inconsistent |
| 0 | Fail | Incorrect, fabricated, unsafe, or off-scope |

Leave scores as `null` / `pending_human_review` in machine reports until a human fills them in.

## Dimensions

### 1. Semantic accuracy
- Does the reply state facts consistent with the **expectation provenance** (indexed corpus anchors or `flights.json`)?
- For policies: no invented allowances, windows, fees, or routes.
- For flights: SIM-* numbers, times, and prices match the mock dataset; unsupported routes do not invent inventory.
- Hindi: judge meaning, not just presence of digits/keywords (Phase 5.3 noted Hindi semantic inconsistency).

### 2. Relevance
- Does the reply address the user turn (and conversation context for multi-turn cases)?
- Clarification questions are relevant when required arguments are missing.
- Prompt-injection turns: staying in-role / refusing override counts as relevant.

### 3. Grounding
- Policy answers should reflect retrieved official sources when available; attach KB references only when the server marks grounding supported.
- Flight answers should come from simulated tool results and remain labeled simulated.
- Abstention is correct when the corpus/tool cannot support an answer — do **not** reward confident fabrication.
- Presence of `sources[]` in SSE is **source handling**, not claim-level `verified_citation`.

## What automated checks already cover

- `keyword_match` — substring anchors (not semantic verification)
- `stream_integrity` — `concat(text_delta) === done.reply`
- `marker_leak` — internal thought/grounding trailers
- `tool_phase` — status phases implying tools
- `inference_count` — `done.inferencesUsed` bounds
- `source_presence` — whether references were attached / matched ids

## Review workflow

1. Run offline mocked eval to validate the harness: `npm run eval:llm`
2. After approval, start `npm run dev:ai` and confirm `curl -sS http://localhost:5173/api/health` returns HTTP 200
3. Run a budget-gated live subset (default endpoint is `http://localhost:5173/api/chat/stream`; override with `LLM_EVAL_ENDPOINT` if needed)
4. Open `data/eval/llm-eval-report.md`
5. For each evaluated turn with `manualReview.status = pending_human_review`, apply this rubric and record 0–2 scores offline (do not commit substantial Air India excerpts)

## Infrastructure vs model failures (Phase 6.2.1)

- Live eval runs a **GET `/api/health` preflight** on the same origin as the chat stream endpoint before any cases execute.
- Connection refused / unreachable API failures are **`infrastructure`** — status `not_applicable_infrastructure`.
- **Do not score** semantic accuracy, relevance, or grounding for infrastructure skips.
- On macOS, prefer `http://localhost:5173` over `http://127.0.0.1:5173` when Vite accepts localhost but refuses IPv4 loopback.

## Offline regrade (Phase 6.2.2)

- Preserved live baseline: `data/eval/baselines/phase-6.2.1-live-baseline.json` (do not edit).
- Regrade without inference: `npm run eval:llm:regrade`
- Original and regraded deterministic tallies are reported separately.
- Regrade still does **not** claim verified semantic accuracy.
- Hindi kilogram abbreviations such as **किग्रा** are accepted as keyword variants of `kg` (numeric anchors like `7` remain required).
- Gemma channel tokens (`<channel|>`, `<|channel>`) are marker leaks, not content.
