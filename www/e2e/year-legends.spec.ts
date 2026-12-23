import { test, expect, devices } from '@playwright/test'

/**
 * The year legends on a phone (Pixel 7, 412px): up to 9 years a row, spread evenly over the rows (25 years as 9, 8, 8,
 * not 9, 9, 7), each row spanning the chart's width. The expected rows follow from the number of years, which grows
 * each January.
 */
test.use({ ...devices['Pixel 7'] })

/** `n` items at up to `per` a row, spread evenly: the longer rows first. */
function balancedRows(n: number, per: number): number[] {
  const rows = Math.ceil(n / per)
  return Array.from({ length: rows }, (_, i) => Math.floor(n / rows) + (i < n % rows ? 1 : 0))
}

for (const id of ['ytd', 'by-month-bars']) {
  test(`${id}: year legend in balanced rows of up to 9, each the chart's width`, async ({ page }) => {
    await page.goto(`/?s=${id}`)
    const svg = page.locator(`h2#${id} ~ div`).locator('svg.pltly-svg').first()
    await expect.poll(() => svg.locator('.pltly-legend-item').count(), { timeout: 15_000 }).toBeGreaterThan(20)
    const { n, rows, spans } = await svg.evaluate(s => {
      const chart = s.getBoundingClientRect()
      const byRow = new Map<number, DOMRect[]>()
      for (const el of s.querySelectorAll('.pltly-legend-item')) {
        const b = el.getBoundingClientRect()
        const k = Math.round(b.top)
        byRow.set(k, [...byRow.get(k) ?? [], b])
      }
      const rows = [...byRow.entries()].sort(([a], [b]) => a - b).map(([, bs]) => bs)
      return {
        n: rows.flat().length,
        rows: rows.map(r => r.length),
        // Each row's extent, as a share of the chart's width
        spans: rows.map(r => (Math.max(...r.map(b => b.right)) - Math.min(...r.map(b => b.left))) / chart.width),
      }
    })
    expect(rows).toEqual(balancedRows(n, 9))
    expect(spans.every(s => s > 0.95)).toBe(true)
  })
}
