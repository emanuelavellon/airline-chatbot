import { describe, expect, it, vi } from 'vitest'
import {
  EXPECTED_CORPUS_CHUNK_COUNT,
  SMOKE_CHUNK_ID_PREFIX,
} from '../schemas/ragIngestSchema'
import type { ChunkContentStore, StoredChunkContent } from './chunkContentStore'
import {
  classifySyncItems,
  D1CorpusSyncError,
  filterProductionCorpusChunks,
  prepareProductionSyncItems,
  sanitizeSyncLogPayload,
  syncCorpusChunksToD1,
} from './d1CorpusSyncService'
import { prepareIngestItem, toStableVectorId, type IngestableChunk } from './ragIngestService'

function sampleChunk(
  index: number,
  overrides: Partial<IngestableChunk> = {},
): IngestableChunk {
  const id =
    overrides.id ??
    `checked-baggage-allowance:checked-baggage-allowance:paragraph:${index}:p0`
  return {
    id,
    documentId: 'checked-baggage-allowance',
    title: 'Checked Baggage Allowance',
    headingPath: ['Checked Baggage Allowance', `Part ${index}`],
    category: 'baggage',
    sourceUrl:
      'https://www.airindia.com/in/en/travel-information/baggage-guidelines/checked-baggage-allowance.html',
    language: 'en',
    chunkIndex: index,
    contentHash: `${index.toString(16).padStart(2, '0')}${'a'.repeat(62)}`,
    embeddingText: `Checked Baggage Allowance > Part ${index}\nEconomy Basic includes 15 kg.`,
    text: `Economy Basic includes 15 kg for part ${index}.`,
    contentReuse: { status: 'restricted_local_assessment_only' },
    ...overrides,
  }
}

function buildCorpus(count: number = EXPECTED_CORPUS_CHUNK_COUNT): IngestableChunk[] {
  return Array.from({ length: count }, (_, index) => sampleChunk(index))
}

function memorySyncStore(seed: StoredChunkContent[] = []): ChunkContentStore & {
  rows: Map<string, StoredChunkContent>
} {
  const rows = new Map(seed.map((row) => [row.chunkId, row]))

  const upsertOne = (
    item: Parameters<ChunkContentStore['upsertChunk']>[0],
    ingestedAt: string,
  ) => {
    rows.set(item.chunkId, {
      chunkId: item.chunkId,
      vectorId: item.vectorId,
      documentId: item.documentId,
      title: item.title,
      category: item.category,
      sourceUrl: item.sourceUrl,
      language: item.language,
      contentHash: item.contentHash,
      embeddingText: item.embeddingText,
      text: item.text,
      headingPath: item.headingPath,
      contentReuseStatus: item.contentReuseStatus,
      ingestedAt,
      updatedAt: ingestedAt,
    })
  }

  const store: ChunkContentStore & { rows: Map<string, StoredChunkContent> } = {
    rows,
    async getByChunkId(chunkId) {
      return rows.get(chunkId) ?? null
    },
    async getByChunkIds(chunkIds) {
      return chunkIds.flatMap((id) => {
        const row = rows.get(id)
        return row ? [row] : []
      })
    },
    async upsertChunk(item, ingestedAt) {
      upsertOne(item, ingestedAt)
    },
    async upsertChunks(items, ingestedAt) {
      for (const item of items) {
        upsertOne(item, ingestedAt)
      }
    },
    async countChunks() {
      return rows.size
    },
    async countChunksWithIdPrefix(prefix) {
      return [...rows.keys()].filter((id) => id.startsWith(prefix)).length
    },
    async getIdentitiesByChunkIds(chunkIds) {
      return chunkIds.flatMap((id) => {
        const row = rows.get(id)
        return row
          ? [{ chunkId: row.chunkId, vectorId: row.vectorId, contentHash: row.contentHash }]
          : []
      })
    },
    async getIdentitiesByVectorIds(vectorIds) {
      const wanted = new Set(vectorIds)
      return [...rows.values()]
        .filter((row) => wanted.has(row.vectorId))
        .map((row) => ({
          chunkId: row.chunkId,
          vectorId: row.vectorId,
          contentHash: row.contentHash,
        }))
    },
    async inspectRagSchema() {
      return {
        chunkTableExists: true,
        checkpointTableExists: true,
        checkpointColumns: [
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
        ],
        missingCheckpointColumns: [],
        migration0003Ready: true,
      }
    },
    async getCheckpoint() {
      return null
    },
    async saveCheckpoint() {
      throw new Error('sync must not write ingest checkpoints')
    },
  }

  return store
}

describe('d1CorpusSyncService helpers', () => {
  it('excludes synthetic smoke chunks from production inventory', () => {
    const chunks = [
      sampleChunk(0),
      sampleChunk(1, {
        id: `${SMOKE_CHUNK_ID_PREFIX}chunk-1`,
        documentId: `${SMOKE_CHUNK_ID_PREFIX}doc`,
      }),
    ]
    const filtered = filterProductionCorpusChunks(chunks)
    expect(filtered.smokeExcludedCount).toBe(1)
    expect(filtered.production).toHaveLength(1)
    expect(filtered.production[0]?.id).toBe(chunks[0]?.id)
  })

  it('redacts restricted corpus body fields from log payloads', () => {
    const sanitized = sanitizeSyncLogPayload({
      chunkId: 'safe-id',
      text: 'SECRET POLICY TEXT',
      embeddingText: 'SECRET EMBEDDING TEXT',
      nested: { content: 'also secret', vectorId: 'v_abc' },
    })
    expect(sanitized).toEqual({
      chunkId: 'safe-id',
      text: '[REDACTED_CORPUS]',
      embeddingText: '[REDACTED_CORPUS]',
      nested: { content: '[REDACTED_CORPUS]', vectorId: 'v_abc' },
    })
  })

  it('classifies inserts, unchanged skips, and identity conflicts', () => {
    const prepared = prepareIngestItem(sampleChunk(0))
    const unchanged = prepareIngestItem(sampleChunk(1))
    const hashConflict = prepareIngestItem(sampleChunk(2))
    const vectorConflict = prepareIngestItem(sampleChunk(3))
    const stolenVector = prepareIngestItem(sampleChunk(4))

    const byChunkId = new Map([
      [
        unchanged.chunkId,
        {
          chunkId: unchanged.chunkId,
          vectorId: unchanged.vectorId,
          contentHash: unchanged.contentHash,
        },
      ],
      [
        hashConflict.chunkId,
        {
          chunkId: hashConflict.chunkId,
          vectorId: hashConflict.vectorId,
          contentHash: 'ffff' + 'b'.repeat(60),
        },
      ],
      [
        vectorConflict.chunkId,
        {
          chunkId: vectorConflict.chunkId,
          vectorId: 'v_different_vector_id_aaaaaaaaaaaaaaaa',
          contentHash: vectorConflict.contentHash,
        },
      ],
    ])
    const byVectorId = new Map([
      ...[...byChunkId.values()].map((row) => [row.vectorId, row] as const),
      [
        stolenVector.vectorId,
        {
          chunkId: 'other-chunk-owns-vector',
          vectorId: stolenVector.vectorId,
          contentHash: 'c'.repeat(64),
        },
      ],
    ])

    const result = classifySyncItems(
      [prepared, unchanged, hashConflict, vectorConflict, stolenVector],
      byChunkId,
      byVectorId,
    )

    expect(result.toInsert.map((item) => item.chunkId)).toEqual([prepared.chunkId])
    expect(result.toSkipUnchanged.map((item) => item.chunkId)).toEqual([unchanged.chunkId])
    expect(result.conflicts.map((conflict) => conflict.kind).sort()).toEqual([
      'chunk_id_hash_mismatch',
      'chunk_id_vector_mismatch',
      'vector_id_owned_by_other_chunk',
    ])
  })

  it('preserves stable vector IDs derived from chunk IDs', () => {
    const chunk = sampleChunk(9)
    const prepared = prepareIngestItem(chunk)
    expect(prepared.vectorId).toBe(toStableVectorId(chunk.id))
    expect(prepared.contentHash).toBe(chunk.contentHash)
  })
})

describe('syncCorpusChunksToD1', () => {
  it('dry-runs by default without requiring a D1 store', async () => {
    const report = await syncCorpusChunksToD1(buildCorpus(), {}, { log: () => undefined })
    expect(report.mode).toBe('dry-run')
    expect(report.preparedCount).toBe(EXPECTED_CORPUS_CHUNK_COUNT)
    expect(report.classification.insertCount).toBe(EXPECTED_CORPUS_CHUNK_COUNT)
    expect(report.writes.attempted).toBe(false)
    expect(report.schema).toBeNull()
  })

  it('rejects remote-write when migration 0003 columns are missing', async () => {
    const store = memorySyncStore()
    store.inspectRagSchema = async () => ({
      chunkTableExists: true,
      checkpointTableExists: true,
      checkpointColumns: ['pipeline_id', 'status'],
      missingCheckpointColumns: ['pending_mutation_id', 'pending_vector_ids_json'],
      migration0003Ready: false,
    })

    await expect(
      syncCorpusChunksToD1(
        buildCorpus(),
        { chunkContentStore: store },
        { mode: 'remote-write', log: () => undefined },
      ),
    ).rejects.toBeInstanceOf(D1CorpusSyncError)
  })

  it('writes missing rows in bounded batches and verifies inventory', async () => {
    const store = memorySyncStore()
    const upsertSpy = vi.spyOn(store, 'upsertChunks')
    const checkpointSpy = vi.spyOn(store, 'saveCheckpoint')

    const report = await syncCorpusChunksToD1(
      buildCorpus(),
      { chunkContentStore: store },
      { mode: 'remote-write', batchSize: 50, log: () => undefined },
    )

    expect(report.writes.attempted).toBe(true)
    expect(report.writes.upserted).toBe(EXPECTED_CORPUS_CHUNK_COUNT)
    expect(report.writes.batches).toBe(Math.ceil(EXPECTED_CORPUS_CHUNK_COUNT / 50))
    expect(upsertSpy).toHaveBeenCalledTimes(report.writes.batches)
    expect(checkpointSpy).not.toHaveBeenCalled()
    expect(report.verification.passed).toBe(true)
    expect(report.verification.remoteRowCount).toBe(EXPECTED_CORPUS_CHUNK_COUNT)
    expect(store.rows.size).toBe(EXPECTED_CORPUS_CHUNK_COUNT)
  })

  it('is idempotent on retry when remote identities already match', async () => {
    const store = memorySyncStore()
    await syncCorpusChunksToD1(
      buildCorpus(),
      { chunkContentStore: store },
      { mode: 'remote-write', log: () => undefined },
    )
    const upsertSpy = vi.spyOn(store, 'upsertChunks')

    const retry = await syncCorpusChunksToD1(
      buildCorpus(),
      { chunkContentStore: store },
      { mode: 'remote-write', log: () => undefined },
    )

    expect(retry.classification.skipUnchangedCount).toBe(EXPECTED_CORPUS_CHUNK_COUNT)
    expect(retry.writes.upserted).toBe(0)
    expect(upsertSpy).not.toHaveBeenCalled()
    expect(retry.verification.passed).toBe(true)
  })

  it('aborts remote-write before mutating when a hash conflict exists', async () => {
    const prepared = prepareProductionSyncItems(buildCorpus()).prepared
    const first = prepared[0]!
    const store = memorySyncStore([
      {
        chunkId: first.chunkId,
        vectorId: first.vectorId,
        documentId: first.documentId,
        title: first.title,
        category: first.category,
        sourceUrl: first.sourceUrl,
        language: first.language,
        contentHash: 'deadbeef' + '0'.repeat(56),
        embeddingText: first.embeddingText,
        text: first.text,
        headingPath: first.headingPath,
        contentReuseStatus: first.contentReuseStatus,
        ingestedAt: '2026-11-29T00:00:00.000Z',
        updatedAt: '2026-11-29T00:00:00.000Z',
      },
    ])
    const upsertSpy = vi.spyOn(store, 'upsertChunks')

    await expect(
      syncCorpusChunksToD1(
        buildCorpus(),
        { chunkContentStore: store },
        { mode: 'remote-write', log: () => undefined },
      ),
    ).rejects.toMatchObject({
      name: 'D1CorpusSyncError',
      message: expect.stringContaining('identity conflict'),
    })
    expect(upsertSpy).not.toHaveBeenCalled()
    expect(store.rows.size).toBe(1)
  })

  it('verify mode fails closed when remote inventory is incomplete', async () => {
    const store = memorySyncStore()
    await expect(
      syncCorpusChunksToD1(
        buildCorpus(),
        { chunkContentStore: store },
        { mode: 'verify', log: () => undefined },
      ),
    ).rejects.toBeInstanceOf(D1CorpusSyncError)
  })

  it('never logs restricted corpus body text during classification', async () => {
    const lines: string[] = []
    await syncCorpusChunksToD1(
      buildCorpus(),
      {},
      {
        mode: 'dry-run',
        log: (message, payload) => {
          lines.push(JSON.stringify({ message, payload }))
        },
      },
    )
    const joined = lines.join('\n')
    expect(joined).not.toContain('Economy Basic includes 15 kg')
    expect(joined).not.toContain('embeddingText')
  })
})
