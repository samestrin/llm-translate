import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { http } from '../../services/api'
import { ModelAccessProvider } from '../../contexts/ModelAccessContext'
import { clearAccess, getModelChoice } from '../../services/modelAccess'
import KeyPanel from './KeyPanel'

// Epic 6.1 T3: the "Model" list under the key panel. Filled from `POST /v1/models` when
// a key is entered or the provider changes, the default pre-selected and marked
// "(recommended)", a free-text "other model" field below; none with a demo code.

const FAKE_KEY = 'sk-test-FAKE-KEY-1234567890'

const PRESETS_BODY = {
  public_demo: true,
  presets: [
    { id: 'synthetic', label: 'Synthetic', speech: false, translate_model: 'syn:small:text', review_model: 'syn:small:text' },
    { id: 'openai', label: 'OpenAI', speech: true, translate_model: 'gpt-5-nano', review_model: 'gpt-5-nano' },
    { id: 'demo', label: 'Demo code', speech: false, translate_model: 'demo-chat', review_model: 'demo-chat' },
  ],
}

const MODELS = {
  synthetic: { default: 'syn:small:text', models: [{ id: 'syn:small:text' }, { id: 'syn:large:text' }, { id: 'syn:large:vision' }], note: null },
  openai: { default: 'gpt-5-nano', models: [{ id: 'gpt-5-nano' }, { id: 'gpt-5' }], note: 'text output not checked' },
}

let modelCalls
let modelsFail
// A preset id whose `/v1/models` answer waits on this promise, to answer it late.
let held
let originalAdapter

const header = (config, name) =>
  typeof config.headers?.get === 'function' ? config.headers.get(name) : config.headers?.[name]

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  modelCalls = []
  modelsFail = false
  held = {}
  originalAdapter = http.defaults.adapter
  http.defaults.adapter = async (config) => {
    if (config.url === '/v1/presets') return { data: PRESETS_BODY, status: 200, statusText: 'OK', headers: {}, config }
    if (config.url === '/v1/models') {
      const preset = header(config, 'X-Model-Preset')
      modelCalls.push(preset)
      if (held[preset]) await held[preset].promise
      if (modelsFail || held[preset]?.fail) {
        const error = new Error('Request failed with status code 502')
        error.config = config
        error.response = { status: 502, statusText: '', config, data: { error: { type: 'model_list_unavailable', message: "Could not get Synthetic's model list." } } }
        throw error
      }
      return { data: MODELS[preset], status: 200, statusText: 'OK', headers: {}, config }
    }
    return { data: {}, status: 200, statusText: 'OK', headers: {}, config }
  }
})

afterEach(() => {
  http.defaults.adapter = originalAdapter
  clearAccess()
})

const renderPanel = () =>
  render(
    <ModelAccessProvider>
      <KeyPanel />
    </ModelAccessProvider>
  )

const pickPreset = async (label) => {
  fireEvent.mouseDown(await screen.findByRole('combobox', { name: 'Provider' }))
  fireEvent.click(screen.getByRole('option', { name: label }))
}

const deferred = () => {
  let resolve
  const promise = new Promise((r) => { resolve = r })
  return { promise, resolve }
}

const enterKey = (key = FAKE_KEY) => fireEvent.change(document.querySelector('#model-key-input'), { target: { value: key } })

describe('the model picker', () => {
  it('is not shown without a key, and its list is not asked for', async () => {
    renderPanel()
    await pickPreset('Synthetic')
    expect(screen.queryByRole('combobox', { name: 'Model' })).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Other model')).not.toBeInTheDocument()
    expect(modelCalls).toEqual([])
  })

  it('is never shown with a demo code', async () => {
    renderPanel()
    await screen.findByRole('combobox', { name: 'Provider' })
    enterKey('demo-code')
    await new Promise((r) => setTimeout(r, 600))
    expect(screen.queryByRole('combobox', { name: 'Model' })).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Other model')).not.toBeInTheDocument()
    expect(modelCalls).toEqual([])
  })

  it('lists the provider\'s models with a key, the default pre-selected and marked (recommended)', async () => {
    renderPanel()
    await pickPreset('Synthetic')
    enterKey()
    const picker = await screen.findByRole('combobox', { name: 'Model' })
    expect(picker).toHaveTextContent('syn:small:text (recommended)')
    expect(getModelChoice()).toBe('syn:small:text')
    fireEvent.mouseDown(picker)
    expect(screen.getByRole('option', { name: 'syn:small:text (recommended)' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'syn:large:text' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('option', { name: 'syn:large:text' }))
    expect(getModelChoice()).toBe('syn:large:text')
    expect(screen.getByLabelText('Other model')).toBeInTheDocument()
  })

  it('a typed model wins over the list, and an unlisted one says so before any call', async () => {
    renderPanel()
    await pickPreset('Synthetic')
    enterKey()
    await screen.findByRole('combobox', { name: 'Model' })
    fireEvent.change(screen.getByLabelText('Other model'), { target: { value: 'syn:huge:text' } })
    expect(getModelChoice()).toBe('syn:huge:text')
    expect(screen.getByText("syn:huge:text is not in Synthetic's model list")).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Other model'), { target: { value: '  syn:large:text ' } })
    expect(getModelChoice()).toBe('syn:large:text')
    expect(screen.queryByText(/is not in Synthetic's model list/)).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Other model'), { target: { value: '' } })
    expect(getModelChoice()).toBe('syn:small:text')
  })

  it('reloads the list when the provider changes, and shows the provider note', async () => {
    renderPanel()
    await pickPreset('Synthetic')
    enterKey()
    await screen.findByRole('combobox', { name: 'Model' })
    await pickPreset('OpenAI')
    enterKey('sk-openai-FAKE')
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Model' })).toHaveTextContent('gpt-5-nano (recommended)'))
    expect(screen.getByText('text output not checked')).toBeInTheDocument()
    expect(modelCalls).toEqual(['synthetic', 'openai'])
    expect(getModelChoice()).toBe('gpt-5-nano')
  })

  it('falls back to the free-text field with the default when the list is unavailable', async () => {
    modelsFail = true
    renderPanel()
    await pickPreset('Synthetic')
    enterKey()
    expect(await screen.findByText(/Could not get Synthetic's model list\./)).toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: 'Model' })).not.toBeInTheDocument()
    expect(screen.getByLabelText('Other model')).toHaveValue('')
    expect(screen.getByText(/syn:small:text \(recommended\)/)).toBeInTheDocument()
    expect(getModelChoice()).toBe('syn:small:text')
  })

  it('says the list is loading while it is asked for', async () => {
    held.synthetic = deferred()
    renderPanel()
    await pickPreset('Synthetic')
    enterKey()
    expect(await screen.findByText("Loading Synthetic's model list…")).toBeInTheDocument()
    held.synthetic.resolve()
    expect(await screen.findByRole('combobox', { name: 'Model' })).toHaveTextContent('syn:small:text (recommended)')
    expect(screen.queryByText(/Loading/)).not.toBeInTheDocument()
  })

  it('drops a late list answer for the provider the visitor left', async () => {
    held.synthetic = deferred()
    renderPanel()
    await pickPreset('Synthetic')
    enterKey()
    await screen.findByText("Loading Synthetic's model list…")
    await pickPreset('OpenAI')
    enterKey('sk-openai-FAKE')
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Model' })).toHaveTextContent('gpt-5-nano (recommended)'))
    // Synthetic's list arrives after OpenAI's: it must not replace it.
    held.synthetic.resolve()
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.getByRole('combobox', { name: 'Model' })).toHaveTextContent('gpt-5-nano (recommended)')
    expect(getModelChoice()).toBe('gpt-5-nano')
    expect(modelCalls).toEqual(['synthetic', 'openai'])
  })

  it('drops a late list failure for the provider the visitor left', async () => {
    held.synthetic = { ...deferred(), fail: true }
    renderPanel()
    await pickPreset('Synthetic')
    enterKey()
    await screen.findByText("Loading Synthetic's model list…")
    await pickPreset('OpenAI')
    enterKey('sk-openai-FAKE')
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Model' })).toHaveTextContent('gpt-5-nano (recommended)'))
    held.synthetic.resolve()
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.queryByText(/Could not get Synthetic's model list/)).not.toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Model' })).toHaveTextContent('gpt-5-nano (recommended)')
    expect(getModelChoice()).toBe('gpt-5-nano')
  })
})
