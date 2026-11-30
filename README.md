# Maharaja — AI Assistant

An independent airline assistant for the **AI Champions Junior AI Engineer** technical exercise. It combines Gemma 4 conversational generation, RAG over indexed Air India policy documents, and deterministic simulated flight search in a bilingual (English/Hindi) web app.

**[Try the live demo](https://airline-chatbot.eavellonl.workers.dev)** · [API health](https://airline-chatbot.eavellonl.workers.dev/api/health)

> **Demo availability:** Hosted on Cloudflare's Free plan with a shared budget of 300 AI inference attempts per day, subject to Cloudflare's separate 10,000-Neuron daily allowance. RAG queries may consume multiple attempts. If either limit is reached, AI responses may be temporarily unavailable until the daily reset at 00:00 UTC.

> Independent assessment project, not affiliated with or endorsed by Air India. Flight data is simulated, and policy answers use previously indexed documents.

## Contents

| Section |
| --- |
| [Features](#features) |
| [Architecture & technology stack](#architecture-technology-stack) |
| [AI implementation](#ai-implementation) |
| [Local development](#local-development) |
| [Deployment & resource management](#deployment-resource-management) |
| [Testing, Benchmarks & Evaluation](#testing-benchmarks-evaluation) |
| [Exercise requirements coverage](#exercise-requirements-coverage) |
| [Repository structure](#repository-structure) |
| [Design decisions & limitations](#design-decisions-limitations) |
| [Technical references](#technical-references) |

## Features

- Policy Q&A via RAG (baggage, check-in, bookings, refunds and related services).
- Simulated flight search with structured cards (schedules, fares, cabin, aircraft, seats).
- Multi-turn context without treating model text as authoritative inventory.
- English and Hindi UI, suggestions and generation.
- SSE streaming, knowledge-base references when grounded, and graceful out-of-scope handling.

| Prompt | Demonstrates |
| --- | --- |
| What is the cabin baggage allowance for Economy Class? | Policy retrieval and references |
| Find flights from Delhi to Mumbai tomorrow. | Tool calling and flight cards |
| What about the 9:30 flight? *(same conversation)* | Multi-turn context and authoritative details |
| When does web check-in open and close? | Policy Q&A |
| Can you book a hotel for me? | Scope boundaries |
| केबिन बैगेज की सीमा क्या है? *(Hindi)* | Multilingual generation and retrieval |

Does not book flights/hotels, access passenger accounts, or provide live tracking.

## Architecture & technology stack

Frontend and API ship as one Cloudflare Worker with static assets (same-origin). The Worker owns models, tools, retrieval and quota; the browser owns presentation and conversation state.

| Component | Technology | Why |
| --- | --- | --- |
| Frontend | React, TypeScript, Vite, Tailwind CSS, Lucide | Typed UI, fast local iteration, consistent presentation |
| API | Hono on Cloudflare Workers | Edge-compatible routing with native bindings |
| Validation | Zod | Shared request, tool-argument and response schemas |
| LLM | Workers AI — `@cf/google/gemma-4-26b-a4b-it` | Native inference and tool calling |
| Embeddings | Workers AI — `@cf/baai/bge-m3` | Multilingual 1,024-d retrieval |
| Vector search | Cloudflare Vectorize | Managed cosine similarity |
| Persistence | Cloudflare D1 | Chunk text, checkpoints and atomic usage accounting |
| Data prep | TypeScript scripts, Cheerio | Inspectable HTML extraction and chunking |
| Streaming | SSE and Web Streams | Incremental delivery over HTTP |
| Tooling | npm, Wrangler, Vitest | Reproducible local workflows and deploy |

**Why Cloudflare?** Free-tier hosting of Workers, Workers AI, Vectorize and D1 in one platform; native bindings avoid application-managed API keys; same-origin static assets remove a separate backend. Trade-off: platform coupling and shared account quotas.

**Why Gemma 4?** Native Workers AI support for conversation and tool calling lets one model handle routing, general chat and grounded policy answers; BGE-M3 adds multilingual embeddings for EN/HI retrieval against a primarily English corpus. Trade-off: hosted latency, availability and quotas—no cross-provider benchmark was run, so this is a practical choice, not a superiority claim.

## AI implementation

A bilingual system prompt sets the Maharaja persona, language, domain limits and grounding rules. The first model call either answers directly or selects an allowlisted tool. Arguments are Zod-validated on the server; unknown or malformed calls fail closed.

| Intent | Path | Typical AI attempts |
| --- | --- | ---: |
| General / out-of-scope | Direct LLM reply | 1 |
| Flight search | `searchFlights` → deterministic cards | 1 |
| Flight details | `getFlightDetails` → authoritative attributes | 1 |
| Policy | Embed + retrieve + grounded generation | 3 |

Attempts include embeddings. Counts are typical, not guaranteed per request.

### Flight search and grounding

Thirty recurring simulated schedules across DEL, BOM, BLR, LHR, JFK and DXB. Search checks airport pair, date (India time zone for relative dates), operating days and availability. Unsupported routes are distinct from supported routes with no flights that day.

History is bounded (up to six prior messages) and not persisted across sessions. **SIM-102 regression:** a contextual follow-up once invented fares/aircraft/seats because cards were not in text history. Fix: resolve identity with `getFlightDetails`, validate server-side, and re-render authoritative cards. Tests include poisoned client history. The LLM is never the source of truth for inventory attributes.

### RAG pipeline

```mermaid
flowchart LR
    A[Official policy and FAQ pages] --> B[Extract and normalize]
    B --> C[Structure-aware chunks]
    C --> D[Stable IDs and content hashes]
    D --> E[BGE-M3 embeddings]
    E --> F[(Vectorize)]
    D --> G[(D1 text and metadata)]
```

Corpus: **14 source documents, 356 chunks** (structure-aware chunking, ~1,800 chars target / 2,400 soft max). Embeddings are 1,024-d BGE-M3 in Vectorize (`air-india-policies`, cosine, namespace `air-india-policies-v1`); D1 stores canonical text. Stable IDs and content hashes keep Vectorize and D1 aligned.

At query time: embed → cosine retrieve → hydrate/validate from D1 → bounded context (up to five chunks) → Gemma 4 in the selected language. Experimental reranking improved one cabin-baggage rank but worsened overall Hit@1/MRR on four fixtures, so production keeps **vector-only** (`POLICY_RETRIEVAL_RERANK_ENABLED=false`).

Knowledge-base references are retrieved documents attached only when retrieval succeeds and a valid internal grounding indicator is present—they are **not** claim-level citations. Retrieved text and client history are untrusted.

**Content reuse:** Air India owns the source pages. Substantial extracts are not in this repo or public assets; the demo uses a private Cloudflare store. Assessment use and source links do not grant redistribution permission.

### Streaming and API

| Endpoint | Purpose |
| --- | --- |
| `GET /api/health` | Health check |
| `POST /api/chat` | Non-streaming chat |
| `POST /api/chat/stream` | SSE chat |

Requests carry `message`, `language` (`en`/`hi`) and `history`. SSE emits typed status, text delta, sources, flight results, completion and error events. Policy text can stream progressively; deterministic flight replies may arrive as one text delta plus structured results. Client cancel does not prove upstream inference cancel.

## Local development

**Prerequisites:** Node.js 22 (developed on 22.19.0) and npm.

To use the **deployed** application with live AI (no local setup), open the public demo: [https://airline-chatbot.eavellonl.workers.dev](https://airline-chatbot.eavellonl.workers.dev) ([API health](https://airline-chatbot.eavellonl.workers.dev/api/health)). Visitors do not authenticate; the Worker uses native Cloudflare bindings. Usage is subject to the shared daily inference budget described above.

### Offline mock mode (recommended for code review)

```bash
npm ci
npm run dev
```

Open the Vite URL (normally <http://localhost:5173>). Default **mock mode** is a local UI-only workflow: it does **not** connect to Workers AI, Vectorize or the production backend, and needs no Cloudflare account, API keys, `.env` file or restricted corpus. Mock replies are placeholders for interface testing, not evidence of live model or retrieval quality.

```bash
npm test
npm run lint
npm run build
npm run eval:llm
```

`build` includes TypeScript compilation. Offline `eval:llm` runs the harness without hosted models.

### Optional remote AI development

Infrastructure-owner path (not required for source review). To run the **real** hosted AI backend from a local Vite session (`npm run dev:ai`), you must authenticate with Wrangler OAuth against a Cloudflare account that already has access to Workers AI and this project’s Vectorize/D1 resources:

```bash
npx wrangler login
npx wrangler whoami
npm run db:migrate:local
npm run dev:ai
```

`dev:ai` uses remote AI + Vectorize with **local D1**. The Wrangler session is stored outside the repository; production uses native `AI` / `VECTORIZE` / `DB` bindings (no application-managed LLM API keys). Logging in alone does not grant access to the deployed demo’s private corpus. A clean clone lacks restricted corpus text, so full RAG is not available out of the box.

## Deployment & resource management

```bash
npx wrangler whoami
npm run build
npx wrangler deploy --dry-run
npx wrangler deploy
```

Edit source `wrangler.jsonc` (not generated `dist/…`). Production: D1 `air-india-db`, Vectorize `air-india-policies` (cosine, 1,024 dims).

| Variable | Value | Purpose |
| --- | --- | --- |
| `AI_INFERENCE_ENABLED` | `true` | Inference gate |
| `DAILY_INFERENCE_LIMIT` | `300` | Shared daily AI-attempt budget |
| `POLICY_RETRIEVAL_RERANK_ENABLED` | `false` | Vector-only retrieval |

Safety: atomic D1 reservation (fail-closed), request/history/tool validation, per-isolate concurrency cap, filtered internal markers. Set `AI_INFERENCE_ENABLED=false`, rebuild and redeploy to disable chat (health stays up; chat returns 503). No per-IP rate limit, auth or CAPTCHA—one visitor can exhaust the shared budget.

| Limit | Daily | Scope |
| --- | ---: | --- |
| Application AI attempts | 300 | All Maharaja visitors |
| Workers AI Neurons | 10,000 | Whole Cloudflare account |

General chat and flight tools typically cost **1** attempt; RAG typically **3**. Budgets reset at 00:00 UTC. Neurons may exhaust before the app counter. This is a safeguard, not a guarantee of 300 successful questions. See [Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/).

## Testing, Benchmarks & Evaluation

The project includes dedicated benchmarks for RAG retrieval quality, LLM response behavior, latency, and streaming integrity, supporting evidence-based engineering decisions and regression detection.

Historical snapshots—not a guarantee on future prompts. Deterministic checks ≠ semantic accuracy. Detail: [docs/EVALUATION.md](docs/EVALUATION.md).

### Automated Tests & Mock Evaluation

| Check | Result |
| --- | --- |
| Full regression (last confirmed) | **320** tests / **43** files; lint, `tsc` and build OK |
| Offline mock LLM eval | **24/24** graded turns |

### RAG Retrieval Benchmark

Four labeled queries:

| Configuration | Hit@1 | Hit@3 | Hit@5 | MRR |
| --- | ---: | ---: | ---: | ---: |
| Vector-only | 0.75 | 0.75 | 1.00 | 0.8125 |
| Experimental rerank | 0.50 | 0.75 | 1.00 | 0.6875 |

Mean retrieval latency in the preserved comparison ≈ **2.27 s**. Sample too small to generalize (including Hindi).

### LLM Performance Benchmark

Local API + hosted AI; independent runs—do not combine:

| Run | Deterministic / graded | Mean TTFT | Mean total | Attempts | Stream integrity |
| --- | ---: | ---: | ---: | ---: | ---: |
| Earlier baseline | 19/20 | 4.89 s | 9.48 s | 38 | 20/20 |
| Full baseline | 21/24 | 1.85 s | 2.58 s | 40 | 24/24 |
| Targeted regression | 8/9 | 2.86 s | 2.86 s | 11 | 9/9 |
| Unsupported-route retest | 1/1 | 1.50 s | 1.50 s | 1 | 1/1 |

The unsupported-route retest passed **24** deterministic checks after an SSE flight-result consistency fix. Evaluator coverage: keywords/structure, stream integrity, tool-path status, inference counts, source presence, marker leak, structured flights—not semantic accuracy. Manual rubric exists; comprehensive human grading is incomplete.

### Production Smoke Tests

**30 Nov 2026 — 7 PASS, 1 PARTIAL, 0 fail.** PARTIAL = web check-in timings OK but no references shown (cause untraced). Includes DEL–BOM search, SIM-102 follow-up, cabin RAG EN/HI, hotel refusal.

## Exercise requirements coverage

| Level | Requirement | Status |
| --- | --- | --- |
| Core | Web interface | Implemented |
| Core | LLM integration | Implemented — Workers AI |
| Core | Conversation context | Implemented — bounded recent history |
| Core | Air India persona | Implemented — independent airline assistant |
| Core | Live deployment | Implemented — public Workers URL |
| Core | Documentation | This README |
| Expected | RAG system | Implemented — indexed policies and FAQs |
| Expected | Flight search | Implemented — deterministic mock provider |
| Expected | Intent handling | Implemented — model routing and validated tools |
| Bonus | Benchmarks/evaluation | Partial — automated/retrieval/latency; full semantic review pending |
| Bonus | Real Air India data | Implemented for assessment — reuse restrictions apply |
| Bonus | Streaming responses | Implemented — SSE |
| Bonus | Multi-language | Implemented — English and Hindi |
| Bonus | Professional UI | Implemented — responsive airline-inspired design |
| Bonus | Error handling | Implemented — validation, quota, tool and API paths |

## Repository structure

| Path | Role |
| --- | --- |
| `src/` | React UI, state, client API, i18n |
| `src/config/suggestions.ts` | Bilingual starter questions |
| `worker/` | Hono API, prompts, tools, services |
| `worker/data/flights.json` | Simulated schedules |
| `shared/` | Cross-boundary Zod contracts |
| `scripts/rag/`, `scripts/eval/`, `data/eval/` | Ingest/eval harness and baselines |
| `migrations/`, `wrangler.jsonc` | D1 schema and Worker bindings |
| `docs/` | Screenshot, evaluation notes |

Restricted corpus, local D1 state and credentials are gitignored.

## Design decisions & limitations

| Decision | Benefit / trade-off |
| --- | --- |
| Native Cloudflare stack | One free-tier platform, no app LLM keys; provider coupling |
| Explicit tool orchestration | Inspectable control flow; more custom validation than a large agent framework |
| Deterministic flight fixtures | Repeatable authoritative attributes; no live inventory or booking |
| Vectorize + D1 | Semantic search vs canonical text; IDs/hashes must stay synced |
| Bounded history | Lower tokens; older context can be lost |
| Vector-only ranking + conditional refs | Backed by small eval; refs may be wrong/absent, not claim-level |
| Mock-by-default + global quota | Easy review; mock ≠ live; one visitor can drain capacity |

**Limitations:** simulated flights; short history; hosted model variance; references ≠ claim citations; incomplete semantic grading; shared quotas without per-IP limits; corpus reuse restrictions and freshness. **Next:** larger bilingual/semantic eval, claim-level grounding, stronger long-context routing, authorized refresh of policy data, abuse controls, optional real flight provider, bundle splitting.

## Technical references

- [Cloudflare Workers](https://developers.cloudflare.com/workers/)
- [Cloudflare Workers AI](https://developers.cloudflare.com/workers-ai/)
- [Workers AI pricing and quotas](https://developers.cloudflare.com/workers-ai/platform/pricing/)
- [Cloudflare Vectorize](https://developers.cloudflare.com/vectorize/)
- [Cloudflare D1](https://developers.cloudflare.com/d1/)
- [Cloudflare Wrangler](https://developers.cloudflare.com/workers/wrangler/)
- [Hono](https://hono.dev/docs/) · [React](https://react.dev/) · [Zod](https://zod.dev/)
- [Air India official website](https://www.airindia.com/)
- [Evaluation notes](docs/EVALUATION.md)
