/**
 * Minimal Server-Sent Events helpers using native Web Streams.
 * Payload JSON is validated by callers before enqueue.
 */

import type { ChatStreamEvent } from '../../shared/chatStreamSchema'

const encoder = new TextEncoder()

export const SSE_HEADERS = {
  'Content-Type': 'text/event-stream; charset=utf-8',
  'Cache-Control': 'no-store, no-cache',
  Connection: 'keep-alive',
  'X-Accel-Buffering': 'no',
} as const

/** Format one SSE `data:` frame (JSON object per line, blank line terminator). */
export function formatSseData(payload: unknown): string {
  return `data: ${JSON.stringify(payload)}\n\n`
}

export function encodeSseEvent(event: ChatStreamEvent): Uint8Array {
  return encoder.encode(formatSseData(event))
}

export interface SseWriter {
  write(event: ChatStreamEvent): void
  close(): void
  error(reason?: unknown): void
}

/**
 * Create an SSE ReadableStream paired with a typed writer.
 * `cancel` runs when the client disconnects or the consumer cancels.
 */
export function createSseResponse(
  run: (writer: SseWriter, signal: AbortSignal) => Promise<void>,
  options: { signal?: AbortSignal } = {},
): Response {
  const abortController = new AbortController()
  const externalSignal = options.signal

  const onExternalAbort = () => {
    abortController.abort(externalSignal?.reason ?? new Error('Client disconnected'))
  }
  if (externalSignal) {
    if (externalSignal.aborted) {
      onExternalAbort()
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true })
    }
  }

  let closed = false
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const writer: SseWriter = {
        write(event) {
          if (closed || abortController.signal.aborted) return
          controller.enqueue(encodeSseEvent(event))
        },
        close() {
          if (closed) return
          closed = true
          try {
            controller.close()
          } catch {
            // Already closed by cancel/error.
          }
        },
        error(reason) {
          if (closed) return
          closed = true
          try {
            controller.error(reason)
          } catch {
            // Already closed.
          }
        },
      }

      void (async () => {
        try {
          await run(writer, abortController.signal)
          writer.close()
        } catch (error) {
          if (abortController.signal.aborted) {
            writer.close()
            return
          }
          writer.error(error)
        } finally {
          externalSignal?.removeEventListener('abort', onExternalAbort)
        }
      })()
    },
    cancel() {
      abortController.abort(new Error('Client disconnected'))
    },
  })

  return new Response(stream, { headers: { ...SSE_HEADERS } })
}
