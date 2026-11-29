# Project Status — Maharaja — AI Assistant

> Read `AGENTS.md` first for mandatory project rules and constraints.

## 1. Objective & Technical Stack
**Maharaja — AI Assistant** is an independent technical assessment (not affiliated with or operated by Air India) providing a bilingual (English/Hindi) airline information assistant within Cloudflare Free Tier limits.

- **Frontend:** React `19.3.1`, Vite `8.4.0`, TypeScript `6.0.3` (`strict: true`), Tailwind CSS `4.3.5`, `lucide-react`, `react-markdown` + `remark-gfm`.
- **Backend:** Cloudflare Workers (`compatibility_date: "2026-11-28"`), `@cloudflare/vite-plugin` `1.70.2`, Wrangler `4.169.0`, Hono `4.13.23`, Zod `4.6.7`.
- **AI & Data:** Cloudflare Workers AI (`@cf/google/gemma-4-26b-a4b-it`, planned `@cf/baai/bge-m3`), Cloudflare D1, Cloudflare Vectorize.
- **Testing & Linting:** Vitest `5.1.2`, ESLint `10.16.0`.

## 2. Current Architecture
Single-origin full-stack setup served via Vite + Cloudflare Workers Static Assets:
- Static SPA assets are served with `not_found_handling: "single-page-application"`, while `run_worker_first: ["/api/*", "/api"]` routes all API traffic to the Hono Worker (`worker/index.ts`).
- TypeScript project references strictly isolate browser DOM types (`tsconfig.app.json` -> `src/`, `shared/`), Node build config (`tsconfig.node.json` -> `vite.config.ts`), and Worker runtime types (`tsconfig.worker.json` -> `worker/`, `shared/`, `worker-configuration.d.ts`).
- **Important current state:** Full-stack chat (`src/` <-> `POST /api/chat`) and native Gemma 4 function calling wired to the simulated flight search service (`searchFlights` via `FlightProvider`) are complete and verified. Official Air India policy RAG (`@cf/baai/bge-m3` + `VECTORIZE`) is the next planned phase.

## 3. Completed Phases
- **Phase 1 — Frontend Chat Interface (Complete):** Responsive burgundy/crimson/ivory/gold UI, custom `BrandMark` monogram, persistent independent-demo disclaimers, sidebar/mobile drawer with suggested questions, English/Hindi selector (`en`/`hi`), `Namaste` welcome state, plain-text user bubbles vs. sanitized Markdown assistant bubbles, auto-scroll, loading/error/retry states, keyboard accessibility, and isolated `ChatService` interface backed by `mockChatService`.
- **Phase 2.1 — Cloudflare Backend Foundation (Complete):** Git secret hygiene (`.gitignore`), `wrangler.jsonc`, generated `worker-configuration.d.ts`, isolated `tsconfig.worker.json`, unified `@cloudflare/vite-plugin` workflow, `GET /api/health`, and JSON `404`/`500` handlers.
- **Phase 2.2 — Workers AI LLM Integration (Complete):** Shared Zod contract (`shared/chatSchema.ts`), concise bilingual `systemPrompt`, typed Gemma 4 `llmService`, atomic D1 daily quota `usageService` + local migration, and `POST /api/chat` route with opt-in remote AI gate.
  - **Manually verified results:** Real Gemma 4 inference via `POST /api/chat` (`npm run dev:ai`) returned **HTTP 200**, respected system prompt disclaimers, and incremented local D1 `daily_inference_usage` (`attempt_count = 1`).
- **Phase 2.3 — Frontend Integration (Complete):** Typed `apiChatService` (`fetch`, `AbortSignal`, response normalization), `VITE_CHAT_SERVICE_MODE` (`mock` in `npm run dev`; `api` in `npm run dev:ai` and `npm run build` without silent fallback), history bounding (`<= 6` turns, `<= 1000` chars/turn, `<= 8000` combined), non-truncating 2,000-char input validation, `chatController` stale-response/duplicate-send guards, and localized `en`/`hi` error + mode notices.
- **Phase 3.1 — Flight Search Service (Complete):** Deterministic, pure TypeScript `searchFlights({ origin, destination, date })` service backed by 30 recurring simulated flights (`SIM-101`..`SIM-306`) across `DEL`, `BOM`, `BLR`, `LHR`, `JFK`, and `DXB` (including `DEL -> BOM` at `06:00`, `09:30`, and `14:15`), English/Hindi airport alias resolution, Zod schemas (`worker/schemas/flightSchema.ts`), `Asia/Kolkata` past-date rejection, derived departure/arrival dates, and explicit simulated-data metadata.
- **Phase 3.2 — Native Function Calling & Flight Search Integration (Complete):** Native OpenAI-compatible Gemma 4 function calling (`tools`, `tool_choice: 'auto'`, `parallel_tool_calls: false` on pass 1; `tool_choice: 'none'` on pass 2), minimal `FlightProvider` async contract + mock adapter, strict Zod validation & single-tool allowlisting (`worker/tools/flightTools.ts`), bounded execution (max 1 tool call, max 2 inferences), per-inference atomic D1 quota reservation with localized deterministic fallback summary if daily quota hits 50/50 after tool execution, dynamic `Asia/Kolkata` reference clock in `systemPrompt`, and 45s frontend timeout for 2-inference turns.

## 4. Provisioned Cloudflare Resources & Bindings
Do **not** recreate, delete, or run remote migrations against these existing resources without explicit approval:
- `AI` — Workers AI binding.
- `VECTORIZE` — Vectorize index `air-india-policies` (`1024` dimensions, `cosine` metric; unused until RAG phase).
- `DB` — D1 database `air-india-db` (configured with `remote: false` and `migrations_dir: "migrations"` in `wrangler.jsonc`).
- `AI_INFERENCE_ENABLED` — Worker var defaulting to `"false"` in `wrangler.jsonc`.

## 5. Key Files & Responsibilities
- `wrangler.jsonc` — Worker entry, SPA static routing, bindings, and default `AI_INFERENCE_ENABLED: "false"`.
- `vite.config.ts` — React, Tailwind, Vitest, safe `VITE_CHAT_SERVICE_MODE` definition, and `@cloudflare/vite-plugin` (`remoteBindings: false` default; opt-in `CLOUDFLARE_REMOTE_AI=true` in `serve` mode).
- `shared/chatSchema.ts` — Strict Zod schemas (`chatRequestSchema`, `chatResponseSchema`), size constants, and inferred types.
- `migrations/0001_daily_usage.sql` — Local D1 schema for `daily_inference_usage`.
- `worker/index.ts` & `worker/routes/chat.ts` — Hono app mounting `/api/health`, `POST /api/chat` pipeline (`createChatRoutes`), JSON `404`, and safe `onError`.
- `worker/prompts/systemPrompt.ts` — `buildSystemPrompt(language, { now })` injecting current `Asia/Kolkata` date/tomorrow, flight tool rules, policy non-fabrication, and prompt-injection resistance.
- `worker/services/llmService.ts` — Bounded 1-or-2-pass Gemma 4 orchestration (`GEMMA_MODEL_ID`, `GEMMA_GENERATION_CONFIG`), per-inference quota hook, `<thought>`/`<thinking>` stripping, and safe metadata logging.
- `worker/tools/flightTools.ts` — `SEARCH_FLIGHTS_TOOL` definition, `validateSingleToolCall()`, allowlisted `executeAllowlistedToolCall()`, and localized `formatDeterministicFlightSummary()`.
- `worker/services/flightProvider.ts` — Minimal `FlightProvider` async interface and `createMockFlightProvider()` wrapping `searchFlights()`.
- `worker/data/flights.json`, `worker/data/airports.ts`, `worker/schemas/flightSchema.ts`, `worker/services/flightSearchService.ts` — 30 recurring simulated flights (`SIM-NNN`), English/Hindi airport aliases, Zod schemas, and pure `searchFlights()`.
- `worker/services/usageService.ts` — Atomic UTC daily reservation (`DAILY_INFERENCE_LIMIT = 50`), fail-closed error handling.
- `src/services/apiChatService.ts`, `src/services/chatService.ts`, `src/services/mockChatService.ts`, `src/services/chatController.ts` — Frontend HTTP client (`DEFAULT_CHAT_TIMEOUT_MS = 45_000`), mode selector, mock service, and session coordinator.

## 6. Current API & Tool Contracts
All HTTP API responses set `Cache-Control: no-store` and `Content-Type: application/json`.

- **`GET /api/health` (`200`):** `{"status":"ok","service":"maharaja-api","version":"0.1.0"}`
- **`POST /api/chat` (`200`):**
  - **Request (`<= 64 KiB`):** `{ "message": string (trimmed, 1..2000), "language": "en" | "hi", "history"?: Array<{ "role": "user" | "assistant", "content": string (trimmed, 1..1000) }> (max 6) }`, combined text `<= 8000` chars (`z.strictObject`).
  - **Response:** `{ "reply": string }` (internal `tool_calls`, `tool` messages, and `<thought>` tags are never exposed).
  - **Errors:** `400`, `413`, `415`, `429` (daily 50-attempt D1 limit on pass 1 or upstream AI quota), `502` (invalid model output, unknown tool, malformed tool args, or rogue multiple/second-pass tool calls), `503` (inference disabled, D1 failure, or AI provider unavailable), `500`.
- **Native Tool (`searchFlights`):**
  - **Arguments (`flightSearchArgsSchema`):** `{ origin: string, destination: string, date: string (YYYY-MM-DD) }`.
  - **Protocol:** Pass 1 uses `tools: [SEARCH_FLIGHTS_TOOL], tool_choice: 'auto', parallel_tool_calls: false`. If called, Worker appends `{ role: 'assistant', content, tool_calls: [call] }` + `{ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result) }` and runs Pass 2 with `tool_choice: 'none'`.

## 7. Gemma 4 & Per-Inference Quota Accounting
- **Model:** `@cf/google/gemma-4-26b-a4b-it` (`max_completion_tokens: 512`, `temperature: 0.3`, `stream: false`, `n: 1`, `chat_template_kwargs: { enable_thinking: false }`).
- **Per-Inference D1 Quota (`daily_inference_usage`):** Every `env.AI.run()` call independently reserves 1 atomic attempt against `DAILY_INFERENCE_LIMIT = 50` (1 attempt for normal/clarifying turns; 2 attempts for tool-assisted turns). If attempt #50 is consumed by Pass 1 and Pass 2 hits `DAILY_LIMIT_EXCEEDED` after verified `searchFlights` execution, the Worker returns `formatDeterministicFlightSummary(result, language)` (`HTTP 200`) without a second `AI.run` call. D1 storage errors always fail closed (`HTTP 503`).

## 8. Development Modes & Automated Test Status
- **Safe default (`npm run dev`):** Frontend selects `mockChatService`; Worker keeps `remoteBindings: false` and `AI_INFERENCE_ENABLED="false"`.
- **Opt-in real AI (`npm run dev:ai`):** Frontend selects `apiChatService`; Worker enables remote access **only** on `AI` (`DB` stays local; `VECTORIZE` stays disconnected) and sets `AI_INFERENCE_ENABLED="true"`. Production builds (`npm run build`) use `apiChatService` while preserving `AI_INFERENCE_ENABLED="false"` on the Worker.
- **Verified validation results:** `npm run lint` (0 errors), `npx tsc -p tsconfig.worker.json --noEmit` (0 errors), `npm test` (**8 test files, 63 passed tests** using mocked bindings/fetch only), and `npm run build` (client + worker bundles succeeded).

## 9. Architectural Restrictions, Limitations & Next Task
- **Key TS constraints:** `erasableSyntaxOnly: true` and `verbatimModuleSyntax: true` are active across all tsconfigs (avoid TS `enum` and parameter properties; use `import type`).
- **Known limitations:** Official Air India policy RAG (`VECTORIZE` + `@cf/baai/bge-m3`) is not yet implemented (policy questions currently receive a polite non-fabrication disclaimer); flight search covers simulated one-way direct routes across 6 airports without bookings; quota is 50 inferences/day globally; remote D1 migration and production `AI_INFERENCE_ENABLED` remain intentionally unapplied.
- **Next Task — Phase 4: Official Policy Ingestion & RAG Integration:** Build Cheerio ingestion/chunking pipeline, `@cf/baai/bge-m3` multilingual embeddings, Vectorize retrieval, and grounded citation answers in English and Hindi.
