import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import api, { http } from './api'
import translationService from './translationService'
import { saveAccess, clearAccess, setPresetsInfo, setModelChoice, getModelChoice } from './modelAccess'

// Epic 6.1 T3: the visitor's model choice goes out as `X-Model-Name` on a translation and
// a file translation, only with their own key; the list comes from `POST /v1/models`.

const FAKE_KEY = 'sk-test-FAKE-KEY-1234567890'

const PRESETS_BODY = {
  public_demo: true,
  presets: [
    { id: 'synthetic', label: 'Synthetic', speech: false, translate_model: 'syn:small:text', review_model: 'syn:small:text' },
    { id: 'demo', label: 'Demo code', speech: false, translate_model: 'demo-chat', review_model: 'demo-chat' },
  ],
}

let calls
let originalAdapter

const header = (config, name) =>
  typeof config.headers?.get === 'function' ? config.headers.get(name) : config.headers?.[name]

const textCall = () => api.translateText({ text: 'Hello', fromLang: 'English', toLang: 'Spanish' })
const fileCall = () => api.translateFile({ file: new File(['{"a": "Hi"}'], 'a.json'), fromLang: 'English', toLang: 'Spanish' })

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  setPresetsInfo(PRESETS_BODY)
  calls = []
  originalAdapter = http.defaults.adapter
  http.defaults.adapter = async (config) => {
    calls.push(config)
    return { data: { translation: 'Hola', model: header(config, 'X-Model-Name') || 'syn:small:text' }, status: 200, statusText: 'OK', headers: {}, config }
  }
})

afterEach(() => {
  http.defaults.adapter = originalAdapter
  translationService.clearCache()
  clearAccess()
  setPresetsInfo(null)
})

describe('X-Model-Name', () => {
  it.each([['translateText', textCall], ['translateFile', fileCall]])('%s sends the chosen model with the key', async (_, call) => {
    saveAccess({ preset: 'synthetic', key: FAKE_KEY, remember: false })
    setModelChoice('synthetic', 'syn:large:text')
    await call()
    expect(header(calls[0], 'X-Model-Name')).toBe('syn:large:text')
    expect(header(calls[0], 'X-Model-Key')).toBe(FAKE_KEY)
  })

  it.each([['translateText', textCall], ['translateFile', fileCall]])('%s never sends a model with a demo code', async (_, call) => {
    saveAccess({ preset: 'demo', key: 'demo-code', remember: false })
    setModelChoice('demo', 'syn:large:text')
    await call()
    expect(header(calls[0], 'X-Model-Name')).toBeUndefined()
    expect(header(calls[0], 'X-Demo-Code')).toBe('demo-code')
  })

  it('is not sent on a speech call: the choice is a text model', async () => {
    saveAccess({ preset: 'synthetic', key: FAKE_KEY, remember: false })
    setModelChoice('synthetic', 'syn:large:text')
    await api.speak({ text: 'Hola', lang: 'Spanish' })
    expect(header(calls[0], 'X-Model-Key')).toBe(FAKE_KEY)
    expect(header(calls[0], 'X-Model-Name')).toBeUndefined()
  })

  it('belongs to the preset it was chosen for', async () => {
    saveAccess({ preset: 'synthetic', key: FAKE_KEY, remember: false })
    setModelChoice('openai', 'gpt-5')
    await textCall()
    expect(header(calls[0], 'X-Model-Name')).toBeUndefined()
    expect(getModelChoice()).toBe('')
  })

  it('is held in memory only and wiped by clear', () => {
    saveAccess({ preset: 'synthetic', key: FAKE_KEY, remember: true })
    setModelChoice('synthetic', 'syn:large:text')
    const stored = JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage })
    expect(stored).not.toContain('syn:large:text')
    clearAccess()
    expect(getModelChoice()).toBe('')
  })

  it('a model choice never reads another model\'s cached answer', async () => {
    saveAccess({ preset: 'synthetic', key: FAKE_KEY, remember: false })
    setModelChoice('synthetic', 'syn:small:text')
    const first = await translationService.translate('Hello', 'English', 'Spanish')
    setModelChoice('synthetic', 'syn:large:text')
    const second = await translationService.translate('Hello', 'English', 'Spanish')
    expect(calls).toHaveLength(2)
    expect(first.model).toBe('syn:small:text')
    expect(second.model).toBe('syn:large:text')
  })

  it('a page-cache hit is marked cached and carries no time', async () => {
    http.defaults.adapter = async (config) => {
      calls.push(config)
      return { data: { translation: 'Hola', model: 'm', provider: 'Synthetic', cached: false, elapsed_ms: 28000 }, status: 200, statusText: 'OK', headers: {}, config }
    }
    saveAccess({ preset: 'synthetic', key: FAKE_KEY, remember: false })
    const first = await translationService.translate('Hello', 'English', 'Spanish')
    const again = await translationService.translate('Hello', 'English', 'Spanish')
    expect(calls).toHaveLength(1)
    expect(first).toMatchObject({ cached: false, elapsed_ms: 28000 })
    expect(again.cached).toBe(true)
    expect(again.elapsed_ms).toBeUndefined()
  })
})

describe('POST /v1/models', () => {
  it('sends the preset and key in headers, no model name and no body secret', async () => {
    saveAccess({ preset: 'synthetic', key: FAKE_KEY, remember: false })
    setModelChoice('synthetic', 'syn:large:text')
    await api.models()
    expect(calls[0].method).toBe('post')
    expect(calls[0].url).toBe('/v1/models')
    expect(header(calls[0], 'X-Model-Preset')).toBe('synthetic')
    expect(header(calls[0], 'X-Model-Key')).toBe(FAKE_KEY)
    expect(header(calls[0], 'X-Model-Name')).toBeUndefined()
    expect(calls[0].url).not.toContain(FAKE_KEY)
    expect(String(calls[0].data ?? '')).not.toContain(FAKE_KEY)
  })

  it('drops the key from a failed list call\'s error', async () => {
    http.defaults.adapter = async (config) => {
      const error = new Error('Request failed with status code 502')
      error.config = config
      error.response = { status: 502, statusText: '', config, data: { error: { type: 'model_list_unavailable', message: "Could not get Synthetic's model list." } } }
      throw error
    }
    saveAccess({ preset: 'synthetic', key: FAKE_KEY, remember: false })
    const error = await api.models().catch((e) => e)
    expect(error.type).toBe('model_list_unavailable')
    expect(JSON.stringify(error.originalError.config.headers)).not.toContain(FAKE_KEY)
  })
})
