import { test, expect } from '@playwright/test'

/**
 * Car Crash Deaths at 360px: its 26 year totals can't all fit above their bars. With pltly's
 * `stacktotals` (`annotationoverlap: 'hide'`, `priority: 'interest'`), the ones that would overlap drop out, and the
 * interesting ones stay: the current year (projected, "…*"), the max (2006's 763), the min (2013's 542).
 */
test.use({ viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true })

test('Car Crash Deaths on a phone: totals never overlap; the current year, max and min stay', async ({ page }) => {
  await page.goto('/?s=per-year')
  const chart = page.locator('h2[id="per-year"] ~ * svg.pltly-svg').first()
  await expect(chart.locator('g.pltly-marks > g[data-trace]').first()).toBeAttached({ timeout: 20_000 })
  await expect.poll(() => chart.locator('.pltly-stacktotal').count()).toBeGreaterThan(5)
  const totals = await chart.evaluate(svg => {
    const boxes = [...svg.querySelectorAll('.pltly-stacktotal')]
      .map(a => ({ text: a.textContent!.trim(), b: a.getBoundingClientRect() }))
      .filter(({ b }) => b.width > 0)
      .sort((p, q) => p.b.x - q.b.x)
    // The browser's line boxes run ~2px past the font metrics pltly lays out by, so 2px of leading may touch.
    const overlaps: string[] = []
    const SLACK = 2
    boxes.forEach((p, i) => boxes.slice(i + 1).forEach(q => {
      const w = Math.min(p.b.right, q.b.right) - Math.max(p.b.left, q.b.left)
      const h = Math.min(p.b.bottom, q.b.bottom) - Math.max(p.b.top, q.b.top)
      if (w > SLACK && h > SLACK) overlaps.push(`${p.text}/${q.text}`)
    }))
    const texts = boxes.map(({ text }) => text)
    return { overlaps, max: texts.includes('763'), min: texts.includes('542'), lastIsProjected: texts.at(-1)!.endsWith('*'), dropped: texts.length < 26 }
  })
  expect(totals).toEqual({ overlaps: [], max: true, min: true, lastIsProjected: true, dropped: true })
})
