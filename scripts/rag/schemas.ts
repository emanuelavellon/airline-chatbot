import { z } from 'zod'

/**
 * Zod schemas for the Phase 4.1 document-collection pipeline.
 * All collected policy content is validated before persistence.
 */

export const documentLanguageSchema = z.enum(['en', 'hi'])
export const documentCategorySchema = z.enum([
  'baggage',
  'faq',
  'check_in',
  'flight_status',
  'refund',
  'customer_support',
  'booking',
  'payment',
  'general_policy',
])

export const sourceKindSchema = z.enum([
  'policy',
  'faq',
  'informational',
  'support',
])

export const contentReuseStatusSchema = z.enum([
  'restricted_local_assessment_only',
  'permission_required_for_publication',
  'blocked_do_not_store',
])

export const sectionKindSchema = z.enum([
  'heading',
  'paragraph',
  'list',
  'table',
  'faq',
  'condition',
  'note',
])

export const extractionWarningCodeSchema = z.enum([
  'EMPTY_DOCUMENT',
  'BLOCKED_RESPONSE',
  'INCOMPLETE_DOCUMENT',
  'INVALID_DOCUMENT',
  'ROBOTS_DISALLOWED',
  'REDIRECT_NOT_APPROVED',
  'FETCH_FAILED',
  'CONTENT_REUSE_RESTRICTED',
  'INTERACTIVE_WIDGET_SKIPPED',
  'DUPLICATE_CONTENT_SKIPPED',
  'SPARSE_INFORMATIONAL_PAGE',
  'HTML_PARSE_WARNING',
])

export const sourceManifestEntrySchema = z.strictObject({
  id: z
    .string()
    .trim()
    .min(1)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Source id must be kebab-case.'),
  title: z.string().trim().min(1),
  category: documentCategorySchema,
  kind: sourceKindSchema,
  language: documentLanguageSchema,
  /**
   * Original assessment brief URL (may match the current official URL).
   */
  assessmentReferenceUrl: z.string().url(),
  /**
   * Current official public URL that should be fetched.
   */
  officialUrl: z.string().url(),
  /**
   * When true, only static informational copy is extracted.
   * Booking forms and live passenger/status APIs are never queried.
   */
  informationalOnly: z.boolean().default(false),
  /**
   * Prefer this source when FAQ / policy text overlaps another document.
   */
  dedupePriority: z.number().int().min(1).max(100).default(50),
  notes: z.string().trim().min(1).optional(),
})

export const sourceManifestSchema = z.strictObject({
  version: z.string().trim().min(1),
  generatedForPhase: z.literal('4.1'),
  officialHost: z.literal('www.airindia.com'),
  contentReuseNotesPath: z.string().trim().min(1),
  sources: z.array(sourceManifestEntrySchema).min(1),
})

export const tableCellSchema = z.strictObject({
  text: z.string(),
  rowSpan: z.number().int().positive().default(1),
  colSpan: z.number().int().positive().default(1),
})

export const extractedTableSchema = z.strictObject({
  caption: z.string().optional(),
  headers: z.array(z.string()),
  rows: z.array(z.array(z.string())),
  /** Flattened markdown-ish representation preserving units and fare classes. */
  textRepresentation: z.string().min(1),
})

export const faqPairSchema = z.strictObject({
  question: z.string().trim().min(1),
  answer: z.string().trim().min(1),
})

export const documentSectionSchema = z.strictObject({
  id: z.string().trim().min(1),
  kind: sectionKindSchema,
  heading: z.string().trim().min(1).optional(),
  text: z.string().trim().min(1),
  listItems: z.array(z.string().trim().min(1)).optional(),
  table: extractedTableSchema.optional(),
  faq: faqPairSchema.optional(),
  conditions: z.array(z.string().trim().min(1)).optional(),
})

export const contentReuseRecordSchema = z.strictObject({
  status: contentReuseStatusSchema,
  termsOfUseUrl: z.string().url(),
  verifiedAt: z.string().datetime(),
  summary: z.string().trim().min(1),
  mayPublishSubstantialContent: z.literal(false),
  localAssessmentStorageAllowed: z.boolean(),
})

export const policyDocumentSchema = z.strictObject({
  id: z.string().trim().min(1),
  title: z.string().trim().min(1),
  category: documentCategorySchema,
  sourceUrl: z.string().url(),
  assessmentReferenceUrl: z.string().url(),
  language: documentLanguageSchema,
  retrievedAt: z.string().datetime(),
  kind: sourceKindSchema,
  informationalOnly: z.boolean(),
  contentHash: z.string().trim().min(1),
  characterCount: z.number().int().nonnegative(),
  sectionCount: z.number().int().nonnegative(),
  sections: z.array(documentSectionSchema),
  warnings: z.array(extractionWarningCodeSchema),
  contentReuse: contentReuseRecordSchema,
})

export const documentsFileSchema = z.strictObject({
  version: z.string().trim().min(1),
  generatedAt: z.string().datetime(),
  phase: z.literal('4.1'),
  disclaimer: z.string().trim().min(1),
  contentReuse: contentReuseRecordSchema,
  documents: z.array(policyDocumentSchema),
})

export const extractionUrlResultSchema = z.strictObject({
  sourceId: z.string().trim().min(1),
  url: z.string().url(),
  assessmentReferenceUrl: z.string().url(),
  success: z.boolean(),
  httpStatus: z.number().int().optional(),
  finalUrl: z.string().url().optional(),
  documentId: z.string().trim().min(1).optional(),
  sectionCount: z.number().int().nonnegative().default(0),
  characterCount: z.number().int().nonnegative().default(0),
  warnings: z.array(extractionWarningCodeSchema).default([]),
  errorMessage: z.string().optional(),
})

export const extractionReportSchema = z.strictObject({
  generatedAt: z.string().datetime(),
  phase: z.literal('4.1'),
  successfulUrls: z.array(z.string().url()),
  failedUrls: z.array(z.string().url()),
  totals: z.strictObject({
    sources: z.number().int().nonnegative(),
    succeeded: z.number().int().nonnegative(),
    failed: z.number().int().nonnegative(),
    documentsStored: z.number().int().nonnegative(),
    sections: z.number().int().nonnegative(),
    characters: z.number().int().nonnegative(),
  }),
  results: z.array(extractionUrlResultSchema),
  warnings: z.array(z.string().trim().min(1)),
  contentReuse: contentReuseRecordSchema,
  limitations: z.array(z.string().trim().min(1)),
})

export type DocumentLanguage = z.infer<typeof documentLanguageSchema>
export type DocumentCategory = z.infer<typeof documentCategorySchema>
export type SourceKind = z.infer<typeof sourceKindSchema>
export type ContentReuseStatus = z.infer<typeof contentReuseStatusSchema>
export type SectionKind = z.infer<typeof sectionKindSchema>
export type ExtractionWarningCode = z.infer<typeof extractionWarningCodeSchema>
export type SourceManifestEntry = z.infer<typeof sourceManifestEntrySchema>
export type SourceManifest = z.infer<typeof sourceManifestSchema>
export type ExtractedTable = z.infer<typeof extractedTableSchema>
export type FaqPair = z.infer<typeof faqPairSchema>
export type DocumentSection = z.infer<typeof documentSectionSchema>
export type ContentReuseRecord = z.infer<typeof contentReuseRecordSchema>
export type PolicyDocument = z.infer<typeof policyDocumentSchema>
export type DocumentsFile = z.infer<typeof documentsFileSchema>
export type ExtractionUrlResult = z.infer<typeof extractionUrlResultSchema>
export type ExtractionReport = z.infer<typeof extractionReportSchema>

/* -------------------------------------------------------------------------- */
/* Phase 4.2 — RAG chunk schemas                                              */
/* -------------------------------------------------------------------------- */

export const chunkWarningCodeSchema = z.enum([
  'OVERSIZED_ATOMIC_CHUNK',
  'OVERSIZED_AFTER_SPLIT',
  'TABLE_SPLIT_BY_ROWS',
  'FAQ_ANSWER_SPLIT',
  'EXACT_DUPLICATE_REMOVED',
  'NEAR_DUPLICATE_DETECTED',
  'EMPTY_CHUNK_SKIPPED',
  'INVALID_CHUNK',
  'CONTENT_REUSE_RESTRICTED',
])

export const chunkProvenanceSchema = z.strictObject({
  documentId: z.string().trim().min(1),
  sectionId: z.string().trim().min(1),
  sourceUrl: z.string().url(),
  title: z.string().trim().min(1),
})

export const policyChunkSchema = z.strictObject({
  id: z.string().trim().min(1),
  documentId: z.string().trim().min(1),
  title: z.string().trim().min(1),
  headingPath: z.array(z.string().trim().min(1)).min(1),
  category: documentCategorySchema,
  sourceUrl: z.string().url(),
  language: documentLanguageSchema,
  chunkIndex: z.number().int().nonnegative(),
  characterCount: z.number().int().nonnegative(),
  retrievedAt: z.string().datetime(),
  contentHash: z.string().trim().min(1),
  sectionId: z.string().trim().min(1),
  sectionKind: sectionKindSchema,
  text: z.string().trim().min(1),
  /** Heading hierarchy + chunk body prepared for downstream embeddings. */
  embeddingText: z.string().trim().min(1),
  warnings: z.array(chunkWarningCodeSchema),
  provenance: z.array(chunkProvenanceSchema).min(1),
  contentReuse: contentReuseRecordSchema,
})

export const chunksFileSchema = z.strictObject({
  version: z.string().trim().min(1),
  generatedAt: z.string().datetime(),
  phase: z.literal('4.2'),
  disclaimer: z.string().trim().min(1),
  contentReuse: contentReuseRecordSchema,
  chunkLimits: z.strictObject({
    targetChars: z.number().int().positive(),
    maxChars: z.number().int().positive(),
    overlapChars: z.number().int().nonnegative(),
  }),
  chunks: z.array(policyChunkSchema),
})

export const chunkingReportSchema = z.strictObject({
  generatedAt: z.string().datetime(),
  phase: z.literal('4.2'),
  totals: z.strictObject({
    inputDocuments: z.number().int().nonnegative(),
    inputSections: z.number().int().nonnegative(),
    chunksBeforeDedupe: z.number().int().nonnegative(),
    chunksStored: z.number().int().nonnegative(),
    exactDuplicatesRemoved: z.number().int().nonnegative(),
    nearDuplicatesDetected: z.number().int().nonnegative(),
    oversizedChunks: z.number().int().nonnegative(),
  }),
  sizeDistribution: z.strictObject({
    min: z.number().int().nonnegative(),
    max: z.number().int().nonnegative(),
    average: z.number().nonnegative(),
    median: z.number().int().nonnegative(),
    p90: z.number().int().nonnegative(),
    atOrUnderTarget: z.number().int().nonnegative(),
    betweenTargetAndMax: z.number().int().nonnegative(),
    overMax: z.number().int().nonnegative(),
  }),
  categoryCoverage: z.record(z.string(), z.number().int().nonnegative()),
  oversizedChunkIds: z.array(z.string().trim().min(1)),
  nearDuplicatePairs: z.array(
    z.strictObject({
      keptChunkId: z.string().trim().min(1),
      otherChunkId: z.string().trim().min(1),
      jaccard: z.number().min(0).max(1),
    }),
  ),
  warnings: z.array(z.string().trim().min(1)),
  contentReuse: contentReuseRecordSchema,
  limitations: z.array(z.string().trim().min(1)),
})

export type ChunkWarningCode = z.infer<typeof chunkWarningCodeSchema>
export type ChunkProvenance = z.infer<typeof chunkProvenanceSchema>
export type PolicyChunk = z.infer<typeof policyChunkSchema>
export type ChunksFile = z.infer<typeof chunksFileSchema>
export type ChunkingReport = z.infer<typeof chunkingReportSchema>
