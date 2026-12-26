# A missing `/assets/*` file is a 404, and a chunk that fails to load reloads the page

From the tk session (`~/c/hccs/tk`), 2026-12-22. hbt found and fixed this in [`b443186`][hbt fix], and crashes is set up the same way.

**Status:** done. Implemented 2026-12-25; checked on production 2026-12-26 after the daily's deploy (`cf5b8bb86a`): a missing file under `/assets/` is a 404 `text/plain` `no-store`, the entry script keeps its year-long `immutable` header, OG meta is unchanged, and both `e2e/assets.spec.ts` tests pass against `https://crashes.hccs.dev`.
- `www/wrangler.toml` runs the Worker first for `/assets/*`. `serveAsset` in `www/worker/index.ts` answers a missing file with a 404 (`text/plain`, `no-store`). The `vite:preloadError` reload is in `www/src/main.tsx`.
- `www/e2e/assets.spec.ts`: the two acceptance tests, using `/harmonization`'s lazy chunk. They skip against the Vite dev server (no Worker, no hashed files), so CI's `legend-ux` run doesn't run them. Run them against a build with `PLAYWRIGHT_BASE_URL=<url> npx playwright test e2e/assets.spec.ts`.
- Verified on the dev tier (`./deploy-worker.sh dev`): both tests pass; the entry script is still `text/javascript` with the year-long `immutable` header; OG meta, including the region description, matches production. Against production, without the fix, both fail: the missing file is a 200 `text/html` marked `immutable`, and the page stays blank.
- No `await-deploy.sh`: nothing tests production right after a deploy here (`ci.yml`'s e2e runs on the Vite dev server; `deploy.dvc` has no smoke run).
- Cost: `crashes-www` serves about 7,100 Worker requests a day. Build files add at most about ten per first page load (browsers cache them), so at most about 2M requests a month, under $1.

## Context

Two settings combine badly:
- `www/wrangler.toml` has `not_found_handling = "single-page-application"`, so the asset server answers a path with no file with `index.html` and a 200.
- `www/worker/_headers` (copied into `dist/` by `deploy-worker.sh`) marks every `/assets/*` response `Cache-Control: public, max-age=31536000, immutable`.

So a browser that asks for a chunk the server doesn't have gets `index.html`, marked immutable, and keeps it as that chunk for a year. That happens in two ways:
- **During a deploy.** A deploy takes a minute or so to reach every machine at Cloudflare's edge. A page whose HTML came from the new build can ask a machine still serving the old one for a new chunk. The browser then keeps HTML under that chunk's name, and every later visit that needs the chunk fails, until a build changes its hash.
- **A tab left open across a deploy.** It asks for one of the old build's lazy chunks (`App.tsx`'s `lazy(() => import(…))` routes), which is gone. That route then fails to render.

## Requirements

1. **The Worker answers a missing `/assets/*` file with a 404 nothing caches.**
   - In `www/wrangler.toml`, delete `"!/assets/*"` from `run_worker_first`, so `/assets/*` runs the Worker.
   - In `www/worker/index.ts`, make this the first thing `fetch` does, before any OG-meta rewriting:
     ```ts
     if (url.pathname.startsWith('/assets/')) return serveAsset(request, env)
     ```
   - Copy `serveAsset` from hbt (`www/worker/index.ts`@`b443186`):
     ```ts
     /** A hashed build file, or a 404 nothing caches. The asset server answers a missing file with `index.html` (the SPA
      *  fallback), and `_headers` marks every `/assets/*` response `immutable` for a year: a browser asking for a new
      *  chunk before a deploy reached its edge would keep HTML as that chunk. */
     async function serveAsset(request: Request, env: Env): Promise<Response> {
       const response = await env.ASSETS.fetch(request)
       if (!(response.headers.get('content-type') ?? '').includes('text/html')) return response
       return new Response('not found', { status: 404, headers: { 'content-type': 'text/plain', 'cache-control': 'no-store' } })
     }
     ```
   - Update the comment above `run_worker_first`, which says hashed `/assets/*` goes to the asset server directly.
2. **A chunk that fails to load reloads the page, at most once a minute.** In `www/src/main.tsx`, before rendering (from hbt's `www/src/main.tsx`@`b443186`):
   ```ts
   // A lazy chunk that won't load means a deploy replaced this build (a tab left open across it, or a load inside the
   // seconds the deploy takes to reach the edges): reload into the new one, at most once a minute so a broken deploy
   // can't loop.
   window.addEventListener('vite:preloadError', () => {
     const last = Number(sessionStorage.getItem('preload-reload') ?? 0)
     if (Date.now() - last < 60_000) return
     sessionStorage.setItem('preload-reload', String(Date.now()))
     location.reload()
   })
   ```
   Vite fires `vite:preloadError` when a dynamic import or its preloaded dependencies fail to load.

## Implementation notes

- **Cost:** with `/assets/*` running the Worker first, every asset request becomes a Worker invocation, which counts toward the account's billed requests. Before, the asset server answered these requests without invoking the Worker. `serveAsset` does nothing but pass the request through, so CPU time stays negligible. hbt accepted the extra invocations. If they matter here, the other option is to drop `immutable` from `_headers` and keep only requirement 2. Browsers would then revalidate each chunk on every visit (a 304 each).
- **CI against production:** if `ci.yml` tests production right after a deploy, the tests can load new HTML before the new chunks reach every edge. hbt added `www/e2e/await-deploy.sh` for this: it waits until the site has served this build cleanly for 30 s.
- hbt's Playwright tests for both requirements are in `www/e2e/assets.spec.ts`@`b443186`.

## Acceptance criteria

- Against `wrangler dev` serving the build, and in production after deploying:
  - `/assets/<anything>-0000missing.js` returns a 404 with `content-type: text/plain` and `cache-control: no-store`.
  - The page's entry script (`/assets/index-<hash>.js`, named in `/`'s HTML) still returns a 200 with a JavaScript content type and the year-long `immutable` header.
  - Pages still get their OG meta.
- An e2e test makes the first request for one lazy route's chunk return a 404. The page should then load twice and render the route. hbt's version is in `assets.spec.ts`.

[hbt fix]: https://github.com/hudcostreets/hudson-transit/commit/b443186
