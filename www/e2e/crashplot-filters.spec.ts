import { test, expect, Page, Locator } from '@playwright/test'

/**
 * NJ DOT chart (`CrashPlot`): changing filters redraws the bars and axes. On plotly.js, unchecking severities while
 * stacked by make updated the bar labels but left the bars, the y-axis and the totals from before.
 */

const chart = (page: Page): Locator => page.locator('h2[id="njdot"] ~ *').locator('svg.pltly-svg').first()
const texts = (loc: Locator) => loc.evaluateAll(els => els.map(e => e.textContent ?? ''))

test('Hudson, stacked by make, fatal crashes only: axis and totals are fatal-scale', async ({ page }) => {
  await page.goto('/c/hudson#njdot')
  const plot = chart(page)
  await plot.waitFor({ timeout: 30_000 })
  await page.getByRole('radio', { name: 'Make', exact: true }).check()
  const yTicks = plot.locator('g.pltly-yaxis text')
  await expect.poll(() => texts(yTicks).then(ts => ts.at(-1)?.endsWith('k'))).toBe(true)

  await page.locator('input[type=checkbox][name=i]').uncheck()
  await page.locator('input[type=checkbox][name=p]').first().uncheck()

  await expect.poll(() => texts(yTicks)).toEqual(['0', '10', '20', '30', '40', '50'])
  // One total per year, 2001–2025, each a fatal-crash count
  const totals = (await texts(plot.locator('.pltly-annotation-text'))).map(Number)
  expect(totals).toHaveLength(25)
  expect(totals.every(n => Number.isInteger(n) && n > 0 && n <= 50)).toBe(true)
})
