import { test, expect, type Page } from '@playwright/test'

/**
 * `/harmonization`'s disagreement table: fatals missing from a source that
 * covers their year (DOTr through 2023, DOTa from 2023), newest first. Expected
 * values pin the data `www/public/data/harmonization.dvc` last built. Its int64
 * parquet columns arrive from hyparquet as BigInt; a BigInt sort comparator once
 * threw and blanked the whole page.
 */

const cells = (page: Page, sel: string) =>
  page.locator(sel).evaluateAll(trs => trs.map(tr => [...tr.children].map(c => (c as HTMLElement).innerText.trim())))

test('harmonization table lists disagreements, newest first', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', e => errors.push(e.message))
  await page.goto('/harmonization')
  await expect(page.locator('table tbody tr')).toHaveCount(25, { timeout: 20_000 })
  expect({
    errors,
    count: await page.getByText(/rows across all years/).locator('strong').innerText(),
    header: await cells(page, 'table thead tr'),
    first: (await cells(page, 'table tbody tr')).slice(0, 3),
  }).toEqual({
    errors: [],
    count: '1,614',
    header: [['src', 'dt', 'cc·mc', 'tk', 'road / route'], ['SP', 'R', 'A']],
    first: [
      ['S', '2026-12-16 11:22', '12·19', '1', '–', '–', 'Garden State Parkway'],
      ['S', '2026-12-16 09:20', '13·30', '1', '–', '–', 'State Highway 34 MP 20'],
      ['S', '2026-12-15 01:22', '3·15', '1', '–', '–', 'State Highway 130 MP 49.84'],
    ],
  })
})

test('`?q=` searches county, date and road; every term must match', async ({ page }) => {
  await page.goto('/harmonization?q=warren+i-80')
  await expect(page.locator('table tbody tr')).toHaveCount(2, { timeout: 20_000 })
  expect(await cells(page, 'table tbody tr')).toEqual([
    ['R', '2023-06-12 21:37', '21·1', '–', '1', '–', 'I-80'],
    ['R', '2012-05-28 16:02', '21·1', '–', '0', '–', 'I-80'],
  ])
  await expect(page.getByRole('searchbox', { name: 'Search the table' })).toHaveValue('warren i-80')
})

/** Stories 2 and 3 quote numbers computed from the page's two data files. */
test('stories quote the data', async ({ page }) => {
  await page.goto('/harmonization')
  const story = (n: string) => page.locator('h3', { hasText: new RegExp(`^${n}\\.`) })
  const paras = async (n: string) => story(n).evaluate(h => {
    const out: string[] = []
    for (let e = h.nextElementSibling; e?.tagName === 'P'; e = e.nextElementSibling) out.push((e as HTMLElement).innerText.trim())
    return out
  })
  // Polled: each story renders once its data file loads, and the two files arrive separately.
  await expect.poll(async () => ({ '2': await paras('2'), '3': await paras('3') }), { timeout: 20_000 }).toEqual({
    '2': [
      "NJDOT's AASHTOWare records have 574 fatal crashes and 606 deaths in 2023, exactly NJSP's counts; all three sources agree on 563 of those crashes. The per-table archive's 644 fatal crashes (672 deaths) include the broad definition's extras from story 1.",
    ],
    '3': [
      "The red \"SP only\" band on 2026 is mostly NJSP fatals that NJDOT's portal doesn't list as fatal yet: 111 through Dec 4, the portal's latest crash, plus 13 since. It's a lag, not a gap: NJDOT's dashboard data, as of mid-April 2026, left 111 of NJSP's 2025 fatals unmatched; the portal's December data leaves 10.",
      "It's not a uniform reporting lag. Through Dec 4, the portal has 78% as many fatal crashes as in the same days of 2025, but 99% as many injury crashes and 99% as many property-damage-only ones. Fatal status waits for death-certificate / 30-day-rule confirmation, and some departments are slower to upgrade: slowest are Essex (45%), Camden (51%), Salem (53%). The chart below shows each county's ratios. The homepage NJDOT plot adds NJSP's unmatched fatals to NJDOT's, so its bars reflect the true count.",
    ],
  })
})

test('sources chart on SVG: legend, a label per year, and 2017 hover rows', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', e => errors.push(e.message))
  await page.goto('/harmonization')
  const charts = page.locator('svg.pltly-svg')
  await expect(charts).toHaveCount(2, { timeout: 20_000 })
  const chart = charts.first()
  const tick = chart.locator('g.pltly-xaxis .pltly-axis-labels text', { hasText: "'17" })
  const tb = (await tick.boundingBox())!
  const bg = (await chart.locator('rect.pltly-plot-bg').boundingBox())!
  await page.mouse.move(tb.x + tb.width / 2, bg.y + bg.height * 0.7)
  const hover = chart.locator('.pltly-hover-unified')
  await expect(hover.locator('text.title')).toHaveText('2017')
  expect({
    errors,
    legend: await chart.locator('.pltly-legend-item').allTextContents(),
    ticks: await chart.locator('g.pltly-xaxis .pltly-axis-labels text').allTextContents(),
    hover: await hover.locator('.pltly-hover-item text').allTextContents(),
  }).toEqual({
    errors: [],
    legend: ['DOTa only', 'DOTr only', 'SP only', 'SP + DOTa', 'SP + DOTr', 'All 3 (SP+DOTr+DOTa)'],
    ticks: Array.from({ length: 19 }, (_, i) => `'${String(8 + i).padStart(2, '0')}`),
    hover: [
      'DOTa only : 0',
      'DOTr only : 71',
      'SP only : 10',
      'SP + DOTa : 0',
      'SP + DOTr : 581',
      'All 3 (SP+DOTr+DOTa) : 0',
    ],
  })
})

/** Box zoom (pltly's default `dragmode`): a drag over the sources chart zooms both axes; a double-click restores them. */
test('sources chart: dragging a box zooms in, a double-click zooms back out', async ({ page }) => {
  await page.goto('/harmonization')
  const chart = page.locator('svg.pltly-svg').first()
  await expect(chart.locator('g.pltly-marks > g[data-trace]').first()).toBeAttached({ timeout: 20_000 })
  // The table and stories load separately and move the chart; let them land first
  await expect(page.locator('table tbody tr')).toHaveCount(25, { timeout: 20_000 })
  await chart.scrollIntoViewIfNeeded()
  const view = async () => ({
    x: await chart.locator('g.pltly-xaxis').getAttribute('data-range'),
    ticks: await chart.locator('g.pltly-xaxis .pltly-axis-labels text').allTextContents(),
  })
  /** Drag between two points given as fractions of the plot area, measured just before. */
  const drag = async ([x0, y0]: [number, number], [x1, y1]: [number, number], steps: number) => {
    const bg = (await chart.locator('rect.pltly-plot-bg').boundingBox())!
    await page.mouse.move(bg.x + bg.width * x0, bg.y + bg.height * y0)
    await page.mouse.down()
    await page.mouse.move(bg.x + bg.width * x1, bg.y + bg.height * y1, { steps })
    await page.mouse.up()
  }
  const start = await view()
  expect(start).toEqual({
    x: '2007.5,2026.5',
    ticks: Array.from({ length: 19 }, (_, i) => `'${String(8 + i).padStart(2, '0')}`),
  })
  // Under 8px, nothing zooms
  const bg = (await chart.locator('rect.pltly-plot-bg').boundingBox())!
  await drag([0.5, 0.5], [0.5 + 5 / bg.width, 0.5 + 3 / bg.height], 3)
  expect(await view()).toEqual(start)
  await drag([0.3, 0.2], [0.6, 0.8], 10)
  await expect.poll(async () => (await view()).ticks).toEqual(["'14", "'15", "'16", "'17", "'18"])
  const bg2 = (await chart.locator('rect.pltly-plot-bg').boundingBox())!
  await page.mouse.dblclick(bg2.x + bg2.width * 0.5, bg2.y + bg2.height * 0.5)
  await expect.poll(view).toEqual(start)
})
