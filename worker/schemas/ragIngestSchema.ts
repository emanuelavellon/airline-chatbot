import { z } from 'zod'

/**
 * Phase 4.3.1 — embedding / Vectorize ingestion schemas.
 * Limits mirror Cloudflare docs + generated worker-configuration.d.ts.
 */

export const BGE_M3_MODEL_ID = '@cf/baai/bge-m3' as const
export const VECTORIZE_INDEX_NAME = 'air-india-policies' as const
export const VECTORIZE_DIMENSIONS = 1024 as const
export const VECTORIZE_METRIC = 'cosine' as const

/** Workers binding upsert batch limit (docs: 1000). Keep a safer default. */
export const VECTORIZE_UPSERT_BATCH_MAX = 1000
export const VECTORIZE_UPSERT_BATCH_SIZE = 100

/**
 * Vectorize getByIds hard limit (API error 40007 if exceeded).
 * All getByIds callers must batch through vectorStoreService.
 */
export const MAX_GET_BY_IDS_BATCH_SIZE = 20 as const

/** BGE family practical synchronous batch cap observed in Cloudflare docs/issues. */
export const EMBEDDING_BATCH_MAX = 100
export const EMBEDDING_BATCH_SIZE = 16

/** Vectorize vector ID hard limit (bytes). */
export const VECTOR_ID_MAX_BYTES = 64

/** Vectorize metadata payload hard limit (bytes). */
export const VECTOR_METADATA_MAX_BYTES = 10 * 1024

export const RAG_INGEST_PIPELINE_ID = 'air-india-policies-bge-m3-v1' as const

/**
 * Production official-corpus Vectorize namespace (Phase 4.3.3).
 * Must stay isolated from the synthetic smoke namespace.
 */
export const CORPUS_VECTORIZE_NAMESPACE = 'air-india-policies-v1' as const
export const EXPECTED_CORPUS_CHUNK_COUNT = 356 as const

/** Isolated Vectorize namespace for Phase 4.3.2 synthetic smoke tests only. */
export const SMOKE_VECTORIZE_NAMESPACE = 'smoke-4-3-2' as const
export const SMOKE_INGEST_PIPELINE_ID = 'smoke-4-3-2-bge-m3' as const
/** Prefix required on every synthetic smoke chunk / document id. */
export const SMOKE_CHUNK_ID_PREFIX = 'smoke-432:' as const

/**
 * Vectorize mutations are asynchronous. Smoke/live retrieval polls getByIds +
 * index describe instead of relying on a single fixed sleep.
 */
export const VECTORIZE_INDEX_POLL_INTERVAL_MS = 3_000
/** Default indexing poll budget (5 minutes). Delayed mutations may finish after shorter waits. */
export const VECTORIZE_INDEX_POLL_TIMEOUT_MS = 300_000
/** @deprecated Prefer VECTORIZE_INDEX_POLL_TIMEOUT_MS (bounded polling). */
export const VECTORIZE_QUERY_SETTLE_MS_DEFAULT = VECTORIZE_INDEX_POLL_TIMEOUT_MS

/** Transient Vectorize upsert/query retries (excludes the initial attempt). */
export const VECTORIZE_MAX_RETRIES = 5 as const
export const VECTORIZE_RETRY_BASE_DELAY_MS = 1_000 as const
export const VECTORIZE_RETRY_MAX_DELAY_MS = 30_000 as const
export const VECTORIZE_TRANSIENT_STATUS_CODES = [429, 500, 502, 503, 504] as const

const ingestCategorySchema = z.enum([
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

const ingestLanguageSchema = z.enum(['en', 'hi'])

export const vectorMetadataSchema = z.strictObject({
  chunk_id: z.string().trim().min(1),
  document_id: z.string().trim().min(1),
  title: z.string().trim().min(1),
  category: ingestCategorySchema,
  source_url: z.string().url(),
  content_hash: z.string().trim().min(1),
})

export const embeddingVectorSchema = z
  .array(z.number().finite())
  .length(VECTORIZE_DIMENSIONS)

export const preparedIngestItemSchema = z.strictObject({
  chunkId: z.string().trim().min(1),
  vectorId: z
    .string()
    .trim()
    .min(1)
    .refine(
      (value) => new TextEncoder().encode(value).byteLength <= VECTOR_ID_MAX_BYTES,
      `vectorId must be <= ${VECTOR_ID_MAX_BYTES} bytes`,
    ),
  documentId: z.string().trim().min(1),
  title: z.string().trim().min(1),
  category: ingestCategorySchema,
  sourceUrl: z.string().url(),
  language: ingestLanguageSchema,
  contentHash: z.string().trim().min(1),
  embeddingText: z.string().trim().min(1),
  text: z.string().trim().min(1),
  headingPath: z.array(z.string().trim().min(1)).min(1),
  chunkIndex: z.number().int().nonnegative(),
  contentReuseStatus: z.string().trim().min(1),
})

export const ingestCheckpointSchema = z.strictObject({
  pipelineId: z.string().trim().min(1),
  status: z.enum(['pending', 'running', 'completed', 'failed']),
  lastChunkIndex: z.number().int().min(-1),
  lastChunkId: z.string().trim().min(1).nullable(),
  batchesCompleted: z.number().int().nonnegative(),
  vectorsUpserted: z.number().int().nonnegative(),
  chunksSkipped: z.number().int().nonnegative(),
  errorMessage: z.string().nullable(),
  updatedAt: z.string().datetime(),
  /** Last accepted Vectorize mutation awaiting getByIds confirmation. */
  pendingMutationId: z.string().trim().min(1).nullable().default(null),
  /** Vector IDs covered by pendingMutationId (reconciled on resume). */
  pendingVectorIds: z.array(z.string().trim().min(1)).nullable().default(null),
})

export const corpusVerifyQueryResultSchema = z.strictObject({
  query: z.string().trim().min(1),
  expectCategory: z.string().trim().min(1),
  topMatchVectorId: z.string().nullable(),
  topMatchChunkId: z.string().nullable(),
  topMatchCategory: z.string().nullable(),
  score: z.number().finite().nullable(),
  d1ChunkFound: z.boolean(),
  passed: z.boolean(),
})

export const ingestionUsageEstimateSchema = z.strictObject({
  inputChunks: z.number().int().nonnegative(),
  chunksToEmbed: z.number().int().nonnegative(),
  embeddingBatchCalls: z.number().int().nonnegative(),
  verifyQueryEmbeddingCalls: z.number().int().nonnegative(),
  estimatedTotalEmbeddingCalls: z.number().int().nonnegative(),
  vectorsToUpsert: z.number().int().nonnegative(),
  notes: z.array(z.string().trim().min(1)),
})

const counterBlockSchema = z.strictObject({
  skippedUnchanged: z.number().int().nonnegative(),
  embedded: z.number().int().nonnegative(),
  upserted: z.number().int().nonnegative(),
  storedInD1: z.number().int().nonnegative(),
  batches: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
})

export const ingestionReportSchema = z.strictObject({
  generatedAt: z.string().datetime(),
  phase: z.enum(['4.3.1', '4.3.3']),
  pipelineId: z.string().trim().min(1),
  mode: z.enum(['dry-run', 'local-d1-only', 'live', 'verify', 'reconcile-checkpoint']),
  model: z.literal(BGE_M3_MODEL_ID),
  indexName: z.literal(VECTORIZE_INDEX_NAME),
  namespace: z.string().trim().min(1),
  dimensions: z.literal(VECTORIZE_DIMENSIONS),
  metric: z.literal(VECTORIZE_METRIC),
  totals: z.strictObject({
    inputChunks: z.number().int().nonnegative(),
    prepared: z.number().int().nonnegative(),
    // Legacy aggregate mirrors (kept for compatibility). Prefer perRun/cumulative.
    skippedUnchanged: z.number().int().nonnegative(),
    embedded: z.number().int().nonnegative(),
    upserted: z.number().int().nonnegative(),
    storedInD1: z.number().int().nonnegative(),
    batches: z.number().int().nonnegative(),
    failed: z.number().int().nonnegative(),
    perRun: counterBlockSchema,
    cumulative: counterBlockSchema,
  }),
  batchLimits: z.strictObject({
    embeddingBatchSize: z.number().int().positive(),
    vectorizeUpsertBatchSize: z.number().int().positive(),
    vectorIdMaxBytes: z.literal(VECTOR_ID_MAX_BYTES),
    metadataMaxBytes: z.literal(VECTOR_METADATA_MAX_BYTES),
  }),
  usageEstimate: ingestionUsageEstimateSchema,
  verification: z
    .strictObject({
      expectedVectorIds: z.number().int().nonnegative(),
      foundVectorIds: z.number().int().nonnegative(),
      missingVectorIds: z.array(z.string()),
      indexVectorCount: z.number().nullable(),
      vectorCountIsNotAuthoritative: z.literal(true),
      /** Ingestion completion depends on inventory only; semantic eval is Phase 4.3.4. */
      inventoryPassed: z.boolean(),
      semanticEvaluationStatus: z.enum(['deferred_to_phase_4_3_4', 'not_run']),
      passed: z.boolean(),
    })
    .nullable(),
  failedBatches: z.array(
    z.strictObject({
      batchIndex: z.number().int().nonnegative(),
      chunkIds: z.array(z.string()),
      error: z.string().trim().min(1),
    }),
  ),
  checkpoint: ingestCheckpointSchema.nullable(),
  warnings: z.array(z.string().trim().min(1)),
  limitations: z.array(z.string().trim().min(1)),
  contentReuseStatus: z.string().trim().min(1),
})

export type VectorMetadata = z.infer<typeof vectorMetadataSchema>
export type PreparedIngestItem = z.infer<typeof preparedIngestItemSchema>
export type IngestCheckpoint = z.infer<typeof ingestCheckpointSchema>
export type IngestionReport = z.infer<typeof ingestionReportSchema>
export type CorpusVerifyQueryResult = z.infer<typeof corpusVerifyQueryResultSchema>
export type IngestionUsageEstimate = z.infer<typeof ingestionUsageEstimateSchema>

/**
 * @deprecated Category-only probes caused false positives/negatives.
 * Use Phase 4.3.4 `data/rag/retrieval-eval-fixtures.json` instead.
 */
export const CORPUS_VERIFY_QUERIES = [
  { query: 'cabin baggage weight allowance for economy', expectCategory: 'baggage' },
  { query: 'when does web check-in open before departure', expectCategory: 'check_in' },
  { query: 'how to request a refund after cancellation', expectCategory: 'refund' },
  { query: 'flight status delay information', expectCategory: 'flight_status' },
] as const
