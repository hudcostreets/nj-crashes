/**
 * FE Worker (Workers + static Assets): serves the SPA from `env.ASSETS`,
 * rewrites OG meta on HTML responses per page, and draws the OG cards those
 * point at (`/og/<kind>.png`; `specs/section-dogi.md`).
 *
 * `run_worker_first` (see `wrangler.toml`) sends everything but static data
 * here; data files go straight to the asset server. Hashed `/assets/*` comes
 * here only so a missing one is a 404 (`serveAsset`). Anything else that isn't
 * HTML passes through.
 */
import type { CC2MC2MN } from '../src/county'
import { ogMeta, pageView, SITE_DESCRIPTION, SITE_NAME, type OgMeta } from './og/routes'
import { regionSummary } from './og/description'
import { loadCc2mc2mn } from './og/draw'
import { crashKeyOfPath, crashMeta, loadCrash } from './og/crash-card'
import { reviewPage } from './og/review'
import { pageMeta, pageOfPath } from './og/page-cards'
import { type OgEnv, serveCard, source, STATIC_CARD } from './og/serve'

interface Env extends OgEnv {
    NJSP_CRASHES_DB?: D1Database
    OG_BUCKET?: R2Bucket
}

/** Pages without a card of their own: the site's static card. */
function staticMeta(url: URL): OgMeta {
    return { title: SITE_NAME, description: SITE_DESCRIPTION, image: STATIC_CARD, url: url.origin }
}

/** Per isolate, i.e. per deployment, like the asset it's read from. */
let cc2mc2mnP: Promise<CC2MC2MN> | null = null

function cc2mc2mn(url: URL, env: Env): Promise<CC2MC2MN> {
    cc2mc2mnP ??= loadCc2mc2mn(source(env, url.origin)).catch(e => {
        cc2mc2mnP = null
        throw e
    })
    return cc2mc2mnP
}

async function resolveOgMeta(url: URL, env: Env): Promise<OgMeta> {
    const page = pageOfPath(url.pathname)
    if (page) return pageMeta(page, url, url.origin)
    try {
        const names = await cc2mc2mn(url, env)
        const crash = crashKeyOfPath(url.pathname)
        if (crash) {
            // The title names the crash; its card still draws if this lookup fails.
            const d = await loadCrash(source(env, url.origin), crash).catch(e => {
                console.error(`og meta ${url.pathname}: crash lookup:`, e)
                return null
            })
            return crashMeta(crash, d, names, url.origin)
        }
        const curYear = new Date().getFullYear()
        const pv = pageView(url, names, curYear)
        if (pv) {
            // The page still gets its title and card if the numbers don't load.
            const summary = await regionSummary(source(env, url.origin), pv.scope, curYear).catch(e => {
                console.error(`og meta ${url.pathname}: region summary:`, e)
                return null
            })
            return ogMeta(pv, url.origin, url, summary)
        }
    } catch (e) {
        console.error(`og meta ${url.pathname}${url.search}:`, e)
    }
    return staticMeta(url)
}

/** A hashed build file, or a 404 nothing caches. The asset server answers a missing file with `index.html` (the SPA
 *  fallback), and `_headers` marks every `/assets/*` response `immutable` for a year: a browser asking for a new chunk
 *  before a deploy reached its edge, or a tab left open across a deploy asking for an old one, would keep HTML as that
 *  chunk. */
async function serveAsset(request: Request, env: Env): Promise<Response> {
    const response = await env.ASSETS.fetch(request)
    if (!(response.headers.get('content-type') ?? '').includes('text/html')) return response
    return new Response('not found', { status: 404, headers: { 'content-type': 'text/plain', 'cache-control': 'no-store' } })
}

export default {
    async fetch(request, env, ctx): Promise<Response> {
        const url = new URL(request.url)
        if (url.pathname.startsWith('/assets/')) return serveAsset(request, env)
        if (url.pathname.startsWith('/og/') && url.pathname.endsWith('.png')) {
            return serveCard(request, env, ctx)
        }
        if (url.pathname === '/og/review') {
            return reviewPage(url, await cc2mc2mn(url, env), new Date().getFullYear())
        }

        const response = await env.ASSETS.fetch(request)
        const contentType = response.headers.get('content-type') || ''
        if (!contentType.includes('text/html')) {
            return response
        }

        const og = await resolveOgMeta(url, env)
        return new HTMLRewriter()
            .on('title', {
                element(el) { el.setInnerContent(og.title) },
            })
            .on('meta[property="og:title"]', {
                element(el) { el.setAttribute('content', og.title) },
            })
            .on('meta[property="og:description"]', {
                element(el) { el.setAttribute('content', og.description) },
            })
            .on('meta[name="description"]', {
                element(el) { el.setAttribute('content', og.description) },
            })
            .on('meta[property="og:image"]', {
                element(el) { el.setAttribute('content', og.image) },
            })
            .on('meta[property="og:url"]', {
                element(el) { el.setAttribute('content', og.url) },
            })
            .on('meta[name="twitter:image"]', {
                element(el) { el.setAttribute('content', og.image) },
            })
            .transform(response)
    },
} satisfies ExportedHandler<Env>
