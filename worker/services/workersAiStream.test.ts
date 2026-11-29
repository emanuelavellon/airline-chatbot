import { describe, expect, it } from 'vitest'
import {
  consumeWorkersAiSseStream,
  WorkersAiStreamError,
} from './workersAiStream'
import {
  nativeSseChunk,
  nativeToolCallSseChunk,
  openaiSseChunk,
  sseDone,
  sseReadableStream,
} from './streamTestUtils'

describe('consumeWorkersAiSseStream', () => {
  it('parses OpenAI-compatible content deltas', async () => {
    const stream = sseReadableStream([
      openaiSseChunk({ content: 'Hel' }),
      openaiSseChunk({ content: 'lo' }),
      openaiSseChunk({ content: '!', finishReason: 'stop' }),
      sseDone(),
    ])

    const result = await consumeWorkersAiSseStream(stream)
    expect(result.content).toBe('Hello!')
    expect(result.contentChunks).toEqual(['Hel', 'lo', '!'])
    expect(result.finishReason).toBe('stop')
    expect(result.toolCalls).toEqual([])
  })

  it('accumulates fragmented tool-call arguments without exposing them as content', async () => {
    const stream = sseReadableStream([
      openaiSseChunk({
        toolCalls: [
          {
            index: 0,
            id: 'call_1',
            type: 'function',
            function: { name: 'searchFlights', arguments: '' },
          },
        ],
      }),
      openaiSseChunk({
        toolCalls: [
          {
            index: 0,
            function: { arguments: '{"origin":"DEL"' },
          },
        ],
      }),
      openaiSseChunk({
        toolCalls: [
          {
            index: 0,
            function: { arguments: ',"destination":"BOM"}' },
          },
        ],
        finishReason: 'tool_calls',
      }),
      sseDone(),
    ])

    const result = await consumeWorkersAiSseStream(stream)
    expect(result.content).toBe('')
    expect(result.toolCalls).toHaveLength(1)
    expect(result.toolCalls[0]).toEqual({
      id: 'call_1',
      name: 'searchFlights',
      arguments: '{"origin":"DEL","destination":"BOM"}',
    })
  })

  it('parses native Workers AI response + tool_calls frames', async () => {
    const stream = sseReadableStream([
      nativeSseChunk('Hi '),
      nativeToolCallSseChunk([
        {
          index: 0,
          id: 'call_p',
          type: 'function',
          function: { name: 'lookupAirlinePolicies', arguments: '{"query":"baggage"}' },
        },
      ]),
      sseDone(),
    ])

    const result = await consumeWorkersAiSseStream(stream)
    expect(result.content).toBe('Hi ')
    expect(result.toolCalls[0]?.name).toBe('lookupAirlinePolicies')
  })

  it('aborts cleanly when the signal fires', async () => {
    const controller = new AbortController()
    const stream = sseReadableStream(
      [openaiSseChunk({ content: 'a' }), openaiSseChunk({ content: 'b' }), sseDone()],
      { delayMs: 20, signal: controller.signal },
    )

    const pending = consumeWorkersAiSseStream(stream, { signal: controller.signal })
    controller.abort()
    await expect(pending).rejects.toBeInstanceOf(WorkersAiStreamError)
  })
})
