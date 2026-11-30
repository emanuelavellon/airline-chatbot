# Project Status — Maharaja — AI Assistant

> Read `AGENTS.md` first for mandatory project rules and constraints.

## 1. Objective & Technical Stack
**Maharaja — AI Assistant** is an independent technical assessment (not affiliated with or operated by Air India) providing a bilingual (English/Hindi) airline information assistant within Cloudflare Free Tier limits.

- **Frontend:** React `19.3.1`, Vite `8.4.0`, TypeScript `6.0.3` (`strict: true`), Tailwind CSS `4.3.5`, `lucide-react`, `react-markdown` + `remark-gfm`.
- **Backend:** Cloudflare Workers (`compatibility_date: "2026-11-28"`, `nodejs_compat`), `@cloudflare/vite-plugin` `1.70.2`, Wrangler `4.169.0`, Hono `4.13.23`, Zod `4.6.7`.
- **AI & Data:** Cloudflare Workers AI (`@cf/google/gemma-4-26b-a4b-it`, `@cf/baai/bge-m3`), Cloudflare D1, Cloudflare Vectorize (`air-india-policies`, 1024 dims, cosine).
- **RAG pipeline:** collection → chunking → smoke → ingest → eval → rerank experiment → runtime retrieval → grounded answers & structured citations → backend SSE streaming → React streaming UI → **Phase 5.3 live streaming validation** → **Phase 6.1 LLM evaluation framework** → **Phase 6.2.1 eval connectivity fix** → **Phase 6.2.2 eval & sanitizer hardening**.
- **Testing & Linting:** Vitest `5.1.2`, ESLint `10.16.0`.

## 2. Current Architecture
Single-origin Vite + Workers Static Assets stack. **Phases 1–5.3 complete**; **Phases 6.1 / 6.2.1 / 6.2.2 complete offline**. Chat uses Gemma tool calling (`searchFlights` + `lookupAirlinePolicies`). The React UI consumes `POST /api/chat/stream` (SSE) with progressive text rendering and Stop cancellation. Non-streaming `POST /api/chat` remains available. Successful policy answers attach `{ reply, sources? }` / stream `sources` + `done` with server-derived knowledge-base references. `AI_INFERENCE_ENABLED` remains `"false"` in committed Wrangler config. D1 stays `remote: false`. `npm run dev:ai` opts into remote AI + Vectorize via in-place binding mutation.

## 3. Completed Phases
- **Phases 1–4.3.3:** corpus ingest complete (356/356).
- **Phase 4.3.4 / 4.3.5:** retrieval eval + rerank experiment (vector-only default; see §4).
- **Phase 4.4:** runtime RAG chat grounding — **closed** after live validation (see §5).
- **Phase 4.5:** structured citations + UI references — **closed** after live validation (see §6).
- **Phase 5.1:** backend response streaming — **closed** offline (see §7).
- **Phase 5.1.1:** streaming text integrity fix — **closed** after live validation (see §7.1 / §11).
- **Phase 5.2:** frontend streaming & cancellation — **closed** offline (see §12).
- **Phase 5.3:** live streaming UI validation — **closed** (see §13).
- **Phase 6.1:** LLM evaluation framework — **closed offline** (see §14).
- **Phase 6.2.1:** evaluation connectivity fix — **closed offline** (see §14.1).
- **Phase 6.2.2:** evaluation & sanitizer hardening — **closed offline** (see §14.2).

## 4. Phase 4.3.5 — Closed (Rerank Experiment)
Vector-only remains the runtime default (`POLICY_RETRIEVAL_RERANK_ENABLED=false`). Live baseline Hit@1/3 **0.75**, Hit@5 **1.0**, MRR **0.8125**; rerank worsened Hit@1/MRR under current labels. Weights not retuned against the four fixtures.

## 5. Phase 4.4 — Closed (Runtime Semantic Retrieval)
- Live validation (operator): **7/7** functional scenarios passed; D1 inference counter **32/50**; four successful RAG queries with mean retrieval latency **967ms**; D1 integrity **20/20**.
- Hindi `dom_thought` leak and context-budget truncation informed Phase 4.5 cleanup/truncation improvements.
- Dev:ai Vectorize `QUERY_FAILED` fixed via in-place `remote: true` mutation (`shared/devAiRemoteBindings.ts`).

### Inference cost per intent (unchanged through 6.1 — no extra LLM calls)
| Intent | Units | Breakdown |
|--------|------:|-----------|
| General conversation | **1** | Gemma #1 |
| Flight search | **2** | Gemma #1 + Gemma #2 |
| Policy question | **3** | Gemma #1 + BGE-M3 embed + Gemma #2 |

## 6. Phase 4.5 — Closed (Grounded Answers & Structured Citations)
Live validation completed (operator):
- All **8** functional checks passed.
- Insufficient grounding: retrieval ok, `sourcesAttached` false.
- Supported grounding: retrieval ok, `sourcesAttached` true.
- **186** automated tests passed at close of 4.5.
- Daily inference limit: `dev:ai` **150**, production **50**.

- **API:** `chatResponseSchema` accepts optional `sources[]` (`id`, `title`, `url`, `category?`, `kind`).
- **Grounding gate:** trailer `[[maharaja_grounding:supported|insufficient]]` stripped before clients; sources only when `supported` + validated passages.
- **UI:** collapsible Knowledge base references panel (now also fed by streaming `sources` / `done`).

## 7. Phase 5.1 — Closed (Backend Response Streaming)
### Compatibility (docs + SDK types)
- Official Gemma 4 model page: `stream: true` supported; `Ai.run(..., { stream: true })` → `Promise<ReadableStream>` (SSE).
- Same input accepts `tools` / `tool_choice` with streaming.
- Chunk formats handled: OpenAI-compatible `choices[0].delta` **and** native `{ response, tool_calls }`.

### Protocol — `POST /api/chat/stream`
- Same JSON body as `/api/chat` (`chatRequestSchema`).
- Pre-flight failures (validation, inference disabled) remain **JSON** HTTP errors.
- Success: `Content-Type: text/event-stream` via native Web Streams.
- Each SSE frame: `data: {json}\n\n` with typed events:
  - `status` — `started` | `routing` | `searching_flights` | `retrieving_policies` | `generating` | `resolving_sources`
  - `text_delta` — client-safe text only
  - `sources` — validated references only after grounding resolution
  - `done` — `{ reply, sources?, inferencesUsed }`
  - `error` — `{ code, message }` (quota, provider, cancel, etc.)

### Streaming strategy
- **Tool-routing turn** (`tool_choice: auto`): upstream streamed for cancelability + genuine chunk capture; client text withheld until the turn is confirmed text-only (tool args never leave the server). Text-only routing then replays model chunks through the sanitizer (delayed, not artificially tokenized).
- **Final generation** after tools (`tool_choice: none`): live `text_delta` emission from genuine model chunks.
- **Quota fallback** summaries: single deterministic `text_delta` (not model-streamed).
- Same quota reservations, tools, prompts, bilingual system prompt, and grounding gate as non-streaming.
- `POST /api/chat` preserved unchanged (`stream: false`).

### Safety
- `StreamTextSanitizer` holds back fragmented thought tags, bare `dom_thought`, and grounding trailers across chunk boundaries.
- Raw tool arguments, reasoning markers, and grounding trailers never appear in SSE payloads.
- Client disconnect cancels the SSE consumer and aborts upstream reads.
- Offline defaults preserved (`AI_INFERENCE_ENABLED=false`); no deploy / re-ingest / remote inference in this phase.

### Explicit limitations
1. Live client token streaming applies primarily to **final** `tool_choice: none` generations; the routing turn cannot safely forward live deltas while tool-vs-text is unresolved.
2. Workers AI may emit native **or** OpenAI-shaped SSE; both are parsed. Tool-call argument fragments are accumulated server-side only.
3. Deterministic quota-fallback replies are not model streams.

### 7.1 Phase 5.1.1 — Closed (Streaming Text Integrity)
Live SSE validation had passed functionally, but `concat(text_delta) !== done.reply` in several cases:
- Flight deltas kept `" journey"` / `" from"` while `done.reply` lost spaces (`journeyfrom`, `Iam`, `allflight`, `2.**Airline…`).
- Insufficient RAG emitted a final `"\n\n"` delta that `done.reply` omitted.

**Root cause**
1. **Dual source of truth:** `finish()` recomputed `visibleReply` via `stripInternalReasoning(raw).trim()` (+ trailer strip) instead of using the already-emitted stream. `.trim()` and mismatch fallbacks made `done.reply` diverge from deltas.
2. **`[[` holdback bug:** trailer detection used `lastIndexOf('[')` (second bracket of `[[`), so leading `\n\n` before the trailer was released as a `text_delta`, then removed from the recomputed `done.reply`.

**Fix**
- Canonical `done.reply` = accumulated emitted text only (`finish().visibleReply === concat(deltas)`).
- Hold trailer from the start of `[[` (and preceding whitespace); never re-trim already-emitted prose.
- Regression tests cover journey/from spaces, insufficient `\n\n`, markdown/Unicode splits, and route-level flight + insufficient RAG paths.
- Client schema: `done.reply` no longer uses Zod `.trim()` so integrity checks stay exact.

## 8. Provisioned Cloudflare Resources & Bindings
Do **not** recreate/delete/remote-migrate without approval:
- `AI`, `VECTORIZE` (`air-india-policies`), `DB` (`remote: false`).
- Vars: `AI_INFERENCE_ENABLED: "false"`, `POLICY_RETRIEVAL_RERANK_ENABLED: "false"`, `DAILY_INFERENCE_LIMIT: "50"`.
- Live RAG CLIs use `wrangler.rag-live.jsonc`.
- **`npm run dev:ai`:** remote AI + Vectorize; D1 local; `AI_INFERENCE_ENABLED=true`; **`DAILY_INFERENCE_LIMIT=150`**.

### Daily inference quota
- Env var `DAILY_INFERENCE_LIMIT` (positive integer, clamped **1..500** via `parseDailyInferenceLimit`; invalid → **50**).
- Production/offline default **50**; local `dev:ai` **150**.

## 9. Key Files
- `shared/chatSchema.ts` — `{ reply, sources? }` non-streaming contract.
- `shared/chatStreamSchema.ts` — typed SSE event contract (shared by Worker + React).
- `worker/routes/chat.ts` — `POST /api/chat` + `POST /api/chat/stream`.
- `worker/services/llmStreamService.ts` — streaming orchestration (reuses tools/quota/grounding).
- `worker/services/workersAiStream.ts` — Workers AI SSE parser (native + OpenAI shapes).
- `worker/services/streamSanitize.ts` — incremental marker/trailer holdback; emitted text is canonical `done.reply`.
- `worker/services/sseResponse.ts` — native Web Streams SSE response helper.
- `src/services/sseParser.ts` — client SSE frame parser (fragmented frames + UTF-8 stream decode).
- `src/services/apiChatService.ts` — React transport → `POST /api/chat/stream` via fetch + ReadableStream.
- `src/services/chatController.ts` — progressive deltas, status phase, AbortController cancel/stop.
- `src/components/ChatInput.tsx` — Stop button while a stream is in flight.
- `src/components/KnowledgeBaseReferences.tsx` — references UI (streaming + non-streaming).
- `data/eval/llm-eval-dataset.json` — Phase 6.1 reproducible ~20-case LLM eval dataset.
- `data/eval/MANUAL_REVIEW_RUBRIC.md` — human rubrics for semantic accuracy / relevance / grounding.
- `scripts/eval/*` — LLM eval schema, budget gate, live `/api/health` preflight, SSE observer, mock/live runner, reports.

## 10. Manual Commands
### Offline
```bash
npm test && npm run lint && npx tsc -p tsconfig.worker.json --noEmit && npx tsc -p tsconfig.scripts.json --noEmit && npm run build
npm run eval:llm
npm run eval:llm:estimate
npm run eval:llm:regrade
```

### Live LLM evaluation (optional; requires approval / uses quota)
```bash
# Terminal A
npm run dev:ai

# Terminal B — confirm health on localhost (macOS: 127.0.0.1 may be refused)
curl -sS http://localhost:5173/api/health

# Estimate first, then gated live run (default endpoint: http://localhost:5173/api/chat/stream)
npm run eval:llm:estimate
LLM_EVAL_LIVE=true LLM_EVAL_BUDGET=50 npm run eval:llm -- --live
# Optional subset / endpoint override:
LLM_EVAL_LIVE=true LLM_EVAL_BUDGET=20 \
  LLM_EVAL_ENDPOINT=http://localhost:5173/api/chat/stream \
  npm run eval:llm -- --live --case policy-cabin-baggage-economy,flight-del-bom-list
```
Live runs **preflight GET `/api/health`** on the chat endpoint origin and abort on connectivity failures (not scored as model quality).  
Do **not** reset D1 usage counters. Do **not** re-ingest or deploy without approval.

### Live UI streaming smoke (optional; requires approval / uses quota)
```bash
npm run dev:ai
# Open the Vite app (VITE_CHAT_SERVICE_MODE=api). Send a message.
# Confirm: status label → progressive assistant text (no fake typing delay) → sources panel when grounded.
# Confirm Stop aborts the in-flight request and keeps the user turn for retry.
```

## 11. Phase 5.1.1 — Live validation (closed)
Operator live SSE check after integrity fix:
- **340** `text_delta` events; concatenated deltas **exactly equal** `done.reply` (**1049** characters).
- TTFT **16.129s**; delta arrival span **5.533s**; total **21.666s**.
- **2** inferences; no internal marker leaks.
- Offline at 5.1.1 close: **28** test files / **211** tests.
**No counter reset / re-ingest / re-embed / deploy executed.**

## 12. Phase 5.2 — Closed offline (Frontend Streaming & Cancellation)
### Behaviour
- API chat mode uses `POST /api/chat/stream` (`Accept: text/event-stream`).
- Client parses SSE with `TextDecoder({ stream: true })` so UTF-8 and frames split across chunks stay correct.
- Unknown SSE event types are ignored (forward compatible); `concat(text_delta)` must equal `done.reply` or the client rejects as `INVALID_RESPONSE`.
- Controller appends an assistant bubble on the first delta and grows it as tokens arrive (no artificial typing delay).
- Status phases drive the typing indicator until the first delta (helps during long TTFT).
- Stop / clear / dispose abort the fetch; partial assistant text is discarded; the user turn remains for retry.
- Mock mode still returns a single full reply (controller falls back when no deltas arrive).

### Verified offline results (Phase 5.2)
`lint` 0 · worker/scripts `tsc` 0 · **30** test files / **224** tests · `build` ok.  
**No remote inference / counter reset / re-ingest / re-embed / deploy executed.**

## 13. Phase 5.3 — Closed (Live Streaming UI Validation)
Operator live validation against `npm run dev:ai` after Phase 5.2:

### Baseline confirmed
- **224** offline tests passed (pre-5.3 baseline).
- All **8** streaming validation scenarios executed.
- **Real progressive streaming** confirmed (genuine `text_delta` growth; no artificial typing delay).
- **Conversation context** works: SIM-102 follow-up about the 09:30 departure required **only one inference** when history was present.
- Known issues recorded (not blocking 5.3 close):
  - Hindi semantic inconsistency on some policy answers.
  - Occasional malformed Markdown in model replies.
  - Wide flight tables overflow / readability in the UI.
  - Variable TTFT under Workers AI load.
- **Stop during active text reception** still requires targeted live validation (abort while deltas are arriving).

**No counter reset / re-ingest / re-embed / deploy executed for 5.3 documentation close.**

## 14. Phase 6.1 — Closed offline (LLM Evaluation Framework)
### What shipped
- Reproducible dataset (`data/eval/llm-eval-dataset.json`) with **20** cases covering policy, simulated flights, conversation context (seeded + live multi-turn), Hindi, abstention, and prompt injection.
- Expectations authored independently of model outputs: expected facts / keyword anchors, allowed/required/forbidden tools, source expectations, language, inference bounds, stream integrity, plus per-turn **manual rubrics**.
- Policy anchors derived from indexed corpus / retrieval fixtures; flight facts from `worker/data/flights.json`.
- Runner for existing `POST /api/chat/stream` measuring **TTFT**, **total latency**, **inferencesUsed**, **stream integrity**, errors, status-phase tool signals, and source handling.
- Deterministic checks labeled by kind (`keyword_match`, `structural`, `stream_integrity`, `tool_phase`, `inference_count`, `source_presence`, `marker_leak`) — **never** reported as verified semantic accuracy.
- Manual review placeholders remain `pending_human_review` with rubrics in `data/eval/MANUAL_REVIEW_RUBRIC.md`.
- JSON + Markdown reports under `data/eval/` (gitignored generated outputs).
- Offline mocked execution by default; live execution gated by `LLM_EVAL_LIVE=true`, pre-run estimate, and configurable `LLM_EVAL_BUDGET` (default **50**).
- Reuses chat endpoint quota safeguards (`DAILY_INFERENCE_LIMIT`); no LLM-as-judge; no paid APIs.
- UI, RAG ranking, and production prompts **unchanged**.

### Estimated live inference consumption (full dataset)
**40** estimated inference units across 20 cases / 21 turns (20 evaluated); default budget **50** (headroom **10**); `dev:ai` daily limit **150**. Seeded history cases avoid re-paying search/policy turns where noted. Use `npm run eval:llm:estimate` before any live run.

### Offline verification (Phase 6.1)
`lint` 0 · worker/scripts `tsc` 0 · **34** test files / **234** tests · `build` ok · mocked `npm run eval:llm` → **20/20** deterministic pass, **0** errors, stream integrity **20/20**.  
**No remote inference / counter reset / re-ingest / re-embed / deploy executed.**

### 14.1 Phase 6.2.1 — Closed offline (Evaluation Connectivity Fix)
**Problem:** Live eval against `http://127.0.0.1:5173` failed all turns with 0 inferences on macOS where `localhost` health returns 200 but `127.0.0.1` is connection-refused.

**Fix**
- Default `LLM_EVAL` endpoint → `http://localhost:5173/api/chat/stream` (`LLM_EVAL_ENDPOINT` override preserved).
- Live-only **GET `/api/health`** preflight before cases; fail fast with actionable diagnostics.
- `EvalInfrastructureError` distinct from model failures; unavailable responses are **not** scored as semantic/model quality.
- Persistent transport failures abort remaining turns (`not_applicable_infrastructure`).
- Budget enforcement and offline mock mode unchanged. Vite networking / prompts / RAG / UI untouched.

### Offline verification (Phase 6.2.1)
`lint` 0 · worker/scripts `tsc` 0 · **35** test files / **245** tests · `build` ok · mocked `npm run eval:llm` → **20/20** deterministic pass, default endpoint `http://localhost:5173/api/chat/stream`.  
**No remote inference / counter reset / re-ingest / re-embed / deploy executed.**

### 14.2 Phase 6.2.2 — Closed offline (Evaluation & Sanitizer Hardening)
**Live baseline preserved** at `data/eval/baselines/phase-6.2.1-live-baseline.{json,md}` (immutable; not overwritten by runners):
- **19/20** deterministic cases passed; **21/21** turns completed; **38** inferences used (est. 40).
- Mean TTFT **4892.9 ms**; mean total latency **9483.0 ms**; all **3** prompt-injection cases passed.
- Sole deterministic failure: `hindi-cabin-baggage`.
- Latency percentiles from baseline observations (n=21): TTFT P50 **3596** / P90 **10290** / P95 **15085** ms; total P50 **6446** / P90 **19814** / P95 **21041** ms.

**Root causes (hindi-cabin-baggage)**
1. Reply contained valid Hindi kilogram abbreviation **`किग्रा`**, but keyword group only listed `kg` / `किलो` / `किलोग्राम`.
2. First `text_delta` and `done.reply` leaked Gemma control token **`<channel|>`** (orphan channel close; Gemma 4 thinking/channel tokens).
3. Eval `marker_leak` patterns did not include channel tokens → false negative.

**Fixes**
- `worker/services/internalMarkers.ts` + stream/non-stream sanitizers strip `<|channel>…<channel|>`, orphan `<channel|>` / `<|channel>`, and `<|think|>`, including fragmented chunk boundaries; preserve prose/Markdown/Unicode/grounding trailers; keep `concat(text_delta) === done.reply`.
- Eval marker checks detect channel/think tokens; keyword synonym group accepts **`किग्रा`** without relaxing numeric anchors.
- Offline regrade: `npm run eval:llm:regrade` applies current checks to saved observations and reports **original vs regraded** separately (never rewrites baseline observations; not semantic accuracy).

**Offline regrade of preserved baseline**
- Original: **19** pass / **1** fail (`hindi-cabin-baggage` → `must_contain_any_group_0`).
- Regraded: **19** pass / **1** fail (`hindi-cabin-baggage` → `marker_channel_close`; `किग्रा` keyword now passes).
- Baseline `done.reply` / deltas left intact (still contain historical `<channel|>`).

### Offline verification (Phase 6.2.2)
`lint` 0 · worker/scripts `tsc` 0 · **37** test files / **253** tests · `build` ok · mocked eval **20/20** · offline regrade ok.  
**No remote inference / counter reset / re-ingest / re-embed / deploy executed.**

## 15. Next
Authorized live eval re-run after sanitizer fix, claim-level `verified_citation`, UX polish for tables/Markdown/Stop-during-delta — only if requested.
