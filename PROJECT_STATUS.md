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
- TypeScript project references strictly isolate browser DOM types (`tsconfig.app.json` -> `src/`), Node build config (`tsconfig.node.json` -> `vite.config.ts`), and Worker runtime types (`tsconfig.worker.json` -> `worker/`, `shared/`, `worker-configuration.d.ts`).
- **Important current state:** Backend `POST /api/chat` is complete and verified, while the React UI in `src/` still calls `mockChatService` until Phase 2.3 wires them together.

## 3. Completed Phases
- **Phase 1 — Frontend Chat Interface (Complete):** Responsive burgundy/crimson/ivory/gold UI, custom `BrandMark` monogram, persistent independent-demo disclaimers, sidebar/mobile drawer with suggested questions, English/Hindi selector (`en`/`hi`), `Namaste` welcome state, plain-text user bubbles vs. sanitized Markdown assistant bubbles, auto-scroll, loading/error/retry states, keyboard accessibility, and isolated `ChatService` interface backed by `mockChatService`.
- **Phase 2.1 — Cloudflare Backend Foundation (Complete):** Git secret hygiene (`.gitignore`), `wrangler.jsonc`, generated `worker-configuration.d.ts`, isolated `tsconfig.worker.json`, unified `@cloudflare/vite-plugin` workflow, `GET /api/health`, and JSON `404`/`500` handlers.
- **Phase 2.2 — Workers AI LLM Integration (Complete):** Shared Zod contract (`shared/chatSchema.ts`), concise bilingual `systemPrompt`, typed Gemma 4 `llmService`, atomic D1 daily quota `usageService` + local migration, and `POST /api/chat` route with opt-in remote AI gate.
  - **Manually verified results:**
    - Real Gemma 4 inference via `POST /api/chat` (`npm run dev:ai`) returned **HTTP 200**.
    - Model output respected the system prompt and independent demonstration disclaimer.
    - Local D1 (`daily_inference_usage`) recorded `attempt_count = 1`.

## 4. Provisioned Cloudflare Resources & Bindings
Do **not** recreate, delete, or run remote migrations against these existing resources without explicit approval:
- `AI` — Workers AI binding.
- `VECTORIZE` — Vectorize index `air-india-policies` (`1024` dimensions, `cosine` metric; unused until RAG phase).
- `DB` — D1 database `air-india-db` (configured with `remote: false` and `migrations_dir: "migrations"` in `wrangler.jsonc`).
- `AI_INFERENCE_ENABLED` — Worker var defaulting to `"false"` in `wrangler.jsonc`.

## 5. Key Files & Responsibilities
- `wrangler.jsonc` — Worker entry, SPA static routing, bindings, and default `AI_INFERENCE_ENABLED: "false"`.
- `vite.config.ts` — React, Tailwind, Vitest, and `@cloudflare/vite-plugin` (`remoteBindings: false` default; opt-in `CLOUDFLARE_REMOTE_AI=true` in `serve` mode).
- `shared/chatSchema.ts` — Strict Zod schemas (`chatRequestSchema`, `chatResponseSchema`), size constants, and inferred types.
- `migrations/0001_daily_usage.sql` — Local D1 schema for `daily_inference_usage`.
- `worker/index.ts` — Hono app mounting `/api/health`, `chatRoutes`, JSON `404`, and safe `onError`.
- `worker/routes/chat.ts` — `POST /api/chat` pipeline (size/type checks -> Zod -> enablement gate -> D1 quota -> prompt -> Gemma 4 -> response validation).
- `worker/prompts/systemPrompt.ts` — Concise `buildSystemPrompt(language)` enforcing persona, language, non-fabrication, and prompt-injection resistance.
- `worker/services/llmService.ts` — `GEMMA_MODEL_ID`, `GEMMA_GENERATION_CONFIG`, output validation, `<thought>`/`<thinking>` stripping, and safe operational logging.
- `worker/services/usageService.ts` — Atomic UTC daily reservation (`DAILY_INFERENCE_LIMIT = 50`), fail-closed error handling.
- `src/services/chatService.ts` & `src/services/mockChatService.ts` — Frontend `ChatService` interface (currently bound to `createMockChatService()`).
- `src/hooks/useChat.ts` & `src/types/chat.ts` — Frontend conversation state (`AbortController`, retry, clear) and UI types.
- `src/i18n/translations.ts` — English and Hindi UI strings (currently includes static `mockNotice` text).

## 6. Current API Contracts
All API responses set `Cache-Control: no-store` and `Content-Type: application/json`.

- **`GET /api/health` (`200`):** `{"status":"ok","service":"maharaja-api","version":"0.1.0"}`
- **`POST /api/chat` (`200`):**
  - **Request (`<= 64 KiB`):** `{ "message": string (trimmed, 1..2000), "language": "en" | "hi", "history"?: Array<{ "role": "user" | "assistant", "content": string (trimmed, 1..1000) }> (max 6) }`, combined text `<= 8000` chars. Unknown fields, `system`/`tool` roles, model IDs, and generation params are rejected (`z.strictObject`).
  - **Response:** `{ "reply": string }`
  - **Errors:** `400` (malformed JSON / Zod validation), `413` (`> 64 KiB`), `415` (non-JSON `Content-Type`), `429` (daily 50-attempt limit or upstream AI quota), `502` (invalid/empty model output), `503` (inference disabled, D1 unavailable, or AI provider unavailable), `500` (unexpected internal error).
  - **Frontend contract note for Phase 2.3:** `src/types/chat.ts` currently passes `{ messages: [{ role, content }, ...], language }` into `ChatService.sendMessage()`. The HTTP adapter in Phase 2.3 must map the latest user turn to `message` and up to the 6 preceding turns (clamped/validated to `<= 1000` chars) to `history`.

## 7. Gemma 4 & Quota Protection Details
- **Model:** `@cf/google/gemma-4-26b-a4b-it` (`ChatCompletionsOutput` schema -> `choices[0].message.content`).
- **Config:** `max_completion_tokens: 512`, `temperature: 0.3`, `stream: false`, `n: 1`, `chat_template_kwargs: { enable_thinking: false }`. No retries or fallbacks; strips any residual `<thought>`/`<thinking>` blocks; logs metadata only (never message text or raw provider errors).
- **D1 Quota (`daily_inference_usage`):** Single atomic SQLite `INSERT ... ON CONFLICT(usage_date) DO UPDATE ... WHERE attempt_count < 50 RETURNING attempt_count` keyed by UTC `YYYY-MM-DD`. Reserves conservatively before `env.AI.run()`, stores zero PII/messages, and fails closed (`503`) if D1 errors. Local migration command: `npm run db:migrate:local`.

## 8. Development Modes & Automated Test Status
- **Safe default (`npm run dev`):** `remoteBindings: false` and `AI_INFERENCE_ENABLED="false"`; `POST /api/chat` returns `503` and cannot invoke remote AI.
- **Opt-in real AI (`npm run dev:ai`):** Sets `CLOUDFLARE_REMOTE_AI=true` (`serve` only), enabling remote access **only** on `AI` (`DB` stays local; `VECTORIZE` stays disconnected) and setting `AI_INFERENCE_ENABLED="true"`. Production builds (`npm run build`) always retain `AI_INFERENCE_ENABLED="false"`.
- **Verified validation results:** `npm run lint` (0 errors), `npx tsc -p tsconfig.worker.json --noEmit` (0 errors), `npm test` (**4 test files, 30 passed tests** using mocked bindings only), and `npm run build` (client + worker bundles succeeded).

## 9. Architectural Restrictions, Limitations & Next Task
- **Key TS constraints:** `erasableSyntaxOnly: true` and `verbatimModuleSyntax: true` are active across all tsconfigs (avoid TS `enum` and parameter properties; use `import type`).
- **Known limitations:** Quota is 50 attempts/day globally (no per-IP rate limit yet); remote D1 migration and production `AI_INFERENCE_ENABLED` remain intentionally unapplied; `src/i18n/translations.ts` still displays static `mockNotice`; RAG (`VECTORIZE` + `@cf/baai/bge-m3`) and simulated flight search are not yet implemented.
- **Next Task — Phase 2.3: Frontend Integration:** Connect the existing React UI to `POST /api/chat` via `ChatService` (preserving optional local mock fallback, `AbortSignal` support, UI styling, and accurate mode/error messaging) without implementing RAG or flight search yet.
