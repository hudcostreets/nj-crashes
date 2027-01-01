import { test, expect, Page, Locator } from '@playwright/test'

/**
 * Plot notes (`public/annotations.json`, drawn with pltly's notes API, `src/annotations/notes.tsx`): a band over the
 * note's years with its glyph at the top, and its text below the plot while it's open. Hovering the glyph, or a point
 * in the band, opens it until the pointer leaves; clicking the glyph pins it. Alpine's NJ DOT note covers 2013–2018;
 * Monmouth's homicide note covers 2020 alone.
 */

const chart = (page: Page, sectionId: string): Locator =>
  page.locator(`h2[id="${sectionId}"] ~ *`).locator('svg.pltly-svg').first()

type Box = { x: number, y: number, width: number, height: number }
const center = (b: Box) => [b.x + b.width / 2, b.y + b.height / 2] as const

/** The open notes' titles (with their dates), and how many are pinned. */
async function openNotes(page: Page) {
  return {
    titles: await page.locator('.pltly-note-title').allTextContents(),
    pinned: await page.locator('.pltly-note-pinned').count(),
  }
}

async function setup(page: Page, path: string, sectionId: string) {
  await page.goto(`${path}#${sectionId}`)
  const plot = chart(page, sectionId)
  await plot.waitFor({ timeout: 20_000 })
  await plot.scrollIntoViewIfNeeded()
  const glyph = plot.locator('.pltly-annotation').filter({ hasText: '⚠' })
  await expect(glyph).toHaveCount(1, { timeout: 15_000 })
  const band = plot.locator('g.pltly-shapes-below rect, g.pltly-shapes-below path')
  await expect(band).toHaveCount(1)
  return { glyph: (await glyph.boundingBox())!, band: (await band.boundingBox())! }
}

const CLOSED = { titles: [], pinned: 0 }

test.describe('Plot notes', () => {
  test.use({ viewport: { width: 1280, height: 900 } })

  test('CrashPlot: the glyph or a bar in the band opens the note while hovered; a click on the glyph pins it', async ({ page }) => {
    const { glyph, band } = await setup(page, '/c/bergen/alpine', 'njdot')
    const OPEN = { titles: ['NJDOT crashes under-reported (2013–2018)'], pinned: 0 }
    // The glyph in the band's top right corner
    expect(glyph.x + glyph.width).toBeLessThanOrEqual(band.x + band.width + 1)
    expect(glyph.x).toBeGreaterThan(band.x + band.width - 30)

    expect(await openNotes(page)).toEqual(CLOSED)
    await page.mouse.move(...center(glyph))
    await expect.poll(() => openNotes(page)).toEqual(OPEN)
    await page.mouse.move(5, 5)
    await expect.poll(() => openNotes(page)).toEqual(CLOSED)

    await page.mouse.move(band.x + band.width / 2, band.y + band.height * 0.9)
    await expect.poll(() => openNotes(page)).toEqual(OPEN)
    await page.mouse.move(5, 5)
    await expect.poll(() => openNotes(page)).toEqual(CLOSED)

    await page.mouse.click(...center(glyph))
    await page.mouse.move(5, 5)
    await expect.poll(() => openNotes(page)).toEqual({ ...OPEN, pinned: 1 })
  })

  test("Homicides: a one-year band holds its glyph; the trigger beside the legend pins the note", async ({ page }) => {
    const { glyph, band } = await setup(page, '/c/monmouth', 'vs-homicides')
    expect(glyph.x).toBeGreaterThanOrEqual(band.x - 1)
    expect(glyph.x + glyph.width).toBeLessThanOrEqual(band.x + band.width + 1)

    const trigger = page.locator('h2[id="vs-homicides"] ~ *').locator('button[aria-expanded]').filter({ hasText: '⚠' }).first()
    await trigger.click()
    await page.mouse.move(5, 5)
    await expect.poll(() => openNotes(page)).toEqual({ titles: ['Monmouth County homicides likely under-reported (2020)'], pinned: 1 })
    await trigger.click()
    await page.mouse.move(5, 5)
    await expect.poll(() => openNotes(page)).toEqual(CLOSED)
  })
})
