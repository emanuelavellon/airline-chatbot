import { describe, expect, it } from 'vitest'
import {
  extractSseDataPayload,
  parseSseJsonStream,
  splitNextSseEvent,
} from './sseParser'

function encodeChunks(parts: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder()
  let index = 0
  return new ReadableStream({
    pull(controller) {
      if (index >= parts.length) {
        controller.close()
        return
      }
      controller.enqueue(encoder.encode(parts[index]))
      index += 1
    },
  })
}

describe('splitNextSseEvent / extractSseDataPayload', () => {
  it('splits LF and CRLF terminated frames', () => {
    expect(splitNextSseEvent('data: {"a":1}\n\nrest')).toEqual({
      event: 'data: {"a":1}',
      rest: 'rest',
    })
    expect(splitNextSseEvent('data: {"a":1}\r\n\r\nrest')).toEqual({
      event: 'data: {"a":1}',
      rest: 'rest',
    })
    expect(splitNextSseEvent('data: incomplete')).toBeNull()
  })

  it('joins multi-line data fields and ignores comments', () => {
    expect(extractSseDataPayload(': keep-alive\ndata: {"x":1}')).toBe('{"x":1}')
    expect(extractSseDataPayload('data: {"a":1}\ndata: more')).toBe('{"a":1}\nmore')
    expect(extractSseDataPayload(': only comment')).toBeNull()
  })
})

describe('parseSseJsonStream', () => {
  it('parses fragmented SSE frames across arbitrary chunk boundaries', async () => {
    const stream = encodeChunks([
      'data: {"type":"status","phase":"st',
      'arted"}\n\ndata: {"type":"text_delta","text":"Hel',
      'lo"}\n\n',
      'data: {"type":"done","reply":"Hello","inferencesUsed":1}\n\n',
    ])

    const events: unknown[] = []
    for await (const event of parseSseJsonStream(stream)) {
      events.push(event)
    }

    expect(events).toEqual([
      { type: 'status', phase: 'started' },
      { type: 'text_delta', text: 'Hello' },
      { type: 'done', reply: 'Hello', inferencesUsed: 1 },
    ])
  })

  it('decodes split UTF-8 multibyte sequences safely', async () => {
    const encoder = new TextEncoder()
    const frame = encoder.encode('data: {"type":"text_delta","text":"नमस्ते"}\n\n')
    // Split inside the Devanagari UTF-8 sequence.
    const mid = frame.indexOf(0xe0) + 1
    expect(mid).toBeGreaterThan(0)

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(frame.slice(0, mid))
        controller.enqueue(frame.slice(mid))
        controller.close()
      },
    })

    const events: unknown[] = []
    for await (const event of parseSseJsonStream(stream)) {
      events.push(event)
    }

    expect(events).toEqual([{ type: 'text_delta', text: 'नमस्ते' }])
  })

  it('aborts while reading when the signal fires', async () => {
    const controller = new AbortController()
    const stream = new ReadableStream<Uint8Array>({
      start(streamController) {
        // Never enqueues — wait until cancelled.
        controller.signal.addEventListener(
          'abort',
          () => {
            streamController.error(new DOMException('Aborted', 'AbortError'))
          },
          { once: true },
        )
      },
    })

    const pending = parseSseJsonStream(stream, { signal: controller.signal })
    const iteration = pending.next()
    controller.abort()

    await expect(iteration).rejects.toMatchObject({ name: 'AbortError' })
  })
})
