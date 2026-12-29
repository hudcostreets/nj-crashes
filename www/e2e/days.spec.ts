import { devices, expect, test, type Page } from '@playwright/test'

/** The heatmap's legend: each moving day's item lines the rows up on it (`?a=`; again: back to dates), by its align
 *  button or its name; an eye by the chart's title marks them all on each row, or none (`?mk`). */
const legend = (page: Page) => page.locator('svg.pltly-svg').first().locator('g.pltly-legend')

/** Each legend item's name, "(aligned)" while its align button is pressed; and the page's query */
const state = async (page: Page) => ({
  items: await legend(page).locator('g.pltly-legend-item').evaluateAll(gs => gs.map(g =>
    `${g.getAttribute('data-name')}${g.querySelector('g.pltly-legend-button[aria-pressed="true"]') ? ' (aligned)' : ''}`)),
  query: decodeURIComponent(new URL(page.url()).search),
})

const click = (page: Page, name: string, part: 'align' | 'label') =>
  legend(page).locator(`g.pltly-legend-item[data-name="${name}"] ${part === 'align' ? 'g.pltly-legend-button[data-button="align"] rect.pltly-legend-button-hit' : 'rect.pltly-legend-label-hit'}`).click()
/** The eye by the chart's title: marks every holiday on each row, or none */
const eye = (page: Page) => page.getByRole('button', { name: 'Mark holidays' })

/** Mark lines drawn (shown: not the unmarked legend items' unseen lines) in a color (each mark is two lines, either
 *  side of its day's cell, on each row it's in) */
const marksIn = (page: Page, color: string) => page.locator('svg.pltly-svg').first().evaluate(
  (svg, c) => [...svg.querySelectorAll(`g[class*=shapes] [stroke="${c}"]`)].filter(e => !e.closest('[opacity="0"]')).length, color)
const THANKSGIVING_DARK = '#9887ef'

test('holiday legend: items line the rows up on their day; the eye marks them all', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('nj-crashes-theme', 'dark'))
  await page.goto('/days')
  await expect(legend(page)).toBeAttached({ timeout: 30_000 })
  // Items stand over their days' columns, in date order
  const DAYS = ['DST begins', 'Memorial Day', 'Labor Day', 'Halloween', 'DST ends', 'Thanksgiving']
  const days = (aligned?: string, order = DAYS) => order.map(d => `${d}${d === aligned ? ' (aligned)' : ''}`)

  await expect.poll(() => state(page)).toEqual({ items: days(), query: '' })
  expect(await marksIn(page, THANKSGIVING_DARK)).toBe(0)

  await click(page, 'Thanksgiving', 'align')
  // Lined up on Thanksgiving, DST ends' column comes before Halloween's
  const ON_THANKSGIVING = ['DST begins', 'Memorial Day', 'Labor Day', 'DST ends', 'Halloween', 'Thanksgiving']
  await expect.poll(() => state(page)).toEqual({ items: days('Thanksgiving', ON_THANKSGIVING), query: '?a=thanksgiving' })

  await click(page, 'Thanksgiving', 'label')
  await expect.poll(() => state(page)).toEqual({ items: days(), query: '' })

  await click(page, 'Memorial Day', 'label')
  await expect.poll(() => state(page)).toEqual({ items: days('Memorial Day'), query: '?a=memorial' })

  await eye(page).click()
  await expect.poll(() => state(page)).toEqual({ items: days('Memorial Day'), query: '?a=memorial&mk' })
  await expect(eye(page)).toHaveAttribute('aria-pressed', 'true')
  // 25 rows, each with that year's Thanksgiving; 2 lines each
  await expect.poll(() => marksIn(page, THANKSGIVING_DARK)).toBe(50)

  await eye(page).click()
  await expect.poll(() => state(page)).toEqual({ items: days('Memorial Day'), query: '?a=memorial' })
  await expect(eye(page)).toHaveAttribute('aria-pressed', 'false')
  expect(await marksIn(page, THANKSGIVING_DARK)).toBe(0)
})

test('holiday legend tips: say what a click does, and change with it', async ({ page }) => {
  await page.goto('/days?a=thanksgiving')
  await expect(legend(page)).toBeAttached({ timeout: 30_000 })
  const part = (name: string, p: 'align' | 'label') => legend(page).locator(
    `g.pltly-legend-item[data-name="${name}"] ${p === 'align' ? 'g.pltly-legend-button[data-button="align"] rect.pltly-legend-button-hit' : 'rect.pltly-legend-label-hit'}`)
  const tip = async (name: string, p: 'align' | 'label') => {
    await part(name, p).hover()
    const t = page.locator('.pltly-legend-tip')
    await expect(t).toHaveCount(1)
    return t.textContent()
  }
  expect([
    await tip('Halloween', 'align'),
    await tip('Halloween', 'label'),
    await tip('Thanksgiving', 'align'),
    await tip('Thanksgiving', 'label'),
  ]).toEqual([
    'Line the rows up on Halloween',
    'Line the rows up on Halloween',
    'Back to columns by date',
    'Back to columns by date',
  ])

  // Screen readers: each align button, pressed while the rows line up on its day
  const pressed = await legend(page).locator('g.pltly-legend-button[data-button="align"]').evaluateAll(gs =>
    gs.map(g => [g.getAttribute('aria-label'), g.getAttribute('aria-pressed')]))
  expect(pressed).toEqual([
    ['DST begins: line up', 'false'], ['Memorial Day: line up', 'false'], ['Labor Day: line up', 'false'],
    ['DST ends: line up', 'false'], ['Halloween: line up', 'false'], ['Thanksgiving: line up', 'true'],
  ])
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
    ['align button: Thanksgiving', () => click(page, 'Thanksgiving', 'align')],
    ['marks on', () => eye(page).click()],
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
    ['marks off', () => eye(page).click()],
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
  test("the heatmap stays put as its controls and legend change", ({ page }) => staysPut(page))
  test("tapping a legend item doesn't leave the other days' marks faded (a tap \"hovers\", and nothing unhovers it)", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('nj-crashes-theme', 'dark'))
    await page.goto('/days?a=dst-end&mk')
    await expect(legend(page)).toBeAttached({ timeout: 30_000 })
    const faded = () => page.locator('svg.pltly-svg').first().evaluate(svg =>
      [...svg.querySelectorAll('g[class*=shapes] path')].filter(p => Number(p.getAttribute('opacity') ?? 1) < 0.5).length)
    await legend(page).locator('g.pltly-legend-item[data-name="DST ends"] rect.pltly-legend-label-hit').tap()
    await expect.poll(() => decodeURIComponent(new URL(page.url()).search)).toBe('?mk')
    expect(await faded()).toBe(0)
  })
})
