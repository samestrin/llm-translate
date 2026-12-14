import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { SettingsProvider } from '../contexts/SettingsContext'
import { ModelAccessProvider } from '../contexts/ModelAccessContext'
import { http } from '../services/api'
import translationService from '../services/translationService'
import { clearAccess } from '../services/modelAccess'
import Home from './Home'

// Epic 6.1 T3 on the page: the result details line under every translation and file
// translation, and the chosen or typed model sent as `X-Model-Name` on both.

const PRESETS_BODY = {
  public_demo: true,
  presets: [
    { id: 'synthetic', label: 'Synthetic', speech: false, translate_model: 'syn:small:text', review_model: 'syn:small:text' },
    { id: 'demo', label: 'Demo code', speech: false, translate_model: 'demo-chat', review_model: 'demo-chat' },
  ],
}

const MODELS = { default: 'syn:small:text', models: [{ id: 'syn:small:text' }, { id: 'syn:large:text' }], note: null }

const TRANSLATION = {
  translation: '¡Hola, mundo!', from_lang: 'English', to_lang: 'Spanish', model: 'syn:small:text', provider: 'Synthetic',
  usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }, glossary_misses: [], cached: false, elapsed_ms: 28000,
}

const FILE_RESULT = {
  content: '{"a": "Hola"}', format: 'json', from_lang: 'English', to_lang: 'Spanish',
  report: { segments: 1, model: 'syn:small:text', provider: 'Synthetic', elapsed_ms: 9440, usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } },
}

let calls
let translation
let refusal
let originalAdapter

const header = (config, name) =>
  typeof config.headers?.get === 'function' ? config.headers.get(name) : config.headers?.[name]

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  calls = []
  translation = TRANSLATION
  refusal = null
  originalAdapter = http.defaults.adapter
  http.defaults.adapter = async (config) => {
    calls.push(config)
    const ok = (data) => ({ data, status: 200, statusText: 'OK', headers: {}, config })
    if (config.url === '/v1/presets') return ok(PRESETS_BODY)
    if (config.url === '/v1/models') return ok(MODELS)
    if (refusal && config.url.startsWith('/v1/translate')) {
      const error = new Error('Request failed with status code 400')
      error.config = config
      error.response = { status: 400, statusText: '', config, data: { error: refusal } }
      throw error
    }
    if (config.url === '/v1/translate') return ok(translation)
    if (config.url === '/v1/translate/file') return ok(FILE_RESULT)
    return ok({})
  }
})

afterEach(() => {
  http.defaults.adapter = originalAdapter
  translationService.clearCache()
  clearAccess()
  vi.restoreAllMocks()
})

const renderHome = () =>
  render(
    <SettingsProvider>
      <ModelAccessProvider>
        <MemoryRouter>
          <Home />
        </MemoryRouter>
      </ModelAccessProvider>
    </SettingsProvider>
  )

const translates = () => calls.filter((c) => c.method === 'post' && c.url.startsWith('/v1/translate'))

const withSyntheticKey = async () => {
  fireEvent.mouseDown(await screen.findByRole('combobox', { name: 'Provider' }))
  fireEvent.click(screen.getByRole('option', { name: 'Synthetic' }))
  fireEvent.change(document.querySelector('#model-key-input'), { target: { value: 'sk-fake' } })
  await screen.findByRole('combobox', { name: 'Model' })
}

const translateText = (text = 'Hello') => {
  fireEvent.change(screen.getByPlaceholderText('Enter text to translate...'), { target: { value: text } })
  fireEvent.click(screen.getByRole('button', { name: 'Click to translate' }))
}

const translateFile = async () => {
  fireEvent.click(screen.getByRole('tab', { name: 'File' }))
  const input = document.querySelector('input[type="file"]')
  fireEvent.change(input, { target: { files: [new File(['{"a": "Hi"}'], 'a.json', { type: 'application/json' })] } })
  fireEvent.click(await screen.findByRole('button', { name: 'Translate file' }))
}

describe('the result details line', () => {
  it('reads time, provider and model under a translation', async () => {
    renderHome()
    await withSyntheticKey()
    translateText()
    expect(await screen.findByText('Translated in 28 s · Synthetic · syn:small:text')).toBeInTheDocument()
  })

  it('says from cache without a time for a cached translation', async () => {
    translation = { ...TRANSLATION, cached: true, elapsed_ms: undefined }
    renderHome()
    await withSyntheticKey()
    translateText()
    expect(await screen.findByText('from cache · Synthetic · syn:small:text')).toBeInTheDocument()
    expect(screen.queryByText(/Translated in/)).not.toBeInTheDocument()
  })

  it('reads time, provider and model under a file translation', async () => {
    renderHome()
    await withSyntheticKey()
    await translateFile()
    expect(await screen.findByText('Translated in 9.4 s · Synthetic · syn:small:text')).toBeInTheDocument()
  })
})

describe('the model choice on the page', () => {
  it('the picked model goes out as X-Model-Name on a translation and a file translation', async () => {
    renderHome()
    await withSyntheticKey()
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Model' }))
    fireEvent.click(screen.getByRole('option', { name: 'syn:large:text' }))
    translateText()
    await screen.findByText(/Translated in 28 s/)
    await translateFile()
    await screen.findByText(/Translated in 9.4 s/)
    expect(translates().map((c) => [c.url, header(c, 'X-Model-Name')])).toEqual([
      ['/v1/translate', 'syn:large:text'],
      ['/v1/translate/file', 'syn:large:text'],
    ])
  })

  it('a typed unlisted model shows the server\'s refusal text', async () => {
    refusal = { type: 'model_not_listed', message: "syn:huge:text is not in Synthetic's model list" }
    renderHome()
    await withSyntheticKey()
    fireEvent.change(screen.getByLabelText('Other model'), { target: { value: 'syn:huge:text' } })
    translateText()
    await waitFor(() => expect(translates()).toHaveLength(1))
    expect(header(translates()[0], 'X-Model-Name')).toBe('syn:huge:text')
    expect(await screen.findByText('Model not available')).toBeInTheDocument()
    // Once under the field as the visitor types, once in the refused translation's error.
    expect(screen.getAllByText("syn:huge:text is not in Synthetic's model list").length).toBeGreaterThanOrEqual(2)
  })
})
