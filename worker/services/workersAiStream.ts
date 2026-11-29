/**
 * Parse Workers AI `stream: true` ReadableStream (SSE bytes) into structured deltas.
 *
 * Official Gemma 4 docs + Ai.run overload: `stream: true` → `Promise<ReadableStream>`.
 * Chunk formats observed in Cloudflare workers-ai-provider:
 * 1. Native: `{ response?: string, tool_calls?: [...] }`
 * 2. OpenAI-compatible: `{ choices: [{ delta: { content?, tool_calls? }, finish_reason? }] }`
 *
 * Tool-call argument fragments are accumulated server-side and never forwarded to clients.
 */

export interface StreamedToolCallAccumulator {
  id: string
  name: string
  arguments: string
}

export interface WorkersAiStreamResult {
  content: string
  /** Content deltas in arrival order (genuine model chunks). */
  contentChunks: string[]
  toolCalls: StreamedToolCallAccumulator[]
  finishReason: string | null
}

export class WorkersAiStreamError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WorkersAiStreamError'
  }
}

function isNullFinalizationToolCall(tc: Record<string, unknown>): boolean {
  const fn = tc.function as Record<string, unknown> | undefined
  const name = (fn?.name ?? tc.name ?? null) as string | null
  const args = (fn?.arguments ?? tc.arguments ?? null) as string | null
  const id = (tc.id ?? null) as string | null
  return !id && !name && (!args || args === '')
}

function mergeToolCallDelta(
  state: Map<number, StreamedToolCallAccumulator>,
  raw: Record<string, unknown>,
): void {
  if (isNullFinalizationToolCall(raw)) return

  const index = typeof raw.index === 'number' ? raw.index : 0
  const fn = raw.function as Record<string, unknown> | undefined
  const name = (fn?.name ?? raw.name ?? '') as string
  const argsPiece = (fn?.arguments ?? raw.arguments ?? '') as string
  const id = (raw.id ?? '') as string

  const existing = state.get(index)
  if (!existing) {
    state.set(index, {
      id: id || `tool_call_${index}`,
      name: name || '',
      arguments: typeof argsPiece === 'string' ? argsPiece : '',
    })
    return
  }

  if (id) existing.id = id
  if (name) existing.name = name
  if (typeof argsPiece === 'string' && argsPiece.length > 0) {
    existing.arguments += argsPiece
  }
}

function extractSseDataPayloads(buffer: string): { payloads: string[]; rest: string } {
  const payloads: string[] = []
  let rest = buffer

  while (true) {
    const separated = rest.match(/\r?\n\r?\n/)
    if (!separated || separated.index === undefined) break

    const frame = rest.slice(0, separated.index)
    rest = rest.slice(separated.index + separated[0].length)

    const dataLines: string[] = []
    for (const line of frame.split(/\r?\n/)) {
      if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart())
      }
    }
    if (dataLines.length > 0) {
      payloads.push(dataLines.join('\n'))
    }
  }

  return { payloads, rest }
}

export interface ConsumeWorkersAiStreamOptions {
  readonly signal?: AbortSignal
  /** Called for each genuine content delta as it arrives (before tool/text decision). */
  readonly onContentDelta?: (delta: string) => void
  /** Called when structured tool-call activity is observed. */
  readonly onToolCallActivity?: () => void
}

/**
 * Consume a Workers AI SSE byte stream into aggregated content + tool calls.
 * Throws if the abort signal fires mid-read.
 */
export async function consumeWorkersAiSseStream(
  stream: ReadableStream<Uint8Array>,
  options: ConsumeWorkersAiStreamOptions = {},
): Promise<WorkersAiStreamResult> {
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let pending = ''
  let content = ''
  const contentChunks: string[] = []
  const toolState = new Map<number, StreamedToolCallAccumulator>()
  let finishReason: string | null = null
  let sawDone = false

  const throwIfAborted = () => {
    if (options.signal?.aborted) {
      throw new WorkersAiStreamError('Upstream AI stream aborted.')
    }
  }

  try {
    while (true) {
      throwIfAborted()
      let readResult: ReadableStreamReadResult<Uint8Array>
      try {
        readResult = await reader.read()
      } catch (error) {
        if (options.signal?.aborted) {
          throw new WorkersAiStreamError('Upstream AI stream aborted.')
        }
        throw error
      }
      const { done, value } = readResult
      if (done) break

      pending += decoder.decode(value, { stream: true })
      const extracted = extractSseDataPayloads(pending)
      pending = extracted.rest

      for (const payload of extracted.payloads) {
        if (!payload || payload === '[DONE]') {
          if (payload === '[DONE]') sawDone = true
          continue
        }

        let parsed: Record<string, unknown>
        try {
          parsed = JSON.parse(payload) as Record<string, unknown>
        } catch {
          continue
        }

        // Native Workers AI format
        if (typeof parsed.response === 'string' && parsed.response.length > 0) {
          content += parsed.response
          contentChunks.push(parsed.response)
          options.onContentDelta?.(parsed.response)
        }
        if (Array.isArray(parsed.tool_calls)) {
          options.onToolCallActivity?.()
          for (const tc of parsed.tool_calls) {
            if (tc && typeof tc === 'object') {
              mergeToolCallDelta(toolState, tc as Record<string, unknown>)
            }
          }
        }
        if (typeof parsed.finish_reason === 'string') {
          finishReason = parsed.finish_reason
        }

        // OpenAI-compatible chunk format
        const choices = parsed.choices
        if (Array.isArray(choices) && choices[0] && typeof choices[0] === 'object') {
          const choice = choices[0] as Record<string, unknown>
          if (typeof choice.finish_reason === 'string') {
            finishReason = choice.finish_reason
          }
          const delta = choice.delta
          if (delta && typeof delta === 'object') {
            const deltaObj = delta as Record<string, unknown>
            if (typeof deltaObj.content === 'string' && deltaObj.content.length > 0) {
              content += deltaObj.content
              contentChunks.push(deltaObj.content)
              options.onContentDelta?.(deltaObj.content)
            }
            if (Array.isArray(deltaObj.tool_calls)) {
              options.onToolCallActivity?.()
              for (const tc of deltaObj.tool_calls) {
                if (tc && typeof tc === 'object') {
                  mergeToolCallDelta(toolState, tc as Record<string, unknown>)
                }
              }
            }
          }
        }
      }
    }

    // Flush decoder + trailing frame without blank-line terminator
    pending += decoder.decode()
    if (pending.trim()) {
      const extracted = extractSseDataPayloads(pending + '\n\n')
      for (const payload of extracted.payloads) {
        if (!payload || payload === '[DONE]') {
          if (payload === '[DONE]') sawDone = true
          continue
        }
        try {
          const parsed = JSON.parse(payload) as Record<string, unknown>
          if (typeof parsed.response === 'string' && parsed.response.length > 0) {
            content += parsed.response
            contentChunks.push(parsed.response)
            options.onContentDelta?.(parsed.response)
          }
        } catch {
          // ignore trailing garbage
        }
      }
    }

    void sawDone

    return {
      content,
      contentChunks,
      toolCalls: [...toolState.entries()]
        .sort(([a], [b]) => a - b)
        .map(([, value]) => value),
      finishReason,
    }
  } finally {
    try {
      reader.releaseLock()
    } catch {
      // ignore
    }
  }
}

/**
 * Live-forward sanitized content from a Workers AI SSE stream.
 * Used for final `tool_choice: none` generations where tool calls are unexpected.
 */
export async function streamWorkersAiTextDeltas(
  stream: ReadableStream<Uint8Array>,
  options: {
    readonly signal?: AbortSignal
    readonly onDelta: (delta: string) => void
  },
): Promise<WorkersAiStreamResult> {
  return consumeWorkersAiSseStream(stream, {
    signal: options.signal,
    onContentDelta: options.onDelta,
    onToolCallActivity: () => {
      throw new WorkersAiStreamError(
        'Unexpected tool_calls while streaming a text-only generation.',
      )
    },
  })
}
