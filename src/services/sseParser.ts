/**
 * Incremental SSE frame parser for POST /api/chat/stream.
 * Handles fragmented TCP/chunk boundaries and incomplete UTF-8 sequences
 * via TextDecoder({ stream: true }).
 */

export interface ParseSseOptions {
  readonly signal?: AbortSignal
}

function createAbortError(): DOMException {
  return new DOMException('Request aborted', 'AbortError')
}

/**
 * Split the next complete SSE event (terminated by a blank line) from the buffer.
 * Supports both LF and CRLF event terminators.
 */
export function splitNextSseEvent(buffer: string): { event: string; rest: string } | null {
  const crlfIndex = buffer.indexOf('\r\n\r\n')
  const lfIndex = buffer.indexOf('\n\n')

  if (crlfIndex !== -1 && (lfIndex === -1 || crlfIndex <= lfIndex)) {
    return {
      event: buffer.slice(0, crlfIndex),
      rest: buffer.slice(crlfIndex + 4),
    }
  }

  if (lfIndex !== -1) {
    return {
      event: buffer.slice(0, lfIndex),
      rest: buffer.slice(lfIndex + 2),
    }
  }

  return null
}

/**
 * Extract the JSON payload from SSE `data:` field(s).
 * Multi-line `data:` values are joined with `\n` per the SSE specification.
 * Returns null for comment-only / empty frames.
 */
export function extractSseDataPayload(rawEvent: string): string | null {
  if (!rawEvent) {
    return null
  }

  const dataLines: string[] = []
  for (const line of rawEvent.split(/\r?\n/)) {
    if (!line || line.startsWith(':')) {
      continue
    }

    if (line.startsWith('data:')) {
      const value = line.slice(5)
      dataLines.push(value.startsWith(' ') ? value.slice(1) : value)
      continue
    }

    // Ignore event:/id:/retry: and other fields — only data payloads matter.
  }

  if (dataLines.length === 0) {
    return null
  }

  return dataLines.join('\n')
}

/**
 * Yield parsed JSON objects from an SSE byte stream.
 * Unknown or non-JSON frames are not yielded — callers validate with Zod.
 */
export async function* parseSseJsonStream(
  stream: ReadableStream<Uint8Array>,
  options: ParseSseOptions = {},
): AsyncGenerator<unknown> {
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  const throwIfAborted = () => {
    if (options.signal?.aborted) {
      throw createAbortError()
    }
  }

  try {
    throwIfAborted()

    while (true) {
      throwIfAborted()
      const { done, value } = await reader.read()
      if (done) {
        buffer += decoder.decode()
        break
      }

      buffer += decoder.decode(value, { stream: true })

      let next = splitNextSseEvent(buffer)
      while (next) {
        buffer = next.rest
        const payload = extractSseDataPayload(next.event)
        if (payload !== null) {
          yield JSON.parse(payload) as unknown
        }
        next = splitNextSseEvent(buffer)
      }
    }

    const trailing = extractSseDataPayload(buffer)
    if (trailing !== null) {
      yield JSON.parse(trailing) as unknown
    }
  } finally {
    reader.releaseLock()
  }
}
