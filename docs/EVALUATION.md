# Evaluation notes — Maharaja

Supplementary detail for the main [README](../README.md) testing section. Metrics below are historical snapshots. Deterministic automated checks are **not** semantic accuracy, relevance or claim-level grounding.

## Offline regression

Last confirmed full run: **320** passing tests across **43** files, plus lint, TypeScript build and production build. Coverage includes validation, flight tools, history handling, quota logic, retrieval/ingestion utilities, stream parsing/integrity, evaluator behavior and D1 synchronization.

Offline mocked LLM evaluation: **24/24** graded turns (harness only; no hosted models).

## Retrieval evaluation

Four labeled queries. Hit@K = expected chunk in top K; MRR = mean reciprocal rank of first expected hit.

| Configuration | Hit@1 | Hit@3 | Hit@5 | MRR |
| --- | ---: | ---: | ---: | ---: |
| Vector-only baseline | 0.75 | 0.75 | 1.00 | 0.8125 |
| Experimental reranking | 0.50 | 0.75 | 1.00 | 0.6875 |

Preserved comparison mean latency ≈ **2.27 s** (`meanLatencyMs` 2271.75). Rerank improved cabin-baggage rank on one query and worsened another; production remains vector-only. Sample is too small to generalize, including Hindi retrieval.

## Live LLM evaluation

Independent runs against a local API with real hosted AI. Different datasets/check definitions—**do not** merge into one pass rate.

| Run | Deterministic / graded | Mean TTFT | Mean total | Attempts | Stream integrity |
| --- | ---: | ---: | ---: | ---: | ---: |
| Earlier live baseline | 19/20 | 4.89 s | 9.48 s | 38 | 20/20 |
| Full live baseline | 21/24 | 1.85 s | 2.58 s | 40 | 24/24 |
| Targeted regression | 8/9 | 2.86 s | 2.86 s | 11 | 9/9 |
| Unsupported-route retest | 1/1 | 1.50 s | 1.50 s | 1 | 1/1 |

TTFT = time to first text delta (not necessarily one token).

### Regression narrative (condensed)

1. Full baseline exposed weak flight-output grading and contextual follow-up behavior.
2. Evaluator was improved for structured flight payloads and clarification vs direct answers.
3. Targeted run found an SSE bug: missing intermediate `flight_results` on an unsupported route while `done` carried a valid failure.
4. Producer fix; one-case live retest passed all **24** deterministic checks—evidence for that fix only, not a full-suite rerun.

### What the evaluator measures

Keyword/structure matches, stream integrity, status-based tool-path indicators, inference counts, source presence, internal marker leakage, structured flight data. Manual review rubric: `data/eval/MANUAL_REVIEW_RUBRIC.md`. Comprehensive human grading remains incomplete. No paid LLM-as-judge.

Live opt-in: `npm run eval:llm:estimate`, then `LLM_EVAL_LIVE=true npm run eval:llm -- --live` with a healthy local AI API, matching retrieval data for policy cases, and sufficient budget.

## Production smoke — 30 November 2026

Manual primary-criterion observations: **7 PASS, 1 PARTIAL, 0 fail**.

| Scenario | Result | Notes |
| --- | --- | --- |
| General chat / persona | PASS | Scope and simulated-flight disclosure |
| DEL–BOM search | PASS | Expected identities and relative date |
| 09:30 follow-up | PASS | SIM-102; ten visible attributes matched |
| Economy cabin baggage | PASS | 7 kg; references shown |
| Web check-in | PARTIAL | Timings OK; **no references** (cause untraced) |
| International baggage | PASS | No invented universal allowance; refs shown |
| Hotel booking | PASS | Scope refusal |
| Hindi cabin baggage | PASS | Expected weights + reference |

Application attempt counts and Cloudflare Neuron usage are independent scopes and must not be divided into a per-request cost. Detailed counter readings remain in `PROJECT_STATUS.md` §25–§26.
