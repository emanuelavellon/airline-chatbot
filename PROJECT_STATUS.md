# Project Status — Maharaja — AI Assistant

> Read `AGENTS.md` first for mandatory project rules and constraints.

## 1. Objective & Technical Stack
**Maharaja — AI Assistant** is an independent technical assessment (not affiliated with or operated by Air India) providing a bilingual (English/Hindi) airline information assistant within Cloudflare Free Tier limits.

- **Frontend:** React `19.3.1`, Vite `8.4.0`, TypeScript `6.0.3` (`strict: true`), Tailwind CSS `4.3.5`, `lucide-react`, `react-markdown` + `remark-gfm`.
- **Backend:** Cloudflare Workers (`compatibility_date: "2026-11-28"`, `nodejs_compat`), `@cloudflare/vite-plugin` `1.70.2`, Wrangler `4.169.0`, Hono `4.13.23`, Zod `4.6.7`.
- **AI & Data:** Cloudflare Workers AI (`@cf/google/gemma-4-26b-a4b-it`, `@cf/baai/bge-m3`), Cloudflare D1, Cloudflare Vectorize (`air-india-policies`, 1024 dims, cosine).
- **RAG pipeline:** collection → chunking → smoke → ingest → eval → rerank experiment → runtime retrieval → grounded answers & structured citations → backend SSE streaming → React streaming UI → **Phase 5.3 live streaming validation** → **Phase 6.1 LLM evaluation framework** → **Phase 6.2.1–6.2.3** → **Phase 6.3 / 6.3.2 flight cards + grounding** → **Phase 6.4 / 6.4.2 final quality & hardening** → **Phase 6.5.1 evaluation alignment**.
- **Testing & Linting:** Vitest `5.1.2`, ESLint `10.16.0`.

## 2. Current Architecture
Single-origin Vite + Workers Static Assets stack. **Phases 1–6.5.2 complete** (6.5.2 targeted live 8/9; unsupported SSE consistency fixed offline — retest pending). Chat uses Gemma tool calling (`searchFlights` + `getFlightDetails` + `lookupAirlinePolicies`). Flight search/details replies are **deterministic EN/HI summaries** after allowlisted tools (1 inference); details prose no longer duplicates card attributes. Policy answers still use a second Gemma generation with grounding trailers (vector-only retrieval unchanged). The React UI consumes `POST /api/chat/stream` (SSE) with progressive text, Stop cancellation, knowledge-base references, and structured simulated flight cards without empty waiting bubbles. Non-streaming `POST /api/chat` remains available. `AI_INFERENCE_ENABLED` remains `"false"` in committed Wrangler config. D1 stays `remote: false`. `npm run dev:ai` opts into remote AI + Vectorize via in-place binding mutation.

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
- **Phase 6.5.2:** targeted live evaluation **executed** (8/9); SSE failure-event consistency **closed offline** (see §18).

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
- Vars: `AI_INFERENCE_ENABLED: "false"`, `POLICY_RETRIEVAL_RERANK_ENABLED: "false"`, `DAILY_INFERENCE_LIMIT: "50"`.
- Live RAG CLIs use `wrangler.rag-live.jsonc`.
- **`npm run dev:ai`:** remote AI + Vectorize; D1 local; `AI_INFERENCE_ENABLED=true`; **`DAILY_INFERENCE_LIMIT=150`**.

### Daily inference quota
- Env var `DAILY_INFERENCE_LIMIT` (positive integer, clamped **1..500** via `parseDailyInferenceLimit`; invalid → **50**).
- Production/offline default **50**; local `dev:ai` **150**.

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

## 19. Next
Live-retest `flight-unsupported-lhr-jfk` with the command above when approved. Claim-level human rubric scoring remains pending.

### Remaining limitations
- Identity lookup hints from history can mis-pick date/route in long threads.
- Attribute questions still require an allowlisted tool / clarification.
- Heuristic identity/attribute classifiers can miss novel paraphrases.
- Workers AI latency remains variable (see 16.6s outlier above; cause unverified).
