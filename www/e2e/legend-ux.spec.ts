import { test, expect, Page, Locator } from '@playwright/test'

/**
 * Legend-interaction tests. The homepage has three legend implementations:
 *  - Plotly's native SVG legend (`.legend .traces`) — FatalitiesByMonthBarsPlot,
 *    CrashPlot.
 *  - pltly's SVG renderer's legend (`g.pltly-legend-item`, with the trace's index
 *    in `data-trace`) — YtdDeathsPlot.
 *  - `pltly`'s custom HTML legend (`.pltly-legend-item`) — FatalitiesPerYearPlot,
 *    HomicidesComparisonPlot. Pinned item → `font-weight: 600`; non-active
 *    items → `opacity: 0.3` while another is hovered/pinned.
 *
 * Charts are picked by their section's `<h2 id>`, on either renderer, so moving
 * one to SVG doesn't shift the others.
 */

// ─── Helpers ──────────────────────────────────────────────────────────────

/** A chart on either renderer: plotly's graph div, or pltly's `<svg>`. */
const CHARTS = '.js-plotly-plot, svg.pltly-svg'

/** The chart in the section headed `<h2 id={sectionId}>`. */
const chart = (page: Page, sectionId: string): Locator =>
  page.locator(`h2[id="${sectionId}"] ~ *`).locator(CHARTS).first()

/** Wait for all plots to render (no "Loading..." fallbacks remain). */
async function waitForPlots(page: Page, { count, timeout = 15_000 }: { count?: number, timeout?: number } = {}) {
  await page.locator(CHARTS).first().waitFor({ timeout })
  if (count !== undefined) {
    await expect(page.locator(CHARTS)).toHaveCount(count, { timeout })
  }
}

/** A trace's drawn line width on pltly's SVG renderer, by trace index. */
const svgLineWidth = (plot: Locator, trace: string) =>
  plot.locator(`g.pltly-scatter[data-trace="${trace}"] polyline`).first().getAttribute('stroke-width').then(Number)

/** Plotly native-SVG-legend items for a given plot. */
const legendItems = (plot: Locator): Locator => plot.locator('.legend .traces')

/** `pltly` custom-HTML-legend items, scoped to a plot section by its `<h2 id>`. */
const customLegendItems = (page: Page, sectionId: string): Locator =>
  page.locator(`div:has(> h2[id="${sectionId}"]) .pltly-legend-item`)

/** Numeric font-weight of an element (`normal` → 400). */
async function fontWeight(el: Locator): Promise<number> {
  const raw = await el.evaluate(e => (e as HTMLElement).style.fontWeight || getComputedStyle(e).fontWeight)
  return raw === 'normal' ? 400 : raw === 'bold' ? 700 : parseInt(raw) || 400
}

/** Numeric opacity of an element. */
async function opacity(el: Locator): Promise<number> {
  return el.evaluate(e => parseFloat(getComputedStyle(e).opacity))
}

function isBold(weight: number): boolean {
  return weight >= 600
}

/** Count visible (not legendonly) traces in a plot. */
async function visibleTraceCount(plot: Locator): Promise<number> {
  return plot.evaluate(el => {
    const gd = el as any
    if (!gd.data) return 0
    return gd.data.filter((t: any) => t.visible !== 'legendonly' && t.visible !== false).length
  })
}

// ─── Tests ────────────────────────────────────────────────────────────────

test.describe('Plot rendering', () => {
  test('all plots render without stuck Loading state', async ({ page }) => {
    await page.goto('/')
    await waitForPlots(page, { count: 5 })
    await expect(page.locator('.js-plotly-plot >> text=Loading...')).toHaveCount(0)
  })
})

test.describe('Custom legend (Homicides)', () => {
  test('hovering an item fades the others, unhover restores', async ({ page }) => {
    await page.goto('/#vs-homicides')
    await waitForPlots(page)
    const items = customLegendItems(page, 'vs-homicides')
    await expect(items).toHaveCount(3)

    await items.first().hover()
    await expect(async () => {
      expect(await opacity(items.nth(1))).toBe(0.3)
      expect(await opacity(items.nth(2))).toBe(0.3)
    }).toPass({ timeout: 5000 })

    await page.mouse.move(0, 0)
    await expect(async () => {
      expect(await opacity(items.nth(1))).toBe(1)
      expect(await opacity(items.nth(2))).toBe(1)
    }).toPass({ timeout: 5000 })
  })

  test('clicking an item pins it (bold), persists after unhover', async ({ page }) => {
    await page.goto('/#vs-homicides')
    await waitForPlots(page)
    const items = customLegendItems(page, 'vs-homicides')

    await items.nth(1).click()
    await expect(async () => {
      expect(isBold(await fontWeight(items.nth(1)))).toBe(true)
    }).toPass({ timeout: 5000 })

    // Move away — pinned bold persists (it's a pin, not a hover).
    await page.mouse.move(0, 0)
    await page.waitForTimeout(300)
    expect(isBold(await fontWeight(items.nth(1)))).toBe(true)
  })

  test('re-clicking the pinned item unpins it', async ({ page }) => {
    await page.goto('/#vs-homicides')
    await waitForPlots(page)
    const items = customLegendItems(page, 'vs-homicides')
    const homicides = items.nth(1)
    // Fire the click via the DOM directly: a real Playwright `.click()` after a
    // prior pin intermittently fails to register the toggle (the pointer never
    // leaves the item between clicks). `el.click()` exercises the same React
    // `onClick` → `useLegendPin` toggle deterministically.
    const click = () => homicides.evaluate(el => (el as HTMLElement).click())

    await click()  // pin
    await expect(async () => {
      expect(isBold(await fontWeight(homicides))).toBe(true)
    }).toPass({ timeout: 5000 })

    await click()  // re-click → unpin
    await expect(async () => {
      expect(isBold(await fontWeight(homicides))).toBe(false)
    }).toPass({ timeout: 5000 })
  })

  test('clicking the plot background unpins', async ({ page }) => {
    await page.goto('/#vs-homicides')
    await waitForPlots(page)
    const items = customLegendItems(page, 'vs-homicides')
    const plot = chart(page, 'vs-homicides')

    await items.nth(1).click()
    await expect(async () => {
      expect(isBold(await fontWeight(items.nth(1)))).toBe(true)
    }).toPass({ timeout: 5000 })

    const box = await plot.boundingBox()
    await page.mouse.click(box!.x + box!.width - 20, box!.y + 20)  // empty corner
    await page.mouse.move(0, 0)
    await expect(async () => {
      expect(isBold(await fontWeight(items.nth(1)))).toBe(false)
    }).toPass({ timeout: 5000 })
  })

  test('pinning an item does not hide any plot traces', async ({ page }) => {
    await page.goto('/#vs-homicides')
    await waitForPlots(page)
    const items = customLegendItems(page, 'vs-homicides')
    const plot = chart(page, 'vs-homicides')

    const visBefore = await plot.evaluate(el => (el as any).data.map((t: any) => t.visible ?? true))
    await items.nth(1).click()
    await page.waitForTimeout(300)
    const visAfter = await plot.evaluate(el => (el as any).data.map((t: any) => t.visible ?? true))
    expect(visAfter).toEqual(visBefore)
  })
})

test.describe('CrashPlot solo mode', () => {
  test('hover LI solos trace (hides others)', async ({ page }) => {
    await page.goto('/#njdot')
    await waitForPlots(page)
    const plot = chart(page, 'njdot')
    const items = legendItems(plot)
    await expect.poll(() => items.count(), { timeout: 15_000 }).toBeGreaterThan(1)

    const allVisible = await visibleTraceCount(plot)
    expect(allVisible).toBeGreaterThan(1)

    await items.first().hover()
    await page.waitForTimeout(500)
    expect(await visibleTraceCount(plot)).toBeLessThan(allVisible)

    await page.mouse.move(0, 0)
    await page.waitForTimeout(500)
    expect(await visibleTraceCount(plot)).toBe(allVisible)
  })
})

test.describe('YTD legend', () => {
  /** The second-to-last legend item (not the current year), its trace's index, and a reader of that trace's line
   *  width. YtdDeathsPlot highlights via a thicker line (`activeStyle` → `line.width` 5), not bold legend text. */
  async function secondToLast(page: Page) {
    await page.goto('/#ytd')
    await waitForPlots(page)
    const plot = chart(page, 'ytd')
    const items = plot.locator('.pltly-legend-item')
    await expect.poll(() => items.count(), { timeout: 15_000 }).toBeGreaterThan(20)
    const item = items.nth(await items.count() - 2)
    const trace = (await item.getAttribute('data-trace'))!
    await item.evaluate(el => el.scrollIntoView({ block: 'center' }))
    // `force`: the sticky `GeoNavBar` / NjspSection `controlsWrapper` can sit over the item (a slow-CI flake).
    const hit = item.locator('.pltly-legend-hit')
    return { plot, hit, lineWidth: () => svgLineWidth(plot, trace) }
  }

  test('hovering a legend item thickens its trace line', async ({ page }) => {
    const { hit, lineWidth } = await secondToLast(page)
    expect(await lineWidth()).toBe(2)
    await hit.hover({ force: true })
    await expect.poll(lineWidth).toBe(5)
    await page.mouse.move(0, 0)
    await expect.poll(lineWidth).toBe(2)
  })

  test('clicking a legend item pins it (stays thickened after unhover)', async ({ page }) => {
    const { hit, lineWidth } = await secondToLast(page)
    expect(await lineWidth()).toBe(2)
    await hit.click({ force: true })
    await expect.poll(lineWidth).toBe(5)

    // Pinned — move away; should STAY at width 5 (vs hover test which reverts to 2).
    await page.mouse.move(0, 0)
    await page.waitForTimeout(400)
    expect(await lineWidth()).toBe(5)

    // Click again to unpin.
    await hit.click({ force: true })
    await page.mouse.move(0, 0)
    await expect.poll(lineWidth).toBe(2)
  })
})

test.describe('FBM pin', () => {
  test('click LI pins year trace', async ({ page }) => {
    await page.goto('/#by-month-bars')
    await waitForPlots(page)
    const plot = chart(page, 'by-month-bars')
    const items = plot.locator('.pltly-legend-item')
    await expect.poll(() => items.count(), { timeout: 15_000 }).toBeGreaterThan(1)
    const hit = items.first().locator('.pltly-legend-hit')
    const text = items.first().locator('text')
    await items.first().evaluate(el => el.scrollIntoView({ block: 'center' }))

    // `force`: the sticky `GeoNavBar` / NjspSection `controlsWrapper` can sit over the item (a slow-CI flake).
    await hit.click({ force: true })
    await expect.poll(async () => isBold(await fontWeight(text))).toBe(true)

    await page.mouse.move(0, 0)
    await page.waitForTimeout(200)
    expect(isBold(await fontWeight(text))).toBe(true)

    await hit.click({ force: true })  // unpin
    await page.mouse.move(0, 0)
    await expect.poll(async () => isBold(await fontWeight(text))).toBe(false)
  })
})

test.describe('FatalitiesPerYearPlot hover', () => {
  // Plot index 0 is `FatalitiesPerYearPlot`; its legend is a `pltly` custom
  // HTML legend with one item per victim type + a special `* Projected`
  // hover-only item that fades non-current-year bars when hovered.
  test('hovering a victim-type fades the others', async ({ page }) => {
    await page.goto('/#per-year')
    await waitForPlots(page)
    const items = customLegendItems(page, 'per-year')
    await expect.poll(() => items.count(), { timeout: 15_000 }).toBeGreaterThan(1)

    await items.first().hover()
    await expect.poll(() => opacity(items.nth(1))).toBe(0.3)
    await page.mouse.move(0, 0)
    await expect.poll(() => opacity(items.nth(1))).toBe(1)
  })
})

test.describe('CrashPlot pin', () => {
  test('clicking a stack-segment legend item pins it solo; clicking again restores', async ({ page }) => {
    await page.goto('/#njdot')
    await waitForPlots(page)
    const plot = chart(page, 'njdot')
    const items = legendItems(plot)
    await expect.poll(() => items.count(), { timeout: 15_000 }).toBeGreaterThan(1)
    const visBefore = await visibleTraceCount(plot)

    expect(visBefore).toBeGreaterThan(1)

    await items.first().evaluate(el => el.scrollIntoView({ block: 'center' }))
    // pltly: a click pins the item, hiding the other traces (`visible: 'legendonly'`) after the pointer leaves too.
    await items.first().click()
    await page.mouse.move(0, 0)
    await expect.poll(() => visibleTraceCount(plot)).toBe(1)

    await items.first().click()  // unpin
    await page.mouse.move(0, 0)
    await expect.poll(() => visibleTraceCount(plot)).toBe(visBefore)
  })
})

test.describe('Homicides y-range', () => {
  test('y-axis range stays positive and bounded when pinning a trace', async ({ page }) => {
    await page.goto('/#vs-homicides')
    await waitForPlots(page)
    const items = customLegendItems(page, 'vs-homicides')
    const plot = chart(page, 'vs-homicides')

    const yRange = () => plot.evaluate(el => {
      const r = (el as any)._fullLayout?.yaxis?.range
      return r ? [r[0], r[1]] : null
    })

    const before = await yRange()
    expect(before).not.toBeNull()
    expect(before![0]).toBe(0)
    expect(before![1]).toBeGreaterThan(0)

    await items.nth(1).click()  // pin "Homicides"
    await page.waitForTimeout(300)

    const after = await yRange()
    expect(after).not.toBeNull()
    expect(after![0]).toBe(0)
    expect(after![1]).toBeGreaterThan(0)
    // y-range shouldn't collapse to NaN or invert on pin.
    expect(Number.isFinite(after![1])).toBe(true)
  })
})

test.describe('Tooltip order', () => {
  test('Car Crash Deaths unified hover shows the total, then top-of-stack first', async ({ page }) => {
    await page.goto('/#per-year')
    await waitForPlots(page, { count: 5 })
    const plot = chart(page, 'per-year')
    await plot.scrollIntoViewIfNeeded()
    const bg = (await plot.locator('rect.pltly-plot-bg').boundingBox())!
    await page.mouse.move(bg.x + bg.width * 0.55, bg.y + bg.height * 0.8)
    const rows = plot.locator('.pltly-hover-unified .pltly-hover-item text')
    await expect(rows.first()).toBeVisible()
    // Stacked bottom to top: Cyclists, Drivers, Pedestrians, Passengers.
    expect((await rows.allTextContents()).map(r => r.split(' : ')[0])).toEqual(['Total', 'Passengers', 'Pedestrians', 'Drivers', 'Cyclists'])
  })

  test('CrashPlot tooltip order matches stack', async ({ page }) => {
    await page.goto('/#njdot')
    const plot = chart(page, 'njdot')
    await plot.waitFor({ timeout: 15000 })
    await page.waitForTimeout(2000)
    await plot.scrollIntoViewIfNeeded()
    const box = await plot.boundingBox()

    // Plotly's x-unified tooltip lists traces in `gd.data` order (matches
    // `layout.legend.traceorder: 'normal'` set on CrashPlot). For our stacked
    // bars that's bottom-of-stack first. Top-first would arguably be better
    // UX (eye reads top-to-bottom), but plotly couples tooltip order to
    // `legend.traceorder` — switching one swaps the other. Asserting against
    // the live `data.order` keeps this robust to severity-label changes;
    // `toPass` retries the hover in case the first sweep lands between bars.
    await expect(async () => {
      await page.mouse.move(box!.x + 50, box!.y + box!.height / 2, { steps: 3 })
      await page.waitForTimeout(200)
      await page.mouse.move(box!.x + box!.width * 0.4, box!.y + box!.height / 2, { steps: 10 })
      await page.waitForTimeout(600)
      const stackOrder = await plot.evaluate(el => (el as any).data.map((t: any) => t.name))
      const tip = await plot.locator('.hoverlayer .legend .traces .legendtext').allTextContents()
      const tipTypes = tip.map(n => n.split(':')[0].trim())
      expect(tipTypes).toEqual(stackOrder)
    }).toPass({ timeout: 15000 })
  })
})
