/**
 * Exact and near-duplicate detection for Phase 4.2 chunks.
 * Exact duplicates are removed (provenance merged). Near-duplicates are flagged.
 */

import { CHUNK_NEAR_DUPLICATE_JACCARD } from './constants'
import type { ChunkWarningCode, PolicyChunk } from './schemas'
import { jaccardSimilarity, normalizeForFingerprint } from './textUtils'
import type { DraftChunk } from './chunkSection'

export type NearDuplicatePair = {
  keptChunkId: string
  otherChunkId: string
  jaccard: number
}

export type DedupeResult = {
  chunks: DraftChunk[]
  exactDuplicatesRemoved: number
  nearDuplicatePairs: NearDuplicatePair[]
}

/**
 * Remove exact duplicate bodies while preserving provenance on the kept chunk.
 * Document/section order of `chunks` must already be deterministic.
 */
export function dedupeExactChunks(chunks: DraftChunk[]): {
  chunks: DraftChunk[]
  exactDuplicatesRemoved: number
} {
  const kept: DraftChunk[] = []
  const fingerprintToIndex = new Map<string, number>()
  let exactDuplicatesRemoved = 0

  for (const chunk of chunks) {
    const fingerprint = normalizeForFingerprint(chunk.text)
    const existingIndex = fingerprintToIndex.get(fingerprint)
    if (existingIndex === undefined) {
      fingerprintToIndex.set(fingerprint, kept.length)
      kept.push(chunk)
      continue
    }

    exactDuplicatesRemoved += 1
    const existing = kept[existingIndex]!
    const mergedProvenance = [...existing.provenance]
    for (const entry of chunk.provenance) {
      const already = mergedProvenance.some(
        (item) =>
          item.documentId === entry.documentId &&
          item.sectionId === entry.sectionId,
      )
      if (!already) {
        mergedProvenance.push(entry)
      }
    }
    const warnings: ChunkWarningCode[] = [
      ...existing.warnings,
      'EXACT_DUPLICATE_REMOVED',
    ]
    kept[existingIndex] = {
      ...existing,
      provenance: mergedProvenance,
      warnings: [...new Set(warnings)],
    }
  }

  return { chunks: kept, exactDuplicatesRemoved }
}

/**
 * Detect near-duplicates among kept chunks without removing them.
 * Only compares chunks from different documents or different sections.
 */
export function detectNearDuplicates(
  chunks: DraftChunk[],
  threshold: number = CHUNK_NEAR_DUPLICATE_JACCARD,
): NearDuplicatePair[] {
  const pairs: NearDuplicatePair[] = []

  for (let i = 0; i < chunks.length; i += 1) {
    const left = chunks[i]!
    for (let j = i + 1; j < chunks.length; j += 1) {
      const right = chunks[j]!
      if (left.documentId === right.documentId && left.sectionId === right.sectionId) {
        continue
      }
      // Skip exact matches (already handled).
      if (normalizeForFingerprint(left.text) === normalizeForFingerprint(right.text)) {
        continue
      }
      const score = jaccardSimilarity(left.text, right.text)
      if (score >= threshold) {
        pairs.push({
          keptChunkId: left.id,
          otherChunkId: right.id,
          jaccard: Number(score.toFixed(4)),
        })
      }
    }
  }

  return pairs
}

export function applyNearDuplicateWarnings(
  chunks: DraftChunk[],
  pairs: NearDuplicatePair[],
): DraftChunk[] {
  if (pairs.length === 0) {
    return chunks
  }

  const flagged = new Set<string>()
  for (const pair of pairs) {
    flagged.add(pair.keptChunkId)
    flagged.add(pair.otherChunkId)
  }

  return chunks.map((chunk) => {
    if (!flagged.has(chunk.id)) {
      return chunk
    }
    return {
      ...chunk,
      warnings: [...new Set([...chunk.warnings, 'NEAR_DUPLICATE_DETECTED' as const])],
    }
  })
}

export function dedupeDraftChunks(chunks: DraftChunk[]): DedupeResult {
  const exact = dedupeExactChunks(chunks)
  const nearDuplicatePairs = detectNearDuplicates(exact.chunks)
  const withWarnings = applyNearDuplicateWarnings(exact.chunks, nearDuplicatePairs)
  return {
    chunks: withWarnings,
    exactDuplicatesRemoved: exact.exactDuplicatesRemoved,
    nearDuplicatePairs,
  }
}

export function assignChunkIndexes(chunks: DraftChunk[]): PolicyChunk[] {
  return chunks.map((chunk, index) => ({
    ...chunk,
    chunkIndex: index,
  }))
}
