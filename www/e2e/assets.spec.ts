import { test, expect, type APIRequestContext } from '@playwright/test'

/**
 * Hashed build files under `/assets/`. `_headers` marks every `/assets/*` response `immutable` for a year, and the
 * asset server answers a missing file with `index.html` (the SPA fallback). A browser asking for a new chunk before a
 * deploy reached its edge would then keep HTML as that chunk for a year, so the Worker answers misses with a 404 nothing
 * caches (`serveAsset` in `worker/index.ts`), and the app reloads when a lazy chunk fails (`src/main.tsx`).
 *
 * Both need a build behind the Worker (`./deploy-worker.sh dev`, or `wrangler dev` on a built `dist/`); against the Vite
 * dev server (`/src/main.tsx`, no hashed files, no Worker) they skip.
 */

/** The page's entry script, if `/` is a build. */
async function entryScript(request: APIRequestContext): Promise<string | undefined> {
  const html = await (await request.get('/')).text()
  return html.match(/<script type="module" crossorigin src="(\/assets\/index-[^"]+\.js)"/)?.[1]
}

/** Status, content type (no parameters) and cache policy of a response. */
type Served = { status: number, type: string | undefined, cache: string | undefined }

test('the entry script is served as immutable JavaScript; a missing file under /assets/ is a 404 nothing caches', async ({ request }) => {
  const entry = await entryScript(request)
  test.skip(!entry, 'not a build (Vite dev server)')
  const served = async (path: string): Promise<Served> => {
    const r = await request.get(path)
    return { status: r.status(), type: r.headers()['content-type']?.split(';')[0], cache: r.headers()['cache-control'] }
  }
  expect({
    entry: await served(entry!),
    missing: await served('/assets/HarmonizationPage-0000missing.js'),
  }).toEqual({
    entry: { status: 200, type: 'text/javascript', cache: 'public, max-age=31536000, immutable' },
    missing: { status: 404, type: 'text/plain', cache: 'no-store' },
  })
})

test('a lazy chunk that fails to load (a deploy replaced it) reloads the page into the new build', async ({ page, request }) => {
  test.skip(!(await entryScript(request)), 'not a build (Vite dev server)')
  // The first request for the route's chunk 404s, as one replaced by a deploy would.
  let failed: string | undefined
  await page.route(/\/assets\/HarmonizationPage-[^/]+\.js$/, route => {
    if (failed) return route.continue()
    failed = new URL(route.request().url()).pathname.replace(/-[\w-]+\.js$/, '-<hash>.js')
    return route.fulfill({ status: 404, body: 'not found' })
  })
  const loads: string[] = []
  page.on('load', () => loads.push(new URL(page.url()).pathname))
  await page.goto('/harmonization')
  await expect(page.locator('table tbody tr')).toHaveCount(25, { timeout: 30_000 })
  expect({ failed, loads }).toEqual({ failed: '/assets/HarmonizationPage-<hash>.js', loads: ['/harmonization', '/harmonization'] })
})
