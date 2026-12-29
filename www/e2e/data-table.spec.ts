import { test, expect } from '@playwright/test'

/**
 * Charts' Table / CSV buttons (pltly `useDataTable`) sit on a row each chart already has, and the homicides chart's
 * table comes from its figure: the estimated part of homicides is its own column (`meta.table.part`).
 */
test.describe('Chart data tables', () => {
  test('each homepage chart has its buttons on an existing row; the homicides table has an estimated column', async ({ page }) => {
    await page.goto('/')
    // Charts below the fold render lazily
    for (let i = 0; i < 16; i++) { await page.mouse.wheel(0, 600); await page.waitForTimeout(150) }

    const ids = ['per-year', 'ytd', 'vs-homicides', 'by-month-bars']
    for (const id of ids) {
      const chart = page.locator('[class*="plot-container"]', { has: page.locator(`h2#${id}`) })
      const buttons = chart.locator('.pltly-datatable-buttons')
      await expect(buttons).toHaveCount(1, { timeout: 20_000 })
      // Not a row of their own: another control or legend item shares their line (at this desktop width)
      const shared = await buttons.evaluate((b, id) => {
        const chart = document.getElementById(id)!.closest('[class*="plot-container"]')!
        const r = b.getBoundingClientRect(), mid = (r.top + r.bottom) / 2
        return [...chart.querySelectorAll('button, select, .pltly-legend-row span')]
          .filter(e => !b.contains(e))
          .map(e => e.getBoundingClientRect())
          .some(e => e.width > 0 && e.top < mid && e.bottom > mid)
      }, id)
      expect(shared, id).toBe(true)
    }

    const hom = page.locator('[class*="plot-container"]', { has: page.locator('h2#vs-homicides') })
    await hom.getByRole('button', { name: 'Table' }).click()
    const table = hom.locator('.pltly-datatable table')
    await expect(table).toBeVisible()
    expect(await table.locator('thead th').allTextContents()).toEqual(
      ['Year', 'Car crash deaths', 'Homicides', 'Homicides (estimated)', 'Ratio (×)'],
    )
  })
})
