import { test, expect, type Locator, type Page } from '@playwright/test'

/**
 * YTD Deaths plot (`YtdDeathsPlot`): the view mode lives in `?yv=`, and
 * every mode's tooltip shows the hovered date plus one row per year, all
 * inside the plot. (Plotly's own "x unified" box outgrew the 450px plot at
 * ~25 years, cutting off the date and the first years.)
 */

const MODES = [
  { param: '12mo', button: 'Last 12 mo' },
  { param: 'ytd', button: 'YTD' },
  { param: 'faded', button: 'Faded' },
  { param: 'full', button: 'Full' },
] as const

const ytdPlot = (page: Page): Locator =>
  page.locator('h2#ytd ~ div').locator('.js-plotly-plot').first()

const modeButton = (page: Page, label: string): Locator =>
  page.locator('button', { hasText: new RegExp(`^${label}$`) })

/** What the tooltip should say for the hovered x: the date, then each year with a point there, in legend order. */
const expectedTooltip = (plot: Locator) => plot.evaluate(el => {
  const gd = el as any
  const x: string = gd._hoverdata[0].x
  const d = new Date(x + 'T00:00:00')
  const date = `${d.toLocaleDateString('en-US', { month: 'short' })} ${d.getDate()}`
  const years: string[] = []
  for (const t of gd.data) {
    const key = t.legendgroup ?? t.name
    if (!years.includes(key) && (t.x as string[]).includes(x)) years.push(key)
  }
  return { date, years }
})

test.describe('YTD plot', () => {
  for (const { param, button } of MODES) {
    test(`?yv=${param}: tooltip shows the date and every year, inside the plot`, async ({ page }) => {
      await page.goto(param === '12mo' ? '/?s=ytd' : `/?s=ytd&yv=${param}`)
      const plot = ytdPlot(page)
      await plot.waitFor({ timeout: 20_000 })
      await expect(modeButton(page, button)).toHaveClass(/active/)

      await expect.poll(() => plot.evaluate(el => (el as any).data?.length ?? 0), { timeout: 20_000 }).toBeGreaterThan(20)
      const tooltip = page.getByTestId('ytd-hover')
      // Hover until plotly's hover handlers are live (they bind after the first paint).
      await expect.poll(async () => {
        const box = (await plot.locator('.nsewdrag').first().boundingBox())!
        await page.mouse.move(box.x + box.width * 0.3 - 5, box.y + box.height / 2)
        await page.mouse.move(box.x + box.width * 0.3, box.y + box.height / 2)
        return tooltip.isVisible()
      }, { timeout: 15_000 }).toBe(true)

      const lines = (await tooltip.innerText()).split('\n')
      const { date, years } = await expectedTooltip(plot)
      expect(years.length).toBeGreaterThan(20)
      expect([lines[0], ...lines.slice(1).map(l => l.split(' : ')[0])]).toEqual([date, ...years])

      const svg = (await plot.locator('svg.main-svg').first().boundingBox())!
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
    for (const label of ['Full', 'YTD', 'Faded', 'Last 12 mo']) {
      await modeButton(page, label).click()
      await expect(modeButton(page, label)).toHaveClass(/active/)
      seen.push(yvParam())
    }
    expect(seen).toEqual(['full', 'ytd', 'faded', null])
  })
})
