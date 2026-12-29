import { devices, expect, test, type Page } from '@playwright/test'

/** The heatmap's legend: a moving day's swatch shows or hides its marks (`?mk=`), its label lines the rows up on it
 *  (`?a=`), and the last item hides or shows them all. */
const legend = (page: Page) => page.locator('svg.pltly-svg').first().locator('g.pltly-legend')

/** Each legend item's name, "(off)" when its marks are hidden; and the page's query */
const state = async (page: Page) => ({
  items: await legend(page).locator('g.pltly-legend-item').evaluateAll(gs => gs.map(g =>
    `${g.getAttribute('data-name')}${g.getAttribute('opacity') ? ' (off)' : ''}`)),
  query: decodeURIComponent(new URL(page.url()).search),
})

const click = (page: Page, name: string, part: 'swatch' | 'label') =>
  legend(page).locator(`g.pltly-legend-item[data-name="${name}"] rect.pltly-legend-${part}-hit`).click()
const clickAll = (page: Page) => legend(page).locator('g.pltly-legend-all rect.pltly-legend-hit').click()

test('holiday legend: swatches mark, labels line rows up, "Show all" / "Hide all"', async ({ page }) => {
  await page.goto('/days')
  await expect(legend(page)).toBeAttached({ timeout: 30_000 })
  // Items stand over their days' columns, in date order, after "Show all" (at the left); none marked at first
  const DAYS = ['DST begins', 'Memorial Day', 'Labor Day', 'Halloween', 'DST ends', 'Thanksgiving']
  const days = (on: string[], order = DAYS) => order.map(d => `${d}${on.includes(d) ? '' : ' (off)'}`)

  await expect.poll(() => state(page)).toEqual({ items: ['Show all', ...days([])], query: '' })

  await click(page, 'Memorial Day', 'swatch')
  await expect.poll(() => state(page)).toEqual({ items: ['Hide all', ...days(['Memorial Day'])], query: '?mk=memorial' })

  await click(page, 'DST ends', 'swatch')
  await expect.poll(() => state(page)).toEqual({ items: ['Hide all', ...days(['Memorial Day', 'DST ends'])], query: '?mk=dst-end,memorial' })

  await click(page, 'Thanksgiving', 'label')
  await expect.poll(() => state(page)).toEqual({
    // Lined up on Thanksgiving, DST ends' column moves a little left of Halloween's, but the items keep the tiers
    // they had by date (pltly's stable tiers), so the strip doesn't reshuffle
    items: ['Hide all', ...days(['Memorial Day', 'DST ends'])],
    query: '?mk=dst-end,memorial&a=thanksgiving',
  })

  await click(page, 'Thanksgiving', 'label')
  await expect.poll(() => state(page)).toEqual({ items: ['Hide all', ...days(['Memorial Day', 'DST ends'])], query: '?mk=dst-end,memorial' })

  await clickAll(page)
  await expect.poll(() => state(page)).toEqual({ items: ['Show all', ...days([])], query: '' })

  await clickAll(page)
  await expect.poll(() => state(page)).toEqual({ items: ['Hide all', ...days(DAYS)], query: '?mk=dst-end,dst-start,halloween,thanksgiving,memorial,labor' })
})

test('holiday legend tips: say what a click does, and change with it', async ({ page }) => {
  await page.goto('/days?a=thanksgiving&mk=halloween,dst-end')
  await expect(legend(page)).toBeAttached({ timeout: 30_000 })
  const part = (name: string, p: 'swatch' | 'label') =>
    legend(page).locator(`g.pltly-legend-item[data-name="${name}"] rect.pltly-legend-${p}-hit`)
  const tip = async (name: string, p: 'swatch' | 'label') => {
    await part(name, p).hover()
    const t = page.locator('.pltly-legend-tip')
    await expect(t).toHaveCount(1)
    return t.textContent()
  }
  expect([
    await tip('Halloween', 'swatch'),
    await tip('Memorial Day', 'swatch'),
    await tip('Halloween', 'label'),
    await tip('Thanksgiving', 'label'),
  ]).toEqual([
    'Unmark Halloween',
    'Mark Memorial Day on each row',
    'Line the rows up on Halloween',
    'Back to columns by date',
  ])

  await tip('Memorial Day', 'swatch')
  await part('Memorial Day', 'swatch').click()
  await expect(page.locator('.pltly-legend-tip')).toHaveText('Unmark Memorial Day')

  // Screen readers: pressed while marked
  const pressed = await legend(page).locator('g.pltly-legend-item:not(.pltly-legend-all)').evaluateAll(gs =>
    gs.map(g => [g.getAttribute('data-name'), g.getAttribute('aria-pressed')]))
  expect(pressed).toEqual([
    ['DST begins', 'false'], ['Memorial Day', 'true'], ['Labor Day', 'false'],
    ['DST ends', 'true'], ['Halloween', 'true'], ['Thanksgiving', 'false'],
  ])
})

/** Mark lines drawn in a color (each mark is two lines, either side of its day's cell, on each row it's in) */
const marksIn = (page: Page, color: string) => page.locator('svg.pltly-svg').first().evaluate(
  (svg, c) => svg.querySelectorAll(`g[class*=shapes] [stroke="${c}"]`).length, color)
const THANKSGIVING_DARK = '#9887ef'

test('a holiday the rows line up on is marked only while its swatch is on', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('nj-crashes-theme', 'dark'))
  await page.goto('/days?a=thanksgiving&mk=halloween')
  await expect(legend(page)).toBeAttached({ timeout: 30_000 })
  await expect.poll(() => marksIn(page, THANKSGIVING_DARK)).toBe(0)
  await click(page, 'Thanksgiving', 'swatch')
  // 25 rows, each with that year's Thanksgiving; 2 lines each
  await expect.poll(() => marksIn(page, THANKSGIVING_DARK)).toBe(50)
})

/** Changes each control and legend item in turn; the plot mustn't move or resize (on a phone, the controls wrap),
 *  except in the steps `known` to move it */
async function staysPut(page: Page, known: string[] = []) {
  await page.goto('/days')
  const chart = page.locator('svg.pltly-svg').first()
  await expect(legend(page)).toBeAttached({ timeout: 30_000 })
  /** The plot area's top and height, in page px */
  const plot = () => chart.evaluate(svg => {
    const r = svg.querySelector('image')!.getBoundingClientRect()
    return [Math.round(r.top + window.scrollY), Math.round(r.height)]
  })
  const at = await plot()
  /** Picks a toggle's option (tk-toggle: a fieldset of radios, named by its legend or `aria-label`; an option shows
   *  its icon or its name) */
  const opt = (group: string, name: string) => page.getByRole('group', { name: group, exact: true }).getByRole('radio', { name, exact: true }).check()
  const align = (value: string) => page.getByLabel('Align', { exact: true }).selectOption(value)
  /** The same, in the "More" popover (closed after) */
  const more = async (group: string, name: string) => {
    await page.getByRole('button', { name: /More/ }).click()
    await opt(group, name)
    await page.keyboard.press('Escape')
  }
  /** Unchecks an item in a dropdown (tk-multi-select), then closes it */
  const uncheck = async (dropdown: string, item: string) => {
    await page.getByRole('button', { name: new RegExp(`^${dropdown}:`) }).click()
    await page.getByRole('checkbox', { name: item, exact: true }).click()
    await page.keyboard.press('Escape')
  }
  const steps: [string, () => Promise<unknown>][] = [
    ['label: Thanksgiving', () => click(page, 'Thanksgiving', 'label')],
    ['swatch: Thanksgiving', () => click(page, 'Thanksgiving', 'swatch')],
    ['Align: Memorial Day', () => align('memorial')],
    ['Holiday column: middle', () => more('Holiday column', 'In the middle')],
    ['Align: weekdays', () => align('weekday')],
    ['Month lines: on each row', () => more('Month lines', 'On each row')],
    ['Align: dates', () => align('date')],
    ['Color: vs. nearby', () => opt('Color', 'vs. nearby')],
    ['Color: count', () => opt('Color', 'Count')],
    ['Count: People', () => opt('Count', 'People')],
    ['Condition: no fatal', () => uncheck('Conditions', 'Fatal')],
    ['Count: Vehicles', () => opt('Count', 'Vehicles')],
    ['Count: Crashes', () => opt('Count', 'Crashes')],
    ['Severity: no "Other"', () => uncheck('Severities', 'Other')],
    ['Time of day: evening', () => page.getByLabel('Time of day').selectOption('16-20')],
    ['Cells: weeks', () => opt('Cells', 'Weeks')],
    ['Hide all', () => clickAll(page)],
  ]
  const moved: string[] = []
  for (const [step, act] of steps) {
    await act()
    await page.waitForTimeout(300)
    const now = await plot()
    if (now[0] !== at[0] || now[1] !== at[1]) {
      moved.push(step)
      console.log(`${step}: plot top, height ${at} → ${now}`)
    }
  }
  expect(moved).toEqual(known)
}
test("the heatmap stays put as its controls and legend change", ({ page }) => staysPut(page))

test.describe('on a phone', () => {
  const { defaultBrowserType: _, ...pixel7 } = devices['Pixel 7']
  test.use(pixel7)
  // Lined up on a holiday in the middle, the fall holidays crowd the grid's right edge: pltly flips each one's name
  // left of its pole, and they stack 6 tiers deep (3 otherwise), pushing the plot down
  test("the heatmap stays put as its controls and legend change", ({ page }) => staysPut(page, ['Holiday column: middle']))
  test("tapping a swatch doesn't leave the other days' marks faded (a tap \"hovers\", and nothing unhovers it)", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('nj-crashes-theme', 'dark'))
    await page.goto('/days?a=dst-end&mk=dst-start,halloween,thanksgiving,dst-end')
    await expect(legend(page)).toBeAttached({ timeout: 30_000 })
    const faded = () => page.locator('svg.pltly-svg').first().evaluate(svg =>
      [...svg.querySelectorAll('g[class*=shapes] path')].filter(p => Number(p.getAttribute('opacity') ?? 1) < 0.5).length)
    await legend(page).locator('g.pltly-legend-item[data-name="DST ends"] rect.pltly-legend-swatch-hit').tap()
    await expect.poll(() => new URL(page.url()).searchParams.get('mk')).toBe('dst-start,halloween,thanksgiving')
    expect(await faded()).toBe(0)
  })
})
