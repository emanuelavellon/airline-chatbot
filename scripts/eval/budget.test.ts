import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  assertWithinBudget,
  estimateDatasetInferences,
  parseLlmEvalBudget,
} from './budget'
import {
  DEFAULT_LLM_EVAL_DATASET_PATH,
  PHASE_6_5_2_TARGET_CASE_IDS,
} from './constants'
import { parseLlmEvalDataset, type LlmEvalDataset } from './schema'

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

function minimalDataset(caseEstimates: number[]): LlmEvalDataset {
  return {
    version: '6.1.0',
    phase: '6.1',
    disclaimer: 'test',
    contentReuse: {
      status: 'restricted_local_assessment_only',
      mayPublishSubstantialContent: false,
      localAssessmentStorageAllowed: true,
      note: 'test',
    },
    gradingDisclaimer: 'not semantic accuracy',
    defaultBudget: 50,
    cases: caseEstimates.map((estimatedInferences, index) => ({
      id: `case-${index}`,
      category: 'general',
      language: 'en',
      description: 'test',
      historySeed: [],
      turns: [
        {
          id: 't1',
          userMessage: `hello ${index}`,
          estimatedInferences,
          evaluate: true,
          expectations: {
            reply: {
              mustContainAll: [],
              mustContainAnyGroups: [],
              mustNotContain: [],
              expectedFlightNumbers: [],
              forbiddenFlightNumbers: [],
              requireSimulatedFlightLabel: false,
            },
            sources: {
              expectation: 'optional',
              expectedDocumentIds: [],
              expectedUrlSubstrings: [],
              expectedCategories: [],
            },
            tools: {
              allowedTools: [],
              requiredTools: [],
              forbiddenTools: [],
            },
            inferences: {},
            stream: { requireIntegrity: true, forbidInternalMarkers: true },
            flightResults: {
              expectation: 'optional',
              expectedFlights: [],
              expectedErrorCodes: [],
              requireEventDoneConsistency: true,
            },
            expectedLanguage: 'en',
          },
          manualRubric: {
            semanticAccuracy: 'n/a',
            relevance: 'n/a',
            grounding: 'n/a',
          },
        },
      ],
      expectationProvenance: 'test',
      tags: [],
    })),
  }
}

describe('parseLlmEvalBudget', () => {
  it('accepts integers in range and falls back otherwise', () => {
    expect(parseLlmEvalBudget(40)).toBe(40)
    expect(parseLlmEvalBudget('25')).toBe(25)
    expect(parseLlmEvalBudget('0', 50)).toBe(50)
    expect(parseLlmEvalBudget('nope', 50)).toBe(50)
  })
})

describe('estimateDatasetInferences', () => {
  it('sums turn estimates and enforces budget', () => {
    const dataset = minimalDataset([3, 2, 1])
    const estimate = estimateDatasetInferences(dataset, 5)
    expect(estimate.estimatedInferences).toBe(6)
    expect(estimate.withinBudget).toBe(false)
    expect(() => assertWithinBudget(estimate)).toThrow(/exceed budget/)

    const filtered = estimateDatasetInferences(dataset, 5, new Set(['case-0', 'case-2']))
    expect(filtered.estimatedInferences).toBe(4)
    expect(filtered.withinBudget).toBe(true)
    expect(() => assertWithinBudget(filtered)).not.toThrow()
  })

  it('estimates Phase 6.5.2 target subset at 11 inferences', async () => {
    const dataset = parseLlmEvalDataset(
      JSON.parse(
        await readFile(path.join(PROJECT_ROOT, DEFAULT_LLM_EVAL_DATASET_PATH), 'utf8'),
      ) as unknown,
    )
    for (const id of PHASE_6_5_2_TARGET_CASE_IDS) {
      expect(dataset.cases.some((item) => item.id === id)).toBe(true)
    }
    const estimate = estimateDatasetInferences(
      dataset,
      11,
      new Set(PHASE_6_5_2_TARGET_CASE_IDS),
    )
    expect(estimate.caseCount).toBe(8)
    expect(estimate.estimatedInferences).toBe(11)
    expect(estimate.withinBudget).toBe(true)
    expect(estimate.remainingHeadroom).toBe(0)
  })
})
