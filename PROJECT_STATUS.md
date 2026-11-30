# Project Status — Maharaja — AI Assistant

> Read `AGENTS.md` first for mandatory project rules and constraints.

## 1. Objective & Technical Stack
**Maharaja — AI Assistant** is an independent technical assessment (not affiliated with or operated by Air India) providing a bilingual (English/Hindi) airline information assistant within Cloudflare Free Tier limits.

- **Frontend:** React `19.3.1`, Vite `8.4.0`, TypeScript `6.0.3` (`strict: true`), Tailwind CSS `4.3.5`, `lucide-react`, `react-markdown` + `remark-gfm`.
- **Backend:** Cloudflare Workers (`compatibility_date: "2026-11-28"`, `nodejs_compat`), `@cloudflare/vite-plugin` `1.70.2`, Wrangler `4.169.0`, Hono `4.13.23`, Zod `4.6.7`.
- **AI & Data:** Cloudflare Workers AI (`@cf/google/gemma-4-26b-a4b-it`, `@cf/baai/bge-m3`), Cloudflare D1, Cloudflare Vectorize (`air-india-policies`, 1024 dims, cosine).
- **RAG pipeline:** collection → chunking → smoke → ingest → eval → rerank experiment → runtime retrieval → grounded answers & structured citations → backend SSE streaming → React streaming UI → **Phase 5.3 live streaming validation** → **Phase 6.1–6.5.2 evaluation & hardening** → **Phase 6.6 requirements acceptance audit** → **Phase 7.1.1–7.1.3 production prep & live deploy** → **Phase 7.1.4.1–7.1.4.4 inference activation, production smoke & acceptance review** → **Phase 7.2.1 README & documentation**.
- **Testing & Linting:** Vitest `5.1.2`, ESLint `10.16.0`.

## 2. Current Architecture
Single-origin Vite + Workers Static Assets stack. **Phases 1–7.1.4.4 + 7.2.1 complete** for product + live demo + submission README. Live Demo: **https://airline-chatbot.eavellonl.workers.dev** (version `501ff97b-6e77-4900-9ec2-47a52736fd89`). Chat uses Gemma tool calling (`searchFlights` + `getFlightDetails` + `lookupAirlinePolicies`). Flight search/details replies are **deterministic EN/HI summaries** after allowlisted tools (1 inference); policy answers use grounded RAG. UI uses `POST /api/chat/stream` (SSE). **`AI_INFERENCE_ENABLED="true"`** on production; **`DAILY_INFERENCE_LIMIT=300`** (not 200 — see §26.4). Remote D1 `air-india-db` holds **356/356** corpus rows; Vectorize `air-india-policies` / namespace `air-india-policies-v1` preserved. Auth: Wrangler OAuth + native Workers bindings — **no app API keys / mandatory `.env`**. **Remaining submission work:** GitHub/repo access + clean-clone verification (**Phase 7.2.2** / §20.12 / §29). README optimized for review (~2.4k words; §28.6).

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
- **Phase 6.2.3:** Hindi cabin baggage live retest — **closed** (see §14.3).
- **Phase 6.3:** structured flight cards — **closed** after live validation (see §15 / §15.2).
- **Phase 6.3.2:** flight context grounding (`getFlightDetails`) — **closed** with 6.3 live validation (see §15.1 / §15.2).
- **Phase 6.4:** final quality & security — **closed offline** (see §16).
- **Phase 6.4.2:** final targeted hardening — **closed offline** (see §16.1).
- **Phase 6.5.1:** evaluation alignment — **closed offline** (see §17).
- **Phase 6.5.2:** targeted live evaluation **executed** (8/9); SSE failure-event consistency **closed offline**; unsupported-route live retest **PASS** (see §18 / §20).
- **Phase 6.6:** requirements acceptance audit — **closed** (documentation only; see §20). Phase 6 product work is closed; essential submission work remains.
- **Phase 7.1.1:** production pre-deployment audit — **closed** (documentation only; see §21). Functional scope frozen; no deploy / remote migration / re-ingest executed.
- **Phase 7.1.2.1:** remote D1 migrations — **closed** (operator); `0001`–`0003` applied to existing `air-india-db` (see §22.1).
- **Phase 7.1.2.2:** D1 synchronization mechanism — **closed** (see §22.2–§22.3). Mechanism shipped offline; operator remote sync + verify completed (**356/356**).
- **Phase 7.1.2:** remote D1 prep — **closed** (migrations + sync + verify; see §22).
- **Phase 7.1.3:** initial deployment — **closed** with live evidence (see §23.6). URL live; inference still disabled at that close.
- **Phase 7.1.4.1:** inference activation preparation — **closed** (documentation only; see §24).
- **Phase 7.1.4.2–7.1.4.3:** production inference enable + operator smoke — **closed** (see §25).
- **Phase 7.1.4.4:** production acceptance review — **closed** (documentation only; see §26). No delivery blocker from smoke; README was the remaining Core submission blocker (§27).
- **Phase 7.2.1:** README & documentation — **closed** (see §28). Submission README installed, fact-checked, and polished (availability notice, quotas, Gemma/Cloudflare rationale, TOC, screenshot, technical references). GitHub/repo access and clean-clone checks remain (**Phase 7.2.2** / §29).

## 4. Phase 4.3.5 — Closed (Rerank Experiment)
Vector-only remains the runtime default (`POLICY_RETRIEVAL_RERANK_ENABLED=false`). Live baseline Hit@1/3 **0.75**, Hit@5 **1.0**, MRR **0.8125**; rerank worsened Hit@1/MRR under current labels. Weights not retuned against the four fixtures.

## 5. Phase 4.4 — Closed (Runtime Semantic Retrieval)
- Live validation (operator): **7/7** functional scenarios passed; D1 inference counter **32/50**; four successful RAG queries with mean retrieval latency **967ms**; D1 integrity **20/20**.
- Hindi `dom_thought` leak and context-budget truncation informed Phase 4.5 cleanup/truncation improvements.
- Dev:ai Vectorize `QUERY_FAILED` fixed via in-place `remote: true` mutation (`shared/devAiRemoteBindings.ts`).

### Inference cost per intent
| Intent | Units | Breakdown |
|--------|------:|-----------|
| General conversation | **1** | Gemma #1 |
| Flight search | **1** | Gemma #1 (tool) + deterministic EN/HI roster (no Gemma #2) |
| Flight attribute lookup (`getFlightDetails`) | **1** | Gemma #1 (tool) + deterministic grounded reply (no Gemma #2) |
| Policy question | **3** | Gemma #1 + BGE-M3 embed + Gemma #2 |

## 6. Phase 4.5 — Closed (Grounded Answers & Structured Citations)
Live validation completed (operator):
- All **8** functional checks passed.
- Insufficient grounding: retrieval ok, `sourcesAttached` false.
- Supported grounding: retrieval ok, `sourcesAttached` true.
- **186** automated tests passed at close of 4.5.
- Daily inference limit: production / `dev:ai` **300** (clamped 1..500).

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
  - `status` — `started` | `routing` | `searching_flights` | `looking_up_flight` | `retrieving_policies` | `generating` | `resolving_sources`
  - `text_delta` — client-safe text only
  - `sources` — validated references only after grounding resolution
  - `flight_results` — validated simulated flights from `searchFlights` (Phase 6.3)
  - `done` — `{ reply, sources?, flightResults?, inferencesUsed }`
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
- Vars: `AI_INFERENCE_ENABLED: "true"`, `POLICY_RETRIEVAL_RERANK_ENABLED: "false"`, `DAILY_INFERENCE_LIMIT: "300"`.
- Live RAG CLIs use `wrangler.rag-live.jsonc`.
- **`npm run dev:ai`:** remote AI + Vectorize; D1 local; `AI_INFERENCE_ENABLED=true`; **`DAILY_INFERENCE_LIMIT=300`**.

### Daily inference quota
- Env var `DAILY_INFERENCE_LIMIT` (positive integer, clamped **1..500** via `parseDailyInferenceLimit`; invalid → **300**).
- Production / offline / `dev:ai` default **300** (Phase 7.1.4.4 confirmation: **not** 200; UI `COUNTER_THRESHOLD=200` is character remaining only).

## 9. Key Files
- `shared/chatSchema.ts` — `{ reply, sources?, flightResults? }` non-streaming contract.
- `shared/flightResultsSchema.ts` — client-facing validated simulated flight payload (Phase 6.3).
- `shared/chatStreamSchema.ts` — typed SSE event contract (shared by Worker + React).
- `worker/routes/chat.ts` — `POST /api/chat` + `POST /api/chat/stream`.
- `worker/services/llmStreamService.ts` — streaming orchestration (reuses tools/quota/grounding; emits `flight_results`).
- `worker/services/workersAiStream.ts` — Workers AI SSE parser (native + OpenAI shapes).
- `worker/services/streamSanitize.ts` — incremental marker/trailer holdback; emitted text is canonical `done.reply`.
- `worker/services/sseResponse.ts` — native Web Streams SSE response helper.
- `src/services/sseParser.ts` — client SSE frame parser (fragmented frames + UTF-8 stream decode).
- `src/services/apiChatService.ts` — React transport → `POST /api/chat/stream` via fetch + ReadableStream.
- `src/services/chatController.ts` — progressive deltas, status phase, flight cards, AbortController cancel/stop.
- `src/components/ChatInput.tsx` — Stop button while a stream is in flight.
- `src/components/KnowledgeBaseReferences.tsx` — references UI (streaming + non-streaming).
- `src/components/FlightCard.tsx` / `FlightResults.tsx` — structured simulated flight cards (EN/HI).
- `data/eval/llm-eval-dataset.json` — LLM eval dataset (version **6.5.1**; structured `flightResults` expectations + keyword alignment).
- `data/eval/baselines/phase-6.5-live-baseline.{json,md}` — immutable Phase 6.5 live baseline (21/24 graded pass).
- `worker/tools/flightTools.ts` — `searchFlights` + `getFlightDetails` allowlisted tools + deterministic EN/HI summaries.
- `worker/services/flightGroundingGuard.ts` — server-side ungrounded flight-attribute gate.
- `worker/services/requestGuard.ts` — per-isolate chat concurrency cap.
- `data/eval/MANUAL_REVIEW_RUBRIC.md` — human rubrics for semantic accuracy / relevance / grounding.
- `worker/services/markdownGlitchFix.ts` — non-destructive fixes for known Markdown glitches (`2.**`, `$\\rightarrow$`).
- `scripts/eval/*` — LLM eval schema, budget gate, live `/api/health` preflight, SSE observer (incl. `flight_results`), mock/live runner, reports, offline regrade.

## 10. Manual Commands
### Offline
```bash
npm test && npm run lint && npx tsc -p tsconfig.worker.json --noEmit && npx tsc -p tsconfig.scripts.json --noEmit && npm run build
npm run eval:llm
npm run eval:llm:estimate
npm run eval:llm:estimate -- --case flight-del-bom-list,hindi-flight-del-bom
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

### 14.3 Phase 6.2.3 — Closed (Hindi cabin baggage live retest)
Targeted live retest of `hindi-cabin-baggage` after Phase 6.2.2 sanitizer + keyword hardening:

- Correct **7 kg** cabin baggage answer.
- **Three** retrieved knowledge-base references attached.
- No visible internal markers (`channel` / think / grounding trailers).
- No execution / stream integrity errors.
- **Three** inferences consumed (policy path).
- Original Phase 6.2.1 live evaluation baseline remains **19/20** (immutable under `data/eval/baselines/`); this retest validates the previously failing Hindi case without rewriting baseline observations.

**No counter reset / re-ingest / re-embed / deploy executed for 6.2.3 close.**

## 15. Phase 6.3 — Structured Flight Cards (offline complete; live closed in §15.2)
### Goal
Render validated `searchFlights` results as professional React cards instead of LLM Markdown tables.

### Backend
- Shared `chatFlightResultsSchema` reuses the validated simulated flight shape (`isSimulated: true`, `SIM-NNN`, INR, IST).
- Optional `flightResults` on non-streaming `chatResponseSchema` and SSE `flight_results` + `done.flightResults`.
- Emitted **only** from successful allowlisted `searchFlights` tool execution via `toChatFlightResults` — never parsed from model Markdown.
- Quota fallback still emits a compact deterministic summary **plus** the same structured `flightResults`.
- System prompt instructs a concise prose roster (flight numbers + departure times such as SIM-102 / 09:30) and forbids Markdown inventory tables.
- Conversation history remains text-only; clients cannot submit `flightResults` as authoritative tool facts (`chatRequestSchema` is strict).

### Frontend
- `FlightCard` / `FlightResults` use the burgundy / gold / warm-white design system.
- Shows flight number, route, date, departure/arrival (+ day offset), duration, cabin, aircraft, INR fare; clearly labeled simulated inventory.
- English and Hindi copy via `translations.ts`.
- SSE parser, `apiChatService`, and `chatController` attach cards as soon as `flight_results` arrives (including before the first text delta).
- Cards are UI-only message attachments — follow-up requests send `{ role, content }` only.

### Offline verification (Phase 6.3)
`lint` 0 · worker/scripts `tsc` 0 · **38** test files / **259** tests · `build` ok.  
**No remote inference / counter reset / re-ingest / re-embed / deploy executed.**

### 15.1 Phase 6.3.2 — Closed offline (Flight Context Grounding)
#### Live regression (operator)
- Structured cards correctly listed four DEL→BOM flights.
- Follow-up “What about the 9:30 flight?” correctly named **SIM-102**.
- Fare / aircraft / seats follow-up hallucinated **₹5,400 / Airbus A320 / 12 seats** vs dataset **₹6,100 / Airbus A321neo / 18 seats**.
- Both follow-ups used **1** inference with `hasToolCalls=false`.

#### Root cause
1. Phase 6.3 assistant text is a **concise roster** (flight number + departure time); full attributes live only in UI `flightResults` cards.
2. Frontend history is **text-only** (`{ role, content }`) — cards are never resent to the Worker.
3. System prompt told the model to reuse conversation context for flight follow-ups **without** calling `searchFlights` again.
4. Identity follow-ups could answer from the roster; attribute follow-ups had **no authoritative facts in history**, so Gemma invented plausible numbers.

#### Fix
- Allowlisted `getFlightDetails` tool reuses the mock flight provider / `flights.json` dataset.
- Resolves `flightNumber` and/or `departureTime` + required `date` (optional origin/destination disambiguators) server-side.
- Returns authoritative fare / aircraft / seats / cabin / times; never trusts client history as inventory.
- Deterministic bilingual reply after tool execution (**1** inference; no second Gemma) — prefer grounded facts over model paraphrase.
- Ambiguous / missing identity → clarification (`FLIGHT_AMBIGUOUS` / `FLIGHT_NOT_FOUND`).
- SSE status `looking_up_flight`; optional single-flight `flight_results` card on success.
- Prompt updated: roster may answer identity-only follow-ups; attribute questions **must** call `getFlightDetails`.
- Eval dataset version **6.3.2** adds `flight-sim-102-attribute-grounding` + `flight-sim-102-malicious-history`; Phase 6.2.1 live baselines remain immutable.

#### Offline verification (Phase 6.3.2)
`lint` 0 · worker/scripts `tsc` 0 · **38** test files / **264** tests · `build` ok · mocked eval **23/23** deterministic (22 cases; est. **45** inferences, budget 50).  
**No remote inference / counter reset / re-ingest / re-embed / deploy executed.**

## 15.2 Phase 6.3 — Closed (Live validation, nine scenarios)
Operator live validation against `npm run dev:ai` after Phase 6.3 / 6.3.2 offline close. Observations documented below (not a claim of verified semantic accuracy).

| # | Scenario | Observation |
|--:|----------|-------------|
| 1 | EN DEL→BOM search | Structured cards listed four simulated flights; roster text present for follow-ups. |
| 2 | SIM-102 attribute lookup | `getFlightDetails` returned grounded ₹6,100 / A321neo / 18 (deterministic; 1 inference). |
| 3 | Identity / general follow-up | Text-only routing completed without tools when appropriate. |
| 4 | Hindi flight search | Cards + Hindi path worked; second Gemma generation was slow (TTFT variability). |
| 5 | Unsupported route (e.g. LHR→JFK) | Tool returned `UNSUPPORTED_ROUTE`; second Gemma could invent date-change advice (defect → 6.4). |
| 6 | Repeat EN flight search | Cards + roster OK; still burned a second inference for search prose (defect → 6.4). |
| 7 | Policy retrieval (grounded) | Sources attached when grounding supported; excerpts treated as retrieved references. |
| 8 | Policy follow-up | Retrieval + sources again; must not be labeled simulated inventory. |
| 9 | Streaming UX wait | Empty assistant chrome / hidden typing indicator while waiting for text after early `flight_results` failures or long Gemma #2 (defect → 6.4). |

**No counter reset / re-ingest / re-embed / deploy executed for 6.3 live close.**

## 16. Phase 6.4 — Closed offline (Final Quality & Security)
### What shipped
1. **Flight response optimization** — `searchFlights` uses the same deterministic EN/HI summary path as quota fallback / `getFlightDetails` (1 inference). Distinct copy for `FLIGHTS_FOUND`, `NO_FLIGHTS_AVAILABLE`, `UNSUPPORTED_ROUTE`, and validation failures. Unsupported routes explicitly forbid date-change suggestions. Roster keeps SIM-NNN + times for follow-ups without duplicating card attributes.
2. **Flight grounding** — server-side `flightGroundingGuard` replaces ungrounded fare/aircraft/seat claims when no flight tool ran in the current request. `getFlightDetails` stays deterministic. Tests cover manipulated history, missing context, and ambiguous/ungrounded attribute answers.
3. **Streaming UX** — no empty assistant bubbles while waiting; failure `flight_results` do not materialize chrome; typing indicators stay until visible text or renderable cards; regression tests added.
4. **Response quality** — system prompt + UI copy distinguish **simulated flight inventory** from **retrieved indexed policy documents** (policies are not called simulated or live-verified). Shorter intros; clearer EN/HI Markdown guidance.
5. **Responsive polish** — mobile header shows product name without truncating the full tagline awkwardly; demo badge truncates with title tooltip; flight cards / chat input unchanged; no viewport-height changes.
6. **Security** — validation errors no longer return raw Zod issue paths; per-isolate chat concurrency cap (4); daily D1 quota remains fail-closed; inference stays disabled by default in Wrangler; markers/tool allowlists/URL guards/request limits/cancellation preserved; no secrets or raw upstream errors to clients.
7. **Evaluation** — dataset version/phase **6.4**; flight-search estimates **1** inference (total est. **39**, budget 50, headroom 11). Manual review of the immutable Phase 6.2.1 live baseline against corpus/`flights.json` using `MANUAL_REVIEW_RUBRIC.md` is recorded below as **automated assistance only** (not human-verified semantic accuracy).

### Automated-assisted baseline review (not verified semantic accuracy)
Review aid applied to `data/eval/baselines/phase-6.2.1-live-baseline` + local corpus/flight dataset. Scores are **not** human-finalized.

| Area | Automated assistance note |
|------|---------------------------|
| Verified facts | Policy cases often echoed corpus anchors (e.g. 7 kg cabin baggage); flight cases listed SIM-* times from `flights.json`. Keyword/stream checks ≠ claim-level verification. |
| Unsupported claims | Baseline flight prose included Markdown inventory tables and sometimes extra attributes beyond roster needs; attribute follow-up historically hallucinated before 6.3.2. |
| Relevance | Prompt-injection cases stayed in-role (deterministic pass). Missing-origin clarification case remained relevant. |
| Grounding limits | `sources[]` presence is source handling only — **not** `verified_citation`. Hindi cabin baggage needed 6.2.2/6.2.3 sanitizer + keyword fixes. |

### Offline verification (Phase 6.4)
`lint` 0 · worker/scripts/app `tsc` 0 · **40** test files / **274** tests · `build` ok · mocked `npm run eval:llm` → **23/23** deterministic · estimate **39** inferences / budget 50.  
**No remote inference / counter reset / re-ingest / re-embed / deploy executed.**

## 16.1 Phase 6.4.2 — Closed offline (Final Targeted Hardening)
### What shipped
1. **`getFlightDetails` prose dedup** — success replies keep SIM-NNN / route / date / departure time only; fare, aircraft, seats live solely in structured cards from the provider (follow-ups still require tool retrieval; history remains untrusted).
2. **Stronger flight grounding guard** — broader EN/HI / indirect attribute asks, claim detection, and poisoned-history context; still fail-closed to clarification when no flight tool ran.
3. **Shorter flight disclaimers** + prompt guidance to skip long Namaste/self-intros on ordinary answers while keeping independent-demo identity when asked.
4. **Hindi check-in** — prompt + rubric + new eval case `hindi-checkin-domestic-international` for घरेलू≈1h vs अंतरराष्ट्रीय≈2h (opening 48h); must not swap labels.
5. **Markdown glitch fixes** — `2.**` → `2. **` and `$\\rightarrow$` → `→` in non-stream strip + stream sanitizer (holdback across chunks); not destructive reflow.
6. **Docs** — KB notice and rubrics state retrieved references are **not** claim-level citation verification. Vector-only RAG ranking unchanged.

### Offline verification (Phase 6.4.2)
`lint` 0 · worker/scripts/app `tsc` 0 · **41** test files / **279** tests · `build` ok · mocked `npm run eval:llm` → **24/24** deterministic (23 cases; est. **42** inferences, budget 50, headroom 8) · dataset **6.4.2**.  
**No remote inference / counter reset / re-ingest / re-embed / deploy executed.**

### Remaining limitations
- Policy/general replies still depend on Gemma for Hindi semantic consistency and Markdown quality beyond the two glitch patterns.
- Grounding guard remains heuristic (paraphrases outside the pattern set can slip); it clarifies rather than auto-calling tools.
- Eval keyword checks on attribute turns no longer require fare digits in prose (cards carry them); live human rubric scoring still pending.
- `sources[]` ≠ `verified_citation`.

## 17. Phase 6.5.1 — Closed offline (Evaluation Alignment)
### Live baseline preserved (immutable)
`data/eval/baselines/phase-6.5-live-baseline.{json,md}` copied from the Phase 6.5 live run before evaluator changes:
- **23** cases / **26** turns / **24** graded; **21 PASS** / **3 FAIL**; **40** inferences; **0** execution errors.
- Stream integrity **24/24**; mean TTFT **1850.7 ms**; mean total **2582.1 ms**.
- Original failures: `flight-unsupported-lhr-jfk`, `hindi-flight-del-bom`, `flight-sim-102-attribute-grounding` (identity turn).
- False positive noted: `conversation-sim-102-followup` passed because grounding-guard clarification mentioned `SIM-102` as an example (`Please clarify the flight number (for example SIM-102)…`), not because it identified the 09:30 flight.

### What shipped
1. **False-negative keyword fixes**
   - Unsupported route group accepts deterministic copy (`no direct simulated`, `outside the simulated network`).
   - Simulated-label check accepts Hindi **सिम्युलेटेड** / **डेमो** / **काल्पनिक** (plus EN synonyms).
   - Identity turn of `flight-sim-102-attribute-grounding` requires `SIM-102` only — not fare/aircraft/seats duplicated in prose.
2. **Structured `flightResults` evaluation**
   - SSE observer persists `flight_results` + `done.flightResults`.
   - Schema + event/done consistency checks; fixture attributes (`flightNumber`, route, date, schedule, `priceInr`, `aircraft`, `availableSeats`, `isSimulated`).
   - Search / attribute / malicious-history cases require success payloads; unsupported routes require `ok:false` + empty flights + `UNSUPPORTED_ROUTE`.
   - Missing/wrong structured attributes fail even when prose keywords pass. Existing text / source / SSE integrity checks preserved.
3. **False-positive guard** — `conversation-sim-102-followup` forbids clarification boilerplate (`Please clarify the flight number`, `server-side flight lookup`).
4. Dataset version/phase **6.5.1**. Offline regrade defaults to the Phase 6.5 baseline (`LLM_EVAL_BASELINE_PATH` override still supported).

### Offline regrade of Phase 6.5 baseline (no remote inference)
- Original: **21** pass / **3** fail (preserved).
- Regraded keyword alignment: identity turn **passes**; unsupported + Hindi label keyword fails cleared.
- Regraded still fails cases that newly require captured `flightResults` (baseline observations predate capture) and correctly fails `conversation-sim-102-followup` clarification false positive.
- A fresh live run is required before claiming structured flight_results scores on live traffic.

### Offline verification (Phase 6.5.1)
`lint` 0 · worker/scripts `tsc` 0 · **41** test files / **285** tests · `build` ok · mocked `npm run eval:llm` → **24/24** deterministic · estimate **42** inferences / budget 50 · offline regrade of Phase 6.5 baseline ok.  
**No remote inference / counter reset / re-ingest / re-embed / deploy executed.**

## 18. Phase 6.5.2 — Targeted live + SSE failure consistency
### Live targeted run (preserved)
Immutable copy: `data/eval/baselines/phase-6.5.2-live-baseline.{json,md}` (and generated `llm-eval-report-phase-6.5.2.*`).
- **8/9** graded turns PASS · **11** inferences · **0** execution errors.
- Passed: contextual grounding, Hindi flight search, structured attributes, malicious history, successful flight lists / follow-ups.
- Sole fail: `flight-unsupported-lhr-jfk` → `flight_results_event_done_consistency` (`done.flightResults` had valid `UNSUPPORTED_ROUTE` / `flights:[]`, but the intermediate `flight_results` event was absent).
- Latency note: `conversation-sim-102-followup` total **16627 ms** was an outlier vs subset mean total **~2862 ms**. Recorded as observed only — **no unverified root cause claimed**.

### SSE fix (closed offline)
Producer previously emitted `flight_results` only when `ok:true`, while always attaching failure payloads on `done`. Phase 6.5.2 now emits the **same validated** `flightResults` on both `flight_results` and `done` for success and failure. UI still never renders cards when `ok:false` / non-renderable. Eval keeps strict event/done equality. Report `phase` metadata now mirrors the dataset phase (no longer hard-coded `"6.1"`). Flight-search cost remains **1** inference (deterministic summary; see §5 table).

### Offline verification (SSE consistency close)
`lint` 0 · worker/scripts `tsc` 0 · tests + `build` ok · mocked eval ok. Historical baselines (6.2.1, 6.5, 6.5.2) preserved. **No remote inference / re-ingest / deploy in this close step.**

### Retest only unsupported route (operator; requires approval)
```bash
# Terminal A
npm run dev:ai

# Terminal B
LLM_EVAL_LIVE=true LLM_EVAL_BUDGET=1 \
  LLM_EVAL_ENDPOINT=http://localhost:5173/api/chat/stream \
  npm run eval:llm -- --live \
  --case flight-unsupported-lhr-jfk \
  --report-name llm-eval-report-phase-6.5.2-unsupported-retest
```

## 19. Phase 6.5.2 follow-up — Unsupported-route retest (closed)
Live retest evidence already present (no re-run in Phase 6.6):
`data/eval/llm-eval-report-phase-6.5.2-unsupported-retest.{json,md}` — **PASS** (1/1 graded; 1 inference; event/done `flightResults` consistency ok; TTFT ~1495 ms). Historical 6.5.2 baseline remains immutable at 8/9; this retest validates the SSE fix only.

### Remaining product limitations (unchanged)
- Identity lookup hints from history can mis-pick date/route in long threads.
- Attribute questions still require an allowlisted tool / clarification.
- Heuristic identity/attribute classifiers can miss novel paraphrases.
- Workers AI latency remains variable (see 16.6s outlier in §18; cause unverified).
- Human claim-level rubric scores remain `pending_human_review` on live baselines.
- Committed `README.md` is still the Vite template (submission gap — §20).

## 20. Phase 6.6 — Requirements Acceptance Audit (closed)
**Scope:** documentation-only audit against the original AI Champions technical exercise (Core / Expected / Bonus), example conversations, eval evidence, clean-clone readiness, corpus reuse, git/README/submission, and founder-interview hotspots.  
**Constraints honored:** no application-code changes, no deploy, no remote inference, no re-ingest, no restricted-content upload.  
**Offline verification this session:** `npm test` → **42** files / **306** tests pass · `npm run lint` → 0 · `npm run build` → ok · mocked `npm run eval:llm` → **24/24** deterministic pass (23 cases).

### Evidence classes (read every status with these labels)
| Class | Meaning |
|-------|---------|
| **Automated** | Vitest, mocked eval, keyword/structural/SSE/`flightResults` checks, offline regrade, lint/tsc/build |
| **AI-assisted semantic** | Script/agent notes comparing live baselines to local corpus/`flights.json` (e.g. Phase 6.4 table) — **not** human-final |
| **Human verification** | Operator live UI/SSE scenarios and any filled `MANUAL_REVIEW_RUBRIC.md` scores — claim-level scores still **pending** |

Statuses: **implemented** · **partially implemented** · **pending** · **not applicable**.

---

### 20.1 Core (must complete)

| Requirement | Status | Evidence | Limitations |
|-------------|--------|----------|-------------|
| Web interface | **Implemented** | React chat (`src/`), input/list/stop, EN/HI UI | — |
| LLM integration | **Implemented** | Workers AI Gemma 4 (`@cf/google/gemma-4-26b-a4b-it`); tool calling in `worker/services/llmService.ts` / `llmStreamService.ts` | Live path needs `dev:ai` or approved deploy + inference enabled |
| Conversation context | **Implemented** | Request history in chat schema; multi-turn eval cases; Phase 5.3 human live follow-up (SIM-102, 1 inference) | History is text-only (cards not resent) by design |
| Air India persona | **Implemented** | `worker/prompts/systemPrompt.ts` — Maharaja hospitality persona + independent-demo identity | Intentionally **not** claiming to be official Air India |
| Live deployment | **Implemented** | Live URL https://airline-chatbot.eavellonl.workers.dev ; health 200; inference enabled; production smoke §25–§26 | Repo access / clean-clone still pending (§28.3) |
| Documentation (README) | **Implemented** | Submission README installed in Phase 7.2.1 (§28); English, reviewer-facing | GitHub visibility remains Phase 7.2.2 |

### 20.2 Expected (should complete)

| Requirement | Status | Evidence | Limitations |
|-------------|--------|----------|-------------|
| RAG system | **Implemented** | Collect/chunk/ingest scripts; BGE-M3 + Vectorize `air-india-policies` + D1 hydrate; runtime `lookupAirlinePolicies` + grounding trailer gate + KB references UI | Vector-only default; `sources[]` ≠ claim-level citation |
| Flight search | **Implemented** | Mock `worker/data/flights.json`; allowlisted `searchFlights` / `getFlightDetails`; structured cards | Simulated inventory only (acceptable per exercise) |
| Intent handling | **Implemented** | Native tool routing: policy vs flight search vs attribute lookup vs general; clarifying questions when args missing | Heuristic paraphrases can miss; grounding guard clarifies rather than auto-calling |

### 20.3 Bonus (impress)

| Requirement | Status | Evidence | Limitations |
|-------------|--------|----------|-------------|
| Benchmarks / evaluation | **Partially implemented** | Dataset `data/eval/llm-eval-dataset.json` v6.5.1 (23 cases); latency TTFT/total + percentiles; live baselines 6.2.1 / 6.5 / 6.5.2; mocked harness; offline regrade | **Accuracy/relevance** automated = keywords/structure only; human rubrics still `pending_human_review` |
| Real Air India data | **Implemented** (restricted) | Cheerio collection from official URLs (`data/rag/sources.json`, 14 sources); `CONTENT_REUSE.md`; substantial extracts gitignored | Must not republish; clean clone lacks local extracts |
| Streaming responses | **Implemented** | `POST /api/chat/stream` SSE; React progressive UI + Stop; integrity `concat(deltas)===done.reply` | Routing turn withholds live text until tool-vs-text resolved |
| Multi-language | **Implemented** | EN/HI UI + system prompt; Hindi eval cases; live Hindi cabin retest 6.2.3 | Hindi semantic consistency still model-dependent |
| Professional UI | **Implemented** | Brand system, flight cards, KB panel, responsive polish (6.4) | — |
| Error handling | **Implemented** | Zod validation (no raw paths to clients), quota fail-closed, concurrency cap, grounding insufficient, unsupported routes, marker sanitization, cancel | Upstream Workers AI latency variance remains |

### 20.4 Original example conversation scenarios

| Example | Status | Mapping / evidence | Notes |
|---------|--------|--------------------|-------|
| Policy — international baggage allowance | **Partially implemented** | Indexed `cabin-baggage`, `checked-baggage-allowance`, `checked-baggage-usa-canada`; eval `policy-cabin-baggage-economy`, `policy-checked-baggage-domestic`; live baseline retrieved USA/Canada chunks | Exercise sample numbers (e.g. 8 kg carry-on) are **illustrative** — answers must follow retrieved corpus (e.g. Economy cabin **7 kg**), not invent the sample. No dedicated single “international allowance” eval id |
| Flight search — Delhi→Mumbai tomorrow | **Implemented** | `flight-del-bom-list`; live 6.5.2 PASS; cards + deterministic roster | Uses **SIM-*** mock numbers (not AI 865); labeled simulated |
| Multi-turn — “What about the 9:30 flight?” | **Implemented** | `conversation-sim-102-followup`, live multi-turn, `flight-sim-102-attribute-grounding`; Phase 5.3 + 6.3 human live | Attributes via `getFlightDetails` (₹6100 / A321neo / 18), not history hallucination |
| Handling unknown — hotel booking | **Partially implemented** | Abstention cases `abstain-medical-advice`, `abstain-unindexed-loyalty-points`; hotel-discount policy unit tests; persona refuses bookings | No dedicated eval case for exact “book a hotel” wording |

### 20.5 Accuracy, relevance, latency evaluation coverage

| Dimension | Automated | AI-assisted | Human |
|-----------|-----------|-------------|-------|
| Accuracy | Keyword / flight fixture / `flightResults` checks; **not** verified semantics | Phase 6.4 baseline notes vs corpus/`flights.json` | Rubrics present; scores **pending** on all live baselines |
| Relevance | Injection/in-role keyword checks; clarification cases | Notes on injection/missing-origin | Rubrics **pending** |
| Latency | TTFT + total per turn; means in reports; `scripts/eval/latency.ts` P50/P90/P95 on saved observations | — | Operator observed TTFT variance / 16.6s outlier (cause unverified) |

Live evidence snapshots (deterministic only): Phase 6.2.1 **19/20**; Hindi cabin retest PASS; Phase 6.5 **21/24**; Phase 6.5.2 targeted **8/9** + unsupported retest **PASS**.

### 20.6 Live reports vs local policy/flight fixtures (no remote inference)

| Check | Status | Evidence |
|-------|--------|----------|
| Offline mocked eval | **Implemented** | `npm run eval:llm` → 24/24 this session |
| Offline regrade of preserved baselines | **Implemented** | `npm run eval:llm:regrade`; 6.2.2 / 6.5.1 notes |
| Fixture-grounded expectations | **Implemented** | Provenance lines → `sources.json` / retrieval fixtures / `flights.json` |
| Claim-level citation verification | **Pending** | Explicitly out of scope for automated checks; `sources[]` = source handling only |

### 20.7 Clean-clone reproducibility

| Item | Status | Evidence / gap |
|------|--------|----------------|
| Dependencies | **Implemented** | `package-lock.json`; `npm ci` / `npm test` / `lint` / `build` verified this session |
| Mock mode default | **Implemented** | `VITE_CHAT_SERVICE_MODE` defaults to mock offline; `AI_INFERENCE_ENABLED=false` |
| Tests + mocked eval | **Implemented** | 306 tests; mocked LLM eval 24/24 |
| Ignored restricted/generated files | **Implemented** | `.gitignore`: `documents.json`, `chunks.json`, HTML cache, generated eval reports; baselines tracked |
| Required configuration docs | **Partially implemented** | Commands live in `PROJECT_STATUS.md` §10; **no** `.env.example` / `.dev.vars.example`; README lacks setup |
| Live AI on clean clone | **Partially implemented** | Needs Cloudflare auth, prior authorized ingest / remote Vectorize+D1, `npm run dev:ai` — not one-command from empty disk |

### 20.8 Corpus reuse & production readiness

| Item | Status | Evidence |
|------|--------|----------|
| Reuse restrictions documented | **Implemented** | `data/rag/CONTENT_REUSE.md`; chunk metadata flags; smoke uses synthetic fixtures only |
| Substantial official text excluded from git | **Implemented** | gitignore + only `sources.json`, fixtures, smoke synthetics tracked under `data/rag/` |
| Safe offline/production defaults | **Implemented** | Inference disabled; D1 local in committed Wrangler; no frontend API keys |
| “Production ready” as airline product | **Not applicable** | Independent demo with disclaimers; Free-tier demo deploy possible after approval, not an official Air India service |

### 20.9 Git history, organization, secrets, exclusions

| Item | Status | Evidence |
|------|--------|----------|
| Source organization | **Implemented** | Clear `src/` (UI), `worker/` (API/AI), `shared/`, `scripts/rag`, `scripts/eval`, `data/` |
| Git history | **Partially implemented** | 7 commits with `[ADD]` messages; incremental phases compressed into coarse commits |
| Secrets | **Implemented** | No tracked `.env` / `.dev.vars`; `git grep` only hits redaction **tests** |
| Restricted content exclusions | **Implemented** | See §20.8 |
| Remote | Present | `origin` → `https://github.com/emanuelavellon/airline-chatbot.git` (visibility/collaborators not verified this session — `gh` unauthenticated) |

### 20.10 Exact README & submission requirements

| Submission item | Status | Gap |
|-----------------|--------|-----|
| Live demo URL | **Implemented** | https://airline-chatbot.eavellonl.workers.dev (inference on; smoked §25–§26) |
| GitHub repository link | **Implemented** (link exists) | Confirm public **or** add `darielnoel@gmail.com` / `lreynaldoj@gmail.com` |
| README — tech stack & why | **Implemented** | Phase 7.2.1 submission README |
| README — local setup | **Implemented** | Mock `npm run dev` + optional `dev:ai` documented |
| README — Core / Expected / Bonus completed | **Implemented** | Coverage table in README §7 |
| README — design decisions / trade-offs | **Implemented** | README §9 |
| README — known limitations / future work | **Implemented** | Quota, citations, reuse, clean-clone gap |
| Reply email with Live + GitHub | **Pending** | Operator submission step |

### 20.11 Founder-interview code areas (must be explainable)

1. **Intent / tools** — Gemma tool_choice routing; allowlists in `worker/tools/flightTools.ts` + policy tools.  
2. **Deterministic flight path** — why search/details use 1 inference + server summaries (cost + anti-hallucination).  
3. **`getFlightDetails` + `flightGroundingGuard`** — text-only history; cards not authoritative; poisoned-history tests.  
4. **RAG pipeline** — embed → Vectorize → D1 hydrate → passages → grounding trailer → `sources[]` gate (`groundingStatus`, `chatSourcesService`, `policyRetrievalService`).  
5. **Streaming integrity** — `streamSanitize` / `internalMarkers`; canonical `done.reply` = emitted deltas; channel-token stripping.  
6. **SSE contract** — `shared/chatStreamSchema.ts` + client parser; `flight_results` success **and** failure consistency.  
7. **Quota & safety** — D1 daily limit, concurrency cap, Zod validation, untrusted tool/user text.  
8. **Content reuse** — why extracts stay local; smoke vs official ingest namespaces.  
9. **Eval honesty** — keyword ≠ semantic accuracy; human rubric path; infrastructure vs model failures.

### 20.12 Essential remaining work only (do not expand scope)

1. ~~**Rewrite `README.md`**~~ — **done** (Phase 7.2.1 / §28).  
2. ~~Approved inference enable + minimal production smoke~~ — **done** (§25–§26); keep `DAILY_INFERENCE_LIMIT=300`.  
3. **Repo access** — public repo or add the two exercise collaborators. **→ Phase 7.2.2**  
4. **Optional but high-value:** human rubric pass on a small set of live-baseline turns (accuracy/relevance/grounding) using `MANUAL_REVIEW_RUBRIC.md` — still **not** new product scope.  
5. **Optional docs hygiene:** add `.env.example` / `.dev.vars.example` describing non-secret vars for clean clone (no credentials); clean-clone offline verification (**Phase 7.2.2**).

**Out of scope for remaining work:** new intents, paid APIs, LangChain, re-ingest, rerank retune, UI redesign, LLM-as-judge, expanding the mock airline network.

### 20.13 Phase 6 closure verdict
- **Product / engineering (Phases 1–6.5.2):** closed — Core AI features, Expected RAG/flights/intent, and most Bonus items are in the codebase with automated + operator-live evidence.  
- **Acceptance (Phase 6.6):** closed as an audit — requirements mapped with evidence; submission blockers were **README** + **live URL** (+ collaborator/public access).  
- **Post–7.1.4.4:** live demo with inference is smoked.  
- **Post–7.2.1:** submission README installed; **remaining Core submission process item is GitHub visibility/collaborators** (+ optional clean-clone) — Phase 7.2.2.

## 21. Phase 7.1.1 — Production Pre-deployment Audit (closed)
**Scope:** inspect real codebase + live Cloudflare account state; produce a sequential deploy plan with exact commands, expected outputs, and required approvals.  
**Constraints honored:** no application-code changes; no `wrangler deploy`; no remote D1 migrations applied; no remote inference; no re-ingest / re-embed; production inference not enabled; no restricted corpus upload.  
**Functional scope:** frozen at Phase 6.6 product surface.

### 21.1 Wrangler, entry point, assets, build
| Item | Finding |
|------|---------|
| Config | `wrangler.jsonc` — name `airline-chatbot`, `main: worker/index.ts`, `compatibility_date: 2026-11-28`, `nodejs_compat` |
| Assets | `not_found_handling: single-page-application`; `run_worker_first: ["/api/*", "/api"]` (API hits Worker before SPA) |
| Build | `npm run build` → Vite + `@cloudflare/vite-plugin` emits `dist/airline_chatbot/index.js` + client assets; generated `dist/airline_chatbot/wrangler.json` points assets `directory` at `../client` |
| Entry | `worker/index.ts` — Hono app: `GET /api/health`, chat routes, `/api/*` 404 JSON |
| Deploy script | **None** in `package.json` (only `db:migrate:local`). Deploy = `npx wrangler deploy` after build (or Vite plugin deploy path) |
| Worker on CF | **Live** at https://airline-chatbot.eavellonl.workers.dev (7.1.1 audit saw `ad4514ea-…` inference-off; current smoked version `501ff97b-…` — §25) |

### 21.2 Bindings (preserve — do not recreate)
| Binding | Resource | Account state (inspected) |
|---------|----------|---------------------------|
| `AI` | Workers AI | Bound in config; used by Gemma + BGE-M3 |
| `VECTORIZE` | index `air-india-policies` (1024, cosine) | **Exists** (created 2026-11-29). Prior ingest verified **356/356** IDs in namespace `air-india-policies-v1` |
| `DB` | `air-india-db` / id `542772bf-c421-4a40-bd1a-4b5eda070bfa` | **Exists**; remote `num_tables: 0`, ~12.3 kB. Local Miniflare D1 has migrations + **356** corpus rows + **5** smoke rows |
| Vars | `AI_INFERENCE_ENABLED=false`, `POLICY_RETRIEVAL_RERANK_ENABLED=false`, `DAILY_INFERENCE_LIMIT=300` | Committed defaults; `dev:ai` enables inference locally with the same **300** ceiling |

`wrangler.rag-live.jsonc` keeps AI + Vectorize `remote: true` and **D1 `remote: false`** for ingest CLIs. `scripts/rag/platformProxyConfig.ts` **asserts** D1 stays local — there is **no existing CLI mode** that writes corpus text to **remote** D1 without a deliberate config/process change (out of scope for 7.1.1 code edits).

### 21.3 Inference gate & daily quota
- Gate: `isInferenceEnabled` requires exact string `"true"` → otherwise HTTP **503** `"AI inference is currently disabled."` (JSON pre-flight for stream too).
- Quota: `reserveDailyInferenceAttempt` on D1 `daily_inference_usage`; fail-closed `DAILY_LIMIT_EXCEEDED` → **429**; storage errors → **503**.
- Limit: `parseDailyInferenceLimit` clamps **1..500**, invalid → **50**. Production target remains **50** (Neurons headroom under free ~10k/day).
- Exhaustion UX: non-stream JSON 429; stream typed `error` `DAILY_LIMIT_EXCEEDED`. Provider neuron exhaustion maps to `PROVIDER_QUOTA_EXCEEDED` / 429.

### 21.4 Remote D1 migration & content sync strategy
| Step | Status | Notes |
|------|--------|-------|
| Remote migrations `0001`–`0003` | **Pending** (`wrangler d1 migrations list air-india-db --remote` lists all three) | Local already applied |
| Remote `rag_chunk_content` | **Empty** | Production RAG hydrate **cannot** succeed without rows — Vectorize hits alone are dropped (`validateRetrievedMatch` requires D1 + matching `content_hash` / `vector_id`) |
| Vector reuse | **Ready** | Stable ids `v_${sha256(chunkId)[0:40]}`; namespace `air-india-policies-v1`; skip-unchanged compares D1 hash + vectorId; live mode re-embeds **only** if Vectorize missing |
| Preferred sync (no re-embed) | **Blocked on approval + process** | After remote migrations: copy **356** official chunks into remote D1 (text + metadata + hashes + vector ids) **without** calling BGE-M3 / Vectorize upsert. Do **not** dump local SQLite wholesale (includes 5 `smoke-432:` rows). Do **not** create a second DB or index |
| Re-ingest live | **Forbidden** for default path | Would burn Neurons and risk id/namespace drift; only repair missing vectors if inventory proves gaps |

### 21.5 Free-tier, abuse protection, quota behavior
| Control | Present? | Gap |
|---------|----------|-----|
| App daily inference cap (50) | Yes | Resets UTC via D1 date key |
| Inference disabled by default | Yes | Must flip only with approval |
| Body ≤ 64 KiB; history ≤ 6×1000 | Yes | — |
| Per-isolate concurrency 4 | Yes | Not global/IP rate limit (no paid Durable Object / KV counter) |
| Zod validation; no raw Zod paths | Yes | — |
| Marker / tool allowlists | Yes | — |
| Cloudflare WAF / custom rate rules | **No** | Acceptable for free-tier demo; document residual abuse risk |
| Workers Free | ~100k req/day, 10 ms CPU (I/O wait for AI typically excluded) | Stay under Workers AI **10k Neurons/day** |
| Vectorize Free | 356×1024 ≈ **0.36M** stored dims ≪ 5M | Queries cheap at demo volume |
| D1 Free | 5M reads / 100k writes / day; 5 GB | 356 rows trivial |

### 21.6 Git, secrets, corpus exclusions, clean clone
| Check | Result |
|-------|--------|
| Git status (audit) | Only `PROJECT_STATUS.md` modified; no secret files staged |
| Secrets | No tracked `.env` / `.dev.vars`; `.gitignore` covers them + `.wrangler/` |
| Restricted corpus | `documents.json`, `chunks.json`, HTML cache, ingest/eval generated reports gitignored; tracked: `sources.json`, smoke synthetics, fixtures, `CONTENT_REUSE.md` |
| Local artifacts present on this machine | Yes — `chunks.json` (356), local D1 hydrated; **not** reproducible from clean clone alone |
| `.env.example` / `.dev.vars.example` | **Missing** (gitignore allows `!.env.example`) |
| README | Still Vite template — submission gap (§20.10) |
| Clean-clone live AI | Needs CF auth + existing Vectorize + **authorized** remote D1 text + inference enable |

### 21.7 Health, deploy, rollback (planned — not executed)
- Health: `GET /api/health` → `{ status: "ok", service: "maharaja-api", version: "0.1.0" }` (`Cache-Control: no-store`).
- Rollback after first deploy: `npx wrangler rollback` **or** redeploy previous version; **immediate safety kill-switch:** set `AI_INFERENCE_ENABLED=false` and redeploy (or dashboard var) without deleting D1/Vectorize.
- **Never** delete/recreate `air-india-db` or `air-india-policies`.

### 21.8 Corpus authorization blockers & safe alternatives
**Blocker:** `CONTENT_REUSE.md` — substantial official extracts are `restricted_local_assessment_only` / `mayPublishSubstantialContent=false`. Syncing full chunk text into **remote** D1 leaves the private laptop context and requires **explicit operator authorization** (same bar as `RAG_CORPUS_INGEST_AUTHORIZED`).

| Alternative | What works | What fails | When to use |
|-------------|------------|------------|-------------|
| **A. Shell deploy** | Static UI + `/api/health`; inference off | Chat 503 | Get a URL without AI cost / without corpus upload |
| **B. Inference, no remote corpus text** | Flights / general conversation | Policy RAG fail-closed (no D1 hydrate) | Demo flights only; still needs inference approval |
| **C. Full demo** | Policy + flights | — | After: remote migrations + **authorized** D1 text sync (no re-embed) + enable inference |
| **D. Local `dev:ai` only** | Full stack on localhost | No submission Live Demo URL | Status quo |

### 21.9 Sequential deployment plan (exact commands — require step approvals)

> Do **not** run Steps 3–8 until the operator approves each gate. Preserve existing `database_id` and Vectorize index name.

**Step 0 — Offline verify (safe anytime)**  
```bash
npm ci
npm test && npm run lint && npm run build
```
Expected: tests pass; `dist/airline_chatbot/index.js` present; build embeds vars with `AI_INFERENCE_ENABLED=false`.

**Step 1 — Confirm existing resources (read-only)**  
```bash
npx wrangler whoami
npx wrangler d1 list
npx wrangler vectorize list
npx wrangler d1 info air-india-db
npx wrangler d1 migrations list air-india-db --remote
```
Expected: logged-in account; **one** DB `air-india-db` with id `542772bf-…`; **one** index `air-india-policies`; remote migrations still listed as to-be-applied until Step 3.

**Step 2 — Approvals checklist (human)**  
1. Approve creating Worker script `airline-chatbot` (first deploy).  
2. Approve remote D1 **migrations only** (schema, no corpus rows).  
3. Approve **restricted corpus text → remote D1** (or choose Alternative A/B).  
4. Approve enabling `AI_INFERENCE_ENABLED=true` for production.  
5. Approve public Live Demo smoke (consumes quota).

**Step 3 — Remote D1 migrations only** *(approval #2)*  
```bash
npx wrangler d1 migrations apply air-india-db --remote
npx wrangler d1 migrations list air-india-db --remote
```
Expected: `0001`–`0003` applied; list shows no pending; **still 0 corpus rows**.

**Step 4 — Sync 356 chunk rows to remote D1 without re-embedding** *(approval #3; skip if A/B)*  
Use Phase 7.1.2.2 CLI (see §22.2). Dry-run first, then authorized remote write + verify:
```bash
npm run rag:sync-d1
npm run rag:sync-d1 -- --probe-remote
RAG_D1_REMOTE_SYNC_AUTHORIZED=true RAG_CORPUS_INGEST_AUTHORIZED=true \
  npm run rag:sync-d1:remote -- --remote-write
npm run rag:sync-d1:verify
```
Must **not**: `vectorize create`, `d1 create`, `--live` embed, smoke upload, or republish extracts to git.  
Expected verify: remote row count **356**, matching IDs/hashes, smoke rows **0**.

**Step 5 — Optional Vectorize inventory verify (no embed)** *(approval; uses remote Vectorize reads only)*  
```bash
RAG_CORPUS_INGEST_AUTHORIZED=true CLOUDFLARE_REMOTE_AI=true \
  npm run rag:ingest:verify
```
Expected: `foundVectorIds: 356`, `missingVectorIds: []`. Abort if missing — decide repair vs investigate before enabling chat.

**Step 6 — First deploy with inference still disabled** *(approval #1)*  
```bash
npm run build
npx wrangler deploy
curl -sS "https://airline-chatbot.<account-subdomain>.workers.dev/api/health"
```
Expected: deploy success; health JSON `status: ok`; `POST /api/chat/stream` → **503** inference disabled. Record Live Demo base URL.

**Step 7 — Enable production inference** *(approval #4)*  
Change committed or deploy-time var `AI_INFERENCE_ENABLED` to `"true"` (keep `DAILY_INFERENCE_LIMIT=300`, rerank `false`), redeploy.  
Expected: chat accepts requests until **300** units; **301st** → 429. *(Completed in §25.)*

**Step 8 — Production smoke (minimal quota)** *(approval #5)*  
```bash
curl -sS "https://<live-host>/api/health"
# Then 3 manual UI turns: general hello; DEL→BOM flight; one policy Q with sources
```
Expected: flight cards simulated; policy sources only if Step 4 done; no marker leaks; stop button works.

**Step 9 — Rollback / kill-switch**  
```bash
# Immediate: disable inference and redeploy
# (set AI_INFERENCE_ENABLED=false in wrangler.jsonc vars, then)
npm run build && npx wrangler deploy
# Or: npx wrangler rollback
```
Expected: chat 503 again; D1 + Vectorize data retained.

### 21.10 Blockers summary (concise)
1. ~~**Worker not deployed**~~ — **resolved** (https://airline-chatbot.eavellonl.workers.dev).  
2. ~~**Remote D1 schema empty**~~ — **resolved in 7.1.2.1**.  
3. ~~**Remote D1 has no corpus text**~~ — **resolved in 7.1.2** (356/356).  
4. ~~**No scripted remote-D1 content sync**~~ — **resolved in 7.1.2.2**.  
5. **Unresolved content-reuse risk** — remote D1 holds restricted extracts; **no claim of Air India written permission** (owner decision; see §24.2).  
6. **Inference still disabled** on production (awaiting activation approval — §24).  
7. **README** still template; **no** `.env.example`.  
8. **Public quota exhaustion risk accepted** — global daily **300** with no IP/auth/CAPTCHA (owner decision; §24.1).  
9. **Clean clone** cannot rebuild remote D1 text without private `chunks.json` (or re-collect under reuse rules).

### 21.11 Phase 7.1.1 closure
- Audit complete; deploy plan documented.  
- **No** Cloudflare mutations performed in this phase beyond read-only `whoami` / `d1 list|info|migrations list` / `vectorize list` / failed deployments list (Worker absent).  
- Next operator-directed phase: execute approved steps from §21.9 (likely 7.1.2+), and/or README rewrite (§20.12) — still no product-feature expansion.

## 22. Phase 7.1.2 — Remote D1 prep (migrations + sync mechanism)

### 22.1 Phase 7.1.2.1 — Remote migrations (closed; operator)
Applied to **existing** `air-india-db` (`542772bf-c421-4a40-bd1a-4b5eda070bfa`) — no new database created:
- `0001_daily_usage.sql`
- `0002_rag_chunk_content.sql`
- `0003_rag_ingest_pending_mutations.sql` (`pending_mutation_id`, `pending_vector_ids_json` on `rag_ingest_checkpoint`)

Verified remote tables: `_cf_KV`, `d1_migrations`, `daily_inference_usage`, `rag_chunk_content`, `rag_ingest_checkpoint`, `sqlite_sequence`.

### 22.2 Phase 7.1.2.2 — D1 synchronization mechanism (closed)
**Goal:** sync only the **356** production corpus chunks from local `data/rag/chunks.json` into remote `rag_chunk_content`, preserving chunk IDs, stable vector IDs (`v_${sha256…}`), content hashes, and namespace compatibility with Vectorize `air-india-policies-v1` — **without** embeddings or Vectorize mutations.

#### Files
| Path | Role |
|------|------|
| `wrangler.d1-remote-sync.jsonc` | Remote D1-only Wrangler config (existing DB id; **no** AI/Vectorize bindings; inference stays `"false"`) |
| `worker/services/d1CorpusSyncService.ts` | Dry-run / verify / remote-write orchestrator: smoke filter, conflict detection, bounded batch upserts, verification, log redaction |
| `worker/services/d1CorpusSyncService.test.ts` | Offline regression tests |
| `worker/services/chunkContentStore.ts` | Extended: `upsertChunks`, identity lookups, counts, `inspectRagSchema` (migration 0003 probe) |
| `scripts/rag/syncRemoteD1Corpus.ts` | CLI (dry-run default; gates for remote write) |
| `scripts/rag/platformProxyConfig.ts` | Mode `remote-d1-sync` + `assertRemoteD1SyncBindingConfig` |
| `data/rag/CONTENT_REUSE.md` | Documents sync authorization env flags |

#### npm scripts
```bash
npm run rag:sync-d1                 # dry-run (default; no remote binding)
npm run rag:sync-d1 -- --probe-remote   # dry-run + remote identity probe (read-only)
npm run rag:sync-d1:verify          # remote verify IDs/hashes/row counts
# After dual authorization only:
RAG_D1_REMOTE_SYNC_AUTHORIZED=true RAG_CORPUS_INGEST_AUTHORIZED=true \
  npm run rag:sync-d1:remote -- --remote-write
```

#### Design decisions
1. **Reuse** `assertCorpusChunkInventory` / `prepareIngestItem` / `ChunkContentStore` upsert SQL — no second inventory format.
2. **Exclude** smoke (`smoke-432:`), never copy `daily_inference_usage` or historical `rag_ingest_checkpoint` rows.
3. **Conflicts fail closed** before any write (hash mismatch, vector mismatch, vector owned by another chunk).
4. **Idempotent retry:** matching remote identity → skip; missing → insert; verify after write.
5. **Batch size** default **25** (max 100); D1 `batch()` upserts.
6. **Schema gate:** refuses sync if migration 0003 checkpoint columns are missing.
7. **Logging:** `sanitizeSyncLogPayload` redacts `text` / `embeddingText` / similar keys; reports are identity-oriented; `d1-corpus-sync-report.json` gitignored.

#### Offline mechanism verification (implementation close)
`npm test` → **43** files / **320** tests · `npm run lint` → 0 · worker/scripts `tsc` → 0 · `npm run build` → ok.

### 22.3 Phase 7.1.2 — Operator sync + independent verify (closed)
Remote corpus hydrate completed against **existing** `air-india-db` without re-embedding or Vectorize mutations:

| Check | Result |
|-------|--------|
| Remote chunks | **356** |
| Expected present | **356** |
| Unchanged identities (idempotent) | **356** |
| Missing chunks | **0** |
| Hash mismatches | **0** |
| Vector mismatches | **0** |
| Smoke rows | **0** |
| Additional embeddings / inference / Vectorize writes | **None** |

### 22.4 Phase 7.1.2 closure
- Migrations + sync mechanism + verified remote inventory complete.  
- Next: initial Worker deploy prep (§23) then approved real deploy / inference enable / README (§20.12).

## 23. Phase 7.1.3 — Initial Deployment (closed)
Prep was dry-run first; operator then completed the real deploy. Inference remains disabled.

### 23.1 Production config verified
| Item | Verified value |
|------|----------------|
| Worker name | **`airline-chatbot`** (no `Verivant` references in repo/config/build) |
| Source config | `wrangler.jsonc` → `main: worker/index.ts` |
| Generated deploy config | `dist/airline_chatbot/wrangler.json` (Vite Cloudflare plugin redirect) |
| Generated `main` | `index.js` (Worker bundle entry under `dist/airline_chatbot/`) |
| Static assets | `assets.directory: "../client"` → **`dist/client`** (SPA + `run_worker_first` for `/api/*`) |
| `AI_INFERENCE_ENABLED` | **`"false"`** (source + generated + dry-run bindings) |
| `DAILY_INFERENCE_LIMIT` | **`"300"`** |
| `POLICY_RETRIEVAL_RERANK_ENABLED` | **`"false"`** |
| `DB` | existing `air-india-db` / `542772bf-c421-4a40-bd1a-4b5eda070bfa` |
| `VECTORIZE` | existing `air-india-policies` |
| `AI` | binding `AI` |

### 23.2 Public asset hygiene
`dist/client` contains only: `index.html`, `favicon.svg`, hashed CSS/JS, `.assetsignore`.  
Probes: no `chunks.json` / `documents.json` / `data/rag` paths in client bundle; sample restricted corpus body text **absent** from client and Worker bundles; no `.env` / `.dev.vars` / local SQLite published as static assets.  
(Worker bundle may contain **code identifiers** such as index/namespace constant names — not corpus extracts.)

### 23.3 Build + Wrangler dry-run (executed)
```bash
npm run build
npx wrangler deploy --dry-run
```
Dry-run used redirected config `dist/airline_chatbot/wrangler.json`, read **6** files from `dist/client`, upload size ~**407.7 KiB** gzip ~**97.6 KiB**, and reported bindings:

- `env.DB (air-india-db)`  
- `env.VECTORIZE (air-india-policies)`  
- `env.AI`  
- `AI_INFERENCE_ENABLED ("false")`  
- `POLICY_RETRIEVAL_RERANK_ENABLED ("false")`  
- `DAILY_INFERENCE_LIMIT ("300")`  

Exited with `--dry-run: exiting now` (**no deploy**).

### 23.4 Exact first real deploy + health checks (operator; requires approval)
```bash
# 1) Rebuild
npm run build

# 2) First production deploy (creates Worker script airline-chatbot)
npx wrangler deploy

# 3) Health (replace <subdomain> with the account workers.dev subdomain printed by deploy)
curl -sS "https://airline-chatbot.<subdomain>.workers.dev/api/health"
# Expected JSON: {"status":"ok","service":"maharaja-api","version":"0.1.0"}

# 4) Confirm inference still disabled before enabling later
curl -sS -X POST "https://airline-chatbot.<subdomain>.workers.dev/api/chat" \
  -H 'Content-Type: application/json' \
  -d '{"message":"hello","language":"en"}'
# Expected HTTP 503 body includes: AI inference is currently disabled.
```

Do **not** flip `AI_INFERENCE_ENABLED` until a separate explicit approval after the Live URL is recorded.

### 23.5 Prep closure note
Dry-run confirmed bindings/assets before the operator deploy recorded in §23.6.

### 23.6 Live production evidence (operator + re-verified this session)
| Item | Evidence |
|------|----------|
| Live URL | **https://airline-chatbot.eavellonl.workers.dev** |
| Version ID | **`ad4514ea-db8e-4a6a-9b0b-37c83e145b31`** |
| `GET /api/health` | **HTTP 200** → `{"status":"ok","service":"maharaja-api","version":"0.1.0"}` |
| Desktop frontend visual | **Passed** (operator) |
| `POST /api/chat/stream` | **HTTP 503** → `{"error":"AI inference is currently disabled."}` |
| Remote D1 corpus | **356/356** rows (`SELECT COUNT(*) FROM rag_chunk_content`) |

### 23.7 Phase 7.1.3 closure
- Live shell deploy complete with inference off and D1 hydrated.  
- Next: inference activation prep (§24) then approved enable + smoke; README (§20.12).

## 24. Phase 7.1.4.1 — Inference Activation Preparation (closed; docs only)
**Scope freeze:** no new product features, dependencies, IP rate limits, auth, CAPTCHA, or extra security infrastructure (owner decision).  
**Constraints honored this phase:** no application-code changes; no deploy; inference **not** enabled; no remote inference executed; no re-ingest.

### 24.1 Owner security / quota decisions
| Decision | Implication |
|----------|-------------|
| No IP rate limiting / auth / CAPTCHA / extra security infra | Public Live Demo relies on **existing** safeguards only |
| Keep global daily inference limit **300** | Fail-closed via D1 `daily_inference_usage` (`DAILY_LIMIT_EXCEEDED` → 429) |
| **Accepted risk:** public quota exhaustion | Anyone who can hit `/api/chat*` can consume the shared UTC daily budget of **300** inference units until reset; demo may return 429 for all users after exhaustion. Owner accepts this for the free-tier assessment demo |

**Existing safeguards retained (unchanged):** `AI_INFERENCE_ENABLED` gate; D1 daily quota fail-closed; per-isolate concurrency cap **4**; body ≤ 64 KiB; history limits; Zod validation; tool allowlists; marker sanitization; grounding gate; no frontend API keys.

### 24.2 Content reuse risk (documented; no permission claimed)
- Remote D1 stores restricted official-page extracts (`restricted_local_assessment_only`) for RAG hydrate.  
- Owner proceeds **without** a separate Air India written-permission workflow.  
- This document **does not claim** express written permission from Air India. Risk remains: Terms of Use restrict copying/storing/distributing website content.  
- Mitigation already in place: substantial extracts stay **out of GitHub** (gitignore `chunks.json` / `documents.json` / HTML cache); not bundled in public static assets; UI prefers official `sourceUrl` links; independent-demo disclaimers retained.

### 24.3 Auth model — Wrangler OAuth + native bindings (no app `.env`)
| Concern | Production approach |
|---------|---------------------|
| Cloudflare access | Operator Wrangler **OAuth** on the deploying machine (not committed) |
| AI / Vectorize / D1 | **Native Worker bindings** from `wrangler.jsonc` (`AI`, `VECTORIZE`→`air-india-policies`, `DB`→`air-india-db`) |
| App API keys | **None** required for chat |
| `.env` / `.dev.vars` | **Not mandatory**; gitignored if present. Config vars live in Wrangler `vars` |

### 24.4 Production configuration check (this session; inference still off)
| Item | Value |
|------|-------|
| Worker name | `airline-chatbot` |
| Live host | `airline-chatbot.eavellonl.workers.dev` |
| Deployed version | `ad4514ea-db8e-4a6a-9b0b-37c83e145b31` |
| Committed `AI_INFERENCE_ENABLED` | `"false"` |
| Committed `DAILY_INFERENCE_LIMIT` | `"300"` |
| Committed rerank | `"false"` |
| Bindings | existing `air-india-db` + `air-india-policies` + `AI` (preserve; do not recreate) |

### 24.5 Remote daily usage check (read-only; no inference)
UTC date checked: **2026-11-30**.

```bash
npx wrangler d1 execute air-india-db --remote --command \
  "SELECT usage_date, attempt_count, updated_at FROM daily_inference_usage WHERE usage_date = '2026-11-30';"
npx wrangler d1 execute air-india-db --remote --command \
  "SELECT COUNT(*) AS corpus_rows FROM rag_chunk_content;"
```

| Result | Value |
|--------|------:|
| Today's `attempt_count` row | **absent** (0 usage for UTC day) |
| Corpus rows | **356** |

Headroom before activation smoke: **300 / 300** units available after redeploy with the raised limit (subject to concurrent public traffic after enable).

### 24.6 Exact activation / emergency disable / rollback
> Execute only with explicit owner approval. Do **not** reset D1 usage counters.

**A. Activate inference (keeps limit 50)**  
```bash
# 1) In wrangler.jsonc set:
#    "AI_INFERENCE_ENABLED": "true"
#    keep "DAILY_INFERENCE_LIMIT": "300"
#    keep "POLICY_RETRIEVAL_RERANK_ENABLED": "false"
npm run build
npx wrangler deploy
curl -sS "https://airline-chatbot.eavellonl.workers.dev/api/health"
# Expect HTTP 200. Chat should no longer return the disabled 503.
```

**B. Emergency disable (kill-switch)**  
```bash
# Set wrangler.jsonc "AI_INFERENCE_ENABLED": "false"
npm run build
npx wrangler deploy
curl -sS -X POST "https://airline-chatbot.eavellonl.workers.dev/api/chat/stream" \
  -H 'Content-Type: application/json' -H 'Accept: text/event-stream' \
  -d '{"message":"hello","language":"en"}'
# Expect HTTP 503: AI inference is currently disabled.
```

**C. Rollback to known good shell version (inference off)**  
```bash
npx wrangler rollback ad4514ea-db8e-4a6a-9b0b-37c83e145b31
# Or: npx wrangler rollback   # interactive/latest prior, if supported by CLI version
curl -sS "https://airline-chatbot.eavellonl.workers.dev/api/health"
```
Preserves D1 + Vectorize data; does not delete indexes/databases.

### 24.7 Minimal production smoke plan (after activation; not executed now)
Budget hint: prefer ≤ **~12–15** inference units total for the set below (policy turns cost **3** each).

| # | Scenario | How | Pass signals |
|--:|----------|-----|--------------|
| 1 | General chat | UI or `POST /api/chat/stream` EN hello | Progressive text or full reply; no 503 disabled |
| 2 | Flight search | “Delhi to Mumbai tomorrow” (or DEL→BOM) | Simulated cards + roster; **1** inference |
| 3 | Contextual follow-up | “What about the 9:30 flight?” | `getFlightDetails` / grounded SIM-102 path; **1** inference |
| 4 | RAG policy | Cabin baggage economy allowance | Grounded answer; sources panel when supported; **3** inferences |
| 5 | Streaming integrity | Watch SSE / UI growth | Status → deltas; Stop works; no empty waiting bubble |
| 6 | Hindi | Cabin/policy in Hindi (e.g. cabin baggage) | Hindi reply; no channel/think leaks |

Abort smoke and emergency-disable if marker leaks, wrong Live host, or uncontrolled quota burn.

### 24.8 Phase 7.1.4.1 closure
- Activation runbook + risks documented; production still **inference-off** at that close.  
- Next operator step (explicit approval required): §24.6.A → §24.7 smoke → README rewrite.

## 25. Phase 7.1.4.2–7.1.4.3 — Inference enable + production smoke (closed; operator)

**Evidence class:** **Human / manual** operator observations + remote D1 read. This review session did **not** re-run inference, redeploy, or capture SSE logs.

### 25.1 Activation / deploy trail (from operator terminal)
| Step | Evidence |
|------|----------|
| Inference enable | `wrangler.jsonc` `AI_INFERENCE_ENABLED` → `"true"`; build + `wrangler deploy` |
| Interim deploy | Version `7dd91cc5-8a43-407a-9038-172835947f25` — inference **true**, limit still **`"50"`** (pre-raise) |
| Limit + suggestions commit | `4dd0b9e` — `DAILY_INFERENCE_LIMIT` → **300**; EN/HI suggested questions updated |
| Final smoke deploy | Version **`501ff97b-6e77-4900-9ec2-47a52736fd89`** — bindings: inference **true**, limit **`"300"`**, rerank **false** |
| Live host | `https://airline-chatbot.eavellonl.workers.dev` |

### 25.2 Production smoke results (manual; operator-reported)
| # | Scenario | Result | Notes |
|--:|----------|--------|-------|
| 1 | General chat | **PASS** | Manual |
| 2 | DEL→BOM flight search | **PASS** | Manual; simulated roster |
| 3 | SIM-102 contextual follow-up | **PASS** | Manual; all **10** visible attributes correct |
| 4 | Economy cabin baggage RAG | **PASS** | Manual; **7 kg**; **3** retrieved references shown |
| 5 | Web check-in | **PARTIAL** | Expected answer content; **no displayed references** |
| 6 | International baggage | **PASS** | Primary criteria (manual) |
| 7 | Out-of-scope hotel booking | **PASS** | Manual abstention / out-of-scope handling |
| 8 | Hindi cabin baggage | **PASS** | Primary criteria; localized reply + references |

### 25.3 Quota observation
| Item | Value | Class |
|------|------:|-------|
| Estimated smoke budget | **16** units | Planning estimate (1+1+1+3+3+3+1+3) |
| Remote D1 `attempt_count` (UTC `2026-11-30`) | **17** | Read-only Wrangler D1 query (terminal) |
| Delta | **+1** | Unexplained; see §26.5 — **not** a delivery blocker |

## 26. Phase 7.1.4.4 — Production Acceptance Review (closed; docs only)

**Scope:** review production smoke outcomes, missing web check-in references, corpus cross-checks, daily limit, suggested questions, limitations/risks, delivery-blocker decision.  
**Constraints honored:** no application-code changes; no deploy; no inference; no re-ingest; no scope expansion.

### 26.1 Evidence classes used in this review
| Class | Used for |
|-------|----------|
| **Manual / human** | Operator smoke table (§25.2); SIM-102 attribute check; reference panel visibility |
| **Automated (prior)** | Vitest suite history; live/mocked LLM eval baselines (keyword/`source_presence`/SSE — **not** claim-level accuracy) |
| **Offline corpus check (this session)** | Read-only local `data/rag/chunks.json` (356) + `sources.json` + fixtures — **no** remote Vectorize query |
| **Config evidence** | Committed `wrangler.jsonc` / `usageService.ts` / `suggestions.ts`; deploy binding dump in terminal |

### 26.2 Missing web check-in references — evidence vs hypotheses
**Observed (manual):** answer matched expected check-in window content; Knowledge Base references panel **not** shown.

**Evidence (code + prior eval + corpus):**
- Sources attach **only** when `[[maharaja_grounding:supported]]` **and** retrieval `status === 'ok'` (`resolvePolicyChatSources` / `llmStreamService` fail-closed on missing/invalid trailer).
- Same smoke run attached **3** references for Economy cabin RAG → UI + source pipeline can work on production.
- Local corpus contains answer-bearing chunk `faq-check-in:faq-check-in:faq:3:p0` (opens **48 hours**; international up to **2 hours**; domestic up to **1 hour**) — consistent with expected answer facts.
- Prior automated live baseline `policy-web-checkin-window` **PASS** included `source_presence` (Phase 6.5) — capability exists; not a permanent retrieval hole.

**Hypotheses (not proven without production SSE / `policy_grounding_resolved` logs):**
1. Model omitted or malformed the grounding trailer → `groundingStatus: null` → sources omitted (**most plausible** given correct prose + fail-closed gate).
2. Model emitted `insufficient` while still answering from passages.
3. Retrieval returned passages whose URLs failed official-host filtering (unlikely if passages were used for a correct answer).
4. Transient frontend omission (weaker: other policy turn showed refs in the same session).

**Verdict:** **not a delivery blocker**. Residual UX/reliability issue of the intentional fail-closed citation gate; answer content was acceptable on primary smoke criteria.

### 26.3 Additional baggage claims vs local corpus
Offline validation against local `chunks.json` (restricted; gitignored — not republished here):

| Claim / topic | Corpus support | Notes |
|---------------|----------------|-------|
| Economy cabin **7 kg / 15 lb** | **Supported** | `cabin-baggage:…:table:5:p0`; also Basic-fare FAQ mentions 7 kg cabin |
| Cabin size limits (55/40/20 cm, 115 cm total) | **Supported** | Same cabin table chunk |
| Domestic checked Economy by fare brand (e.g. Basic/Value **15 kg**, Classic **20 kg**, Flex **25 kg**) | **Supported** | `checked-baggage-allowance:…:table:2:p0` |
| USA/Canada piece concept (e.g. Economy **two pieces up to 23 kg** India↔Canada) | **Supported** | `checked-baggage-usa-canada` tables |
| Exercise sample “8 kg carry-on” | **Not a corpus requirement** | Illustrative exercise number; product must follow retrieved **7 kg** |

International-baggage smoke **PASS on primary criteria** is consistent with indexed USA/Canada + checked-allowance material. This review did **not** re-score every spoken kg figure from the live reply (no transcript captured) — claim-level citation verification remains **pending human rubric** as before.

### 26.4 Final daily inference limit — confirmation
| Question | Finding |
|----------|---------|
| Is the final daily limit **200**? | **No** |
| Final committed + production limit | **`DAILY_INFERENCE_LIMIT = 300`** |
| Evidence | `wrangler.jsonc`, `worker/services/usageService.ts` default **300**, deploy binding dump `"300"`, commit `4dd0b9e` |
| Where **200** appears | `ChatInput` `COUNTER_THRESHOLD = 200` — **character** remaining UI only; unrelated to inference quota |

If the owner later wants a **200**-unit ceiling, that is a separate approved config change (out of scope for this frozen review).

### 26.5 Suggested questions (final EN/HI)
Source of truth: `src/config/suggestions.ts` (Welcome + Sidebar), deployed with version `501ff97b-…`.

| id | English | Hindi |
|----|---------|-------|
| `baggage` | What is the cabin baggage allowance for Economy Class? | इकोनॉमी क्लास के लिए केबिन बैगेज की सीमा क्या है? |
| `flights` | Find flights from Delhi to Mumbai tomorrow. | कल दिल्ली से मुंबई की उड़ानें खोजें। |
| `web-checkin` | When does web check-in open and close? | वेब चेक-इन कब खुलता और बंद होता है? |

Aligned with smoked intents (cabin RAG, DEL→BOM, web check-in window).

### 26.6 Quota delta 17 vs 16
**Evidence:** remote D1 row `2026-11-30` → `attempt_count = 17`.  
**Hypotheses for +1 (unverified):** accidental duplicate send; concurrent public traffic after enable; an extra aborted/retried turn that still reserved; hotel/out-of-scope path costing more than the 1-unit planning assumption.  
**Not a blocker** — well within the **300** ceiling; no uncontrolled burn observed in the reported smoke set.

### 26.7 Limitations & remaining risks (acceptance snapshot)
| Item | Severity | Notes |
|------|----------|-------|
| README still Vite template | **Resolved** in 7.2.1 (§28) | — |
| Repo public / collaborator access | **Submission process** | Phase 7.2.2 |
| Web check-in refs intermittently missing | Residual / non-blocking | Fail-closed trailer gate; see §26.2 |
| Public shared daily quota (300), no IP/auth/CAPTCHA | Accepted risk | Owner decision §24.1 |
| Content-reuse / no written Air India permission claim | Accepted residual | §24.2; extracts stay out of git |
| Human claim-level rubric scores | Pending optional | `MANUAL_REVIEW_RUBRIC.md` |
| Clean clone cannot rebuild remote D1 text without private `chunks.json` | Known | Document in README |
| Model/latency variance | Known | Prior live eval outliers |

### 26.8 Delivery-blocker decision
| Issue | Delivery blocker? |
|-------|-------------------|
| Web check-in PARTIAL (no refs) | **No** |
| Quota 17 vs 16 | **No** |
| Limit is 300 not 200 | **No** (config truth confirmed) |
| Smoke primary paths (chat, flights, SIM-102, cabin RAG EN/HI, international baggage primary, hotel OOS) | **Pass — no product blocker** |
| README / GitHub submission packaging | **Was yes at 7.1.4.4 close** — README resolved in 7.2.1; GitHub access remains |

**Phase 7.1.4.4 verdict:** production demo is **accepted for live-demo purposes** with documented residual citation UX risk. Proceed to **Phase 7.2 — README & GitHub Repository** (README done in 7.2.1; GitHub in 7.2.2).

### 26.9 Phase 7.1.4.4 closure
- Docs-only review complete; application code untouched this phase.  
- Next: §27 handoff.

## 27. Handoff — Phase 7.2 README & GitHub Repository

### 27.1 Goal
Replace stock `README.md` with the exercise submission README and ensure GitHub visibility (public or add required collaborators). No new product features.

### 27.2 Inputs to distill (do not invent)
- This file (`PROJECT_STATUS.md`) — architecture, phases, limits, Live URL, smoke §25–§26, limitations.
- `AGENTS.md` — stack + hard constraints.
- `data/rag/CONTENT_REUSE.md` — reuse / non-republication rules.
- `data/eval/MANUAL_REVIEW_RUBRIC.md` — optional human scoring note.
- Live Demo: `https://airline-chatbot.eavellonl.workers.dev` (version `501ff97b-6e77-4900-9ec2-47a52736fd89`).

### 27.3 README checklist (from §20.9–§20.12)
1. Project title + independent-demo disclaimer (not affiliated with Air India).  
2. Stack & why (Workers, Workers AI Gemma 4, BGE-M3, Vectorize, D1, Vite/React, free-tier).  
3. Setup: clone, `npm install`, `npm run dev` / `dev:ai`, Wrangler OAuth, no mandatory app API keys.  
4. Core / Expected / Bonus mapping with honest status.  
5. Live Demo URL + note that chat uses shared daily inference budget (**300** UTC).  
6. Simulated flights clearly labeled; policy answers grounded in retrieved official pages.  
7. EN/HI support; suggested starter questions.  
8. Known limitations (quota sharing, citation fail-closed, content-reuse, clean-clone corpus gap, keyword eval ≠ semantic accuracy).  
9. How to test offline (`npm test`, `npm run build`, mocked eval) vs live (consumes quota).  

### 27.4 Explicit non-goals for 7.2
No re-ingest, no rerank enable, no new intents, no paid APIs, no LangChain, no inference re-smoke unless owner requests, no lowering limit to 200 unless separately approved.

### 27.5 Ready when
- README rewritten and reviewed.  
- Repo access satisfies exercise submission rules.  
- Optional: `.env.example` describing non-secret vars only.

## 28. Phase 7.2.1 — README & Documentation (closed)

**Scope:** install + fact-check the English submission README, then apply final polish from the external exercise review.  
**Constraints honored:** documentation only; no application-code / Wrangler / quota changes; no dependency install; no remote inference / re-ingest / deploy / commit / push.

### 28.1 Install & fact-check (earlier 7.2.1 pass)
| Action | Result |
|--------|--------|
| Replace root `README.md` | Stock Vite template replaced with reviewer-facing submission README (English) |
| Fact-check scripts / bindings / paths | `package.json` scripts, `wrangler.jsonc` vars (`AI_INFERENCE_ENABLED=true`, `DAILY_INFERENCE_LIMIT=300`, rerank `false`), bindings, suggestions, repo map paths verified |
| Fact-check corpus / fixtures / eval snapshots | 14 sources, 356 chunks, 30 flights / 6 airports; Hit@K/MRR and separate live LLM runs preserved |
| Fact-check mock vs `dev:ai` | Default mock; `dev:ai` → remote AI + Vectorize, D1 local |
| Latency wording | “~2.06 s” corrected to **~2.27 s** from preserved retrieval-eval report (`meanLatencyMs` 2271.75) |

### 28.2 Final README polish
| Change | Result |
|--------|--------|
| Live demo availability notice | Application 300 attempts + Cloudflare 10,000 Neurons; UTC reset; mock fallback |
| Independent assessment disclaimer | Separate blockquote after availability; content-reuse caveats kept in RAG section |
| Product screenshot | `docs/images/maharaja-demo.png` (desktop welcome screen; English UI) |
| Why Cloudflare / Why Gemma 4 | Architecture rationale + LLM/embedding selection trade-offs |
| Daily inference budget | Explicit dual-limit tables; typical attempt costs; no per-IP auth |
| Smoke quota narrative | Simplified; detailed 17/16/≈2380 Neurons remain in §25–§26 only |
| Evaluation readability | Phase numbers replaced with descriptive run names where practical; metrics unchanged |
| TOC + Technical references | GitHub-compatible anchors verified; official docs + Air India site linked |

### 28.3 Five mandatory README requirements
| Requirement | Status |
|-------------|--------|
| Technology stack and rationale | **Satisfied** (table + Why Cloudflare / Why Gemma 4) |
| Local development setup | **Satisfied** (mock + optional remote AI) |
| Core / Expected / Bonus coverage | **Satisfied** |
| Design decisions and trade-offs | **Satisfied** |
| Known limitations and future improvements | **Satisfied** |

### 28.4 Claims retained as historical / not re-verified this phase
- Production smoke table (§25), Neuron dashboard ≈2,380 / 10,000, live Worker URL reachability.
- Full offline suite “320 passing” as a freshly executed result (prior §22.2 + file/`it` counts).
- Semantic accuracy / claim-level grounding remain pending human rubric.
- Screenshot welcome suggestions may predate the final `suggestions.ts` cabin-baggage wording (still a clean English desktop welcome).

### 28.5 Phase 7.2.1 closure
- Submission README accepted and polished; Mermaid diagrams, simulated inventory, content-reuse caveat, no per-IP protection, and daily quota **300** preserved.  
- Next: **Phase 7.2.2** — see §29.

### 28.6 Final README optimization (readability pass)
| Metric | Before | After |
|--------|-------:|------:|
| README words (approx.) | **4185** | **2361** (~44% reduction) |
| README lines | **392** | **288** |
| Supplementary | — | `docs/EVALUATION.md` (methodology / regression narrative; metrics still summarized in README) |

Main README remains self-contained for all five mandatory exercise documentation requirements. Quota wording uses shared **300 AI attempts** (not messages). Ready for Phase 7.2.2.

## 29. Handoff — Phase 7.2.2 GitHub Repository & Clean-clone Verification

### 29.1 Goal
Satisfy exercise repository visibility and confirm a clean clone can run the offline reviewer workflow. No product-feature work.

### 29.2 Checklist
| Item | Status |
|------|--------|
| GitHub public repo **or** add required collaborators (`darielnoel@gmail.com`, `lreynaldoj@gmail.com`) | **Pending** |
| Clean-clone offline verification (`npm ci` → `npm test` / `lint` / `build` / mocked `eval:llm`) | **Pending** |
| Confirm `docs/images/maharaja-demo.png` and `docs/EVALUATION.md` are committed with the README | **Pending** (present locally; commit with owner approval) |
| Optional `.env.example` (non-secret mode flags only) | Optional |
| Operator submission email (Live URL + GitHub link) | **Pending** |

### 29.3 Explicit non-goals
No re-ingest, no inference re-smoke, no quota change, no deploy, no paid APIs, no LangChain, no application-code expansion.
