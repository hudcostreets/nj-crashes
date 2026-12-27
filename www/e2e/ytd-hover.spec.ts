import { test, expect, type Locator, type Page } from '@playwright/test'

/**
 * YTD Deaths plot (`YtdDeathsPlot`): the view mode lives in `?yv=`, and
 * every mode's tooltip shows the hovered date plus one row per year, all
 * inside the plot. (Plotly's own "x unified" box outgrew the 450px plot at
 * ~25 years, cutting off the date and the first years.) On pltly's SVG renderer.
 */

const MODES = [
  { param: 'year', button: 'Last 12mo' },
  { param: '30d', button: '30-day' },
  { param: 'ytd', button: 'YTD' },
  { param: 'faded', button: 'Faded' },
  { param: 'full', button: 'Full' },
] as const

const ytdPlot = (page: Page): Locator =>
  page.locator('h2#ytd ~ div').locator('svg.pltly-svg').first()

const legendItems = (plot: Locator): Locator => plot.locator('.pltly-legend-item')

const modeButton = (page: Page, label: string): Locator =>
  page.locator('button', { hasText: new RegExp(`^${label}$`) })

/** The hovered date ("Apr 16"): where the spike line, drawn at the hovered point, sits on the x axis
 *  (`data-range`: ms since the epoch, UTC). */
const hoveredDate = (plot: Locator) => plot.evaluate(svg => {
  const attr = (sel: string, name: string) => Number(svg.querySelector(sel)!.getAttribute(name))
  const [lo, hi] = svg.querySelector('g.pltly-xaxis')!.getAttribute('data-range')!.split(',').map(Number)
  const f = (attr('line.pltly-spikeline', 'x1') - attr('rect.pltly-plot-bg', 'x')) / attr('rect.pltly-plot-bg', 'width')
  const DAY = 86_400_000
  return new Date(Math.round((lo + f * (hi - lo)) / DAY) * DAY).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
})

test.describe('YTD plot', () => {
  for (const { param, button } of MODES) {
    test(`?yv=${param}: tooltip shows the date and every year, inside the plot`, async ({ page }) => {
      await page.goto(param === 'year' ? '/?s=ytd' : `/?s=ytd&yv=${param}`)
      const plot = ytdPlot(page)
      await plot.waitFor({ timeout: 20_000 })
      await expect(modeButton(page, button)).toHaveClass(/active/)

      await expect.poll(() => legendItems(plot).count(), { timeout: 20_000 }).toBeGreaterThan(20)
      const tooltip = page.getByTestId('ytd-hover')
      // Where every year has a point: the right edge in the window views (each window ends today; 2001's starts at
      // its Jan 1, which can be anywhere), 30% across in the calendar ones (this year stops at today).
      const frac = param === 'year' || param === '30d' ? 0.97 : 0.3
      // Hover until the hover handlers are live.
      await expect.poll(async () => {
        const box = (await plot.locator('rect.pltly-plot-bg').boundingBox())!
        await page.mouse.move(box.x + box.width * frac - 5, box.y + box.height / 2)
        await page.mouse.move(box.x + box.width * frac, box.y + box.height / 2)
        return tooltip.isVisible()
      }, { timeout: 15_000 }).toBe(true)

      const lines = (await tooltip.innerText()).split('\n')
      const years = await legendItems(plot).allTextContents()
      expect(years.length).toBeGreaterThan(20)
      expect([lines[0], ...lines.slice(1).map(l => l.split(' : ')[0])]).toEqual([await hoveredDate(plot), ...years])

      const svg = (await plot.boundingBox())!
      const tip = (await tooltip.boundingBox())!
      expect(tip.y).toBeGreaterThanOrEqual(svg.y)
      expect(tip.y + tip.height).toBeLessThanOrEqual(svg.y + svg.height)
    })
  }

  test('mode buttons write `?yv=`, leaving out the default', async ({ page }) => {
    await page.goto('/?s=ytd')
    await ytdPlot(page).waitFor({ timeout: 20_000 })
    const yvParam = () => new URL(page.url()).searchParams.get('yv')
    const seen: (string | null)[] = []
    for (const label of ['Full', 'YTD', 'Faded', '30-day', 'Last 12mo']) {
      await modeButton(page, label).click()
      await expect(modeButton(page, label)).toHaveClass(/active/)
      seen.push(yvParam())
    }
    expect(seen).toEqual(['full', 'ytd', 'faded', '30d', null])
  })

  // The rolling window: any number of days, weeks or months (up to a year), in `?yv=`; the mode button returns to it.
  test('rolling window: 2 weeks, then 3 months, kept across modes', async ({ page }) => {
    await page.goto('/?s=ytd&yv=30d')
    await ytdPlot(page).waitFor({ timeout: 20_000 })
    const yvParam = () => new URL(page.url()).searchParams.get('yv')
    const length = page.getByRole('spinbutton', { name: 'Rolling window length' })
    const unit = page.getByRole('combobox', { name: 'Rolling window unit' })
    const state = async () => ({ yv: yvParam(), heading: await page.locator('h2#ytd').textContent() })

    await unit.selectOption('w')
    await length.fill('2')
    await expect.poll(state).toEqual({ yv: '2w', heading: 'Deaths per 2 Weeks' })
    await unit.selectOption('mo')
    await length.fill('3')
    await expect.poll(state).toEqual({ yv: '3mo', heading: 'Deaths per 3 Months' })
    // Past a year: ignored until it's back in range
    await length.fill('13')
    await expect.poll(state).toEqual({ yv: '3mo', heading: 'Deaths per 3 Months' })
    await length.fill('1')
    await expect.poll(state).toEqual({ yv: '1mo', heading: 'Deaths per Month' })

    await modeButton(page, 'YTD').click()
    await expect(length).toHaveCount(0)
    await modeButton(page, '1-month').click()
    await expect.poll(state).toEqual({ yv: '1mo', heading: 'Deaths per Month' })
  })

  // `legend.overflow: 'shrink'`: tighter rows (then a smaller font) fit every year beside the plot, with no scrollbar.
  test('the legend lists every year, within the plot\'s height; the last entry takes the pointer', async ({ page }) => {
    await page.goto('/?s=ytd&yv=ytd')
    const plot = ytdPlot(page)
    await expect.poll(() => legendItems(plot).count(), { timeout: 20_000 }).toBeGreaterThan(20)
    const legend = await plot.evaluate(svg => {
      const items = [...svg.querySelectorAll('.pltly-legend-item')] as SVGGElement[]
      const last = items[items.length - 1].getBoundingClientRect()
      const hit = document.elementFromPoint(last.left + 20, last.top + last.height / 2)
      return {
        labels: items.map(i => i.textContent),
        inPlot: last.bottom <= svg.querySelector('rect.pltly-plot-bg')!.getBoundingClientRect().bottom + 1,
        scrollbar: !!svg.querySelector('.pltly-legend-scrollbar'),
        hitLegend: !!hit?.closest('.pltly-legend-item'),
      }
    })
    expect(legend).toEqual({
      // '01 through the newest year, in order.
      labels: Array.from({ length: Number(legend.labels.at(-1)!.slice(1)) }, (_, i) => `'${String(i + 1).padStart(2, '0')}`),
      inPlot: true,
      scrollbar: false,
      hitLegend: true,
    })
  })
})
