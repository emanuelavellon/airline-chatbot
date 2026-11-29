/**
 * Typed Vectorize upsert/query helpers with dependency injection.
 * Enforces ID byte limits, metadata size, and dimension checks.
 */

import { sanitizeUpstreamErrorMessage } from '../../shared/devAiRemoteBindings'
import {
  MAX_GET_BY_IDS_BATCH_SIZE,
  VECTOR_ID_MAX_BYTES,
  VECTOR_METADATA_MAX_BYTES,
  VECTORIZE_DIMENSIONS,
  VECTORIZE_UPSERT_BATCH_MAX,
  VECTORIZE_UPSERT_BATCH_SIZE,
  embeddingVectorSchema,
  vectorMetadataSchema,
  type VectorMetadata,
} from '../schemas/ragIngestSchema'

export { MAX_GET_BY_IDS_BATCH_SIZE }

export type VectorStoreErrorCode =
  | 'BINDING_UNAVAILABLE'
  | 'EMPTY_BATCH'
  | 'BATCH_TOO_LARGE'
  | 'INVALID_VECTOR_ID'
  | 'INVALID_METADATA'
  | 'METADATA_TOO_LARGE'
  | 'DIMENSION_MISMATCH'
  | 'NAMESPACE_MISMATCH'
  | 'UPSERT_FAILED'
  | 'QUERY_FAILED'
  | 'GET_FAILED'
  | 'DESCRIBE_FAILED'
  | 'DELETE_FAILED'
  | 'DELETE_NOT_ALLOWED'
  | 'INVALID_QUERY_RESPONSE'

export class VectorStoreError extends Error {
  readonly code: VectorStoreErrorCode

  constructor(code: VectorStoreErrorCode, message: string) {
    super(message)
    this.name = 'VectorStoreError'
    this.code = code
  }
}

export type UpsertVectorInput = {
  id: string
  values: number[]
  metadata: VectorMetadata
  namespace?: string
}

export type UpsertResult = {
  mutationId?: string
  ids?: string[]
  count: number
}

export type QueryMatch = {
  id: string
  score: number
  namespace?: string | null
  metadata?: Record<string, VectorizeVectorMetadata>
}

export type QueryResult = {
  matches: QueryMatch[]
  count: number
  raw?: unknown
}

export type RetrievedVector = {
  id: string
  namespace?: string | null
  metadata?: Record<string, VectorizeVectorMetadata>
  values?: number[]
}

export type IndexStatus = {
  dimensions: number | null
  vectorCount: number | null
  processedUpToMutation: string | null
  processedUpToDatetime: string | null
  raw: unknown
}

/** Binding may be legacy VectorizeIndex or V2 Vectorize at runtime. */
export type VectorizeBinding = VectorizeIndex | Vectorize

export interface VectorStoreService {
  upsert(vectors: UpsertVectorInput[]): Promise<UpsertResult>
  query(
    values: number[],
    options?: {
      topK?: number
      namespace?: string
      returnMetadata?: boolean | VectorizeMetadataRetrievalLevel
      returnValues?: boolean
    },
  ): Promise<QueryResult>
  getByIds(ids: string[]): Promise<RetrievedVector[]>
  describeIndex(): Promise<IndexStatus>
  /**
   * Delete vectors by ID. When `allowedIds` is provided, every id must be in
   * that allowlist (used to confine smoke-test cleanup).
   */
  deleteByIds(ids: string[], allowedIds?: ReadonlySet<string>): Promise<UpsertResult>
}

function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength
}

/** Split IDs into sequential batches of at most `batchSize` (default: API max 20). */
export function chunkGetByIdsBatches(
  ids: string[],
  batchSize: number = MAX_GET_BY_IDS_BATCH_SIZE,
): string[][] {
  if (batchSize < 1 || batchSize > MAX_GET_BY_IDS_BATCH_SIZE) {
    throw new VectorStoreError(
      'BATCH_TOO_LARGE',
      `getByIds batch size must be 1..${MAX_GET_BY_IDS_BATCH_SIZE} (got ${batchSize}).`,
    )
  }
  if (ids.length === 0) {
    return []
  }
  const batches: string[][] = []
  for (let index = 0; index < ids.length; index += batchSize) {
    batches.push(ids.slice(index, index + batchSize))
  }
  return batches
}

export function assertValidVectorId(id: string): void {
  const bytes = utf8ByteLength(id)
  if (id.trim().length === 0 || bytes > VECTOR_ID_MAX_BYTES) {
    throw new VectorStoreError(
      'INVALID_VECTOR_ID',
      `Vector id must be 1..${VECTOR_ID_MAX_BYTES} bytes (got ${bytes}).`,
    )
  }
}

export function assertValidMetadata(metadata: VectorMetadata): void {
  const parsed = vectorMetadataSchema.safeParse(metadata)
  if (!parsed.success) {
    throw new VectorStoreError('INVALID_METADATA', 'Vector metadata failed schema validation.')
  }

  // Metadata keys must not contain `.` / `"` or start with `$` (Cloudflare docs).
  for (const key of Object.keys(metadata)) {
    if (key.length === 0 || key.includes('.') || key.includes('"') || key.startsWith('$')) {
      throw new VectorStoreError(
        'INVALID_METADATA',
        `Illegal Vectorize metadata key: ${key}`,
      )
    }
  }

  const bytes = utf8ByteLength(JSON.stringify(metadata))
  if (bytes > VECTOR_METADATA_MAX_BYTES) {
    throw new VectorStoreError(
      'METADATA_TOO_LARGE',
      `Metadata is ${bytes} bytes; max is ${VECTOR_METADATA_MAX_BYTES}.`,
    )
  }
}

/**
 * Ensure every vector in a batch shares the same namespace (or all omit it).
 */
export function assertConsistentNamespaces(
  vectors: Array<{ namespace?: string | null }>,
  expectedNamespace?: string,
): string | undefined {
  if (vectors.length === 0) {
    return expectedNamespace
  }
  const namespaces = vectors.map((vector) => vector.namespace ?? undefined)
  const unique = new Set(namespaces)
  if (unique.size > 1) {
    throw new VectorStoreError(
      'NAMESPACE_MISMATCH',
      `Upsert/query batch mixes namespaces: ${[...unique].map((value) => value ?? '<none>').join(', ')}`,
    )
  }
  const actual = namespaces[0]
  if (expectedNamespace !== undefined && actual !== expectedNamespace) {
    throw new VectorStoreError(
      'NAMESPACE_MISMATCH',
      `Expected namespace "${expectedNamespace}" but found "${actual ?? '<none>'}".`,
    )
  }
  return actual
}

function normalizeMutationResult(
  result: VectorizeVectorMutation | VectorizeAsyncMutation,
  fallbackCount: number,
): UpsertResult {
  if ('mutationId' in result && typeof result.mutationId === 'string') {
    return {
      mutationId: result.mutationId,
      count: fallbackCount,
    }
  }
  const legacy = result as VectorizeVectorMutation
  return {
    ids: legacy.ids,
    count: legacy.count ?? fallbackCount,
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : null
}

/**
 * Normalize Vectorize query responses across Workers binding / remote proxy shapes.
 */
export function parseVectorizeQueryResult(raw: unknown): QueryResult {
  const root = asRecord(raw)
  if (!root) {
    throw new VectorStoreError(
      'INVALID_QUERY_RESPONSE',
      'Vectorize query returned a non-object response.',
    )
  }

  // Some remotes wrap the payload as { result: { matches, count } }.
  const payload = asRecord(root.result) ?? root
  const matchesRaw = payload.matches
  if (!Array.isArray(matchesRaw)) {
    throw new VectorStoreError(
      'INVALID_QUERY_RESPONSE',
      'Vectorize query response missing matches[].',
    )
  }

  const matches: QueryMatch[] = []
  for (const entry of matchesRaw) {
    const match = asRecord(entry)
    if (!match) {
      throw new VectorStoreError(
        'INVALID_QUERY_RESPONSE',
        'Vectorize match entry is not an object.',
      )
    }
    const id = match.id
    const score = match.score
    if (typeof id !== 'string' || id.trim().length === 0) {
      throw new VectorStoreError(
        'INVALID_QUERY_RESPONSE',
        'Vectorize match is missing a non-empty id.',
      )
    }
    if (typeof score !== 'number' || !Number.isFinite(score)) {
      throw new VectorStoreError(
        'INVALID_QUERY_RESPONSE',
        `Vectorize match ${id} is missing a finite score.`,
      )
    }
    const metadata = asRecord(match.metadata) as
      | Record<string, VectorizeVectorMetadata>
      | null
    const namespace =
      typeof match.namespace === 'string'
        ? match.namespace
        : match.namespace === null
          ? null
          : undefined
    matches.push({
      id,
      score,
      namespace,
      ...(metadata ? { metadata } : {}),
    })
  }

  const count =
    typeof payload.count === 'number' && Number.isFinite(payload.count)
      ? payload.count
      : matches.length

  return { matches, count, raw }
}

export function parseRetrievedVectors(raw: unknown): RetrievedVector[] {
  if (!Array.isArray(raw)) {
    throw new VectorStoreError(
      'GET_FAILED',
      'Vectorize getByIds returned a non-array response.',
    )
  }
  return raw.map((entry, index) => {
    const vector = asRecord(entry)
    if (!vector || typeof vector.id !== 'string') {
      throw new VectorStoreError(
        'GET_FAILED',
        `Vectorize getByIds entry at ${index} is missing id.`,
      )
    }
    const metadata = asRecord(vector.metadata) as
      | Record<string, VectorizeVectorMetadata>
      | null
    const values = Array.isArray(vector.values)
      ? vector.values.filter((value): value is number => typeof value === 'number')
      : undefined
    return {
      id: vector.id,
      namespace:
        typeof vector.namespace === 'string'
          ? vector.namespace
          : vector.namespace === null
            ? null
            : undefined,
      ...(metadata ? { metadata } : {}),
      ...(values ? { values } : {}),
    }
  })
}

export function parseIndexStatus(raw: unknown): IndexStatus {
  const root = asRecord(raw)
  if (!root) {
    throw new VectorStoreError('DESCRIBE_FAILED', 'Vectorize describe returned a non-object.')
  }

  const config = asRecord(root.config)
  const dimensionsFromConfig =
    config && typeof config.dimensions === 'number' ? config.dimensions : null
  const dimensions =
    typeof root.dimensions === 'number'
      ? root.dimensions
      : dimensionsFromConfig

  const vectorCount =
    typeof root.vectorCount === 'number'
      ? root.vectorCount
      : typeof root.vectorsCount === 'number'
        ? root.vectorsCount
        : null

  const processedUpToMutation =
    typeof root.processedUpToMutation === 'string'
      ? root.processedUpToMutation
      : root.processedUpToMutation != null
        ? String(root.processedUpToMutation)
        : null

  const processedUpToDatetime =
    typeof root.processedUpToDatetime === 'string'
      ? root.processedUpToDatetime
      : root.processedUpToDatetime != null
        ? String(root.processedUpToDatetime)
        : null

  return {
    dimensions,
    vectorCount,
    processedUpToMutation,
    processedUpToDatetime,
    raw,
  }
}

export function createVectorStoreService(
  index: VectorizeBinding | undefined,
  options?: { upsertBatchSize?: number },
): VectorStoreService {
  const configuredBatchSize = options?.upsertBatchSize ?? VECTORIZE_UPSERT_BATCH_SIZE

  return {
    async upsert(vectors: UpsertVectorInput[]): Promise<UpsertResult> {
      if (!index) {
        throw new VectorStoreError(
          'BINDING_UNAVAILABLE',
          'VECTORIZE binding is unavailable.',
        )
      }
      if (vectors.length === 0) {
        throw new VectorStoreError('EMPTY_BATCH', 'No vectors provided for upsert.')
      }
      if (vectors.length > VECTORIZE_UPSERT_BATCH_MAX) {
        throw new VectorStoreError(
          'BATCH_TOO_LARGE',
          `Upsert batch ${vectors.length} exceeds hard max ${VECTORIZE_UPSERT_BATCH_MAX}.`,
        )
      }
      if (vectors.length > configuredBatchSize) {
        throw new VectorStoreError(
          'BATCH_TOO_LARGE',
          `Upsert batch ${vectors.length} exceeds configured limit ${configuredBatchSize}.`,
        )
      }

      assertConsistentNamespaces(vectors)

      const payload: VectorizeVector[] = vectors.map((vector) => {
        assertValidVectorId(vector.id)
        const values = embeddingVectorSchema.safeParse(vector.values)
        if (!values.success) {
          throw new VectorStoreError(
            'DIMENSION_MISMATCH',
            `Vector ${vector.id} must have ${VECTORIZE_DIMENSIONS} finite dimensions.`,
          )
        }
        assertValidMetadata(vector.metadata)
        return {
          id: vector.id,
          values: values.data,
          metadata: vector.metadata,
          ...(vector.namespace ? { namespace: vector.namespace } : {}),
        }
      })

      try {
        const result = await index.upsert(payload)
        return normalizeMutationResult(result, payload.length)
      } catch (error) {
        if (error instanceof VectorStoreError) {
          throw error
        }
        throw new VectorStoreError(
          'UPSERT_FAILED',
          error instanceof Error
            ? `Vectorize upsert failed: ${error.message}`
            : 'Vectorize upsert failed.',
        )
      }
    },

    async query(values, queryOptions = {}): Promise<QueryResult> {
      if (!index) {
        throw new VectorStoreError(
          'BINDING_UNAVAILABLE',
          'VECTORIZE binding is unavailable.',
        )
      }
      const parsed = embeddingVectorSchema.safeParse(values)
      if (!parsed.success) {
        throw new VectorStoreError(
          'DIMENSION_MISMATCH',
          `Query vector must have ${VECTORIZE_DIMENSIONS} finite dimensions.`,
        )
      }

      const topK = queryOptions.topK ?? 5
      const returnMetadata = queryOptions.returnMetadata ?? 'all'
      try {
        const result = await index.query(parsed.data, {
          topK,
          ...(queryOptions.namespace !== undefined
            ? { namespace: queryOptions.namespace }
            : {}),
          returnMetadata,
          ...(queryOptions.returnValues !== undefined
            ? { returnValues: queryOptions.returnValues }
            : {}),
        })
        return parseVectorizeQueryResult(result)
      } catch (error) {
        if (error instanceof VectorStoreError) {
          throw error
        }
        const rawMessage =
          error instanceof Error ? error.message : 'Vectorize query failed.'
        // Server-side only: keep the sanitized Cloudflare/upstream message for operators.
        // Never forward this string to API clients.
        console.error(
          JSON.stringify({
            event: 'vectorize_query_failed',
            errorCode: 'QUERY_FAILED',
            dimensions: parsed.data.length,
            topK,
            namespace: queryOptions.namespace ?? null,
            returnMetadata,
            sanitizedMessage: sanitizeUpstreamErrorMessage(rawMessage),
          }),
        )
        throw new VectorStoreError(
          'QUERY_FAILED',
          error instanceof Error
            ? `Vectorize query failed: ${error.message}`
            : 'Vectorize query failed.',
        )
      }
    },

    async getByIds(ids: string[]): Promise<RetrievedVector[]> {
      if (!index) {
        throw new VectorStoreError(
          'BINDING_UNAVAILABLE',
          'VECTORIZE binding is unavailable.',
        )
      }
      // Empty input is a no-op so callers can safely audit arbitrary lists.
      if (ids.length === 0) {
        return []
      }
      for (const id of ids) {
        assertValidVectorId(id)
      }

      // Vectorize rejects payloads with >20 IDs (error 40007). Batch sequentially.
      const batches = chunkGetByIdsBatches(ids, MAX_GET_BY_IDS_BATCH_SIZE)
      const retrieved: RetrievedVector[] = []
      try {
        for (const batch of batches) {
          const raw = await index.getByIds(batch)
          retrieved.push(...parseRetrievedVectors(raw))
        }
        return retrieved
      } catch (error) {
        if (error instanceof VectorStoreError) {
          throw error
        }
        throw new VectorStoreError(
          'GET_FAILED',
          error instanceof Error
            ? `Vectorize getByIds failed: ${error.message}`
            : 'Vectorize getByIds failed.',
        )
      }
    },

    async describeIndex(): Promise<IndexStatus> {
      if (!index) {
        throw new VectorStoreError(
          'BINDING_UNAVAILABLE',
          'VECTORIZE binding is unavailable.',
        )
      }
      try {
        const raw = await index.describe()
        return parseIndexStatus(raw)
      } catch (error) {
        if (error instanceof VectorStoreError) {
          throw error
        }
        throw new VectorStoreError(
          'DESCRIBE_FAILED',
          error instanceof Error
            ? `Vectorize describe failed: ${error.message}`
            : 'Vectorize describe failed.',
        )
      }
    },

    async deleteByIds(ids, allowedIds): Promise<UpsertResult> {
      if (!index) {
        throw new VectorStoreError(
          'BINDING_UNAVAILABLE',
          'VECTORIZE binding is unavailable.',
        )
      }
      if (ids.length === 0) {
        throw new VectorStoreError('EMPTY_BATCH', 'No vector ids provided for delete.')
      }
      for (const id of ids) {
        assertValidVectorId(id)
        if (allowedIds && !allowedIds.has(id)) {
          throw new VectorStoreError(
            'DELETE_NOT_ALLOWED',
            `Refusing to delete vector id outside allowlist: ${id}`,
          )
        }
      }

      try {
        const result = await index.deleteByIds(ids)
        return normalizeMutationResult(result, ids.length)
      } catch (error) {
        throw new VectorStoreError(
          'DELETE_FAILED',
          error instanceof Error
            ? `Vectorize delete failed: ${error.message}`
            : 'Vectorize delete failed.',
        )
      }
    },
  }
}
