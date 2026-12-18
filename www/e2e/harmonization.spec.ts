import { test, expect } from '@playwright/test'

/**
 * `/harmonization` renders its disagreement table, newest first. Its int64
 * parquet columns arrive from hyparquet as BigInt; a BigInt sort comparator
 * once threw and blanked the whole page.
 */
test('harmonization page lists disagreements, newest year first', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', e => errors.push(e.message))
  await page.goto('/harmonization')
  const rows = page.locator('table tbody tr')
  await expect(rows).toHaveCount(25, { timeout: 20_000 })
  const firstYear = await rows.first().locator('td').nth(1).innerText()
  expect({ errors, firstYear }).toEqual({ errors: [], firstYear: '2025' })
})
