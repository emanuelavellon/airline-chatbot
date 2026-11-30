import { describe, expect, it } from 'vitest'
import { PHASE_6_5_2_TARGET_CASE_IDS } from './constants'
import {
  parseCaseFilterArgs,
  resolveEvalReportBasename,
  splitCaseIdList,
  validateCaseFilter,
} from './caseFilter'

describe('splitCaseIdList', () => {
  it('splits and trims comma-separated ids', () => {
    expect(splitCaseIdList(' a,b , ,c ')).toEqual(['a', 'b', 'c'])
  })
})

describe('parseCaseFilterArgs', () => {
  it('returns unfiltered when no --case flags', () => {
    expect(parseCaseFilterArgs(['--live', '--estimate-only'])).toEqual({
      caseIds: [],
      isFiltered: false,
    })
  })

  it('parses repeatable --case / --cases and deduplicates', () => {
    expect(
      parseCaseFilterArgs([
        '--case',
        'flight-del-bom-list,hindi-flight-del-bom',
        '--cases',
        'flight-del-bom-list',
      ]),
    ).toEqual({
      caseIds: ['flight-del-bom-list', 'hindi-flight-del-bom'],
      isFiltered: true,
    })
  })

  it('rejects missing or empty --case values', () => {
    expect(() => parseCaseFilterArgs(['--case'])).toThrow(/requires a comma-separated/)
    expect(() => parseCaseFilterArgs(['--case', '--live'])).toThrow(/requires a comma-separated/)
    expect(() => parseCaseFilterArgs(['--cases', ' , , '])).toThrow(/at least one/)
  })
})

describe('validateCaseFilter', () => {
  const known = new Set(['flight-del-bom-list', 'hindi-flight-del-bom'])

  it('accepts known ids', () => {
    expect(validateCaseFilter(['hindi-flight-del-bom'], known)).toEqual([
      'hindi-flight-del-bom',
    ])
  })

  it('rejects unknown ids with an actionable message', () => {
    expect(() => validateCaseFilter(['nope', 'flight-del-bom-list'], known)).toThrow(
      /Unknown LLM eval case id\(s\): nope/,
    )
  })

  it('rejects empty filter when requireNonEmpty is set', () => {
    expect(() => validateCaseFilter([], known, { requireNonEmpty: true })).toThrow(
      /Case filter is empty/,
    )
  })
})

describe('resolveEvalReportBasename', () => {
  it('uses targeted basename when filtered', () => {
    expect(resolveEvalReportBasename({ isFiltered: false })).toBe('llm-eval-report')
    expect(resolveEvalReportBasename({ isFiltered: true })).toBe('llm-eval-targeted-report')
  })

  it('allows a safe report-name override', () => {
    expect(
      resolveEvalReportBasename({
        isFiltered: true,
        reportNameOverride: 'llm-eval-report-phase-6.5.2',
      }),
    ).toBe('llm-eval-report-phase-6.5.2')
    expect(() =>
      resolveEvalReportBasename({ isFiltered: true, reportNameOverride: '../secret' }),
    ).toThrow(/simple basename/)
  })
})

describe('PHASE_6_5_2_TARGET_CASE_IDS', () => {
  it('lists eight unique target cases', () => {
    expect(PHASE_6_5_2_TARGET_CASE_IDS).toHaveLength(8)
    expect(new Set(PHASE_6_5_2_TARGET_CASE_IDS).size).toBe(8)
  })
})
