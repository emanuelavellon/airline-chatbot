/**
 * Typed BGE-M3 embedding client with dependency injection.
 * Validates dimensions, finite values, and response ordering.
 */

import {
  BGE_M3_MODEL_ID,
  EMBEDDING_BATCH_MAX,
  EMBEDDING_BATCH_SIZE,
  VECTORIZE_DIMENSIONS,
  embeddingVectorSchema,
} from '../schemas/ragIngestSchema'

export type EmbeddingServiceErrorCode =
  | 'EMPTY_INPUT'
  | 'BATCH_TOO_LARGE'
  | 'PROVIDER_UNAVAILABLE'
  | 'INVALID_RESPONSE'
  | 'DIMENSION_MISMATCH'
  | 'ORDERING_MISMATCH'

export class EmbeddingServiceError extends Error {
  readonly code: EmbeddingServiceErrorCode

  constructor(code: EmbeddingServiceErrorCode, message: string) {
    super(message)
    this.name = 'EmbeddingServiceError'
    this.code = code
  }
}

export type EmbeddingBatchResult = {
  model: typeof BGE_M3_MODEL_ID
  dimensions: typeof VECTORIZE_DIMENSIONS
  vectors: number[][]
}

export interface EmbeddingService {
  embedTexts(texts: string[]): Promise<EmbeddingBatchResult>
}

export type AiRunner = {
  run: (
    model: typeof BGE_M3_MODEL_ID,
    inputs: { text: string | string[]; truncate_inputs?: boolean },
  ) => Promise<unknown>
}

function assertFiniteVector(vector: number[], index: number): void {
  const parsed = embeddingVectorSchema.safeParse(vector)
  if (!parsed.success) {
    throw new EmbeddingServiceError(
      'DIMENSION_MISMATCH',
      `Embedding at index ${index} failed validation (expected ${VECTORIZE_DIMENSIONS} finite floats).`,
    )
  }
}

/**
 * Create an embedding service bound to Workers AI (`@cf/baai/bge-m3`).
 */
export function createEmbeddingService(
  ai: AiRunner | undefined,
  options?: { batchSize?: number },
): EmbeddingService {
  const configuredBatchSize = options?.batchSize ?? EMBEDDING_BATCH_SIZE

  return {
    async embedTexts(texts: string[]): Promise<EmbeddingBatchResult> {
      if (!ai) {
        throw new EmbeddingServiceError(
          'PROVIDER_UNAVAILABLE',
          'Workers AI binding is unavailable.',
        )
      }
      if (texts.length === 0) {
        throw new EmbeddingServiceError('EMPTY_INPUT', 'No texts provided for embedding.')
      }
      if (texts.length > EMBEDDING_BATCH_MAX) {
        throw new EmbeddingServiceError(
          'BATCH_TOO_LARGE',
          `Embedding batch size ${texts.length} exceeds max ${EMBEDDING_BATCH_MAX}.`,
        )
      }
      if (texts.length > configuredBatchSize) {
        throw new EmbeddingServiceError(
          'BATCH_TOO_LARGE',
          `Embedding batch size ${texts.length} exceeds configured limit ${configuredBatchSize}.`,
        )
      }
      if (texts.some((text) => text.trim().length === 0)) {
        throw new EmbeddingServiceError(
          'EMPTY_INPUT',
          'Embedding texts must be non-empty strings.',
        )
      }

      let raw: unknown
      try {
        raw = await ai.run(BGE_M3_MODEL_ID, {
          text: texts,
          truncate_inputs: true,
        })
      } catch (error) {
        throw new EmbeddingServiceError(
          'PROVIDER_UNAVAILABLE',
          error instanceof Error
            ? `Workers AI embedding failed: ${error.message}`
            : 'Workers AI embedding failed.',
        )
      }

      if (!raw || typeof raw !== 'object') {
        throw new EmbeddingServiceError(
          'INVALID_RESPONSE',
          'Workers AI returned a non-object embedding response.',
        )
      }

      const data = (raw as { data?: unknown }).data
      if (!Array.isArray(data)) {
        throw new EmbeddingServiceError(
          'INVALID_RESPONSE',
          'Workers AI embedding response missing data[].',
        )
      }
      if (data.length !== texts.length) {
        throw new EmbeddingServiceError(
          'ORDERING_MISMATCH',
          `Expected ${texts.length} embeddings, received ${data.length}.`,
        )
      }

      const vectors: number[][] = []
      for (let index = 0; index < data.length; index += 1) {
        const candidate = data[index]
        if (!Array.isArray(candidate) || !candidate.every((value) => typeof value === 'number')) {
          throw new EmbeddingServiceError(
            'INVALID_RESPONSE',
            `Embedding at index ${index} is not a number[].`,
          )
        }
        assertFiniteVector(candidate, index)
        vectors.push(candidate)
      }

      return {
        model: BGE_M3_MODEL_ID,
        dimensions: VECTORIZE_DIMENSIONS,
        vectors,
      }
    },
  }
}
