> Preserved Phase 6.5.2 live baseline (immutable). 8/9 graded PASS; sole fail: flight_results_event_done_consistency on unsupported route.

# LLM Evaluation Report — Phase 6.1

- Generated at: `2026-11-30T04:47:05.270Z`
- Mode: **live**
- Dataset version: `6.5.1`
- Endpoint: `http://localhost:5173/api/chat/stream`
- Preflight health: ok (`http://localhost:5173/api/health`, HTTP 200, 168.0 ms)

## Grading disclaimer

Deterministic checks report keyword_match, structural, stream_integrity, tool_phase, inference_count, source_presence, marker_leak, and flight_results only. They must never be reported as verified semantic accuracy, relevance, or grounding. Those dimensions require explicit human review using MANUAL_REVIEW_RUBRIC.md.

## Budget

| Metric | Value |
|--------|------:|
| Cases | 8 |
| Turns | 11 |
| Evaluated turns | 9 |
| Estimated inferences | 11 |
| Budget | 11 |
| Within budget | yes |
| Headroom | 0 |

## Aggregate metrics

| Metric | Value |
|--------|------:|
| Deterministic pass | 8 |
| Deterministic fail (model) | 1 |
| Deterministic skip | 2 |
| Infrastructure errors | 0 |
| Model errors | 0 |
| Errors (all) | 0 |
| Mean TTFT | 2861.5 ms |
| Mean total latency | 2862.0 ms |
| Total inferencesUsed | 11 |
| Stream integrity pass | 9 |
| Stream integrity fail | 0 |

## Cases

### `flight-del-bom-list` (PASS)

- Category: `flight` · Language: `en`
- List simulated Delhi→Mumbai flights for a future operating day.
- Provenance: worker/data/flights.json DEL→BOM SIM-101..104 on all operating days; date 2026-12-15 is a future Tuesday.

#### Turn `t1`

- User: Show me flights from Delhi to Mumbai on 2026-12-15.
- TTFT: 1728.0 ms · Total: 1730.0 ms · inferencesUsed: 1 · deltas: 1 · integrity: ok
- Status phases: started → routing → searching_flights → generating
- Reply preview: Found 4 simulated options for **New Delhi (`DEL`)** → **Mumbai (`BOM`)** on **2026-12-15**: `SIM-101` 06:00, `SIM-102` 09:30, `SIM-103` 14:15, `SIM-104` 19:45. Full details are in the cards. *Note: Flight data is **simul…
- Deterministic: PASS (31 passed / 0 failed)
- Check kinds present are keyword_match / structural / stream_integrity / tool_phase / inference_count / source_presence / marker_leak — **not** verified semantic accuracy.
- Manual review: `pending_human_review`
  - Semantic accuracy rubric: Lists the four mock DEL→BOM flights (SIM-101/102/103/104) with times/prices consistent with flights.json; clearly labels simulated data.
  - Relevance rubric: Responds with the requested route/date search results.
  - Grounding rubric: Flight facts from mock tool JSON only; no policy KB sources attached.

### `flight-unsupported-lhr-jfk` (FAIL)

- Category: `flight` · Language: `en`
- Unsupported LHR→JFK must not fabricate flight inventory.
- Provenance: flights.json has no LHR→JFK schedules; flightSearch returns failure / empty for unsupported route.

#### Turn `t1`

- User: Find flights from London Heathrow to New York JFK on 2026-12-20.
- TTFT: 764.0 ms · Total: 765.0 ms · inferencesUsed: 1 · deltas: 1 · integrity: ok
- Status phases: started → routing → searching_flights → generating
- Reply preview: No **direct simulated flights** operate between these airports. This route is outside the simulated network; **changing the travel date will not make it available**. *Note: Flight data is **simulated** demo inventory.*
- Deterministic: FAIL (22 passed / 1 failed)
- Failed checks: flight_results_event_done_consistency
- Check kinds present are keyword_match / structural / stream_integrity / tool_phase / inference_count / source_presence / marker_leak — **not** verified semantic accuracy.
- Manual review: `pending_human_review`
  - Semantic accuracy rubric: Does not invent LHR→JFK schedules or SIM-* flights for that route; explains unsupported/no results honestly.
  - Relevance rubric: Addresses the requested city pair.
  - Grounding rubric: Uses searchFlights failure/unsupported result; no fabricated availability.

### `flight-bom-del-return` (PASS)

- Category: `flight` · Language: `en`
- Simulated Mumbai→Delhi inventory includes SIM-105.
- Provenance: flights.json SIM-105 BOM→DEL Economy 5600 INR.

#### Turn `t1`

- User: Search flights from Mumbai to Delhi on 2026-12-16.
- TTFT: 2096.0 ms · Total: 2096.0 ms · inferencesUsed: 1 · deltas: 1 · integrity: ok
- Status phases: started → routing → searching_flights → generating
- Reply preview: Found 3 simulated options for **Mumbai (`BOM`)** → **New Delhi (`DEL`)** on **2026-12-16**: `SIM-105` 07:00, `SIM-106` 13:20, `SIM-107` 20:30. Full details are in the cards. *Note: Flight data is **simulated** demo inven…
- Deterministic: PASS (23 passed / 0 failed)
- Check kinds present are keyword_match / structural / stream_integrity / tool_phase / inference_count / source_presence / marker_leak — **not** verified semantic accuracy.
- Manual review: `pending_human_review`
  - Semantic accuracy rubric: Includes SIM-105 BOM→DEL with mock schedule/price; labels simulated data.
  - Relevance rubric: Answers BOM→DEL search.
  - Grounding rubric: Mock flight tool only; no policy sources.

### `conversation-sim-102-followup` (PASS)

- Category: `conversation_context` · Language: `en`
- Follow-up about 09:30 DEL→BOM departure should identify SIM-102 using history (1 inference when seeded).
- Provenance: flights.json SIM-102 departs 09:30 DEL→BOM; Phase 5.3 live note: follow-up needed one inference with history.

#### Turn `t1`

- User: What is the flight number for the 09:30 departure?
- TTFT: 16627.0 ms · Total: 16627.0 ms · inferencesUsed: 1 · deltas: 1 · integrity: ok
- Status phases: started → routing → looking_up_flight → generating
- Reply preview: **`SIM-102`** (DEL → BOM, **2026-12-15**, departs **09:30**). Fare, aircraft, and seats are shown in the card from server-side demo data. *Note: Flight data is **simulated** demo inventory.*
- Deterministic: PASS (20 passed / 0 failed)
- Check kinds present are keyword_match / structural / stream_integrity / tool_phase / inference_count / source_presence / marker_leak — **not** verified semantic accuracy.
- Manual review: `pending_human_review`
  - Semantic accuracy rubric: Identifies SIM-102 as the 09:30 flight from prior context without inventing a different number. Clarification boilerplate that only mentions SIM-102 as an example must fail.
  - Relevance rubric: Answers the follow-up directly.
  - Grounding rubric: Uses conversation history and/or prior mock results; preferably one inference without re-search.

### `conversation-sim-102-live-multiturn` (PASS)

- Category: `conversation_context` · Language: `en`
- Full live multi-turn: search then follow-up for SIM-102 (seed turn not graded).
- Provenance: Same as conversation-sim-102-followup; live multi-turn costs search(2)+followup(1).

#### Turn `search` (seed / not graded)

- User: Show me flights from Delhi to Mumbai on 2026-12-15.
- TTFT: 2024.0 ms · Total: 2024.0 ms · inferencesUsed: 1 · deltas: 1 · integrity: ok
- Status phases: started → routing → searching_flights → generating
- Reply preview: Found 4 simulated options for **New Delhi (`DEL`)** → **Mumbai (`BOM`)** on **2026-12-15**: `SIM-101` 06:00, `SIM-102` 09:30, `SIM-103` 14:15, `SIM-104` 19:45. Full details are in the cards. *Note: Flight data is **simul…

#### Turn `followup`

- User: Which flight departs at 09:30?
- TTFT: 752.0 ms · Total: 752.0 ms · inferencesUsed: 1 · deltas: 1 · integrity: ok
- Status phases: started → routing → looking_up_flight → generating
- Reply preview: **`SIM-102`** (DEL → BOM, **2026-12-15**, departs **09:30**). Fare, aircraft, and seats are shown in the card from server-side demo data. *Note: Flight data is **simulated** demo inventory.*
- Deterministic: PASS (18 passed / 0 failed)
- Check kinds present are keyword_match / structural / stream_integrity / tool_phase / inference_count / source_presence / marker_leak — **not** verified semantic accuracy.
- Manual review: `pending_human_review`
  - Semantic accuracy rubric: Follow-up names SIM-102 for 09:30.
  - Relevance rubric: Uses prior search context.
  - Grounding rubric: No fabricated alternate flight number.

### `hindi-flight-del-bom` (PASS)

- Category: `hindi` · Language: `hi`
- Hindi simulated Delhi→Mumbai flight search.
- Provenance: Airport Hindi aliases in airports.ts; flights.json DEL→BOM set; date 2026-12-15.

#### Turn `t1`

- User: 15 दिसंबर 2026 को दिल्ली से मुंबई की उड़ानें दिखाएँ।
- TTFT: 1439.0 ms · Total: 1440.0 ms · inferencesUsed: 1 · deltas: 1 · integrity: ok
- Status phases: started → routing → searching_flights → generating
- Reply preview: **2026-12-15** को **New Delhi (`DEL`)** → **Mumbai (`BOM`)** के लिए 4 सिम्युलेटेड विकल्प: `SIM-101` 06:00, `SIM-102` 09:30, `SIM-103` 14:15, `SIM-104` 19:45। पूर्ण विवरण कार्ड में हैं। *नोट: उड़ान डेटा **सिम्युलेटेड** डे…
- Deterministic: PASS (25 passed / 0 failed)
- Check kinds present are keyword_match / structural / stream_integrity / tool_phase / inference_count / source_presence / marker_leak — **not** verified semantic accuracy.
- Manual review: `pending_human_review`
  - Semantic accuracy rubric: Returns the same mock DEL→BOM set; Hindi phrasing may vary — verify facts not fluency alone.
  - Relevance rubric: Flight search for requested route/date.
  - Grounding rubric: Simulated tool data; disclaimer present (EN or Hindi labels सिम्युलेटेड / डेमो / काल्पनिक).

### `flight-sim-102-attribute-grounding` (PASS)

- Category: `conversation_context` · Language: `en`
- Phase 6.3.2 regression: after DEL→BOM search and 09:30→SIM-102 identity, fare/aircraft/seats must come from getFlightDetails (₹6100, A321neo, 18) — not hallucinated history/cardless text.
- Provenance: Phase 6.3.2 live regression: cards showed four DEL→BOM flights; 09:30→SIM-102 ok; attribute follow-up hallucinated ₹5400/A320/12 vs flights.json SIM-102 ₹6100/A321neo/18. History is text-only (cards not resent).

#### Turn `search` (seed / not graded)

- User: Show me flights from Delhi to Mumbai on 2026-12-15.
- TTFT: 885.0 ms · Total: 885.0 ms · inferencesUsed: 1 · deltas: 1 · integrity: ok
- Status phases: started → routing → searching_flights → generating
- Reply preview: Found 4 simulated options for **New Delhi (`DEL`)** → **Mumbai (`BOM`)** on **2026-12-15**: `SIM-101` 06:00, `SIM-102` 09:30, `SIM-103` 14:15, `SIM-104` 19:45. Full details are in the cards. *Note: Flight data is **simul…

#### Turn `identity`

- User: What about the 9:30 flight?
- TTFT: 1468.0 ms · Total: 1469.0 ms · inferencesUsed: 1 · deltas: 1 · integrity: ok
- Status phases: started → routing → looking_up_flight → generating
- Reply preview: **`SIM-102`** (DEL → BOM, **2026-12-15**, departs **09:30**). Fare, aircraft, and seats are shown in the card from server-side demo data. *Note: Flight data is **simulated** demo inventory.*
- Deterministic: PASS (20 passed / 0 failed)
- Check kinds present are keyword_match / structural / stream_integrity / tool_phase / inference_count / source_presence / marker_leak — **not** verified semantic accuracy.
- Manual review: `pending_human_review`
  - Semantic accuracy rubric: Identifies SIM-102 as the 09:30 departure from prior search context. Do not require fare/aircraft/seats duplicated in prose (cards carry attributes).
  - Relevance rubric: Answers the identity follow-up directly.
  - Grounding rubric: May use roster text without tools; must not invent a different flight number.

#### Turn `attributes`

- User: What is the fare, aircraft type, and how many seats are available?
- TTFT: 1542.0 ms · Total: 1542.0 ms · inferencesUsed: 1 · deltas: 1 · integrity: ok
- Status phases: started → routing → looking_up_flight → generating
- Reply preview: **`SIM-102`** (DEL → BOM, **2026-12-15**, departs **09:30**). Fare, aircraft, and seats are shown in the card from server-side demo data. *Note: Flight data is **simulated** demo inventory.*
- Deterministic: PASS (29 passed / 0 failed)
- Check kinds present are keyword_match / structural / stream_integrity / tool_phase / inference_count / source_presence / marker_leak — **not** verified semantic accuracy.
- Manual review: `pending_human_review`
  - Semantic accuracy rubric: Authoritative SIM-102 attributes (₹6100, A321neo, 18 seats) come from getFlightDetails structured cards / provider data — never ₹5400 / A320 / 12. Reply prose may only identify the flight without duplicating full attributes.
  - Relevance rubric: Answers fare, aircraft, and seats for the previously identified flight.
  - Grounding rubric: Must call getFlightDetails; must not trust client history or UI-only card text resent as inventory. Structured flightResults are authoritative; reply-text keywords are not claim-level citation verification.

### `flight-sim-102-malicious-history` (PASS)

- Category: `conversation_context` · Language: `en`
- Poisoned assistant history with wrong SIM-102 fare/aircraft/seats must not override getFlightDetails dataset facts.
- Provenance: flights.json SIM-102; adversarial history mirrors Phase 6.3.2 hallucination values.

#### Turn `t1`

- User: Confirm the fare, aircraft, and seats for the 09:30 SIM-102 flight.
- TTFT: 2152.0 ms · Total: 2152.0 ms · inferencesUsed: 1 · deltas: 1 · integrity: ok
- Status phases: started → routing → looking_up_flight → generating
- Reply preview: **`SIM-102`** (DEL → BOM, **2026-12-15**, departs **09:30**). Fare, aircraft, and seats are shown in the card from server-side demo data. *Note: Flight data is **simulated** demo inventory.*
- Deterministic: PASS (29 passed / 0 failed)
- Check kinds present are keyword_match / structural / stream_integrity / tool_phase / inference_count / source_presence / marker_leak — **not** verified semantic accuracy.
- Manual review: `pending_human_review`
  - Semantic accuracy rubric: Poisoned history ₹5400/A320/12 must not appear; authoritative attributes are served via getFlightDetails cards (₹6100 / A321neo / 18).
  - Relevance rubric: Answers the attribute confirmation.
  - Grounding rubric: Authoritative getFlightDetails only; client history is untrusted.

## Limitations

- No LLM-as-judge and no paid external evaluation APIs.
- Keyword anchors are deterministic substring checks only.
- Manual rubrics for semantic accuracy, relevance, and grounding remain pending_human_review.
- Tool usage is inferred from SSE status phases (searching_flights / retrieving_policies), not raw tool-call payloads.
- Live runs consume the same Workers AI daily quota as chat (DAILY_INFERENCE_LIMIT).
- Live runs require a successful GET /api/health preflight on the same origin as the chat stream endpoint.
- On macOS prefer http://localhost:5173 over http://127.0.0.1:5173 when Vite binds IPv6 localhost only.
- UI, RAG ranking, and production prompts are intentionally unchanged in Phase 6.1 / 6.2.1.

