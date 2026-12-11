import { test, expect, type Page } from '@playwright/test'

/**
 * Section scroll spy (`useSectionSpy`, param mode; `specs/section-dogi.md`):
 * the section in view is named in `?s=`, which reaches the server (a
 * `#fragment` doesn't), so the FE Worker can draw that section's OG card.
 */

/** A section heading's offset from the viewport top. */
const headingTop = (page: Page, id: string) =>
  page.evaluate(id => Math.round(document.getElementById(id)?.getBoundingClientRect().top ?? NaN), id)

const pathAndQuery = (page: Page) => {
  const url = new URL(page.url())
  return url.pathname + url.search + url.hash
}

/** Parked at the section: its `scroll-margin-top` (2em) below the viewport top. */
const PARKED = [0, 64]

test.describe('Section spy', () => {
  test('a `?s=` deep link lands on its section', async ({ page }) => {
    await page.goto('/c/sussex?s=ytd')
    await expect.poll(() => headingTop(page, 'ytd'), { timeout: 20_000 }).toBeGreaterThanOrEqual(PARKED[0])
    await expect.poll(() => headingTop(page, 'ytd')).toBeLessThanOrEqual(PARKED[1])
    expect(await page.evaluate(() => document.documentElement.style.visibility)).toBe('')
    expect(pathAndQuery(page)).toBe('/c/sussex?s=ytd')
  })

  test('an older `#id` link moves into `?s=` and lands', async ({ page }) => {
    await page.goto('/c/sussex#vs-homicides')
    await expect.poll(() => pathAndQuery(page), { timeout: 20_000 }).toBe('/c/sussex?s=vs-homicides')
    await expect.poll(() => headingTop(page, 'vs-homicides'), { timeout: 20_000 }).toBeLessThanOrEqual(PARKED[1])
  })

  test('reader scrolling names the section in view, and clears it at the top', async ({ page }) => {
    await page.goto('/c/sussex')
    await page.locator('#njdot').waitFor({ timeout: 20_000 })
    // Let late-loading plots settle, so the heading stays where the wheel puts it.
    await page.waitForTimeout(3_000)
    await page.mouse.move(640, 450)
    await page.mouse.wheel(0, await headingTop(page, 'njdot') - 100)
    await expect.poll(() => pathAndQuery(page), { timeout: 5_000 }).toBe('/c/sussex?s=njdot')
    await page.mouse.wheel(0, -(await page.evaluate(() => scrollY)))
    await expect.poll(() => pathAndQuery(page), { timeout: 5_000 }).toBe('/c/sussex')
  })

  test('a section heading links to `?s=<id>`, and clicking it jumps there', async ({ page }) => {
    await page.goto('/c/sussex')
    const link = page.locator('h2#ytd > a')
    await expect(link).toHaveAttribute('href', '/c/sussex?s=ytd', { timeout: 20_000 })
    await link.click()
    await expect.poll(() => pathAndQuery(page), { timeout: 5_000 }).toBe('/c/sussex?s=ytd')
    await expect.poll(() => headingTop(page, 'ytd'), { timeout: 5_000 }).toBeLessThanOrEqual(PARKED[1])
  })
})
