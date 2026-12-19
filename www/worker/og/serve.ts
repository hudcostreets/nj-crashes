/**
 * `GET /og/<kind>.png?…`: the card for a view (`routes.ts`), drawn from the
 * deployment's own data (`data.ts`, `cards.ts`), rasterized (`render.ts`), and
 * cached at the colo per deployed version (a daily deploy ships new data, so a
 * card never outlives its data). Any failure redirects to the site's static
 * card: an unfurl never shows a broken image.
 */
import RESVG from '@resvg/resvg-wasm/index_bg.wasm'
import type { Source } from './data'
import { cardSvg, loadCc2mc2mn } from './draw'
import { ensureWasm, FONT_FILES, svgToPng } from './render'
import { parseCardUrl } from './routes'
import { crashCard, loadCrash, parseCrashCardUrl } from './crash-card'
import { pageCardOfUrl, pageCardSvg } from './page-cards'

export interface OgEnv {
    ASSETS: Fetcher
    /** The crashes API this tier's pages query. */
    API_URL: string
    CF_VERSION_METADATA?: { id: string }
}

/** The site's static card: the daily homepage mosaic (`www/og-image.dvc`). */
export const STATIC_CARD = 'https://crashes-data.hccs.dev/og.jpg'

export function source(env: OgEnv, origin: string): Source {
    return {
        // A missing asset resolves to the SPA shell (200 `text/html`), not a 404.
        asset: async path => {
            const res = await env.ASSETS.fetch(new Request(new URL(path, origin)))
            const html = (res.headers.get('content-type') ?? '').startsWith('text/html')
            return html ? new Response(null, { status: 404 }) : res
        },
        api: path => fetch(`${env.API_URL}${path}`),
    }
}

let fontsP: Promise<Uint8Array[]> | null = null

function fonts(src: Source): Promise<Uint8Array[]> {
    fontsP ??= Promise.all(FONT_FILES.map(async f => {
        const res = await src.asset(f)
        if (!res.ok) throw new Error(`${f}: HTTP ${res.status}`)
        return new Uint8Array(await res.arrayBuffer())
    })).catch(e => {
        fontsP = null
        throw e
    })
    return fontsP
}

/** One day: the daily deploy replaces it sooner (new version, new cache key). */
const MAX_AGE = 86400

export async function serveCard(request: Request, env: OgEnv, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url)
    const key = new URL(url)
    key.searchParams.set('_v', env.CF_VERSION_METADATA?.id ?? 'dev')
    const cache = caches.default
    const hit = await cache.match(key.toString())
    if (hit) return hit
    try {
        const src = source(env, url.origin)
        const cc2mc2mn = await loadCc2mc2mn(src)
        const curYear = new Date().getFullYear()
        const svgP = async (): Promise<string | null> => {
            const crash = parseCrashCardUrl(url)
            if (crash) {
                const d = await loadCrash(src, crash)
                return d && crashCard(d, cc2mc2mn)
            }
            const page = pageCardOfUrl(url)
            if (page) return pageCardSvg(page, src)
            const v = parseCardUrl(url, cc2mc2mn, curYear)
            return v && cardSvg(v, src, cc2mc2mn, curYear)
        }
        const [svg, fontBufs] = await Promise.all([svgP(), fonts(src), ensureWasm(RESVG)])
        if (!svg) return Response.redirect(STATIC_CARD, 302)
        const png = svgToPng(svg, fontBufs)
        const res = new Response(png, {
            headers: { 'content-type': 'image/png', 'cache-control': `public, max-age=${MAX_AGE}` },
        })
        ctx.waitUntil(cache.put(key.toString(), res.clone()))
        return res
    } catch (e) {
        console.error(`og card ${url.pathname}${url.search}:`, e)
        return new Response(null, { status: 302, headers: { location: STATIC_CARD, 'cache-control': 'public, max-age=300' } })
    }
}
