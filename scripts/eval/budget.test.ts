import { describe, expect, it } from 'vitest'
import {
  assertWithinBudget,
  estimateDatasetInferences,
  parseLlmEvalBudget,
} from './budget'
import type { LlmEvalDataset } from './schema'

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
})
