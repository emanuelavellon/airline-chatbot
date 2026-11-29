-- Migration number: 0003 	 2026-11-29T00:00:00.000Z
-- Persist pending Vectorize mutation IDs so resume can reconcile delayed indexing.

ALTER TABLE rag_ingest_checkpoint
  ADD COLUMN pending_mutation_id TEXT;

ALTER TABLE rag_ingest_checkpoint
  ADD COLUMN pending_vector_ids_json TEXT;
