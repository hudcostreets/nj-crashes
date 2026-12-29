import { test, expect } from '@playwright/test'

/**
 * crash-detail-pages spec, step 5: NJDOT crash-table rows open the per-crash detail page
 * (`/crash/:year/:cc/:mc/:case`). Before this, the detail route existed but was unreachable from the UI.
 */
test.describe('Crash detail navigation', () => {
  test('clicking an NJDOT crash-table row opens the crash detail page', async ({ page }) => {
    await page.goto('/c/hudson/jersey-city')

    // NJDOT rows (the table with an MP column) open their crash on click; click the Time cell, which holds no link
    const timeCell = page.locator('table tbody tr td[data-col="Time"]')
      .filter({ has: page.locator('xpath=..//td[@data-col="MP"]') })
      .first()
    await timeCell.waitFor({ timeout: 20_000 })
    await timeCell.click()
    await page.waitForURL('**/crash/**')
    expect(new URL(page.url()).pathname).toMatch(/^\/crash\/\d{4}\/\d+\/\d+\/.+$/)

    // Detail page heading: "<Severity> crash · <Mon D, YYYY>".
    await expect(page.locator('h1')).toHaveText(
      /^(Fatal|Injury|Property Damage Only) crash · \w+ \d+, \d{4}$/,
      { timeout: 15_000 },
    )

    // The section headings, in order (counts stripped); "Represented by" where the crash has coordinates.
    const hasCoords = await page.locator('main li', { hasText: 'Coordinates:' }).count() > 0
    const sections = await page.locator('main h2').allTextContents()
    const expected = ['Location', ...hasCoords ? ['Represented by'] : [], 'Conditions', 'Casualties', 'Vehicles']
    expect(sections.slice(0, expected.length).map(s => s.replace(/\s*\(\d+\)\s*$/, ''))).toEqual(expected)

    // Its legislative district, from electeds' `/point`: one line, with a senator and Assembly members.
    if (hasCoords) {
      await expect(page.locator('#represented + ul > li').filter({ hasText: /^Legislative District \d+: State Senate .+ · Assembly .+, .+$/ }))
        .toHaveCount(1, { timeout: 15_000 })
    }
  })
})
