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
  // The click scrolls the deaths chart into view, so the scroll spy names it too.
  await expect(page).toHaveURL(/\/njdot\/portal\?s=portal-deaths&pl$/)
  expect((await plots(page))[1].map(t => t.type)).toEqual(['scatter', 'scatter', 'scatter'])
})

const summaryRows = (page: Page) => page.locator('table').first().locator('tbody tr').evaluateAll(trs =>
  trs.map(tr => [...tr.querySelectorAll('td')].map(td => td.textContent)))

test('`?yr` and `?at` show a year as the portal had it on an earlier date', async ({ page }) => {
  await page.goto('/njdot/portal?yr=2025&at=2026-02-01')
  await expect(page.locator('.js-plotly-plot')).toHaveCount(2, { timeout: 20_000 })
  await expect(page.getByText('as of Feb 1, 2026', { exact: true }).first()).toBeVisible()
  // 2025 rebuilt from its report history (`portal-history/2025.parquet`); 2026 hadn't started.
  expect(await summaryRows(page)).toEqual([
    ['2025', 'as of Feb 1, 2026', '258,438', '383', 'Dec 31, 2025'],
    ['2024', 'Dec 14, 2026', '267,850', '644', 'Dec 31, 2024'],
    ['2023', 'Dec 13, 2026', '247,749', '574', 'Dec 31, 2023'],
    ['2022', 'Dec 13, 2026', '244,501', '645', 'Dec 31, 2022'],
    ['2021', 'Dec 13, 2026', '228,837', '668', 'Dec 31, 2021'],
    ['2020', 'Dec 13, 2026', '197,684', '551', 'Dec 31, 2020'],
    ['2019', 'Dec 13, 2026', '287,076', '524', 'Dec 31, 2019'],
  ])
  // The slider's last stop is the export itself, and drops `?at`.
  const slider = page.getByRole('slider', { name: 'As of' })
  await slider.fill(await slider.getAttribute('max') ?? '')
  await expect(page).toHaveURL(/\/njdot\/portal\?yr=2025$/)
  // Every export again, 2025 still the year charted.
  expect((await summaryRows(page)).slice(0, 2)).toEqual([
    ['2026', 'Dec 11, 2026', '239,093', '394', 'Dec 4, 2026'],
    ['2025', 'Dec 11, 2026', '262,584', '542', 'Dec 31, 2025'],
  ])
  await expect(page.locator('#portal-weekly')).toHaveText('Crashes per week, 2025 vs. 2024')
})
