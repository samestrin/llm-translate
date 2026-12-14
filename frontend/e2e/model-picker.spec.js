import { test, expect } from '@playwright/test'
import { Buffer } from 'node:buffer'

// Epic 6.1 T3, proven in CI with a mocked `POST /v1/models`: the "Model" list appears only
// with the visitor's own key, the default pre-selected and marked "(recommended)", a typed
// unlisted model shows the refusal text, a demo code gets no picker, the chosen or typed
// model goes out as `X-Model-Name` on a translation and a file translation, and the result
// details line reads the server's time, provider and model (or `from cache`).

const FAKE_KEY = 'sk-test-FAKE-KEY-1234567890'

const PRESETS = {
  public_demo: true,
  presets: [
    { id: 'synthetic', label: 'Synthetic', speech: false, translate_model: 'syn:small:text', review_model: 'syn:small:text' },
    { id: 'demo', label: 'Demo code', speech: false, translate_model: 'demo-chat', review_model: 'demo-chat' },
  ],
}

const MODELS = {
  default: 'syn:small:text',
  models: [{ id: 'syn:small:text' }, { id: 'syn:large:text' }, { id: 'syn:large:vision' }],
  note: null,
}

const usage = { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }

const translation = (model, extra = {}) => ({
  translation: 'Hola', from_lang: 'English', to_lang: 'Spanish', model, provider: 'Synthetic',
  usage, glossary_misses: [], cached: false, elapsed_ms: 28000, ...extra,
})

// Mock the backend: the translate routes answer with the model they were sent, and a
// model not on MODELS is refused with the server's own text.
const mockBackend = async (page, { cached = false } = {}) => {
  const requests = { models: [], translate: [] }
  await page.route('**/v1/presets', (route) => route.fulfill({ json: PRESETS }))
  await page.route('**/v1/models', async (route) => {
    requests.models.push(route.request().headers())
    await route.fulfill({ json: MODELS })
  })
  const answer = (kind) => async (route) => {
    const headers = route.request().headers()
    requests.translate.push({ kind, headers })
    const model = headers['x-model-name'] || 'syn:small:text'
    if (!MODELS.models.some((m) => m.id === model)) {
      await route.fulfill({
        status: 400,
        json: { error: { type: 'model_not_listed', message: `${model} is not in Synthetic's model list` } },
      })
      return
    }
    if (kind === 'file') {
      await route.fulfill({ json: {
        content: '{"a": "Hola"}', format: 'json', from_lang: 'English', to_lang: 'Spanish',
        report: { segments: 1, model, provider: 'Synthetic', elapsed_ms: 9440, usage },
      } })
    } else {
      await route.fulfill({ json: cached ? translation(model, { cached: true, elapsed_ms: undefined }) : translation(model) })
    }
  }
  await page.route('**/v1/translate', answer('text'))
  await page.route('**/v1/translate/file', answer('file'))
  return requests
}

const pickPreset = async (page, label) => {
  await page.getByRole('combobox', { name: 'Provider' }).click()
  await page.getByRole('option', { name: label, exact: true }).click()
}

const keyField = (page) => page.locator('#model-key-input')
const modelList = (page) => page.getByRole('combobox', { name: 'Model' })

const withSyntheticKey = async (page) => {
  await pickPreset(page, 'Synthetic')
  await keyField(page).fill(FAKE_KEY)
  await expect(modelList(page)).toBeVisible()
}

const typeAndTranslate = async (page, text = 'Hello') => {
  await page.getByPlaceholder('Enter text to translate...').fill(text)
  await page.getByRole('button', { name: 'Click to translate' }).click()
}

const translateFile = async (page) => {
  await page.getByRole('tab', { name: 'File' }).click()
  await page.locator('input[type="file"]').setInputFiles({
    name: 'messages.json', mimeType: 'application/json', buffer: Buffer.from('{"a": "Hello"}'),
  })
  await page.getByRole('button', { name: 'Translate file' }).click()
}

test('the list is shown only with a key, the default pre-selected and marked', async ({ page }) => {
  const requests = await mockBackend(page)
  await page.goto('/')
  await pickPreset(page, 'Synthetic')
  await expect(keyField(page)).toBeVisible()
  await expect(modelList(page)).toHaveCount(0)
  await expect(page.getByLabel('Other model')).toHaveCount(0)

  await keyField(page).fill(FAKE_KEY)
  await expect(modelList(page)).toHaveText('syn:small:text (recommended)')
  await expect(page.getByLabel('Other model')).toBeVisible()
  expect(requests.models).toHaveLength(1)
  expect(requests.models[0]['x-model-preset']).toBe('synthetic')
  expect(requests.models[0]['x-model-key']).toBe(FAKE_KEY)

  await modelList(page).click()
  await expect(page.getByRole('option', { name: 'syn:small:text (recommended)' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('option', { name: 'syn:large:text', exact: true })).toBeVisible()
})

test('no picker with a demo code', async ({ page }) => {
  const requests = await mockBackend(page)
  await page.goto('/')
  await keyField(page).fill('demo-code-FAKE')
  await typeAndTranslate(page)
  await expect(page.getByText('Translated in 28 s · Synthetic · syn:small:text')).toBeVisible()
  await expect(modelList(page)).toHaveCount(0)
  await expect(page.getByLabel('Other model')).toHaveCount(0)
  expect(requests.models).toHaveLength(0)
  expect(requests.translate[0].headers['x-model-name']).toBeUndefined()
})

test('the chosen model goes out as X-Model-Name on a translation and a file translation', async ({ page }) => {
  const requests = await mockBackend(page)
  await page.goto('/')
  await withSyntheticKey(page)
  await modelList(page).click()
  await page.getByRole('option', { name: 'syn:large:text', exact: true }).click()

  await typeAndTranslate(page)
  await expect(page.getByText('Translated in 28 s · Synthetic · syn:large:text')).toBeVisible()
  await translateFile(page)
  await expect(page.getByText('Translated in 9.4 s · Synthetic · syn:large:text')).toBeVisible()

  expect(requests.translate.map((r) => [r.kind, r.headers['x-model-name']])).toEqual([
    ['text', 'syn:large:text'],
    ['file', 'syn:large:text'],
  ])
})

test('a typed model goes out as X-Model-Name; an unlisted one shows the refusal text', async ({ page }) => {
  const requests = await mockBackend(page)
  await page.goto('/')
  await withSyntheticKey(page)
  await page.getByLabel('Other model').fill('syn:large:vision')
  await translateFile(page)
  await expect(page.getByText('Translated in 9.4 s · Synthetic · syn:large:vision')).toBeVisible()
  expect(requests.translate[0]).toMatchObject({ kind: 'file', headers: { 'x-model-name': 'syn:large:vision' } })

  await page.getByRole('tab', { name: 'Text' }).click()
  await page.getByLabel('Other model').fill('syn:huge:text')
  // Said under the field as soon as it is typed, and by the server on translate.
  await expect(page.getByText("syn:huge:text is not in Synthetic's model list")).toBeVisible()
  await typeAndTranslate(page)
  await expect(page.getByText('Model not available')).toBeVisible()
  await expect(page.getByText("syn:huge:text is not in Synthetic's model list")).toHaveCount(2)
  expect(requests.translate[1]).toMatchObject({ kind: 'text', headers: { 'x-model-name': 'syn:huge:text' } })
})

test('a cached translation says from cache without a time', async ({ page }) => {
  await mockBackend(page, { cached: true })
  await page.goto('/')
  await withSyntheticKey(page)
  await typeAndTranslate(page)
  await expect(page.getByText('from cache · Synthetic · syn:small:text')).toBeVisible()
  await expect(page.getByText(/Translated in/)).toHaveCount(0)
})
