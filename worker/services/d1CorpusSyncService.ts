/**
 * Phase 7.1.2.2 — Sync production corpus chunk text into remote D1.
 *
 * Reuses prepare/inventory helpers from ragIngestService and ChunkContentStore.
 * Never embeds, never touches Vectorize, never copies usage counters or
 * historical ingest checkpoints, and never logs restricted body text.
 */

import {
  CORPUS_VECTORIZE_NAMESPACE,
  EXPECTED_CORPUS_CHUNK_COUNT,
  RAG_INGEST_PIPELINE_ID,
  SMOKE_CHUNK_ID_PREFIX,
  type PreparedIngestItem,
} from '../schemas/ragIngestSchema'
import type { ChunkContentStore, ChunkIdentity, RagSchemaInspection } from './chunkContentStore'
import {
  assertCorpusChunkInventory,
  assertCorpusNamespaceIsolation,
  type IngestableChunk,
} from './ragIngestService'

/** Bounded D1 batch size for remote upserts (free-tier friendly). */
export const D1_CORPUS_SYNC_BATCH_SIZE = 25 as const

export type D1CorpusSyncMode = 'dry-run' | 'verify' | 'remote-write'

export type SyncConflictKind =
  | 'chunk_id_hash_mismatch'
  | 'chunk_id_vector_mismatch'
  | 'vector_id_owned_by_other_chunk'

export type SyncConflict = {
  kind: SyncConflictKind
  chunkId: string
  vectorId: string
  contentHash: string
  remoteChunkId?: string
  remoteVectorId?: string
  remoteContentHash?: string
}

export type SyncClassification = {
  toInsert: PreparedIngestItem[]
  toSkipUnchanged: PreparedIngestItem[]
  conflicts: SyncConflict[]
}

export type D1CorpusSyncReport = {
  generatedAt: string
  phase: '7.1.2.2'
  mode: D1CorpusSyncMode
  pipelineId: typeof RAG_INGEST_PIPELINE_ID
  namespace: typeof CORPUS_VECTORIZE_NAMESPACE
  expectedChunkCount: typeof EXPECTED_CORPUS_CHUNK_COUNT
  preparedCount: number
  smokeExcludedCount: number
  schema: RagSchemaInspection | null
  classification: {
    insertCount: number
    skipUnchangedCount: number
    conflictCount: number
  }
  /** Identity-only conflict samples (no body text). */
  conflicts: SyncConflict[]
  writes: {
    attempted: boolean
    batches: number
    upserted: number
    skippedUnchanged: number
  }
  verification: {
    passed: boolean
    remoteRowCount: number | null
    expectedPresent: number | null
    missingChunkIds: string[]
    hashMismatches: Array<{ chunkId: string; expectedHash: string; remoteHash: string }>
    vectorMismatches: Array<{ chunkId: string; expectedVectorId: string; remoteVectorId: string }>
    smokeRowsRemote: number | null
  }
  warnings: string[]
  limitations: string[]
}

export class D1CorpusSyncError extends Error {
  readonly report: D1CorpusSyncReport

  constructor(message: string, report: D1CorpusSyncReport) {
    super(message)
    this.name = 'D1CorpusSyncError'
    this.report = report
  }
}

export type D1CorpusSyncDependencies = {
  chunkContentStore?: ChunkContentStore
}

export type D1CorpusSyncOptions = {
  mode?: D1CorpusSyncMode
  expectedChunkCount?: number
  batchSize?: number
  namespace?: string
  now?: () => Date
  /** Optional remote probe during dry-run (read-only classification). */
  probeRemote?: boolean
  log?: (message: string, payload?: Record<string, unknown>) => void
}

const RESTRICTED_LOG_KEYS = new Set([
  'text',
  'embeddingText',
  'embedding_text',
  'body',
  'content',
  'excerpt',
  'passage',
])

/**
 * Strip restricted corpus body fields from log/report payloads.
 */
export function sanitizeSyncLogPayload(
  payload: Record<string, unknown>,
): Record<string, unknown> {
  const sanitized: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(payload)) {
    if (RESTRICTED_LOG_KEYS.has(key)) {
      sanitized[key] = '[REDACTED_CORPUS]'
      continue
    }
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      sanitized[key] = sanitizeSyncLogPayload(value as Record<string, unknown>)
      continue
    }
    if (Array.isArray(value)) {
      sanitized[key] = value.map((entry) =>
        entry && typeof entry === 'object' && !Array.isArray(entry)
          ? sanitizeSyncLogPayload(entry as Record<string, unknown>)
          : entry,
      )
      continue
    }
    sanitized[key] = value
  }
  return sanitized
}

export function isSmokeChunkId(chunkId: string): boolean {
  return chunkId.startsWith(SMOKE_CHUNK_ID_PREFIX)
}

export function filterProductionCorpusChunks(
  chunks: IngestableChunk[],
): { production: IngestableChunk[]; smokeExcludedCount: number } {
  const production: IngestableChunk[] = []
  let smokeExcludedCount = 0
  for (const chunk of chunks) {
    if (isSmokeChunkId(chunk.id) || isSmokeChunkId(chunk.documentId)) {
      smokeExcludedCount += 1
      continue
    }
    production.push(chunk)
  }
  return { production, smokeExcludedCount }
}

function chunkItems(items: PreparedIngestItem[], batchSize: number): PreparedIngestItem[][] {
  const batches: PreparedIngestItem[][] = []
  for (let index = 0; index < items.length; index += batchSize) {
    batches.push(items.slice(index, index + batchSize))
  }
  return batches
}

function emptyVerification(): D1CorpusSyncReport['verification'] {
  return {
    passed: false,
    remoteRowCount: null,
    expectedPresent: null,
    missingChunkIds: [],
    hashMismatches: [],
    vectorMismatches: [],
    smokeRowsRemote: null,
  }
}

function buildBaseReport(input: {
  mode: D1CorpusSyncMode
  preparedCount: number
  smokeExcludedCount: number
  now: Date
}): D1CorpusSyncReport {
  return {
    generatedAt: input.now.toISOString(),
    phase: '7.1.2.2',
    mode: input.mode,
    pipelineId: RAG_INGEST_PIPELINE_ID,
    namespace: CORPUS_VECTORIZE_NAMESPACE,
    expectedChunkCount: EXPECTED_CORPUS_CHUNK_COUNT,
    preparedCount: input.preparedCount,
    smokeExcludedCount: input.smokeExcludedCount,
    schema: null,
    classification: {
      insertCount: 0,
      skipUnchangedCount: 0,
      conflictCount: 0,
    },
    conflicts: [],
    writes: {
      attempted: false,
      batches: 0,
      upserted: 0,
      skippedUnchanged: 0,
    },
    verification: emptyVerification(),
    warnings: [
      'Sync writes rag_chunk_content only — daily_inference_usage and rag_ingest_checkpoint are never copied.',
      'Embeddings and Vectorize are not used by this pipeline.',
    ],
    limitations: [
      'Requires authorized local chunks.json (gitignored). Clean clones cannot rebuild remote text without private artifacts or re-collection under reuse rules.',
      'Remote write requires RAG_D1_REMOTE_SYNC_AUTHORIZED=true, RAG_CORPUS_INGEST_AUTHORIZED=true, and --remote-write.',
    ],
  }
}

/**
 * Compare prepared items against remote identities.
 * Conflicts abort writes; matching hash+vectorId rows are skipped (idempotent).
 */
export function classifySyncItems(
  prepared: PreparedIngestItem[],
  byChunkId: Map<string, ChunkIdentity>,
  byVectorId: Map<string, ChunkIdentity>,
): SyncClassification {
  const toInsert: PreparedIngestItem[] = []
  const toSkipUnchanged: PreparedIngestItem[] = []
  const conflicts: SyncConflict[] = []

  for (const item of prepared) {
    const remoteByChunk = byChunkId.get(item.chunkId)
    const remoteByVector = byVectorId.get(item.vectorId)

    if (remoteByVector && remoteByVector.chunkId !== item.chunkId) {
      conflicts.push({
        kind: 'vector_id_owned_by_other_chunk',
        chunkId: item.chunkId,
        vectorId: item.vectorId,
        contentHash: item.contentHash,
        remoteChunkId: remoteByVector.chunkId,
        remoteVectorId: remoteByVector.vectorId,
        remoteContentHash: remoteByVector.contentHash,
      })
      continue
    }

    if (!remoteByChunk) {
      toInsert.push(item)
      continue
    }

    if (remoteByChunk.vectorId !== item.vectorId) {
      conflicts.push({
        kind: 'chunk_id_vector_mismatch',
        chunkId: item.chunkId,
        vectorId: item.vectorId,
        contentHash: item.contentHash,
        remoteChunkId: remoteByChunk.chunkId,
        remoteVectorId: remoteByChunk.vectorId,
        remoteContentHash: remoteByChunk.contentHash,
      })
      continue
    }

    if (remoteByChunk.contentHash !== item.contentHash) {
      conflicts.push({
        kind: 'chunk_id_hash_mismatch',
        chunkId: item.chunkId,
        vectorId: item.vectorId,
        contentHash: item.contentHash,
        remoteChunkId: remoteByChunk.chunkId,
        remoteVectorId: remoteByChunk.vectorId,
        remoteContentHash: remoteByChunk.contentHash,
      })
      continue
    }

    toSkipUnchanged.push(item)
  }

  return { toInsert, toSkipUnchanged, conflicts }
}

async function loadRemoteIdentityMaps(
  store: ChunkContentStore,
  prepared: PreparedIngestItem[],
  batchSize: number,
): Promise<{ byChunkId: Map<string, ChunkIdentity>; byVectorId: Map<string, ChunkIdentity> }> {
  const byChunkId = new Map<string, ChunkIdentity>()
  const byVectorId = new Map<string, ChunkIdentity>()

  for (const batch of chunkItems(prepared, batchSize)) {
    const chunkIds = batch.map((item) => item.chunkId)
    const vectorIds = batch.map((item) => item.vectorId)
    const byChunk = await store.getIdentitiesByChunkIds(chunkIds)
    const byVector = await store.getIdentitiesByVectorIds(vectorIds)
    for (const identity of byChunk) {
      byChunkId.set(identity.chunkId, identity)
      byVectorId.set(identity.vectorId, identity)
    }
    for (const identity of byVector) {
      byChunkId.set(identity.chunkId, identity)
      byVectorId.set(identity.vectorId, identity)
    }
  }

  return { byChunkId, byVectorId }
}

async function verifyRemoteInventory(
  store: ChunkContentStore,
  prepared: PreparedIngestItem[],
  batchSize: number,
): Promise<D1CorpusSyncReport['verification']> {
  const missingChunkIds: string[] = []
  const hashMismatches: D1CorpusSyncReport['verification']['hashMismatches'] = []
  const vectorMismatches: D1CorpusSyncReport['verification']['vectorMismatches'] = []

  let expectedPresent = 0
  for (const batch of chunkItems(prepared, batchSize)) {
    const identities = await store.getIdentitiesByChunkIds(batch.map((item) => item.chunkId))
    const byId = new Map(identities.map((row) => [row.chunkId, row]))
    for (const item of batch) {
      const remote = byId.get(item.chunkId)
      if (!remote) {
        missingChunkIds.push(item.chunkId)
        continue
      }
      expectedPresent += 1
      if (remote.contentHash !== item.contentHash) {
        hashMismatches.push({
          chunkId: item.chunkId,
          expectedHash: item.contentHash,
          remoteHash: remote.contentHash,
        })
      }
      if (remote.vectorId !== item.vectorId) {
        vectorMismatches.push({
          chunkId: item.chunkId,
          expectedVectorId: item.vectorId,
          remoteVectorId: remote.vectorId,
        })
      }
    }
  }

  const remoteRowCount = await store.countChunks()
  const smokeRowsRemote = await store.countChunksWithIdPrefix(SMOKE_CHUNK_ID_PREFIX)
  const passed =
    missingChunkIds.length === 0 &&
    hashMismatches.length === 0 &&
    vectorMismatches.length === 0 &&
    expectedPresent === prepared.length &&
    remoteRowCount === prepared.length &&
    smokeRowsRemote === 0

  return {
    passed,
    remoteRowCount,
    expectedPresent,
    missingChunkIds,
    hashMismatches,
    vectorMismatches,
    smokeRowsRemote,
  }
}

/**
 * Prepare production corpus items for D1 sync (no AI / Vectorize).
 */
export function prepareProductionSyncItems(
  chunks: IngestableChunk[],
  expectedChunkCount: number = EXPECTED_CORPUS_CHUNK_COUNT,
): {
  prepared: PreparedIngestItem[]
  smokeExcludedCount: number
} {
  const { production, smokeExcludedCount } = filterProductionCorpusChunks(chunks)
  const prepared = assertCorpusChunkInventory(production, expectedChunkCount)
  return { prepared, smokeExcludedCount }
}

/**
 * Orchestrate dry-run / verify / remote-write corpus sync into D1.
 */
export async function syncCorpusChunksToD1(
  chunks: IngestableChunk[],
  deps: D1CorpusSyncDependencies = {},
  options: D1CorpusSyncOptions = {},
): Promise<D1CorpusSyncReport> {
  const mode = options.mode ?? 'dry-run'
  const expectedChunkCount = options.expectedChunkCount ?? EXPECTED_CORPUS_CHUNK_COUNT
  const batchSize = options.batchSize ?? D1_CORPUS_SYNC_BATCH_SIZE
  const namespace = options.namespace ?? CORPUS_VECTORIZE_NAMESPACE
  const now = options.now ?? (() => new Date())
  const probeRemote = options.probeRemote === true
  const rawLog =
    options.log ??
    ((message: string, payload?: Record<string, unknown>) => {
      console.log(
        JSON.stringify({
          event: message,
          ...(payload ?? {}),
        }),
      )
    })
  const log = (message: string, payload?: Record<string, unknown>) => {
    rawLog(message, payload ? sanitizeSyncLogPayload(payload) : undefined)
  }

  assertCorpusNamespaceIsolation(namespace)

  if (batchSize < 1 || batchSize > 100) {
    throw new Error(`batchSize must be between 1 and 100 (got ${batchSize}).`)
  }

  const { prepared, smokeExcludedCount } = prepareProductionSyncItems(chunks, expectedChunkCount)
  const report = buildBaseReport({
    mode,
    preparedCount: prepared.length,
    smokeExcludedCount,
    now: now(),
  })

  if (smokeExcludedCount > 0) {
    report.warnings.push(
      `Excluded ${smokeExcludedCount} synthetic smoke chunk(s) with prefix ${SMOKE_CHUNK_ID_PREFIX}.`,
    )
  }

  const needsStore = mode !== 'dry-run' || probeRemote
  const store = deps.chunkContentStore
  if (needsStore && !store) {
    throw new Error(`Mode "${mode}" requires a D1 chunkContentStore binding.`)
  }

  if (store) {
    report.schema = await store.inspectRagSchema()
    if (!report.schema.chunkTableExists || !report.schema.checkpointTableExists) {
      throw new D1CorpusSyncError(
        'Remote D1 is missing rag_chunk_content / rag_ingest_checkpoint. Apply migrations 0001–0003 first.',
        report,
      )
    }
    if (!report.schema.migration0003Ready) {
      throw new D1CorpusSyncError(
        `Migration 0003 columns missing on rag_ingest_checkpoint: ${report.schema.missingCheckpointColumns.join(', ')}`,
        report,
      )
    }
  }

  let classification: SyncClassification = {
    toInsert: prepared,
    toSkipUnchanged: [],
    conflicts: [],
  }

  if (store && (mode === 'remote-write' || mode === 'verify' || probeRemote)) {
    const maps = await loadRemoteIdentityMaps(store, prepared, batchSize)
    classification = classifySyncItems(prepared, maps.byChunkId, maps.byVectorId)
  } else if (mode === 'dry-run') {
    report.warnings.push(
      'Dry-run without --probe-remote: classified all prepared rows as inserts (no remote identity read).',
    )
  }

  report.classification = {
    insertCount: classification.toInsert.length,
    skipUnchangedCount: classification.toSkipUnchanged.length,
    conflictCount: classification.conflicts.length,
  }
  report.conflicts = classification.conflicts
  report.writes.skippedUnchanged = classification.toSkipUnchanged.length

  log('d1_corpus_sync_classified', {
    mode,
    preparedCount: prepared.length,
    insertCount: classification.toInsert.length,
    skipUnchangedCount: classification.toSkipUnchanged.length,
    conflictCount: classification.conflicts.length,
  })

  if (classification.conflicts.length > 0 && mode === 'remote-write') {
    throw new D1CorpusSyncError(
      `Refusing remote write: ${classification.conflicts.length} identity conflict(s) detected.`,
      report,
    )
  }

  if (mode === 'remote-write') {
    if (!store) {
      throw new Error('remote-write requires chunkContentStore.')
    }
    const ingestedAt = now().toISOString()
    const batches = chunkItems(classification.toInsert, batchSize)
    report.writes.attempted = true
    for (const [batchIndex, batch] of batches.entries()) {
      await store.upsertChunks(batch, ingestedAt)
      report.writes.batches += 1
      report.writes.upserted += batch.length
      log('d1_corpus_sync_batch_upserted', {
        batchIndex,
        batchSize: batch.length,
        // Identity-only sample — never body text.
        sampleChunkIds: batch.slice(0, 3).map((item) => item.chunkId),
      })
    }
  }

  if (mode === 'verify' || (mode === 'remote-write' && store)) {
    if (!store) {
      throw new Error('Verification requires chunkContentStore.')
    }
    report.verification = await verifyRemoteInventory(store, prepared, batchSize)
    if (report.verification.smokeRowsRemote && report.verification.smokeRowsRemote > 0) {
      report.warnings.push(
        `Remote D1 still contains ${report.verification.smokeRowsRemote} smoke-prefixed row(s); production sync does not delete them.`,
      )
    }
    if (!report.verification.passed) {
      throw new D1CorpusSyncError(
        `Remote D1 corpus verification failed (missing=${report.verification.missingChunkIds.length}, hashMismatches=${report.verification.hashMismatches.length}, vectorMismatches=${report.verification.vectorMismatches.length}).`,
        report,
      )
    }
  } else if (mode === 'dry-run') {
    report.verification = {
      ...emptyVerification(),
      passed: classification.conflicts.length === 0,
      expectedPresent: null,
      remoteRowCount: null,
      smokeRowsRemote: null,
    }
  }

  report.generatedAt = now().toISOString()
  return report
}
