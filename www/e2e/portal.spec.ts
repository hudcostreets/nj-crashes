import { test, expect, type Page } from '@playwright/test'

/**
 * `/njdot/portal`'s two charts. Expected values pin the snapshot data
 * (`portal-snapshots.parquet`) as last built: 2026 vs. 2025, exported Dec 11.
 */

type Trace = { type: string, name: string, x: string[] }

const plots = (page: Page) => page.locator('.js-plotly-plot').evaluateAll(gs => gs.map(g => {
  const data = (g as unknown as { data: Trace[] }).data
  return data.map(t => ({ type: t.type, name: t.name, first: t.x[0], last: t.x[t.x.length - 1] }))
}))

test('weekly and monthly charts name every series', async ({ page }) => {
  await page.goto('/njdot/portal')
  await expect(page.locator('.js-plotly-plot')).toHaveCount(2, { timeout: 20_000 })
  expect(await plots(page)).toEqual([
    [
      { type: 'bar', name: '2026', first: '2026-01-01', last: '2026-10-22' },
      { type: 'bar', name: '2026, under 95% of 2025', first: '2026-10-29', last: '2026-11-26' },
      { type: 'scatter', name: '2025', first: '2026-01-01', last: '2026-11-26' },
    ],
    [
      { type: 'bar', name: 'NJDOT portal', first: '2019-01-01', last: '2026-11-01' },
      { type: 'scatter', name: 'NJ State Police', first: '2019-01-01', last: '2026-11-01' },
      { type: 'scatter', name: 'Portal as % of NJSP (right axis)', first: '2019-01-01', last: '2026-11-01' },
    ],
  ])
})

test('`?pl` draws the portal as a line', async ({ page }) => {
  await page.goto('/njdot/portal')
  await expect(page.locator('.js-plotly-plot')).toHaveCount(2, { timeout: 20_000 })
  await page.getByRole('button', { name: 'Line' }).click()
  await expect(page).toHaveURL(/\/njdot\/portal\?pl$/)
  expect((await plots(page))[1].map(t => t.type)).toEqual(['scatter', 'scatter', 'scatter'])
})
