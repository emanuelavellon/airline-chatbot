import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { DEFAULT_LLM_EVAL_DATASET_PATH, DEFAULT_LLM_EVAL_ENDPOINT } from './constants'
import { createMockEvalTransport } from './mockTransport'
import { EvalInfrastructureError } from './preflight'
import { renderLlmEvalMarkdown, serializeLlmEvalReportJson } from './report'
import { runLlmEvaluation } from './runner'
import { parseLlmEvalDataset } from './schema'
import {
  createHttpEvalTransport,
  encodeSseEvents,
  observeChatSseStream,
  type EvalStreamTransport,
} from './streamClient'

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

describe('observeChatSseStream', () => {
  it('measures integrity and inferencesUsed from SSE', async () => {
    const reply = 'Hello from stream'
    const stream = encodeSseEvents([
      { type: 'status', phase: 'started' },
      { type: 'status', phase: 'generating' },
      { type: 'text_delta', text: 'Hello ' },
      { type: 'text_delta', text: 'from stream' },
      { type: 'done', reply, inferencesUsed: 1 },
    ])

    const observation = await observeChatSseStream(stream, undefined, { startedAtMs: Date.now() })
    expect(observation.streamIntegrityOk).toBe(true)
    expect(observation.doneReply).toBe(reply)
    expect(observation.inferencesUsed).toBe(1)
    expect(observation.textDeltaCount).toBe(2)
    expect(observation.statusPhases).toEqual(['started', 'generating'])
  })

  it('captures flight_results event and done.flightResults payloads', async () => {
    const reply = 'Found SIM-102'
    const flightResults = {
      ok: false,
      errorCode: 'UNSUPPORTED_ROUTE',
      message: 'Unsupported',
      isSimulated: true,
      disclaimer: 'SIMULATED',
      referenceTimezone: 'Asia/Kolkata',
      supportedAirports: ['DEL', 'BOM', 'BLR', 'LHR', 'JFK', 'DXB'],
      flights: [],
    }
    const stream = encodeSseEvents([
      { type: 'status', phase: 'started' },
      { type: 'status', phase: 'searching_flights' },
      { type: 'flight_results', flightResults },
      { type: 'text_delta', text: reply },
      { type: 'done', reply, flightResults, inferencesUsed: 1 },
    ])

    const observation = await observeChatSseStream(stream, undefined, { startedAtMs: Date.now() })
    expect(observation.flightResultsFromEvent).toEqual(flightResults)
    expect(observation.doneFlightResults).toEqual(flightResults)
    expect(observation.streamIntegrityOk).toBe(true)
  })
})

describe('runLlmEvaluation mocked', () => {
  it('runs the full committed dataset offline without remote inference', async () => {
    const raw = JSON.parse(
      await readFile(path.join(PROJECT_ROOT, DEFAULT_LLM_EVAL_DATASET_PATH), 'utf8'),
    ) as unknown
    const dataset = parseLlmEvalDataset(raw)
    const transport = createMockEvalTransport({ cases: dataset.cases })

    const report = await runLlmEvaluation({
      dataset,
      mode: 'mocked',
      transport,
      budget: dataset.defaultBudget,
      enforceBudget: false,
    })

    expect(report.phase).toBe(dataset.phase)
    expect(report.mode).toBe('mocked')
    expect(report.cases.length).toBe(dataset.cases.length)
    expect(report.metrics.evaluatedTurnCount).toBeGreaterThan(15)
    expect(report.metrics.deterministicFailCount).toBe(0)
    expect(report.metrics.errorCount).toBe(0)
    expect(report.metrics.streamIntegrityPassCount).toBe(report.metrics.evaluatedTurnCount)

    for (const caseItem of report.cases) {
      for (const turn of caseItem.turns) {
        if (!turn.evaluate) continue
        expect(turn.manualReview?.status).toBe('pending_human_review')
        expect(turn.manualReview?.semanticAccuracy).toBeNull()
        expect(
          turn.deterministicChecks.every((check) => check.notSemanticAccuracy === true),
        ).toBe(true)
      }
    }

    const markdown = renderLlmEvalMarkdown(report)
    expect(markdown).toContain('Grading disclaimer')
    expect(markdown).toContain('pending_human_review')
    expect(markdown).toContain('not** verified semantic accuracy')

    const json = serializeLlmEvalReportJson(report)
    expect(json).toContain(`"phase": "${dataset.phase}"`)
  })

  it('refuses live-style budget overrun when enforceBudget is true', async () => {
    const raw = JSON.parse(
      await readFile(path.join(PROJECT_ROOT, DEFAULT_LLM_EVAL_DATASET_PATH), 'utf8'),
    ) as unknown
    const dataset = parseLlmEvalDataset(raw)
    const transport = createMockEvalTransport({ cases: dataset.cases })

    await expect(
      runLlmEvaluation({
        dataset,
        mode: 'live',
        transport,
        budget: 1,
        enforceBudget: true,
      }),
    ).rejects.toThrow(/exceed budget/)
  })

  it('stops on persistent infrastructure failures without scoring model quality', async () => {
    const raw = JSON.parse(
      await readFile(path.join(PROJECT_ROOT, DEFAULT_LLM_EVAL_DATASET_PATH), 'utf8'),
    ) as unknown
    const dataset = parseLlmEvalDataset(raw)
    const subset = {
      ...dataset,
      cases: dataset.cases.slice(0, 3),
    }

    let calls = 0
    const transport: EvalStreamTransport = {
      async sendTurn() {
        calls += 1
        throw new EvalInfrastructureError('connection refused during eval', {
          chatEndpoint: DEFAULT_LLM_EVAL_ENDPOINT,
          healthUrl: 'http://localhost:5173/api/health',
          reason: 'transport_connectivity_failure',
          hints: ['Prefer localhost over 127.0.0.1 on macOS.'],
        })
      },
    }

    const report = await runLlmEvaluation({
      dataset: subset,
      mode: 'live',
      transport,
      budget: 50,
      endpoint: DEFAULT_LLM_EVAL_ENDPOINT,
      enforceBudget: true,
      caseIds: subset.cases.map((item) => item.id),
    })

    expect(calls).toBe(1)
    expect(report.abortedDueToInfrastructure).toBe(true)
    expect(report.metrics.deterministicFailCount).toBe(0)
    expect(report.metrics.infrastructureErrorCount).toBeGreaterThan(0)
    expect(report.metrics.modelErrorCount).toBe(0)
    expect(
      report.cases.every((caseItem) =>
        caseItem.turns.every(
          (turn) =>
            turn.failureKind === 'infrastructure' || turn.skippedDueToInfrastructure,
        ),
      ),
    ).toBe(true)
    expect(
      report.cases
        .flatMap((caseItem) => caseItem.turns)
        .filter((turn) => turn.evaluate)
        .every((turn) => turn.manualReview?.status === 'not_applicable_infrastructure'),
    ).toBe(true)

    const markdown = renderLlmEvalMarkdown(report)
    expect(markdown).toContain('infrastructure failure')
    expect(markdown).toContain('not** be interpreted as semantic accuracy')
  })
})

describe('createHttpEvalTransport connectivity', () => {
  it('throws EvalInfrastructureError on fetch connection failures', async () => {
    const fetchImpl = (async () => {
      throw new TypeError('fetch failed', {
        cause: new Error('connect ECONNREFUSED 127.0.0.1:5173'),
      })
    }) as unknown as typeof fetch

    const transport = createHttpEvalTransport({
      endpoint: 'http://127.0.0.1:5173/api/chat/stream',
      fetchImpl,
      timeoutMs: 1_000,
    })

    await expect(
      transport.sendTurn({
        message: 'hello',
        language: 'en',
        history: [],
      }),
    ).rejects.toBeInstanceOf(EvalInfrastructureError)
  })
})
