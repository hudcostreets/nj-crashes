import { test, expect, type Page } from '@playwright/test'

/**
 * `/harmonization`'s disagreement table: fatals missing from a source that
 * covers their year (DOTr through 2023, DOTa from 2023), newest first. Its int64
 * parquet columns arrive from hyparquet as BigInt; a BigInt sort comparator once
 * threw and blanked the whole page.
 */

const cells = (page: Page, sel: string) =>
  page.locator(sel).evaluateAll(trs => trs.map(tr => [...tr.children].map(c => (c as HTMLElement).innerText.trim())))

test('harmonization table lists disagreements, newest first', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', e => errors.push(e.message))
  await page.goto('/harmonization')
  await expect(page.locator('table tbody tr')).toHaveCount(25, { timeout: 20_000 })
  expect({
    errors,
    count: await page.getByText(/rows across all years/).locator('strong').innerText(),
    header: await cells(page, 'table thead tr'),
    first: (await cells(page, 'table tbody tr')).slice(0, 3),
  }).toEqual({
    errors: [],
    count: '1,562',
    header: [['src', 'dt', 'cc·mc', 'tk', 'road / route'], ['SP', 'R', 'A']],
    first: [
      ['S', '2025-12-29 22:26', '12·23', '1', '–', '–', 'County 677'],
      ['S', '2025-12-22 22:44', '13·5', '1', '–', '–', 'State Highway 36'],
      ['S', '2025-12-21 19:01', '7·14', '1', '–', '–', 'State Highway 1'],
    ],
  })
})

test('`?q=` searches county, date and road; every term must match', async ({ page }) => {
  await page.goto('/harmonization?q=warren+i-80')
  await expect(page.locator('table tbody tr')).toHaveCount(2, { timeout: 20_000 })
  expect(await cells(page, 'table tbody tr')).toEqual([
    ['R', '2023-06-12 21:37', '21·1', '–', '0', '–', 'I-80'],
    ['R', '2012-05-28 16:02', '21·1', '–', '1', '–', 'I-80'],
  ])
  await expect(page.getByRole('searchbox', { name: 'Search the table' })).toHaveValue('warren i-80')
})
