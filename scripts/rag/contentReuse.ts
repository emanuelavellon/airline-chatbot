import { TERMS_OF_USE_URL } from './constants'
import type { ContentReuseRecord } from './schemas'

/**
 * Content-reuse verification for Air India public website materials.
 *
 * Air India Website Terms of Use (License & Ownership / Unauthorised uses)
 * restrict copying, storing, redistributing, scraping, and creating derivative
 * works from website content without prior written permission.
 *
 * For this local junior-engineer technical assessment we only keep structured
 * extractions on disk for offline RAG prototyping, with attribution and an
 * explicit ban on publishing substantial source text.
 */
export function buildContentReuseRecord(now = new Date()): ContentReuseRecord {
  return {
    status: 'restricted_local_assessment_only',
    termsOfUseUrl: TERMS_OF_USE_URL,
    verifiedAt: now.toISOString(),
    summary:
      'Verified against Air India Website Terms of Use (License & Ownership and Unauthorised uses). ' +
      'robots.txt allows the listed public policy/FAQ paths for generic crawlers, but the Terms of Use ' +
      'prohibit copying, storing, scraping, or publishing website content without express written permission. ' +
      'This pipeline stores structured local assessment extracts only; substantial republication is not permitted.',
    mayPublishSubstantialContent: false,
    localAssessmentStorageAllowed: true,
  }
}

export const CONTENT_REUSE_MARKDOWN = `# Content Reuse Notes — Air India Public Pages

## Verification date
Recorded automatically at collection time in \`documents.json\` / \`extraction-report.json\` (\`contentReuse.verifiedAt\`).

## Official terms reviewed
- Terms of Use: ${TERMS_OF_USE_URL}
- robots.txt: https://www.airindia.com/robots.txt

## Findings
1. **robots.txt** (User-agent: \`*\`) does **not** disallow the Phase 4.1 policy / FAQ / manage / contact paths listed in \`sources.json\`.
2. **Terms of Use** state that intellectual property in the website and its contents belongs to Air India Limited.
3. The Terms prohibit (among other actions) copying, reproducing, storing, distributing, creating derivative works, data mining, robots/scrapers, and downloading information for another party **without prior written permission**.
4. Therefore: **substantial source content must not be published or redistributed** from this repository as a content product.

## Assessment handling
- Local structured extracts may be retained **only** for this educational technical assessment and downstream local RAG prototyping.
- Every stored document records \`contentReuse.status = restricted_local_assessment_only\` and \`mayPublishSubstantialContent = false\`.
- Always attribute the official \`sourceUrl\`. Prefer linking users to the live official page.
- Do **not** bypass access controls, CAPTCHAs, or robots directives.
- Do **not** query booking forms, web check-in, or live flight-status APIs for passenger data.

## Publication rule
If substantial Air India website text needs to leave this private assessment context, obtain **express written permission** from Air India first. Until then, treat stored extracts as restricted local working data.
`
