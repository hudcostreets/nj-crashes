import { test, expect, devices, type CDPSession, type Page } from '@playwright/test'

/**
 * The map on a phone: a one-finger drag scrolls the page past it, and says to use two fingers. deck.gl needs WebGL,
 * hence SwiftShader. (Two fingers still zoom it, as before: CDP's `Input.dispatchTouchEvent` with two touch points
 * hangs under the test runner, though not from a plain script.)
 */
test.use({ ...devices['Pixel 7'], launchOptions: { args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'] } })
test.setTimeout(90_000)

const llz = (page: Page) => new URL(page.url()).searchParams.get('llz')

/** The home page, scrolled to the top, and a point on its map. */
async function mapPoint(page: Page): Promise<{ cdp: CDPSession, x: number, y: number }> {
  const cdp = await page.context().newCDPSession(page)
  // Sections above the map load and push it down; measure it once they have
  await page.goto('/', { waitUntil: 'networkidle' })
  const canvas = page.locator('canvas').first()
  await canvas.waitFor({ timeout: 30_000 })
  await page.evaluate(() => scrollTo(0, 0))
  // Until the map stops moving (sections above it can still be growing). Software WebGL can hold the page for seconds
  // while the map draws, hence the timeout.
  let top = NaN
  await expect.poll(async () => {
    const prev = top
    top = (await canvas.boundingBox())!.y
    return top === prev
  }, { intervals: [300], timeout: 30_000 }).toBe(true)
  const b = (await canvas.boundingBox())!
  const [x, y] = [Math.round(b.x + b.width / 2), Math.round(b.y + 250)]
  // On the map (deck's view div, over its canvas)
  expect(await page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest(':has(> [data-testid="map-gesture-hint"])'), [x, y])).toBe(true)
  return { cdp, x, y }
}

test('map on a phone: a one-finger drag scrolls the page, and says to use two', async ({ page }) => {
  const { cdp, x, y } = await mapPoint(page)
  // The hint shows from the first move until 1.5s after the finger lifts, which Chrome's synthetic swipe does early on,
  // before the call returns. So the page records it: polling can miss it under load. (Its set opacity: the fade's
  // timing varies under SwiftShader.)
  await page.getByTestId('map-gesture-hint').evaluate(hint => {
    (window as any).__hintShown = false
    new MutationObserver(() => {
      if ((hint as HTMLElement).style.opacity === '1') (window as any).__hintShown = true
    }).observe(hint, { attributes: true })
  })
  await cdp.send('Input.synthesizeScrollGesture', { x, y, yDistance: -150, gestureSourceType: 'touch', speed: 600 })
  expect({
    scrolled: await page.evaluate(() => scrollY) > 100,
    mapMoved: llz(page) !== null,
    hintShown: await page.evaluate(() => (window as any).__hintShown),
  }).toEqual({ scrolled: true, mapMoved: false, hintShown: true })
})
