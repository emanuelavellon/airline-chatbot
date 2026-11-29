/** Test helpers for mocking Workers AI SSE byte streams (no remote inference). */

const encoder = new TextEncoder()

/** Build an OpenAI-compatible chat.completion.chunk SSE payload. */
export function openaiSseChunk(options: {
  content?: string | null
  toolCalls?: Array<{
    index?: number
    id?: string | null
    type?: string | null
    function?: { name?: string | null; arguments?: string | null }
  }>
  finishReason?: string | null
}): string {
  const delta: Record<string, unknown> = {}
  if (options.content != null) delta.content = options.content
  if (options.toolCalls) delta.tool_calls = options.toolCalls

  const chunk = {
    id: 'chatcmpl-mock-stream',
    object: 'chat.completion.chunk',
    created: 1764374400,
    model: '@cf/google/gemma-4-26b-a4b-it',
    choices: [
      {
        index: 0,
        delta,
        finish_reason: options.finishReason ?? null,
      },
    ],
  }
  return `data: ${JSON.stringify(chunk)}\n\n`
}

/** Build a native Workers AI `{ response }` SSE payload. */
export function nativeSseChunk(response: string): string {
  return `data: ${JSON.stringify({ response })}\n\n`
}

export function nativeToolCallSseChunk(
  toolCalls: Array<Record<string, unknown>>,
): string {
  return `data: ${JSON.stringify({ tool_calls: toolCalls })}\n\n`
}

export function sseDone(): string {
  return `data: [DONE]\n\n`
}

/** Concatenate SSE frames into a ReadableStream of bytes. */
export function sseReadableStream(
  frames: string[],
  options: { signal?: AbortSignal; delayMs?: number } = {},
): ReadableStream<Uint8Array> {
  let index = 0
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (options.signal?.aborted) {
        controller.error(new Error('aborted'))
        return
      }
      if (index >= frames.length) {
        controller.close()
        return
      }
      if (options.delayMs && options.delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, options.delayMs))
      }
      if (options.signal?.aborted) {
        controller.error(new Error('aborted'))
        return
      }
      controller.enqueue(encoder.encode(frames[index]!))
      index += 1
    },
    cancel() {
      // no-op
    },
  })
}

/** Split a string into single-character SSE native response frames (fragmentation tests). */
export function fragmentedNativeContentStream(text: string): ReadableStream<Uint8Array> {
  const frames = [...text].map((ch) => nativeSseChunk(ch))
  frames.push(sseDone())
  return sseReadableStream(frames)
}
