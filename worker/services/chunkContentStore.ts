/**
 * D1 persistence for authorized RAG chunk text + ingest checkpoints.
 * Full policy text is retrieved by chunk ID at query time (not stored in Vectorize).
 */

import {
  RAG_INGEST_PIPELINE_ID,
  ingestCheckpointSchema,
  type IngestCheckpoint,
  type PreparedIngestItem,
} from '../schemas/ragIngestSchema'

export type ChunkContentStoreErrorCode =
  | 'DB_UNAVAILABLE'
  | 'WRITE_FAILED'
  | 'READ_FAILED'
  | 'INVALID_CHECKPOINT'

export class ChunkContentStoreError extends Error {
  readonly code: ChunkContentStoreErrorCode

  constructor(code: ChunkContentStoreErrorCode, message: string) {
    super(message)
    this.name = 'ChunkContentStoreError'
    this.code = code
  }
}

export type StoredChunkContent = {
  chunkId: string
  vectorId: string
  documentId: string
  title: string
  category: string
  sourceUrl: string
  language: string
  contentHash: string
  embeddingText: string
  text: string
  headingPath: string[]
  contentReuseStatus: string
  ingestedAt: string | null
  updatedAt: string
}

/** Compact identity fields for sync conflict detection (never includes body text). */
export type ChunkIdentity = {
  chunkId: string
  vectorId: string
  contentHash: string
}

/** Expected columns after migrations 0002 + 0003 on rag_ingest_checkpoint. */
export const RAG_CHECKPOINT_REQUIRED_COLUMNS = [
  'pipeline_id',
  'status',
  'last_chunk_index',
  'last_chunk_id',
  'batches_completed',
  'vectors_upserted',
  'chunks_skipped',
  'error_message',
  'updated_at',
  'pending_mutation_id',
  'pending_vector_ids_json',
] as const

export type RagSchemaInspection = {
  chunkTableExists: boolean
  checkpointTableExists: boolean
  checkpointColumns: string[]
  missingCheckpointColumns: string[]
  migration0003Ready: boolean
}

export interface ChunkContentStore {
  getByChunkId(chunkId: string): Promise<StoredChunkContent | null>
  getByChunkIds(chunkIds: string[]): Promise<StoredChunkContent[]>
  upsertChunk(item: PreparedIngestItem, ingestedAt: string): Promise<void>
  /** Bounded batch upsert (D1 `batch`); same row shape as `upsertChunk`. */
  upsertChunks(items: PreparedIngestItem[], ingestedAt: string): Promise<void>
  countChunks(): Promise<number>
  countChunksWithIdPrefix(prefix: string): Promise<number>
  getIdentitiesByChunkIds(chunkIds: string[]): Promise<ChunkIdentity[]>
  getIdentitiesByVectorIds(vectorIds: string[]): Promise<ChunkIdentity[]>
  inspectRagSchema(): Promise<RagSchemaInspection>
  getCheckpoint(pipelineId?: string): Promise<IngestCheckpoint | null>
  saveCheckpoint(checkpoint: IngestCheckpoint): Promise<void>
}

type ChunkRow = {
  chunk_id: string
  vector_id: string
  document_id: string
  title: string
  category: string
  source_url: string
  language: string
  content_hash: string
  embedding_text: string
  text: string
  heading_path_json: string
  content_reuse_status: string
  ingested_at: string | null
  updated_at: string
}

type CheckpointRow = {
  pipeline_id: string
  status: string
  last_chunk_index: number
  last_chunk_id: string | null
  batches_completed: number
  vectors_upserted: number
  chunks_skipped: number
  error_message: string | null
  updated_at: string
  pending_mutation_id?: string | null
  pending_vector_ids_json?: string | null
}

type IdentityRow = {
  chunk_id: string
  vector_id: string
  content_hash: string
}

type CountRow = {
  count: number
}

type PragmaColumnRow = {
  name: string
}

function mapIdentityRow(row: IdentityRow): ChunkIdentity {
  return {
    chunkId: row.chunk_id,
    vectorId: row.vector_id,
    contentHash: row.content_hash,
  }
}

function bindUpsertChunk(
  db: D1Database,
  item: PreparedIngestItem,
  ingestedAt: string,
): D1PreparedStatement {
  return db.prepare(UPSERT_CHUNK_SQL).bind(
    item.chunkId,
    item.vectorId,
    item.documentId,
    item.title,
    item.category,
    item.sourceUrl,
    item.language,
    item.contentHash,
    item.embeddingText,
    item.text,
    JSON.stringify(item.headingPath),
    item.contentReuseStatus,
    ingestedAt,
    ingestedAt,
  )
}

function mapChunkRow(row: ChunkRow): StoredChunkContent {
  let headingPath: string[] = []
  try {
    const parsed = JSON.parse(row.heading_path_json) as unknown
    if (Array.isArray(parsed) && parsed.every((value) => typeof value === 'string')) {
      headingPath = parsed
    }
  } catch {
    headingPath = []
  }

  return {
    chunkId: row.chunk_id,
    vectorId: row.vector_id,
    documentId: row.document_id,
    title: row.title,
    category: row.category,
    sourceUrl: row.source_url,
    language: row.language,
    contentHash: row.content_hash,
    embeddingText: row.embedding_text,
    text: row.text,
    headingPath,
    contentReuseStatus: row.content_reuse_status,
    ingestedAt: row.ingested_at,
    updatedAt: row.updated_at,
  }
}

function parsePendingVectorIds(raw: string | null | undefined): string[] | null {
  if (raw == null || raw.trim() === '') {
    return null
  }
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed) || !parsed.every((value) => typeof value === 'string')) {
      return null
    }
    return parsed
  } catch {
    return null
  }
}

function mapCheckpointRow(row: CheckpointRow): IngestCheckpoint {
  const parsed = ingestCheckpointSchema.safeParse({
    pipelineId: row.pipeline_id,
    status: row.status,
    lastChunkIndex: row.last_chunk_index,
    lastChunkId: row.last_chunk_id,
    batchesCompleted: row.batches_completed,
    vectorsUpserted: row.vectors_upserted,
    chunksSkipped: row.chunks_skipped,
    errorMessage: row.error_message,
    updatedAt: row.updated_at,
    pendingMutationId: row.pending_mutation_id ?? null,
    pendingVectorIds: parsePendingVectorIds(row.pending_vector_ids_json),
  })
  if (!parsed.success) {
    throw new ChunkContentStoreError(
      'INVALID_CHECKPOINT',
      'Stored ingest checkpoint failed validation.',
    )
  }
  return parsed.data
}

const UPSERT_CHUNK_SQL = `
INSERT INTO rag_chunk_content (
  chunk_id, vector_id, document_id, title, category, source_url, language,
  content_hash, embedding_text, text, heading_path_json, content_reuse_status,
  ingested_at, updated_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(chunk_id) DO UPDATE SET
  vector_id = excluded.vector_id,
  document_id = excluded.document_id,
  title = excluded.title,
  category = excluded.category,
  source_url = excluded.source_url,
  language = excluded.language,
  content_hash = excluded.content_hash,
  embedding_text = excluded.embedding_text,
  text = excluded.text,
  heading_path_json = excluded.heading_path_json,
  content_reuse_status = excluded.content_reuse_status,
  ingested_at = excluded.ingested_at,
  updated_at = excluded.updated_at
`

const UPSERT_CHECKPOINT_SQL = `
INSERT INTO rag_ingest_checkpoint (
  pipeline_id, status, last_chunk_index, last_chunk_id, batches_completed,
  vectors_upserted, chunks_skipped, error_message, updated_at,
  pending_mutation_id, pending_vector_ids_json
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(pipeline_id) DO UPDATE SET
  status = excluded.status,
  last_chunk_index = excluded.last_chunk_index,
  last_chunk_id = excluded.last_chunk_id,
  batches_completed = excluded.batches_completed,
  vectors_upserted = excluded.vectors_upserted,
  chunks_skipped = excluded.chunks_skipped,
  error_message = excluded.error_message,
  updated_at = excluded.updated_at,
  pending_mutation_id = excluded.pending_mutation_id,
  pending_vector_ids_json = excluded.pending_vector_ids_json
`

export function createChunkContentStore(db: D1Database | undefined): ChunkContentStore {
  return {
    async getByChunkId(chunkId: string): Promise<StoredChunkContent | null> {
      if (!db) {
        throw new ChunkContentStoreError('DB_UNAVAILABLE', 'D1 binding is unavailable.')
      }
      try {
        const row = await db
          .prepare(
            `SELECT chunk_id, vector_id, document_id, title, category, source_url, language,
                    content_hash, embedding_text, text, heading_path_json, content_reuse_status,
                    ingested_at, updated_at
             FROM rag_chunk_content WHERE chunk_id = ?`,
          )
          .bind(chunkId)
          .first<ChunkRow>()
        return row ? mapChunkRow(row) : null
      } catch (error) {
        throw new ChunkContentStoreError(
          'READ_FAILED',
          error instanceof Error ? error.message : 'Failed to read chunk content.',
        )
      }
    },

    async getByChunkIds(chunkIds: string[]): Promise<StoredChunkContent[]> {
      if (!db) {
        throw new ChunkContentStoreError('DB_UNAVAILABLE', 'D1 binding is unavailable.')
      }
      if (chunkIds.length === 0) {
        return []
      }
      const placeholders = chunkIds.map(() => '?').join(', ')
      try {
        const result = await db
          .prepare(
            `SELECT chunk_id, vector_id, document_id, title, category, source_url, language,
                    content_hash, embedding_text, text, heading_path_json, content_reuse_status,
                    ingested_at, updated_at
             FROM rag_chunk_content
             WHERE chunk_id IN (${placeholders})`,
          )
          .bind(...chunkIds)
          .all<ChunkRow>()
        return (result.results ?? []).map(mapChunkRow)
      } catch (error) {
        throw new ChunkContentStoreError(
          'READ_FAILED',
          error instanceof Error ? error.message : 'Failed to read chunk contents.',
        )
      }
    },

    async upsertChunk(item: PreparedIngestItem, ingestedAt: string): Promise<void> {
      if (!db) {
        throw new ChunkContentStoreError('DB_UNAVAILABLE', 'D1 binding is unavailable.')
      }
      try {
        await bindUpsertChunk(db, item, ingestedAt).run()
      } catch (error) {
        throw new ChunkContentStoreError(
          'WRITE_FAILED',
          error instanceof Error ? error.message : 'Failed to upsert chunk content.',
        )
      }
    },

    async upsertChunks(items: PreparedIngestItem[], ingestedAt: string): Promise<void> {
      if (!db) {
        throw new ChunkContentStoreError('DB_UNAVAILABLE', 'D1 binding is unavailable.')
      }
      if (items.length === 0) {
        return
      }
      try {
        await db.batch(items.map((item) => bindUpsertChunk(db, item, ingestedAt)))
      } catch (error) {
        throw new ChunkContentStoreError(
          'WRITE_FAILED',
          error instanceof Error ? error.message : 'Failed to batch upsert chunk content.',
        )
      }
    },

    async countChunks(): Promise<number> {
      if (!db) {
        throw new ChunkContentStoreError('DB_UNAVAILABLE', 'D1 binding is unavailable.')
      }
      try {
        const row = await db
          .prepare(`SELECT COUNT(*) AS count FROM rag_chunk_content`)
          .first<CountRow>()
        return typeof row?.count === 'number' ? row.count : 0
      } catch (error) {
        throw new ChunkContentStoreError(
          'READ_FAILED',
          error instanceof Error ? error.message : 'Failed to count chunk rows.',
        )
      }
    },

    async countChunksWithIdPrefix(prefix: string): Promise<number> {
      if (!db) {
        throw new ChunkContentStoreError('DB_UNAVAILABLE', 'D1 binding is unavailable.')
      }
      try {
        const row = await db
          .prepare(
            `SELECT COUNT(*) AS count FROM rag_chunk_content WHERE chunk_id LIKE ?`,
          )
          .bind(`${prefix}%`)
          .first<CountRow>()
        return typeof row?.count === 'number' ? row.count : 0
      } catch (error) {
        throw new ChunkContentStoreError(
          'READ_FAILED',
          error instanceof Error ? error.message : 'Failed to count prefixed chunk rows.',
        )
      }
    },

    async getIdentitiesByChunkIds(chunkIds: string[]): Promise<ChunkIdentity[]> {
      if (!db) {
        throw new ChunkContentStoreError('DB_UNAVAILABLE', 'D1 binding is unavailable.')
      }
      if (chunkIds.length === 0) {
        return []
      }
      const placeholders = chunkIds.map(() => '?').join(', ')
      try {
        const result = await db
          .prepare(
            `SELECT chunk_id, vector_id, content_hash
             FROM rag_chunk_content
             WHERE chunk_id IN (${placeholders})`,
          )
          .bind(...chunkIds)
          .all<IdentityRow>()
        return (result.results ?? []).map(mapIdentityRow)
      } catch (error) {
        throw new ChunkContentStoreError(
          'READ_FAILED',
          error instanceof Error ? error.message : 'Failed to read chunk identities.',
        )
      }
    },

    async getIdentitiesByVectorIds(vectorIds: string[]): Promise<ChunkIdentity[]> {
      if (!db) {
        throw new ChunkContentStoreError('DB_UNAVAILABLE', 'D1 binding is unavailable.')
      }
      if (vectorIds.length === 0) {
        return []
      }
      const placeholders = vectorIds.map(() => '?').join(', ')
      try {
        const result = await db
          .prepare(
            `SELECT chunk_id, vector_id, content_hash
             FROM rag_chunk_content
             WHERE vector_id IN (${placeholders})`,
          )
          .bind(...vectorIds)
          .all<IdentityRow>()
        return (result.results ?? []).map(mapIdentityRow)
      } catch (error) {
        throw new ChunkContentStoreError(
          'READ_FAILED',
          error instanceof Error ? error.message : 'Failed to read vector identities.',
        )
      }
    },

    async inspectRagSchema(): Promise<RagSchemaInspection> {
      if (!db) {
        throw new ChunkContentStoreError('DB_UNAVAILABLE', 'D1 binding is unavailable.')
      }
      try {
        const chunkTable = await db
          .prepare(
            `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'rag_chunk_content'`,
          )
          .first<{ name: string }>()
        const checkpointTable = await db
          .prepare(
            `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'rag_ingest_checkpoint'`,
          )
          .first<{ name: string }>()

        let checkpointColumns: string[] = []
        if (checkpointTable) {
          const pragma = await db
            .prepare(`PRAGMA table_info(rag_ingest_checkpoint)`)
            .all<PragmaColumnRow>()
          checkpointColumns = (pragma.results ?? [])
            .map((row) => row.name)
            .filter((name) => typeof name === 'string' && name.length > 0)
        }

        const missingCheckpointColumns = RAG_CHECKPOINT_REQUIRED_COLUMNS.filter(
          (column) => !checkpointColumns.includes(column),
        )

        return {
          chunkTableExists: Boolean(chunkTable),
          checkpointTableExists: Boolean(checkpointTable),
          checkpointColumns,
          missingCheckpointColumns: [...missingCheckpointColumns],
          migration0003Ready:
            checkpointColumns.includes('pending_mutation_id') &&
            checkpointColumns.includes('pending_vector_ids_json'),
        }
      } catch (error) {
        throw new ChunkContentStoreError(
          'READ_FAILED',
          error instanceof Error ? error.message : 'Failed to inspect RAG schema.',
        )
      }
    },

    async getCheckpoint(
      pipelineId: string = RAG_INGEST_PIPELINE_ID,
    ): Promise<IngestCheckpoint | null> {
      if (!db) {
        throw new ChunkContentStoreError('DB_UNAVAILABLE', 'D1 binding is unavailable.')
      }
      try {
        const row = await db
          .prepare(
            `SELECT pipeline_id, status, last_chunk_index, last_chunk_id, batches_completed,
                    vectors_upserted, chunks_skipped, error_message, updated_at,
                    pending_mutation_id, pending_vector_ids_json
             FROM rag_ingest_checkpoint WHERE pipeline_id = ?`,
          )
          .bind(pipelineId)
          .first<CheckpointRow>()
        return row ? mapCheckpointRow(row) : null
      } catch (error) {
        throw new ChunkContentStoreError(
          'READ_FAILED',
          error instanceof Error ? error.message : 'Failed to read ingest checkpoint.',
        )
      }
    },

    async saveCheckpoint(checkpoint: IngestCheckpoint): Promise<void> {
      if (!db) {
        throw new ChunkContentStoreError('DB_UNAVAILABLE', 'D1 binding is unavailable.')
      }
      const parsed = ingestCheckpointSchema.safeParse(checkpoint)
      if (!parsed.success) {
        throw new ChunkContentStoreError(
          'INVALID_CHECKPOINT',
          'Checkpoint payload failed validation.',
        )
      }
      try {
        await db
          .prepare(UPSERT_CHECKPOINT_SQL)
          .bind(
            parsed.data.pipelineId,
            parsed.data.status,
            parsed.data.lastChunkIndex,
            parsed.data.lastChunkId,
            parsed.data.batchesCompleted,
            parsed.data.vectorsUpserted,
            parsed.data.chunksSkipped,
            parsed.data.errorMessage,
            parsed.data.updatedAt,
            parsed.data.pendingMutationId,
            parsed.data.pendingVectorIds
              ? JSON.stringify(parsed.data.pendingVectorIds)
              : null,
          )
          .run()
      } catch (error) {
        throw new ChunkContentStoreError(
          'WRITE_FAILED',
          error instanceof Error ? error.message : 'Failed to save ingest checkpoint.',
        )
      }
    },
  }
}
