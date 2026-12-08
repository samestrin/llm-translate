import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { test, expect } from '@playwright/test'
import { SHELL_HEIGHT, SHELL_THEMES, SHELL_WIDTHS, shellDifferences } from './shell-spec'

// Epic 11 AC5 as a measured test (owner, EST-11305): Translate against the shared shell
// list in shell-spec.ts — the same file PDF Chat and PDF OCR check themselves against,
// byte-for-byte. Any row that does not hold fails the test, with every difference listed.

// The list must stay byte-identical to the family's copy (llm-pdf-chatbot, llm-pdf-ocr-api):
// changed in all three repos at once, or not at all.
const SHA256_OF_PDF_CHATTS_COPY = 'd69ea6b428289f6466f777a58c918b7bfa01fc84210691abb5fde8cab7ef2977'

test('the shared shell list file is byte-identical to PDF Chat\'s copy', () => {
  const bytes = readFileSync(fileURLToPath(new URL('./shell-spec.ts', import.meta.url)))
  expect(createHash('sha256').update(bytes).digest('hex')).toBe(SHA256_OF_PDF_CHATTS_COPY)
})

// The public demo page, with the backend stubbed: presets answer so the key panel and its
// notice show, and the health check answers so no "service unreachable" banner appears.
const PRESETS = {
  public_demo: true,
  presets: [
    { id: 'openai', label: 'OpenAI', speech: true },
    { id: 'openrouter', label: 'OpenRouter', speech: false },
    { id: 'demo', label: 'Demo code', speech: false },
  ],
}

for (const theme of SHELL_THEMES) {
  for (const width of SHELL_WIDTHS) {
    test(`shell list: Translate at ${width} px in the ${theme} theme matches every row`, async ({
      page,
    }) => {
      await page.route('**/v1/presets', (route) => route.fulfill({ json: PRESETS }))
      await page.route(/^http:\/\/127\.0\.0\.1:8000\/?$/, (route) =>
        route.fulfill({ status: 200, contentType: 'text/plain', body: 'ok' }),
      )
      await page.setViewportSize({ width, height: SHELL_HEIGHT })
      await page.emulateMedia({ colorScheme: theme })
      await page.goto('/')
      await expect(page.getByRole('region', { name: 'Model access' })).toBeVisible()

      expect(await shellDifferences(page, width, theme)).toEqual([])
    })
  }
}
