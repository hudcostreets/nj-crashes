/**
 * `GET /og/review`: the cards for a list of pages, each linked to its page, to
 * check them side by side. `?p=<path>` (repeatable) replaces the default list.
 */
import type { CC2MC2MN } from '../../src/county'
import { crashCardPath, crashKeyOfPath } from './crash-card'
import { pageMeta, pageOfPath } from './page-cards'
import { ogMeta, pageView } from './routes'
import { esc } from './svg'

export const REVIEW_PAGES = [
    '/',
    '/?s=per-year',
    '/?s=njsp-crashes',
    '/?s=ytd',
    '/?s=vs-homicides',
    '/?s=by-month-bars',
    '/?s=njdot',
    '/?s=stats',
    '/c/sussex',
    '/c/sussex?s=per-year',
    '/c/sussex?s=njsp-crashes',
    '/c/sussex?s=ytd',
    '/c/hudson?s=per-year&t=ec',
    '/c/hudson?s=vs-homicides',
    '/c/hudson?s=njdot-crashes',
    '/jersey-city',
    '/jersey-city?s=per-year&y=15-26',
    '/jersey-city?s=njsp-crashes&t=e',
    '/jersey-city?s=by-month-bars',
    '/jersey-city?s=stats',
    '/jersey-city?s=njdot-crashes',
    '/crash/2023/9/6/23-259337',
    '/hardyston',
    '/hardyston?s=njdot',
    '/hardyston?s=map',
    '/njdot/portal',
    '/harmonization?s=fatal-lag',
]

export function reviewPage(url: URL, cc2mc2mn: CC2MC2MN, curYear: number): Response {
    const pages = url.searchParams.getAll('p')
    const items = (pages.length ? pages : REVIEW_PAGES).map(p => {
        const page = new URL(p, url.origin)
        const crash = crashKeyOfPath(page.pathname)
        if (crash) {
            // A crash's title needs its record (fetched when its page is served); the card URL needs only its key.
            const image = crashCardPath(crash)
            return `<figure>
  <a href="${esc(p)}"><img src="${esc(image)}" width="600" height="315" loading="lazy" alt=""></a>
  <figcaption><a href="${esc(p)}">${esc(p)}</a><br><code>${esc(image)}</code></figcaption>
</figure>`
        }
        const kind = pageOfPath(page.pathname)
        const pv = kind ? null : pageView(page, cc2mc2mn, curYear)
        if (!kind && !pv) return `<figure><figcaption><a href="${esc(p)}">${esc(p)}</a>: no card</figcaption></figure>`
        const meta = kind ? pageMeta(kind, page, url.origin) : ogMeta(pv!, url.origin, page)
        return `<figure>
  <a href="${esc(p)}"><img src="${esc(meta.image)}" width="600" height="315" loading="lazy" alt=""></a>
  <figcaption><a href="${esc(p)}">${esc(p)}</a><br>${esc(meta.title)}<br><code>${esc(new URL(meta.image).pathname + new URL(meta.image).search)}</code></figcaption>
</figure>`
    })
    const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="robots" content="noindex">
<title>OG cards — NJ Car Crash Data</title>
<style>
  body { background: #010409; color: #e6edf3; font: 14px/1.4 system-ui, sans-serif; margin: 24px; }
  main { display: grid; grid-template-columns: repeat(auto-fill, minmax(600px, 1fr)); gap: 24px; }
  figure { margin: 0; }
  img { display: block; width: 100%; height: auto; border: 1px solid #30363d; }
  figcaption { margin-top: 6px; color: #8b949e; }
  a { color: #58a6ff; }
  code { font-size: 12px; }
</style>
</head>
<body>
<h1>OG cards</h1>
<main>
${items.join('\n')}
</main>
</body>
</html>
`
    return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } })
}
