import { expect, test, type Page } from '@playwright/test'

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

test('holiday legend: swatches mark, labels line rows up, "Hide all" / "Show all"', async ({ page }) => {
  await page.goto('/days')
  await expect(legend(page)).toBeAttached({ timeout: 30_000 })
  const days = (off: string[], aligned?: string) =>
    ['DST ends', 'DST begins', 'Halloween', 'Thanksgiving', 'Memorial Day', 'Labor Day']
      .map(d => `${d}${d === aligned ? ' ⇤⇥' : ''}${off.includes(d) ? ' (off)' : ''}`)

  await expect.poll(() => state(page)).toEqual({ items: [...days(['Memorial Day', 'Labor Day']), 'Hide all'], query: '' })

  await click(page, 'Memorial Day', 'swatch')
  await expect.poll(() => state(page)).toEqual({
    items: [...days(['Labor Day']), 'Hide all'],
    query: '?mk=dst-end,dst-start,halloween,thanksgiving,memorial',
  })

  await click(page, 'DST ends', 'swatch')
  await expect.poll(() => state(page)).toEqual({
    items: [...days(['DST ends', 'Labor Day']), 'Hide all'],
    query: '?mk=dst-start,halloween,thanksgiving,memorial',
  })

  await click(page, 'Thanksgiving', 'label')
  await expect.poll(() => state(page)).toEqual({
    items: [...days(['DST ends', 'Labor Day'], 'Thanksgiving'), 'Hide all'],
    query: '?mk=dst-start,halloween,thanksgiving,memorial&a=thanksgiving',
  })

  await click(page, 'Thanksgiving ⇤⇥', 'label')
  await expect.poll(() => state(page)).toEqual({
    items: [...days(['DST ends', 'Labor Day']), 'Hide all'],
    query: '?mk=dst-start,halloween,thanksgiving,memorial',
  })

  await clickAll(page)
  await expect.poll(() => state(page)).toEqual({
    items: [...days(['DST ends', 'DST begins', 'Halloween', 'Thanksgiving', 'Memorial Day', 'Labor Day']), 'Show all'],
    query: '?mk',
  })

  await clickAll(page)
  await expect.poll(() => state(page)).toEqual({
    items: [...days([]), 'Hide all'],
    query: '?mk=dst-end,dst-start,halloween,thanksgiving,memorial,labor',
  })
})
