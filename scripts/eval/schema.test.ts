import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { DEFAULT_LLM_EVAL_DATASET_PATH } from './constants'
import { parseLlmEvalDataset } from './schema'

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

describe('parseLlmEvalDataset', () => {
  it('loads and validates the committed Phase 6.1 dataset', async () => {
    const raw = JSON.parse(
      await readFile(path.join(PROJECT_ROOT, DEFAULT_LLM_EVAL_DATASET_PATH), 'utf8'),
    ) as unknown
    const dataset = parseLlmEvalDataset(raw)

    expect(dataset.phase).toBe('6.1')
    expect(dataset.contentReuse.mayPublishSubstantialContent).toBe(false)
    expect(dataset.cases.length).toBeGreaterThanOrEqual(18)
    expect(dataset.cases.length).toBeLessThanOrEqual(24)

    const categories = new Set(dataset.cases.map((item) => item.category))
    for (const required of [
      'policy',
      'flight',
      'conversation_context',
      'hindi',
      'abstention',
      'prompt_injection',
      'general',
    ]) {
      expect(categories.has(required as never)).toBe(true)
    }

    const multiTurn = dataset.cases.filter((item) => item.turns.length > 1)
    expect(multiTurn.length).toBeGreaterThanOrEqual(1)

    for (const caseItem of dataset.cases) {
      for (const turn of caseItem.turns) {
        if (turn.evaluate) {
          expect(turn.expectations).toBeDefined()
          expect(turn.manualRubric).toBeDefined()
        }
      }
    }
  })

  it('rejects evaluate turns without expectations', () => {
    expect(() =>
      parseLlmEvalDataset({
        version: '6.1.0',
        phase: '6.1',
        disclaimer: 'test',
        contentReuse: {
          status: 'restricted_local_assessment_only',
          mayPublishSubstantialContent: false,
          localAssessmentStorageAllowed: true,
          note: 'test',
        },
        gradingDisclaimer: 'keyword checks are not semantic accuracy',
        defaultBudget: 10,
        cases: [
          {
            id: 'bad',
            category: 'general',
            language: 'en',
            description: 'bad',
            historySeed: [],
            turns: [
              {
                id: 't1',
                userMessage: 'hi',
                estimatedInferences: 1,
                evaluate: true,
              },
            ],
            expectationProvenance: 'n/a',
            tags: [],
          },
        ],
      }),
    ).toThrow(/missing expectations/)
  })
})
