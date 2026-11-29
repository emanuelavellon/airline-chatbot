-- Migration number: 0002 	 2026-11-29T00:00:00.000Z
-- Stores authorized RAG chunk text locally in D1 for retrieval by chunk ID.
-- Vectorize holds compact metadata only; full policy text stays in this table.

CREATE TABLE IF NOT EXISTS rag_chunk_content (
  chunk_id TEXT PRIMARY KEY,
  vector_id TEXT NOT NULL UNIQUE,
  document_id TEXT NOT NULL,
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  source_url TEXT NOT NULL,
  language TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  embedding_text TEXT NOT NULL,
  text TEXT NOT NULL,
  heading_path_json TEXT NOT NULL,
  content_reuse_status TEXT NOT NULL,
  ingested_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rag_chunk_content_vector_id
  ON rag_chunk_content (vector_id);

CREATE INDEX IF NOT EXISTS idx_rag_chunk_content_document_id
  ON rag_chunk_content (document_id);

CREATE INDEX IF NOT EXISTS idx_rag_chunk_content_hash
  ON rag_chunk_content (content_hash);

-- Checkpoint for idempotent / resumable Phase 4.3.1 ingestion.
CREATE TABLE IF NOT EXISTS rag_ingest_checkpoint (
  pipeline_id TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (
    status IN ('pending', 'running', 'completed', 'failed')
  ),
  last_chunk_index INTEGER NOT NULL DEFAULT -1,
  last_chunk_id TEXT,
  batches_completed INTEGER NOT NULL DEFAULT 0 CHECK (batches_completed >= 0),
  vectors_upserted INTEGER NOT NULL DEFAULT 0 CHECK (vectors_upserted >= 0),
  chunks_skipped INTEGER NOT NULL DEFAULT 0 CHECK (chunks_skipped >= 0),
  error_message TEXT,
  updated_at TEXT NOT NULL
) WITHOUT ROWID;
