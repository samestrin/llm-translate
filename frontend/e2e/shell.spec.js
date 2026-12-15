import { test, expect } from '@playwright/test'

// The layout shell every page shares: skip link, landmarks, active link, focus ring,
// theme choice and contrast, at a phone and a desktop width.

const sizes = [
  ['phone', { width: 375, height: 812 }],
  ['desktop', { width: 1280, height: 900 }],
]

for (const [name, viewport] of sizes) {
  test.describe(`on a ${name}`, () => {
    test.use({ viewport })

    // On /about: Home autofocuses its text box, so its first Tab starts past the skip link.
    test('the first Tab reaches a visible skip link that moves focus to main', async ({ page }) => {
      await page.goto('/about')
      const skip = page.getByRole('link', { name: 'Skip to content' })
      await expect(skip).toBeAttached() // React has rendered; Tab before that focuses nothing
      await page.keyboard.press('Tab')
      await expect(skip).toBeFocused()
      await expect(skip).toBeInViewport()
      await page.keyboard.press('Enter')
      await expect(page.getByRole('main')).toBeFocused()
    })

    test('the page has one banner, main and contentinfo and a named navigation', async ({ page }) => {
      await page.goto('/history')
      await expect(page.getByRole('banner')).toHaveCount(1)
      await expect(page.getByRole('main')).toHaveCount(1)
      await expect(page.getByRole('contentinfo')).toHaveCount(1)
      await expect(page.getByRole('navigation', { name: 'Footer' })).toHaveCount(1)
    })

    test('a focused control shows a focus ring', async ({ page }) => {
      await page.goto('/about')
      await expect(page.getByRole('banner')).toBeVisible()
      await page.keyboard.press('Tab')
      await page.keyboard.press('Tab')
      const ring = await page.evaluate(() => {
        const s = getComputedStyle(document.activeElement)
        return { style: s.outlineStyle, width: parseFloat(s.outlineWidth) }
      })
      expect(ring.style).not.toBe('none')
      expect(ring.width).toBeGreaterThanOrEqual(2)
    })
  })
}

// The demo-shell spec (EST-9380 revised): the footer's MIT License is a plain
// link to the repo LICENSE on GitHub. The page ships no copy and loads nothing
// for it: no request to GitHub or to a /LICENSE path while the page renders.
test('the footer licence link points at the repo LICENSE on GitHub and loads nothing', async ({ page }) => {
  const licenceRequests = []
  page.on('request', (request) => {
    const url = request.url()
    if (url.includes('github.com') || new URL(url).pathname === '/LICENSE') licenceRequests.push(url)
  })
  await page.goto('/about')
  const link = page.getByRole('contentinfo').getByRole('link', { name: 'MIT License' })
  await expect(link).toHaveAttribute('href', 'https://github.com/samestrin/llm-translate/blob/main/LICENSE')
  // Same-tab plain link: no target/rel on the built page either.
  await expect(link).not.toHaveAttribute('target')
  await expect(link).not.toHaveAttribute('rel')
  expect(licenceRequests).toEqual([])
})

test.describe('the main navigation', () => {
  test('marks the current page on a desktop', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto('/history')
    const nav = page.getByRole('navigation', { name: 'Main' })
    await expect(nav.getByRole('link', { name: 'History' })).toHaveAttribute('aria-current', 'page')
    await expect(nav.getByRole('link', { name: 'Home' })).not.toHaveAttribute('aria-current', /.*/)
  })

  test('opens from the menu button on a phone, marks the current page and closes on Escape', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await page.goto('/history')
    const button = page.getByRole('button', { name: 'Menu' })
    await expect(button).toHaveAttribute('aria-expanded', 'false')
    await button.click()
    await expect(button).toHaveAttribute('aria-expanded', 'true')
    const nav = page.getByRole('navigation', { name: 'Main' })
    await expect(nav.getByRole('link', { name: 'History' })).toHaveAttribute('aria-current', 'page')
    await page.keyboard.press('Escape')
    await expect(button).toHaveAttribute('aria-expanded', 'false')
    await expect(button).toBeFocused()
    const fits = await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    )
    expect(fits).toBe(true)
  })
})

test.describe('theme', () => {
  for (const scheme of ['light', 'dark']) {
    test(`a first visit follows the system ${scheme} scheme and stores nothing`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme })
      await page.goto('/')
      await expect(page.locator('html')).toHaveClass(scheme === 'dark' ? /dark/ : /^(?!.*dark).*$/)
      expect(await page.evaluate(() => localStorage.getItem('theme'))).toBeNull()
      // No choice yet: no data-theme, so the tokens follow prefers-color-scheme.
      await expect(page.locator('html')).not.toHaveAttribute('data-theme')
      const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor)
      expect(bg).toBe(scheme === 'dark' ? 'rgb(15, 17, 21)' : 'rgb(244, 245, 247)')
    })
  }

  test('the chosen theme survives a reload even when the system says otherwise', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' })
    await page.goto('/')
    await page.getByRole('button', { name: 'Dark theme' }).first().click()
    await expect(page.locator('html')).toHaveClass(/dark/)
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await page.reload()
    await expect(page.locator('html')).toHaveClass(/dark/)
    expect(await page.evaluate(() => localStorage.getItem('theme'))).toBe('dark')
    await page.getByRole('button', { name: 'Light theme' }).first().click()
    await page.reload()
    await expect(page.locator('html')).not.toHaveClass(/dark/)
  })
})

// The theme toggle sits at the shell size: the base .button, not .button.small.
test.describe('the theme toggle at the shell size', () => {
  for (const width of [1600, 375]) {
    test(`is 42 px tall with 16 px text inside the 56 px header at ${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await page.goto('/')
      const toggle = page.locator('header .theme-toggle')
      await expect(toggle).toBeVisible()
      const box = await toggle.boundingBox()
      expect(box.height).toBe(42)
      await expect(toggle).toHaveCSS('font-size', '16px')
      // The bar is the shell's 55 px row; its 1 px bottom border makes the 56 px banner.
      const bar = await page.locator('header .app-bar').boundingBox()
      expect(bar.height).toBe(55)
      const banner = await page.getByRole('banner').boundingBox()
      expect(banner.height).toBe(56)
      // The bar holds the toggle: it fits fully inside the bar.
      expect(box.y).toBeGreaterThanOrEqual(bar.y)
      expect(box.y + box.height).toBeLessThanOrEqual(bar.y + bar.height)
    })
  }

  test('the phone menu button lines up with the toggle', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await page.goto('/')
    const toggle = await page.locator('header .theme-toggle').boundingBox()
    const menu = await page.getByRole('button', { name: 'Menu' }).boundingBox()
    // Both controls share the header bar's vertical center.
    expect(Math.abs(toggle.y + toggle.height / 2 - (menu.y + menu.height / 2))).toBeLessThanOrEqual(1)
  })
})

test('the app name is one line at 375 px and the header row fits with no overflow', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/')
  const name = page.locator('header .app-title span')
  await expect(name).toHaveText('LLM Translate')
  const box = await name.boundingBox()
  const lineHeight = await name.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight))
  // One line: the name's box is its line height tall, not two lines.
  expect(Math.abs(box.height - lineHeight)).toBeLessThanOrEqual(1)
  const bar = page.locator('header .app-bar')
  // The shell's 55 px row; with its border the banner is 56 px (shell-list.spec.js checks both).
  expect((await bar.boundingBox()).height).toBe(55)
  // The logo, name, toggle and menu button share one row inside the bar, with no overflow.
  expect(await bar.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  const barBox = await bar.boundingBox()
  for (const loc of [
    page.locator('header .app-title'),
    page.locator('header .theme-toggle'),
    page.getByRole('button', { name: 'Menu' }),
  ]) {
    const b = await loc.boundingBox()
    expect(b.y).toBeGreaterThanOrEqual(barBox.y)
    expect(b.y + b.height).toBeLessThanOrEqual(barBox.y + barBox.height)
    expect(b.x + b.width).toBeLessThanOrEqual(barBox.x + barBox.width)
  }
})

// AC5 recheck 2 (EST-12567): the name ran on under the theme button at 375 px. The
// shown name, not just its link, must end before the button starts, in both themes.
// How far it ran depends on the system font, so the name must also stay inside its
// link: a link that shrinks while its text spills out is the bug on any font.
for (const theme of ['light', 'dark']) {
  test(`the app name does not run under the theme button at 375 px (${theme})`, async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await page.addInitScript((t) => localStorage.setItem('theme', t), theme)
    await page.goto('/')
    const name = page.locator('header .app-title span')
    const toggle = page.locator('header .theme-toggle')
    await expect(toggle).toBeVisible()
    const titleBox = await page.locator('header .app-title').boundingBox()
    const nameBox = await name.boundingBox()
    expect(nameBox.x + nameBox.width).toBeLessThanOrEqual(titleBox.x + titleBox.width + 0.5)
    const toggleBox = await toggle.boundingBox()
    const inked = await name.evaluate((el) => {
      const range = document.createRange()
      range.selectNodeContents(el)
      const r = range.getBoundingClientRect()
      // Text past an overflow-hidden box is clipped, so the painted right edge is the box's.
      const clipped = getComputedStyle(el).overflowX !== 'visible'
      return clipped ? Math.min(r.right, el.getBoundingClientRect().right) : r.right
    })
    expect(nameBox.x + nameBox.width).toBeLessThanOrEqual(toggleBox.x)
    expect(inked).toBeLessThanOrEqual(toggleBox.x)
    // Still one line.
    const lineHeight = await name.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight))
    expect(Math.abs(nameBox.height - lineHeight)).toBeLessThanOrEqual(1)
  })
}

// pdfchat and ocr underline their footer links (MIT License among them); so does this footer.
test('the footer links, MIT License among them, are underlined', async ({ page }) => {
  await page.goto('/')
  const footer = page.getByRole('contentinfo')
  await expect(footer.getByRole('link', { name: 'MIT License' })).toHaveCSS('text-decoration-line', 'underline')
  for (const link of await footer.getByRole('link').all()) {
    await expect(link).toHaveCSS('text-decoration-line', 'underline')
  }
})

test('reduced motion turns transitions and animations off', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  const longest = await page.evaluate(() =>
    Math.max(
      ...[...document.querySelectorAll('header *, footer *')].map((el) => {
        const s = getComputedStyle(el)
        return Math.max(parseFloat(s.transitionDuration) || 0, parseFloat(s.animationDuration) || 0)
      }),
    ),
  )
  expect(longest).toBeLessThan(0.01)
})

// WCAG relative luminance contrast of each text node in the shell against the first opaque
// background behind it. The shell uses solid backgrounds so the walk up the tree is exact.
const shellContrasts = (page) =>
  page.evaluate(() => {
    const rgb = (c) => (c.match(/[\d.]+/g) || []).map(Number)
    const lum = ([r, g, b]) => {
      const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
    }
    const bg = (el) => {
      for (; el; el = el.parentElement) {
        const c = rgb(getComputedStyle(el).backgroundColor)
        if (c.length === 3 || c[3] === 1) return c.slice(0, 3)
      }
      return [255, 255, 255]
    }
    const out = []
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement
      if (!n.textContent.trim() || !el.closest('header, footer')) continue
      if (!el.checkVisibility()) continue
      const a = lum(rgb(getComputedStyle(el).color).slice(0, 3))
      const b = lum(bg(el))
      out.push({ text: n.textContent.trim(), ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) })
    }
    return out
  })

for (const theme of ['light', 'dark']) {
  test(`header and footer text meets 4.5:1 in the ${theme} theme`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.addInitScript((t) => localStorage.setItem('theme', t), theme)
    await page.goto('/history')
    const results = await shellContrasts(page)
    expect(results.length).toBeGreaterThan(3)
    for (const r of results) expect(r.ratio, r.text).toBeGreaterThanOrEqual(4.5)
  })
}
