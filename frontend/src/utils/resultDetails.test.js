import { describe, it, expect } from 'vitest'
import { formatElapsed, resultDetails } from './resultDetails'

// Epic 6.1 shared spec 1: `<verb> in <N> s · <Provider label> · <model>` under every
// answer. One decimal under 10 s, whole seconds above, `under 1 s` below one; a cached
// answer says `from cache` and no time. The time is the server's `elapsed_ms`.

describe('formatElapsed', () => {
  it.each([
    [0, 'under 1 s'],
    [999, 'under 1 s'],
    [1000, '1.0 s'],
    [9440, '9.4 s'],
    [9960, '10 s'],
    [10000, '10 s'],
    [28000, '28 s'],
    [28499, '28 s'],
    [28500, '29 s'],
  ])('%i ms reads %s', (ms, text) => {
    expect(formatElapsed(ms)).toBe(text)
  })
})

describe('resultDetails', () => {
  it('reads time, provider and model', () => {
    expect(resultDetails({ elapsed_ms: 28000, provider: 'Synthetic', model: 'syn:small:text', cached: false }))
      .toBe('Translated in 28 s · Synthetic · syn:small:text')
  })

  it('says from cache without a time for a cached answer', () => {
    expect(resultDetails({ provider: 'Synthetic', model: 'syn:small:text', cached: true }))
      .toBe('from cache · Synthetic · syn:small:text')
  })

  it('names Demo code as the provider with the gateway model', () => {
    expect(resultDetails({ elapsed_ms: 812, provider: 'Demo code', model: 'hf:zai-org/GLM-4.7-Flash' }))
      .toBe('Translated in under 1 s · Demo code · hf:zai-org/GLM-4.7-Flash')
  })

  it('leaves the provider out when the server names none (a custom LLM_BASE_URL)', () => {
    expect(resultDetails({ elapsed_ms: 1530, provider: null, model: 'gpt-4o-mini' }))
      .toBe('Translated in 1.5 s · gpt-4o-mini')
  })

  it('keeps the older line for an answer with no time (history saved before elapsed_ms)', () => {
    expect(resultDetails({ model: 'gpt-4o-mini' })).toBe('Translated with gpt-4o-mini')
  })

  it('is empty when no model was called', () => {
    expect(resultDetails({ model: null, elapsed_ms: 0, cached: false })).toBe('')
    expect(resultDetails(null)).toBe('')
  })
})
