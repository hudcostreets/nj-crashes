import { test, expect, type Locator, type Page } from '@playwright/test'

/**
 * `/njdot/portal`'s two charts, on pltly's SVG renderer. Expected values pin the snapshot data
 * (`portal-snapshots.parquet`) as last built: 2026 vs. 2025, exported Dec 11.
 */

const charts = (page: Page) => page.locator('svg.pltly-svg')

/** Each trace's marks, in trace order: `bars` with its bar count, or `scatter`. */
const marks = (chart: Locator) => chart.locator('g.pltly-marks > g').evaluateAll(gs => gs.map(g => {
  const type = g.getAttribute('class')!.replace('pltly-', '')
  return type === 'bars' ? { type, n: g.children.length } : { type }
}))

/** The series names in the page's own (HTML) legends, both charts'. */
const legends = (page: Page) => page.locator('.pltly-legend-item:not(g)').allTextContents()

/** Hover the middle of the chart's `i`th bar (from the end if negative), and read the hover box's lines. */
async function hoverBar(page: Page, chart: Locator, i: number): Promise<string[]> {
  const bars = chart.locator('g.pltly-bars rect')
  const bar = bars.nth(i < 0 ? await bars.count() + i : i)
  await bar.scrollIntoViewIfNeeded()
  const bb = (await bar.boundingBox())!
  await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2)
  const hover = chart.locator('.pltly-hover text')
  await expect(hover.first()).toBeVisible()
  const lines = await hover.allTextContents()
  await page.mouse.move(0, 0)
  return lines
}

test('weekly and monthly charts name every series', async ({ page }) => {
  await page.goto('/njdot/portal')
  await expect(charts(page)).toHaveCount(2, { timeout: 20_000 })
  const [weekly, deaths] = [charts(page).nth(0), charts(page).nth(1)]
  expect({
    marks: [await marks(weekly), await marks(deaths)],
    legends: await legends(page),
    weekly: [await hoverBar(page, weekly, 0), await hoverBar(page, weekly, -1)],
    deaths: [await hoverBar(page, deaths, 0), await hoverBar(page, deaths, -1)],
  }).toEqual({
    marks: [
      [{ type: 'bars', n: 43 }, { type: 'bars', n: 5 }, { type: 'scatter' }],
      [{ type: 'bars', n: 95 }, { type: 'scatter' }, { type: 'scatter' }],
    ],
    legends: ['2026', '2026, under 95% of 2025', '2025', 'NJDOT portal', 'NJ State Police', 'Portal as % of NJSP (right axis)'],
    // Weeks of Jan 1 – Oct 22 in blue, Oct 29 – Nov 26 amber
    weekly: [
      ['Week of Jan 1', '2026: 4,324 crashes · 100% of 2025', '2025: 4,310'],
      ['Week of Nov 26', '2026: 1,516 crashes · 30% of 2025', '2025: 5,068'],
    ],
    deaths: [
      ['Jan 2019', '45 portal', '45 NJSP', "100% of NJSP's"],
      ['Nov 2026', '20 portal', '48 NJSP', "42% of NJSP's"],
    ],
  })
})

test('`?pl` draws the portal as a line', async ({ page }) => {
  await page.goto('/njdot/portal')
  await expect(charts(page)).toHaveCount(2, { timeout: 20_000 })
  await page.getByRole('button', { name: 'Line' }).click()
  // The click scrolls the deaths chart into view, so the scroll spy names it too.
  await expect(page).toHaveURL(/\/njdot\/portal\?s=portal-deaths&pl$/)
  expect(await marks(charts(page).nth(1))).toEqual([{ type: 'scatter' }, { type: 'scatter' }, { type: 'scatter' }])
})

const summaryRows = (page: Page) => page.locator('table').first().locator('tbody tr').evaluateAll(trs =>
  trs.map(tr => [...tr.querySelectorAll('td')].map(td => td.textContent)))

test('`?yr` and `?at` show a year as the portal had it on an earlier date', async ({ page }) => {
  await page.goto('/njdot/portal?yr=2025&at=2026-02-01')
  await expect(charts(page)).toHaveCount(2, { timeout: 20_000 })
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
