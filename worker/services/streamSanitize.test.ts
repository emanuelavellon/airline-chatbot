import { describe, expect, it } from 'vitest'
import { StreamTextSanitizer } from './streamSanitize'

function runSanitizer(chunks: readonly string[]): {
  deltas: string[]
  joined: string
  visibleReply: string
  raw: string
} {
  const sanitizer = new StreamTextSanitizer()
  const deltas: string[] = []
  for (const chunk of chunks) {
    const out = sanitizer.push(chunk)
    if (out) deltas.push(out)
  }
  const finished = sanitizer.finish()
  if (finished.emit) deltas.push(finished.emit)
  return {
    deltas,
    joined: deltas.join(''),
    visibleReply: finished.visibleReply,
    raw: sanitizer.getRawAccumulated(),
  }
}

describe('StreamTextSanitizer', () => {
  it('holds back and strips thought markers fragmented across chunks', () => {
    const result = runSanitizer(['Hello ', '<tho', 'ught>secret', '</thought>', 'world'])
    expect(result.joined).toBe(result.visibleReply)
    expect(result.visibleReply).toBe('Hello world')
    expect(result.visibleReply).not.toContain('secret')
    expect(result.visibleReply).not.toContain('thought')
  })

  it('holds back fragmented grounding trailers and strips them on finish', () => {
    const text =
      'Cabin baggage is limited to **7 kg**.\n\n[[maharaja_grounding:supported]]'
    const result = runSanitizer([...text])
    expect(result.joined).toBe(result.visibleReply)
    expect(result.visibleReply).toBe('Cabin baggage is limited to **7 kg**.')
    expect(result.joined).not.toContain('maharaja_grounding')
    expect(result.joined).not.toContain('[[')
  })

  it('strips bare dom_thought split across chunks without damaging prose', () => {
    const result = runSanitizer(['Cabin ', 'dom', '_thought', ' is 7 kg.'])
    expect(result.joined).toBe(result.visibleReply)
    expect(result.visibleReply).toBe('Cabin is 7 kg.')
    expect(result.visibleReply).not.toContain('dom_thought')
  })
})

describe('StreamTextSanitizer Phase 5.1.1 integrity', () => {
  it('preserves spaces across chunk boundaries (journey from regression)', () => {
    const result = runSanitizer([
      'I found simulated flights for your',
      ' journey',
      ' from',
      ' DEL to BOM.',
    ])
    expect(result.joined).toBe(result.visibleReply)
    expect(result.visibleReply).toContain('journey from')
    expect(result.visibleReply).not.toContain('journeyfrom')
    expect(result.deltas).toEqual(
      expect.arrayContaining([' journey', ' from']),
    )
  })

  it('preserves spaces when a chunk ends with whitespace before the next word', () => {
    const result = runSanitizer([
      'I found simulated flights for your journey ',
      'from',
      ' DEL to BOM.',
    ])
    expect(result.joined).toBe(result.visibleReply)
    expect(result.visibleReply).toContain('journey from')
    expect(result.visibleReply).not.toContain('journeyfrom')
  })

  it('does not emit trailer-leading newlines that done.reply would omit (insufficient RAG)', () => {
    const result = runSanitizer([
      'I could not find sufficient official policy evidence for this question.',
      '\n\n',
      '[[maharaja_grounding:insufficient]]',
    ])
    expect(result.joined).toBe(result.visibleReply)
    expect(result.visibleReply).toBe(
      'I could not find sufficient official policy evidence for this question.',
    )
    expect(result.deltas.join('')).not.toMatch(/\n\n$/)
    expect(result.raw).toContain('[[maharaja_grounding:insufficient]]')
  })

  it('preserves single spaces that prevent Iam / allflight / markdown gluing', () => {
    const cases: Array<{ chunks: string[]; expectSubstring: string; forbid: string }> = [
      { chunks: ['I ', 'am', ' Maharaja.'], expectSubstring: 'I am', forbid: 'Iam' },
      { chunks: ['all', ' flight', ' options'], expectSubstring: 'all flight', forbid: 'allflight' },
      {
        chunks: ['2. ', '**', 'Airline', ' Policies**'],
        expectSubstring: '2. **Airline Policies**',
        forbid: '2.**Airline',
      },
    ]

    for (const testCase of cases) {
      const result = runSanitizer(testCase.chunks)
      expect(result.joined).toBe(result.visibleReply)
      expect(result.visibleReply).toContain(testCase.expectSubstring)
      expect(result.visibleReply).not.toContain(testCase.forbid)
    }
  })

  it('preserves Unicode and Markdown emphasis across arbitrary splits', () => {
    const hindi = 'कैबिन बैगेज की सीमा **7 किग्रा** है।'
    const result = runSanitizer([...hindi, '\n', '[[maharaja_grounding:supported]]'])
    expect(result.joined).toBe(result.visibleReply)
    expect(result.visibleReply).toBe(hindi)
    expect(result.visibleReply).toContain('**7 किग्रा**')
  })

  it('keeps concat(deltas) === visibleReply for a long flight-style reply with trailing spaces in chunks', () => {
    const chunks = [
      'Here are the ',
      'simulated ',
      'flight options ',
      'for your journey ',
      'from DEL ',
      'to BOM ',
      'on 2099-06-15.\n\n',
      '1. **SIM-101** departs ',
      '08:00.\n',
      '2. **Airline Policies** may affect ',
      'baggage.',
    ]
    const result = runSanitizer(chunks)
    expect(result.joined).toBe(result.visibleReply)
    expect(result.visibleReply).toContain('journey from DEL')
    expect(result.visibleReply).toContain('2. **Airline Policies**')
    expect(result.visibleReply).not.toContain('journeyfrom')
    expect(result.visibleReply).not.toContain('2.**Airline')
  })
})
