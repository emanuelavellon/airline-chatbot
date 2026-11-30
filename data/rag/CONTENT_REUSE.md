# Content Reuse Notes — Air India Public Pages

## Verification date
Recorded automatically at collection time in `documents.json` / `extraction-report.json` (`contentReuse.verifiedAt`).

## Official terms reviewed
- Terms of Use: https://www.airindia.com/in/en/terms-and-condition.html
- robots.txt: https://www.airindia.com/robots.txt

## Findings
1. **robots.txt** (User-agent: `*`) does **not** disallow the Phase 4.1 policy / FAQ / manage / contact paths listed in `sources.json`.
2. **Terms of Use** state that intellectual property in the website and its contents belongs to Air India Limited.
3. The Terms prohibit (among other actions) copying, reproducing, storing, distributing, creating derivative works, data mining, robots/scrapers, and downloading information for another party **without prior written permission**.
4. Therefore: **substantial source content must not be published or redistributed** from this repository as a content product.

## Assessment handling
- Local structured extracts and derived RAG chunks may be retained **only** for this educational technical assessment and downstream local RAG prototyping.
- Every stored document/chunk file records `contentReuse.status = restricted_local_assessment_only` and `mayPublishSubstantialContent = false`.
- Generated local artifacts (`documents.json`, `chunks.json`, HTML snapshots, reports) stay gitignored.
- Phase 4.3.1 may embed `embeddingText` and upsert **compact Vectorize metadata** (chunk/document IDs, title, category, source URL, content hash) plus store full authorized text in **local D1** for retrieval by chunk ID.
- Phase 4.3.2 remote smoke validation must use **original synthetic fixtures only** (`data/rag/smoke-synthetic-chunks.json`, namespace `smoke-4-3-2`). It must **not** transfer restricted official Air India chunk text.
- Live remote smoke requires `RAG_SMOKE_LIVE=true` + `CLOUDFLARE_REMOTE_AI=true`.
- Phase 4.3.3 full official-corpus ingest uses namespace `air-india-policies-v1` (isolated from smoke) and requires `RAG_INGEST_LIVE=true` + `RAG_CORPUS_INGEST_AUTHORIZED=true` + `CLOUDFLARE_REMOTE_AI=true` after content-reuse review. Do not republish substantial website text as a content product.
- Phase 7.1.2.2 remote D1 corpus sync (text hydrate only; no embeddings / Vectorize mutation) requires `RAG_D1_REMOTE_SYNC_AUTHORIZED=true` + `RAG_CORPUS_INGEST_AUTHORIZED=true` + `--remote-write`. It syncs the existing 356 production chunks into the existing `air-india-db` only. Do not upload smoke fixtures, usage counters, or historical checkpoints. Do not log or publish substantial chunk body text.
- Phase 4.3.4 retrieval eval fixtures (`retrieval-eval-fixtures.json`) may list chunk IDs and short answer-bearing phrases only. Live eval requires `RAG_RETRIEVAL_EVAL_LIVE=true` + `RAG_CORPUS_INGEST_AUTHORIZED=true` + `CLOUDFLARE_REMOTE_AI=true`. Do not embed substantial policy extracts in fixtures or published reports.
- Phase 6.1 LLM eval dataset (`data/eval/llm-eval-dataset.json`) may list short keyword anchors and document IDs only. Live LLM eval requires `LLM_EVAL_LIVE=true` against an already-approved `dev:ai` chat endpoint and must respect `LLM_EVAL_BUDGET` / daily inference limits. Do not republish substantial website text in eval reports.
- Always attribute the official `sourceUrl`. Prefer linking users to the live official page.
- Do **not** bypass access controls, CAPTCHAs, or robots directives.
- Do **not** query booking forms, web check-in, or live flight-status APIs for passenger data.

## Publication rule
If substantial Air India website text needs to leave this private assessment context, obtain **express written permission** from Air India first. Until then, treat stored extracts and chunks as restricted local working data.
