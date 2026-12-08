import { test } from '@playwright/test'

// TEMPORARY CI diagnostic for EST-11305 (delete before merge): logs the geometry
// the 'Style guide help fits beside the field at 1280 px' test sees, so the CI-only
// 0.03 px overflow can be traced to its source.
const routeHealth = (page) =>
  page.route((url) => url.port === '8000' && url.pathname === '/',
    (route) => route.fulfill({ json: { message: 'llm-translate is running' } }))

test('ci geometry diagnostic', async ({ page }) => {
  await routeHealth(page)
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/')
  await page.getByText('Glossary and style guide').click()

  const button = page.getByRole('button', { name: 'Style guide help' })
  await button.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await button.click()
  const dialog = page.getByRole('dialog', { name: 'Style guide help' })
  await dialog.waitFor()

  const box = await dialog.boundingBox()
  const buttonBox = await button.boundingBox()
  const info = await page.evaluate(() => {
    const fieldset = document.querySelector('fieldset[aria-labelledby], fieldset') // options fieldset
    const pop = document.querySelector('[role="dialog"]')
    const rect = (el) => {
      const r = el.getBoundingClientRect()
      return { top: r.top, bottom: r.bottom, height: r.height }
    }
    return {
      innerHeight: window.innerHeight,
      scrollY: window.scrollY,
      docHeight: document.documentElement.scrollHeight,
      bodyFont: getComputedStyle(document.body).fontFamily,
      popover: pop ? rect(pop) : null,
      fieldset: fieldset ? rect(fieldset) : null,
      lastFieldset: rect([...document.querySelectorAll('fieldset')].pop()),
    }
  })
  console.log('ZZ-CI-DIAG', JSON.stringify({ box, buttonBox, ...info }))
})
