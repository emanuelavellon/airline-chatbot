# Project Status — Maharaja — AI Assistant

> Read `AGENTS.md` first for mandatory project rules and constraints.

## 1. Objective & Technical Stack
**Maharaja — AI Assistant** is an independent technical assessment (not affiliated with or operated by Air India) providing a bilingual (English/Hindi) airline information assistant within Cloudflare Free Tier limits.

- **Frontend:** React `19.3.1`, Vite `8.4.0`, TypeScript `6.0.3` (`strict: true`), Tailwind CSS `4.3.5`, `lucide-react`, `react-markdown` + `remark-gfm`.
- **Backend:** Cloudflare Workers (`compatibility_date: "2026-11-28"`, `nodejs_compat`), `@cloudflare/vite-plugin` `1.70.2`, Wrangler `4.169.0`, Hono `4.13.23`, Zod `4.6.7`.
- **AI & Data:** Cloudflare Workers AI (`@cf/google/gemma-4-26b-a4b-it`, `@cf/baai/bge-m3`), Cloudflare D1, Cloudflare Vectorize (`air-india-policies`, 1024 dims, cosine).
- **RAG pipeline:** collection → chunking → smoke → ingest → eval → rerank experiment → runtime retrieval → grounded answers & structured citations → backend SSE streaming → **Phase 5.2 React streaming UI**.
- **Testing & Linting:** Vitest `5.1.2`, ESLint `10.16.0`.

## 2. Current Architecture
Single-origin Vite + Workers Static Assets stack. **Phases 1–5.2 complete** (offline for 5.2). Chat uses Gemma tool calling (`searchFlights` + `lookupAirlinePolicies`). The React UI consumes `POST /api/chat/stream` (SSE) with progressive text rendering and Stop cancellation. Non-streaming `POST /api/chat` remains available. Successful policy answers attach `{ reply, sources? }` / stream `sources` + `done` with server-derived knowledge-base references. `AI_INFERENCE_ENABLED` remains `"false"` in committed Wrangler config. D1 stays `remote: false`. `npm run dev:ai` opts into remote AI + Vectorize via in-place binding mutation.

## 3. Completed Phases
- **Phases 1–4.3.3:** corpus ingest complete (356/356).
- **Phase 4.3.4 / 4.3.5:** retrieval eval + rerank experiment (vector-only default; see §4).
- **Phase 4.4:** runtime RAG chat grounding — **closed** after live validation (see §5).
- **Phase 4.5:** structured citations + UI references — **closed** after live validation (see §6).
- **Phase 5.1:** backend response streaming — **closed** offline (see §7).
- **Phase 5.1.1:** streaming text integrity fix — **closed** after live validation (see §7.1 / §11).
- **Phase 5.2:** frontend streaming & cancellation — **closed** offline (see §12).

## 4. Phase 4.3.5 — Closed (Rerank Experiment)
Vector-only remains the runtime default (`POLICY_RETRIEVAL_RERANK_ENABLED=false`). Live baseline Hit@1/3 **0.75**, Hit@5 **1.0**, MRR **0.8125**; rerank worsened Hit@1/MRR under current labels. Weights not retuned against the four fixtures.

## 5. Phase 4.4 — Closed (Runtime Semantic Retrieval)
- Live validation (operator): **7/7** functional scenarios passed; D1 inference counter **32/50**; four successful RAG queries with mean retrieval latency **967ms**; D1 integrity **20/20**.
- Hindi `dom_thought` leak and context-budget truncation informed Phase 4.5 cleanup/truncation improvements.
- Dev:ai Vectorize `QUERY_FAILED` fixed via in-place `remote: true` mutation (`shared/devAiRemoteBindings.ts`).

### Inference cost per intent (unchanged through 5.2 — no extra LLM calls)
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

## 10. Manual Commands
### Offline
```bash
npm test && npm run lint && npx tsc -p tsconfig.worker.json --noEmit && npx tsc -p tsconfig.scripts.json --noEmit && npm run build
```

### Live UI streaming smoke (optional; requires approval / uses quota)
```bash
npm run dev:ai
# Open the Vite app (VITE_CHAT_SERVICE_MODE=api). Send a message.
# Confirm: status label → progressive assistant text (no fake typing delay) → sources panel when grounded.
# Confirm Stop aborts the in-flight request and keeps the user turn for retry.
```
Do **not** reset D1 usage counters. Do **not** re-ingest or deploy without approval.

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

## 13. Next
Phase 5.3+ (claim-level `verified_citation`, further UX polish) only if requested.
