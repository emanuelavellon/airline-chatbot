import {
  MIN_MEANINGFUL_CHAR_COUNT,
  MIN_SECTION_COUNT,
} from './constants'
import {
  policyDocumentSchema,
  type ExtractionWarningCode,
  type PolicyDocument,
} from './schemas'

export type DocumentValidationResult =
  | { ok: true; document: PolicyDocument; warnings: ExtractionWarningCode[] }
  | { ok: false; warnings: ExtractionWarningCode[]; issues: string[] }

/**
 * Detect empty, blocked, incomplete, or schema-invalid documents.
 * Never fabricates missing content to force validation success.
 */
export function validatePolicyDocument(
  candidate: PolicyDocument,
): DocumentValidationResult {
  const warnings: ExtractionWarningCode[] = [...candidate.warnings]
  const issues: string[] = []

  if (warnings.includes('BLOCKED_RESPONSE')) {
    issues.push('Response appears blocked or challenged.')
  }

  if (candidate.sections.length === 0 || candidate.characterCount === 0) {
    warnings.push('EMPTY_DOCUMENT')
    issues.push('Document has no extractable policy sections.')
  } else {
    if (candidate.characterCount < MIN_MEANINGFUL_CHAR_COUNT) {
      warnings.push('INCOMPLETE_DOCUMENT')
      issues.push(
        `Character count ${candidate.characterCount} is below the minimum meaningful threshold.`,
      )
    }
    if (candidate.sectionCount < MIN_SECTION_COUNT) {
      warnings.push('INCOMPLETE_DOCUMENT')
      issues.push('Section count is below the minimum threshold.')
    }
  }

  if (candidate.sectionCount !== candidate.sections.length) {
    warnings.push('INVALID_DOCUMENT')
    issues.push('sectionCount does not match sections.length.')
  }

  const parsed = policyDocumentSchema.safeParse({
    ...candidate,
    warnings: [...new Set(warnings)],
  })

  if (!parsed.success) {
    warnings.push('INVALID_DOCUMENT')
    issues.push(
      ...parsed.error.issues.map(
        (issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`,
      ),
    )
    return { ok: false, warnings: [...new Set(warnings)], issues }
  }

  if (issues.length > 0) {
    return {
      ok: false,
      warnings: [...new Set(warnings)],
      issues,
    }
  }

  return {
    ok: true,
    document: parsed.data,
    warnings: parsed.data.warnings,
  }
}
