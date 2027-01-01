import { type BrowserContext, devices, expect, test, type Page } from '@playwright/test'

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

/** Mark lines drawn (shown: not the unmarked legend items' unseen lines) in a color, solid or dotted (each mark is two
 *  lines, either side of its day's cell, on each row it's in) */
const marksIn = (page: Page, color: string, dotted = false) => page.locator('svg.pltly-svg').first().evaluate(
  (svg, [c, dotted]) => [...svg.querySelectorAll(`g[class*=shapes] [stroke="${c}"]`)]
    .filter(e => !e.closest('[opacity="0"]') && !!e.getAttribute('stroke-dasharray') === dotted).length, [color, dotted] as const)
/** Thanksgiving's color, solid; Thanksgiving Eve's, dotted */
const THANKSGIVING_DARK = '#9887ef'

test('holiday legend: items line the rows up on their day; the eye marks them all', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('nj-crashes-theme', 'dark'))
  await page.goto('/days')
  await expect(legend(page)).toBeAttached({ timeout: 30_000 })
  // Items stand over their days' columns, in date order
  const DAYS = [
    "New Year's", 'Super Bowl', 'DST begins', "St. Patrick's", 'Memorial Day', 'July 4', 'Labor Day', 'Halloween', 'DST ends',
    'Thanksgiving Eve', 'Thanksgiving',
  ]
  const days = (aligned?: string, order = DAYS) => order.map(d => `${d}${d === aligned ? ' (aligned)' : ''}`)

  await expect.poll(() => state(page)).toEqual({ items: days(), query: '' })
  expect(await marksIn(page, THANKSGIVING_DARK)).toBe(0)

  await click(page, 'Thanksgiving', 'align')
  // Lined up on Thanksgiving, DST ends' column comes before Halloween's, and New Year's is the next year's, at the end
  const ON_THANKSGIVING = [
    'Super Bowl', 'DST begins', "St. Patrick's", 'Memorial Day', 'July 4', 'Labor Day', 'DST ends', 'Halloween',
    'Thanksgiving Eve', 'Thanksgiving', "New Year's",
  ]
  await expect.poll(() => state(page)).toEqual({ items: days('Thanksgiving', ON_THANKSGIVING), query: '?a=thanksgiving' })

  await click(page, 'Thanksgiving', 'label')
  await expect.poll(() => state(page)).toEqual({ items: days(), query: '' })

  await click(page, 'Memorial Day', 'label')
  // (New Year's the next year's again)
  const ON_MEMORIAL = [...DAYS.slice(1), "New Year's"]
  await expect.poll(() => state(page)).toEqual({ items: days('Memorial Day', ON_MEMORIAL), query: '?a=memorial' })

  await eye(page).click()
  await expect.poll(() => state(page)).toEqual({ items: days('Memorial Day', ON_MEMORIAL), query: '?a=memorial&mk' })
  await expect(eye(page)).toHaveAttribute('aria-pressed', 'true')
  // 25 rows, each with that year's Thanksgiving, and again out past the ends of the rows either side (24 each, for
  // panning on into the year before and after): 73, 2 lines each; Thanksgiving Eve's the same, dotted
  await expect.poll(() => marksIn(page, THANKSGIVING_DARK)).toBe(146)
  expect(await marksIn(page, THANKSGIVING_DARK, true)).toBe(146)

  await eye(page).click()
  await expect.poll(() => state(page)).toEqual({ items: days('Memorial Day', ON_MEMORIAL), query: '?a=memorial' })
  await expect(eye(page)).toHaveAttribute('aria-pressed', 'false')
  expect(await marksIn(page, THANKSGIVING_DARK)).toBe(0)
  expect(await marksIn(page, THANKSGIVING_DARK, true)).toBe(0)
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
    ['Super Bowl: line up', 'false'], ['DST begins: line up', 'false'], ["St. Patrick's: line up", 'false'],
    ['Memorial Day: line up', 'false'], ['July 4: line up', 'false'], ['Labor Day: line up', 'false'],
    ['DST ends: line up', 'false'], ['Halloween: line up', 'false'], ['Thanksgiving Eve: line up', 'false'],
    ['Thanksgiving: line up', 'true'], ["New Year's: line up", 'false'],
  ])
})

test("where: a county's days (`/days/<county>`), picked from Where, the rest of the URL kept; an unknown county says so", async ({ page }) => {
  const files: string[] = []
  page.on('request', r => { const m = r.url().match(/cube\/(.*)\.parquet$/); if (m) files.push(m[1]) })
  await page.goto('/days/cape-may?u=people')
  await expect(legend(page)).toBeAttached({ timeout: 30_000 })
  const where = page.getByLabel('Where')
  const now = async () => {
    const u = new URL(page.url())
    return { h1: await page.locator('h1').textContent(), where: await where.inputValue(), url: decodeURIComponent(u.pathname + u.search) }
  }
  expect(await now()).toEqual({ h1: 'Crashes by day of the year, Cape May County', where: '5', url: '/days/cape-may?u=people' })
  await where.selectOption({ label: 'Essex' })
  await expect.poll(now).toEqual({ h1: 'Crashes by day of the year, Essex County', where: '7', url: '/days/essex?u=people' })
  await where.selectOption({ label: 'New Jersey' })
  await expect.poll(now).toEqual({ h1: 'Crashes by day of the year', where: '', url: '/days?u=people' })
  await expect.poll(() => [...new Set(files)]).toEqual(['victim/d/5', 'victim/d/7', 'victim/d'])
  await page.goto('/days/nowhere')
  await expect(page.getByText(/^No county/)).toHaveText('No county “nowhere”: statewide, or pick one below.')
})

/** Changes each control and legend item in turn; the plot mustn't move or resize (on a phone, the controls wrap),
 *  except in the steps `known` to move it */
async function staysPut(page: Page, known: string[] = []) {
  await page.goto('/days')
  const chart = page.locator('svg.pltly-svg').first()
  await expect(legend(page)).toBeAttached({ timeout: 30_000 })
  // (the heatmap: a live canvas, `foreignObject.pltly-heatmap`)
  await expect(chart.locator('.pltly-heatmap')).toHaveCount(1, { timeout: 30_000 })
  /** The plot area's top and height, in page px */
  const plot = () => chart.evaluate(svg => {
    const r = svg.querySelector('.pltly-heatmap')!.getBoundingClientRect()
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
    await page.getByRole('checkbox', { name: new RegExp(`^${item}\\b`) }).click()
    await page.keyboard.press('Escape')
  }
  // `true`: may move the chart (a filter that doesn't apply is hidden: Injury but for people, Involving for vehicles);
  // the steps after are compared with where it is then
  const steps: [string, () => Promise<unknown>, true?][] = [
    ['label: Thanksgiving', () => click(page, 'Thanksgiving', 'label')],
    ['align button: Thanksgiving', () => click(page, 'Thanksgiving', 'align')],
    ['marks on', () => eye(page).click()],
    ['Align: Memorial Day', () => align('memorial')],
    ['Holiday in the middle', () => page.getByRole('button', { name: 'Memorial Day in the middle' }).click()],
    ['Align: weekdays', () => align('weekday')],
    ['Month lines: on each row', () => more('Month lines', 'On each row')],
    ['Align: dates', () => align('date')],
    ['Color: vs. ±wks', () => opt('Color', 'vs. ±wks')],
    ['Color: count', () => opt('Color', 'Count')],
    ['Count: People', () => opt('Count', 'People'), true],
    ['Condition: no fatal', () => uncheck('Conditions', 'Fatal')],
    ['Count: Vehicles', () => opt('Count', 'Vehicles'), true],
    ['Count: Crashes', () => opt('Count', 'Crashes'), true],
    ['Severity: no "Other"', () => uncheck('Severities', 'Other')],
    ['Hours: no night', () => uncheck('Hours', 'Night')],
    ['Cols: weeks', () => opt('Cols', '7d')],
    ['marks off', () => eye(page).click()],
  ]
  const moved: string[] = []
  let was = at
  for (const [step, act, mayMove] of steps) {
    await act()
    await page.waitForTimeout(300)
    const now = await plot()
    if (!mayMove && (now[0] !== was[0] || now[1] !== was[1])) {
      moved.push(step)
      console.log(`${step}: plot top, height ${was} → ${now}`)
    }
    was = now
  }
  expect(moved).toEqual(known)
}
test("the heatmap stays put as its controls and legend change", ({ page }) => staysPut(page))

/** The heatmap's years' labels (each row's band of them picks it) and the strip under the grid (its columns' averages:
 *  a drag along it picks columns): points to press, px on the page, and a spot off the chart */
const pickPoints = async (page: Page) => {
  const svg = page.locator('svg.pltly-svg').first()
  await expect(svg.locator('.pltly-heatmap')).toHaveCount(1, { timeout: 30_000 })
  await svg.scrollIntoViewIfNeeded()
  const heat = (await svg.locator('.pltly-heatmap').boundingBox())!
  const strip = (await svg.locator('.pltly-plot-bg[data-subplot="xy2"]').boundingBox())!
  return {
    svg,
    /** A year's label (25 rows, 2025's at the top) */
    year: (yr: number) => ({ x: heat.x - 15, y: heat.y + (2025 - yr + 0.5) * heat.height / 25 }),
    /** A fraction `f` of the way along the strip */
    onStrip: (f: number) => ({ x: strip.x + f * strip.width, y: strip.y + strip.height / 2 }),
    off: { x: heat.x + heat.width + 40, y: heat.y - 70 },
  }
}

/** What picking shows: the keys at the strip's top left (the picked years' average and all years', or one year's line),
 *  and how many rows and columns are picked out */
const picked = (page: Page) => page.locator('svg.pltly-svg').first().evaluate(svg => {
  const ys = new Set<number>(), xs = new Set<number>()
  for (const r of svg.querySelectorAll('.pltly-heatmap-picks .pltly-heatmap-cross-row')) ys.add(Math.round(r.getBoundingClientRect().y))
  for (const c of svg.querySelectorAll('.pltly-heatmap-picks .pltly-heatmap-cross-column')) xs.add(Math.round(c.getBoundingClientRect().x))
  return {
    keys: [...svg.querySelectorAll('.pltly-annotation text')].map(t => t.textContent ?? '').filter(t => /^(\d{4}([–,].*)?|all years|\d+ years)$/.test(t)),
    rows: ys.size,
    cols: xs.size,
  }
})

/** The month names under the grid */
const monthsShown = (page: Page) => page.locator('svg.pltly-svg').first().evaluate(svg => {
  const bottom = svg.querySelector('.pltly-heatmap')!.getBoundingClientRect().bottom
  return [...svg.querySelectorAll('text')].filter(t => t.getBoundingClientRect().top > bottom - 2
    && /^(January|February|March|April|May|June|July|August|September|October|November|December)$/.test(t.textContent ?? ''))
    .map(t => t.textContent)
})

test.describe('with a mouse', () => {
  test("a year's label: hovered, its line on the strip; a click picks its row (and keeps its line); a drag picks a run, which the strip then averages (all years', dotted); Escape lets them go", async ({ page }) => {
    await page.goto('/days?a=dst-end&b=week')
    const { year, off } = await pickPoints(page)
    const steps = []
    await page.mouse.move(year(2013).x, year(2013).y)
    steps.push(await picked(page))
    await page.mouse.move(off.x, off.y)
    steps.push(await picked(page))
    await page.mouse.click(year(2013).x, year(2013).y)
    await page.mouse.move(off.x, off.y)
    steps.push(await picked(page))
    await page.mouse.move(year(2007).x, year(2007).y)
    await page.mouse.down()
    for (const yr of [2010, 2015, 2020, 2025]) await page.mouse.move(year(yr).x, year(yr).y, { steps: 4 })
    await page.mouse.up()
    await page.mouse.move(off.x, off.y)
    steps.push(await picked(page))
    // Cmd-click adds one; the strip names them as runs
    await page.keyboard.down('Meta')
    await page.mouse.click(year(2002).x, year(2002).y)
    await page.keyboard.up('Meta')
    await page.mouse.move(off.x, off.y)
    steps.push(await picked(page))
    await page.keyboard.press('Escape')
    steps.push(await picked(page))
    expect(steps).toEqual([
      { keys: ['2013'], rows: 0, cols: 0 },
      { keys: [], rows: 0, cols: 0 },
      { keys: ['2013'], rows: 1, cols: 0 },
      { keys: ['2007–25', 'all years'], rows: 19, cols: 0 },
      { keys: ['2002, 2007–25', 'all years'], rows: 20, cols: 0 },
      { keys: [], rows: 0, cols: 0 },
    ])
  })

  test("a drag along the strip picks its columns, and doesn't zoom; they stay on the same days as the cells become days, and weeks again", async ({ page }) => {
    await page.goto('/days?a=dst-end&b=week')
    const { onStrip, off } = await pickPoints(page)
    const months = await monthsShown(page)
    await page.mouse.move(onStrip(0.40).x, onStrip(0.40).y)
    await page.mouse.down()
    await page.mouse.move(onStrip(0.52).x, onStrip(0.52).y, { steps: 6 })
    await page.mouse.up()
    await page.mouse.move(off.x, off.y)
    await expect.poll(() => picked(page)).toEqual({ keys: [], rows: 0, cols: 7 })
    expect(await monthsShown(page)).toEqual(months)
    const cols = page.getByRole('group', { name: 'Cols', exact: true })
    await cols.getByRole('radio', { name: '1d', exact: true }).check()
    await expect.poll(() => picked(page)).toEqual({ keys: [], rows: 0, cols: 49 })
    await cols.getByRole('radio', { name: '7d', exact: true }).check()
    await expect.poll(() => picked(page)).toEqual({ keys: [], rows: 0, cols: 7 })
  })
})

test.describe('on a phone', () => {
  const { defaultBrowserType: _, ...pixel7 } = devices['Pixel 7']
  test.use(pixel7)
  test("the heatmap stays put as its controls and legend change", ({ page }) => staysPut(page))
  /** Touches on the heatmap's grid (CDP): each finger `[dx, dy]` from the grid's middle */
  const touches = async (page: Page, context: BrowserContext) => {
    const svg = page.locator('svg.pltly-svg').first()
    await expect(svg.locator('.pltly-heatmap')).toHaveCount(1, { timeout: 30_000 })
    await svg.scrollIntoViewIfNeeded()
    const box = (await svg.locator('.pltly-heatmap').boundingBox())!
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2
    const cdp = await context.newCDPSession(page)
    const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', pts: [number, number][]) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([dx, dy], id) => ({ id, x: cx + dx, y: cy + dy })) })
    /** Fingers from `from` to `to`, after holding still `hold` ms; `during` runs before they lift */
    const gesture = async (from: [number, number][], to: [number, number][], { hold = 0, during }: { hold?: number, during?: () => Promise<void> } = {}) => {
      await send('touchStart', from)
      if (hold) await page.waitForTimeout(hold)
      const at = (t: number) => from.map(([x, y], k) => [x + (to[k][0] - x) * t, y + (to[k][1] - y) * t] as [number, number])
      for (let i = 1; i <= 12; i++) await send('touchMove', at(i / 12))
      await during?.()
      await send('touchEnd', [])
    }
    const tap = async (at: [number, number]) => { await send('touchStart', [at]); await send('touchEnd', []) }
    return { svg, send, gesture, tap }
  }

  test("a pinch zooms the grid; two fingers pan it, or one on the months, on into the year before and after and no further; one finger on the days doesn't", async ({ page, context }) => {
    // ~75 drags across 3 years' days, 6× zoomed
    test.setTimeout(180_000)
    await page.goto('/days?n=count')
    const { svg, gesture, tap } = await touches(page, context)
    /** The month and year of the day tapped a quarter of the way across the middle row (2013's; it stays pinned: a
     *  second tap would read as a double tap, which shows all the days again) */
    const tapped = async () => {
      await tap([-box.width / 4, 0])
      await page.waitForTimeout(300)
      const text = await page.locator('.pltly-dock > div').first().textContent()
      return text?.match(/^\w{3} (\w{3}) \d{1,2}, (\d{4})/)?.slice(1)
    }
    const box = (await svg.locator('.pltly-heatmap').boundingBox())!
    /** The months named under the grid: zoomed in, the days are, with the month on each 1st and the first in view
     *  ("Jun 12, 15, 20, 25, Jul 1, 5, …") */
    const months = () => svg.evaluate(svg => {
      const bottom = svg.querySelector('.pltly-heatmap')!.getBoundingClientRect().bottom
      return [...new Set([...svg.querySelectorAll('text')].filter(t => t.getBoundingClientRect().top > bottom - 2)
        .map(t => t.textContent?.match(/^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d+$/)?.[1]).filter(Boolean))]
    })
    // Pinched 6× open: 2 months in view
    await gesture([[-20, 0], [20, 0]], [[-120, 0], [120, 0]])
    await expect.poll(months).toEqual(['Jun', 'Jul'])
    // One finger dragged sideways scrubs; the days stay put
    await gesture([[-100, 0]], [[100, 0]])
    await expect.poll(months).toEqual(['Jun', 'Jul'])
    // Two fingers dragged right (each ~45 days), far past January and on through the year before: stops at its Jan 1
    for (let i = 0; i < 16; i++) await gesture([[-160, 0], [-120, 0]], [[120, 0], [160, 0]])
    // (Jan 1 – Mar 3 or so: Mar 1's label fits at the right edge)
    await expect.poll(months).toEqual(['Jan', 'Feb', 'Mar'])
    expect(await tapped()).toEqual(['Jan', '2012'])
    // Two fingers dragged left, far past December and on through the year after: stops at its Dec 31
    for (let i = 0; i < 28; i++) await gesture([[120, 0], [160, 0]], [[-160, 0], [-120, 0]])
    await expect.poll(months).toEqual(['Nov', 'Dec'])
    expect(await tapped()).toEqual(['Nov', '2014'])
    // One finger on the days' labels, dragged right, far past January and the year before: stops at its Jan 1
    const dy = await svg.evaluate(svg => {
      const r = [...svg.querySelectorAll('text')].filter(t => t.textContent === 'Dec 1')
        .map(t => t.getBoundingClientRect()).find(r => r.x > 0 && r.x < innerWidth)!
      return r.y + r.height / 2
    }) - (box.y + box.height / 2)
    for (let i = 0; i < 30; i++) await gesture([[-140, dy]], [[140, dy]])
    await expect.poll(months).toEqual(['Jan', 'Feb', 'Mar'])
    expect(await tapped()).toEqual(['Jan', '2012'])
  })

  test("a tap shows a day in the readout under the grid; a drag across the days compares each with it", async ({ page, context }) => {
    await page.goto('/days')
    const { gesture, tap } = await touches(page, context)
    const dock = page.locator('.pltly-dock')
    /** The readout's lines, numbers and dates as placeholders */
    const lines = () => dock.locator(':scope > div').allTextContents().then(ls => ls.map(l => l
      .replace(/\w{3} \w{3} \d{1,2}, \d{4}/g, '<date>')
      .replace(/[−+]?[\d,]+%?/g, '<n>')))
    const REST = 'Tap a day, or drag across the days or their average, for the numbers (hold a finger still to magnify the days under it); a tapped day stays, to compare others with. Tap years to pick them out (hold one, then drag, for a run). Pinch to zoom; drag the months, or two fingers, to pan.'
    await expect(dock).toHaveText(REST)

    await tap([0, 0])
    await expect.poll(lines).toEqual(["<date> · <n> crashes · <n> vs. its year's average (<n>)"])
    const pinned = await dock.locator(':scope > div').first().textContent()

    // Dragged sideways: the readout compares the day under the finger with the pinned one, which stays
    await gesture([[-40, 30]], [[10, 30]])
    await expect.poll(lines).toEqual([
      "<date> · <n> crashes · <n> vs. its year's average (<n>)",
      "vs. <date> · <n> crashes · <n> vs. its year's average (<n>)",
    ])
    expect(await dock.locator(':scope > div').first().textContent()).toBe(pinned)
  })

  test("a tap on the average under the grid shows its column in the readout, and a dot on its point; a tap on a day replaces it; a drag along it moves both", async ({ page, context }) => {
    await page.goto('/days?a=dst-end&n=local')
    const { svg, gesture, tap } = await touches(page, context)
    const dock = page.locator('.pltly-dock')
    const box = (await svg.locator('.pltly-heatmap').boundingBox())!
    // The line's point at the aligned holiday's column (its tick, the thin mark under the grid), from the grid's middle
    const at = await svg.evaluate((s, b) => {
      const tick = [...s.querySelectorAll('.pltly-shapes-above path, .pltly-shapes-above line')].map(e => e.getBoundingClientRect())
        .find(r => r.top > b.y + b.height + 2 && r.width < 2 && r.height > 20 && r.left >= b.x && r.right <= b.x + b.width)!
      const line = [...s.querySelectorAll<SVGPolylineElement>('.pltly-scatter polyline')].find(p => p.getAttribute('stroke-width') === '1.5')!
      const m = line.getScreenCTM()!
      const pts = [...line.points].map(q => ({ x: m.a * q.x + m.c * q.y + m.e, y: m.b * q.x + m.d * q.y + m.f }))
      const p = pts.reduce((a, q) => Math.abs(q.x - tick.left) < Math.abs(a.x - tick.left) ? q : a)
      return { x: p.x, y: p.y, dx: p.x - (b.x + b.width / 2), dy: p.y - (b.y + b.height / 2) }
    }, box)
    /** The readout's lines, numbers and dates as placeholders */
    const lines = () => dock.locator(':scope > div').allTextContents().then(ls => ls.map(l => l
      .replace(/\w{3} \w{3} \d{1,2}, \d{4}/g, '<date>')
      .replace(/[−+]?\d[\d,]*%?/g, '<n>')))
    /** The pinned point's dot: its center */
    const dots = () => svg.locator('.pltly-point-mark--pinned').evaluateAll(es => es.map(e => {
      const r = e.getBoundingClientRect()
      return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }
    }))
    const LINE = [
      'DST ends (Sun)',
      '<n> vs. the same weekdays, <n> weeks either side, averaged over <n> years · <n> range: <n> to <n>',
    ]
    const dot = [{ x: Math.round(at.x), y: Math.round(at.y) }]

    await tap([at.dx, at.dy])
    await expect.poll(lines).toEqual(LINE)
    await expect.poll(dots).toEqual(dot)

    await tap([-box.width * 0.2, 0])
    await expect.poll(lines).toEqual(["<date> · <n> crashes · <n> vs. the same weekdays, <n> weeks either side (<n>)"])
    await expect.poll(dots).toEqual([])
    // The day's column, linked down to the average: a dot on its point there
    const linked = await svg.locator('.pltly-point-mark--linked').evaluateAll(es => es.map(e => {
      const r = e.getBoundingClientRect()
      return r.x + r.width / 2
    }))
    expect(linked.length).toBe(1)
    expect(Math.abs(linked[0] - (box.x + box.width * 0.3))).toBeLessThanOrEqual(1)

    await tap([at.dx, at.dy])
    await expect.poll(lines).toEqual(LINE)
    await expect.poll(dots).toEqual(dot)

    // Dragged along it, 40px left (flat: a finger doesn't trace its ups and downs; left: the page's SpeedDial is over
    // the right edge): the column there, its dot under the finger
    await gesture([[at.dx, at.dy]], [[at.dx - 40, at.dy]])
    await expect.poll(async () => (await lines()).map(l => l.replace(/\((Mon|Tue|Wed|Thu|Fri|Sat|Sun)\)/, '(<weekday>)'))).toEqual([
      '<n> days before DST ends (<weekday>)',
      LINE[1],
    ])
    const [moved] = await dots()
    expect(Math.abs(moved.x - (at.x - 40))).toBeLessThanOrEqual(1)
    // And back
    await gesture([[at.dx - 40, at.dy]], [[at.dx, at.dy]])
    await expect.poll(lines).toEqual(LINE)
    await expect.poll(dots).toEqual(dot)
  })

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

  test("a finger dragged up or down the days scrubs them (the strip's year follows), and the page stays put; a swipe on the years scrolls it", async ({ page, context }) => {
    await page.goto('/days')
    const { svg, gesture } = await touches(page, context)
    const box = (await svg.locator('.pltly-heatmap').boundingBox())!
    /** The strip's keyed year, and the page's scroll */
    const now = () => svg.evaluate(svg => ({
      year: [...svg.querySelectorAll('text')].map(t => t.textContent ?? '').find(t => /^\d{4}$/.test(t)) ?? null,
      scrollY: Math.round(scrollY),
    }))
    const { scrollY } = await now()
    // From 2013's row (the middle of 25), up ~3 rows (11.2px each on this phone) to 2016's
    await gesture([[0, 0]], [[0, -34]])
    await expect.poll(now).toEqual({ year: '2016', scrollY })
    // And down past 2013, to 2011's
    await gesture([[0, -34]], [[0, 22]])
    await expect.poll(now).toEqual({ year: '2011', scrollY })
    // On the years, left of the days: the page scrolls
    await gesture([[-box.width / 2 - 12, 40]], [[-box.width / 2 - 12, -60]])
    await expect.poll(async () => (await now()).scrollY).toBeGreaterThan(scrollY + 50)
  })

  test("a finger held still on the days magnifies them, following the finger any way, the page staying put, until it lifts", async ({ page, context }) => {
    await page.goto('/days')
    const { send } = await touches(page, context)
    /** The loupe (how many, its cells' middle) and the page's scroll */
    const now = () => page.evaluate(() => {
      const loupes = document.querySelectorAll('.pltly-loupe'), b = loupes[0]?.querySelector('.pltly-loupe-cells')?.getBoundingClientRect()
      return { loupes: loupes.length, x: b ? Math.round(b.x + b.width / 2) : null, y: b ? Math.round(b.y + b.height / 2) : null, scrollY: Math.round(scrollY) }
    })
    const before = await now()
    expect(before.loupes).toBe(0)
    await send('touchStart', [[0, 0]])
    await expect.poll(async () => (await now()).loupes).toBe(1)
    const held = await now()
    // Up and to the left: it follows, and the page doesn't scroll
    for (let i = 1; i <= 12; i++) await send('touchMove', [[-5 * i, -3 * i]])
    await expect.poll(async () => { const n = await now(); return { loupes: n.loupes, dx: n.x! - held.x!, dy: n.y! - held.y!, scrolled: n.scrollY - before.scrollY } })
      .toEqual({ loupes: 1, dx: -60, dy: -36, scrolled: 0 })
    await send('touchEnd', [])
    await expect.poll(now).toEqual({ loupes: 0, x: null, y: null, scrollY: before.scrollY })
  })

  test("a tapped day stays tapped, the same day, when the rows line up on something else, or the cells become weeks", async ({ page, context }) => {
    await page.goto('/days')
    const { tap } = await touches(page, context)
    const dock = page.locator('.pltly-dock')
    /** The readout's first line's date, and the strip's keyed year */
    const now = async () => ({
      day: (await dock.locator(':scope > div').first().textContent())?.match(/^(.*?) · /)?.[1] ?? null,
      year: await page.locator('svg.pltly-svg').first().evaluate(svg => [...svg.querySelectorAll('text')].map(t => t.textContent ?? '').find(t => /^\d{4}$/.test(t)) ?? null),
    })
    await tap([0, 0])
    await expect.poll(now).toEqual({ day: 'Mon Jul 1, 2013', year: '2013' })
    // Lined up on Thanksgiving, the same row and column is Fri Jul 5, 2013; the pin moves with the day
    await legend(page).locator('g.pltly-legend-item[data-name="Thanksgiving"] rect.pltly-legend-label-hit').tap()
    await expect.poll(() => new URL(page.url()).search).toBe('?a=thanksgiving')
    await expect.poll(now).toEqual({ day: 'Mon Jul 1, 2013', year: '2013' })
    // In weeks (lined up on Thursday's Thanksgiving: Sunday to Saturday), the week it's in; a tap on a control keeps it
    await page.getByRole('group', { name: 'Cols', exact: true }).getByRole('radio', { name: '7d', exact: true }).check()
    await expect.poll(now).toEqual({ day: 'Jun 30 – Jul 6, 2013', year: '2013' })
    // The dock's ×: none
    await dock.locator('.pltly-dock-unpin').tap()
    await expect.poll(now).toEqual({ day: null, year: null })
  })

  test("a long press on a filter's dropdown shows its tip, selects nothing, and doesn't open it; a tap opens it", async ({ page, context }) => {
    await page.goto('/days')
    const button = page.getByRole('button', { name: /^Severities:/ })
    const b = (await button.boundingBox())!
    const cdp = await context.newCDPSession(page)
    const touch = (type: 'touchStart' | 'touchEnd') =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ id: 0, x: b.x + b.width / 3, y: b.y + b.height / 2 }] })
    const now = () => page.evaluate(() => ({
      tip: document.querySelector('[role=tooltip]')?.textContent ?? null,
      selected: getSelection()?.toString() ?? '',
      open: !!document.querySelector('.tk-ms-panel'),
    }))
    await touch('touchStart')
    await expect.poll(now).toEqual({ tip: 'Which crashes are counted, by severity: fatal, injury, property damage only', selected: '', open: false })
    await page.waitForTimeout(300)
    await touch('touchEnd')
    await page.waitForTimeout(400)
    expect((await now()).open).toBe(false)
    await button.tap()
    await expect.poll(async () => (await now()).open).toBe(true)
  })

  test("a tapped day's year draws its line on the average's strip, keyed by the year; a tap on another row moves it", async ({ page, context }) => {
    await page.goto('/days')
    const { svg, tap } = await touches(page, context)
    /** The years keyed on the strip, and whether a line is drawn in the year's color (amber, on the dark theme) */
    const strip = () => svg.evaluate(svg => ({
      keys: [...svg.querySelectorAll('text')].map(t => t.textContent ?? '').filter(t => /^\d{4}$/.test(t)),
      line: [...svg.querySelectorAll('.pltly-scatter polyline')].some(l => /f2a93b|242, 169, 59/i.test(l.getAttribute('stroke') ?? getComputedStyle(l).stroke)),
    }))
    await expect.poll(strip).toEqual({ keys: [], line: false })
    // The middle row: 2013 (25 rows, 2025's at the top)
    await tap([0, 0])
    await expect.poll(strip).toEqual({ keys: ['2013'], line: true })
    // The row above
    await tap([0, -11])
    await expect.poll(strip).toEqual({ keys: ['2014'], line: true })
  })

  test("a tapped day's row and column stand out as the settings say: the rest faded, them widened; an outline adds rails; a tap off the chart lets it go", async ({ page, context }) => {
    await page.goto('/days')
    const { svg, tap } = await touches(page, context)
    /** How much the column is drawn wider than a day (px), and how many rails edge it and the row */
    const cross = () => svg.evaluate(svg => {
      const day = svg.querySelector('.pltly-heatmap')!.getBoundingClientRect().width / 366
      const col = svg.querySelector('.pltly-heatmap-cross-column')?.getBoundingClientRect().width
      return {
        veils: svg.querySelectorAll('.pltly-heatmap-cross-veil').length,
        widen: col === undefined ? null : Math.round(col - day),
        rails: svg.querySelectorAll('.pltly-heatmap-cross-rail').length,
      }
    })
    await tap([0, 0])
    await expect.poll(cross).toEqual({ veils: 4, widen: 8, rails: 0 })

    // An outline (2px) set in the settings: the day stays tapped (taps on the page's controls keep it), now outlined
    await page.getByRole('button', { name: 'More settings' }).tap()
    await page.getByRole('dialog', { name: 'More settings' }).getByRole('slider', { name: 'Outline' }).fill('2')
    await page.keyboard.press('Escape')
    await expect.poll(() => new URL(page.url()).searchParams.get('co')).toBe('2')
    await expect(page.locator('.MuiPopover-root')).toHaveCount(0)
    await expect.poll(cross).toEqual({ veils: 4, widen: 8, rails: 4 })
    // A tap on the page beside the chart lets it go
    const box = (await svg.boundingBox())!
    await page.touchscreen.tap(box.x + 3, box.y - 30)
    await expect.poll(cross).toEqual({ veils: 0, widen: null, rails: 0 })
  })
  test("a tap on a year picks its row (again lets it go), and a long press, then a drag, adds a run, the page staying put; two or more, the strip averages them; a tap beside the chart lets them go", async ({ page, context }) => {
    await page.goto('/days')
    const { svg, year } = await pickPoints(page)
    const cdp = await context.newCDPSession(page)
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', p?: { x: number, y: number }) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [{ id: 0, ...p }] : [] })
    const tap = async (yr: number) => { await touch('touchStart', year(yr)); await touch('touchEnd'); await page.waitForTimeout(400) }
    const scrollY = await page.evaluate(() => Math.round(scrollY))
    const steps = []
    await tap(2013)
    steps.push(await picked(page))
    await tap(2015)
    steps.push(await picked(page))
    await tap(2013)
    steps.push(await picked(page))
    // Held past a long press on 2010, then dragged down to 2005
    await touch('touchStart', year(2010))
    await page.waitForTimeout(500)
    for (let i = 1; i <= 10; i++) await touch('touchMove', { x: year(2010).x, y: year(2010).y + (year(2005).y - year(2010).y) * i / 10 })
    await touch('touchEnd')
    await page.waitForTimeout(400)
    steps.push({ ...await picked(page), scrolled: await page.evaluate(() => Math.round(scrollY)) - scrollY })
    const box = (await svg.boundingBox())!
    await page.touchscreen.tap(box.x + 3, box.y - 30)
    await page.waitForTimeout(400)
    steps.push(await picked(page))
    expect(steps).toEqual([
      { keys: ['2013'], rows: 1, cols: 0 },
      { keys: ['2013, 2015', 'all years'], rows: 2, cols: 0 },
      { keys: ['2015'], rows: 1, cols: 0 },
      { keys: ['2005–10, 2015', 'all years'], rows: 7, cols: 0, scrolled: 0 },
      { keys: [], rows: 0, cols: 0 },
    ])
  })
})
