import { test, expect } from '@playwright/test'

/** Hovering a crash's milepost in the NJ DOT crash table shows a map of the spot (`MapInset`): the crash's pin, the
 *  crashes around it as faded dots (from the cells API), and links to the crash map: centered there, and of the crash's
 *  town and county. */
test.describe('Milepost map inset', () => {
  test('shows nearby crashes and links to the crash map', async ({ page }) => {
    const cellsStatuses: number[] = []
    page.on('response', r => { if (/\/v1\/cells\?/.test(r.url()) && /res=20\b/.test(r.url())) cellsStatuses.push(r.status()) })
    await page.goto('/c/passaic/wanaque?s=njdot-crashes')

    const mp = page.locator('h2#njdot-crashes').locator('xpath=..').locator('td a[href*="google.com/maps"]').first()
    await mp.waitFor({ timeout: 20_000 })
    await mp.scrollIntoViewIfNeeded()
    const box = (await mp.boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)

    const inset = page.locator('[data-testid=map-inset]')
    await expect(inset).toBeVisible({ timeout: 10_000 })
    const links = await inset.locator('a').evaluateAll(as => as.map(a => [a.textContent, a.getAttribute('href')]))
    // The centered link's position varies with the crash; check its shape
    const normalized = links.map(([text, href]) => [text, href?.replace(/llz=[-+.\d]+$/, 'llz=<lat-lon+zoom+pitch+bearing>')])
    expect(normalized).toEqual([
      ['Open in crash map ↗', '/map/passaic/wanaque?llz=<lat-lon+zoom+pitch+bearing>'],
      ['Wanaque', '/map/passaic/wanaque'],
      ['Passaic County', '/map/passaic'],
    ])
    expect(links[0][1]).toMatch(/llz=\d+\.\d{4}-\d+\.\d{4}\+16\.00\+0\+0$/)
    await expect.poll(() => cellsStatuses).toEqual([200])
  })
})
