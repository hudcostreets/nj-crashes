// @vitest-environment node
/**
 * Cards for real pages, from the live site's data, written to `tmp/og/` for
 * review. Off by default (network); run with:
 *
 *     OG_LIVE=https://crashes.hccs.dev pnpm exec vitest run worker/og/live
 *
 * `OG_PAGES` (space-separated page paths) overrides the default list.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ensureWasm, svgToPng } from './render'
import { pageView } from './routes'
import { cardSvg, loadCc2mc2mn } from './draw'
import type { Source } from './data'

const SITE = process.env.OG_LIVE
const API = process.env.OG_API ?? 'https://crashes-api.hccs.dev'
const PAGES = process.env.OG_PAGES?.split(/\s+/).filter(Boolean) ?? [
    '/',
    '/?s=per-year',
    '/?s=njsp-crashes',
    '/c/sussex',
    '/c/sussex?s=per-year',
    '/c/hudson?s=njsp-crashes',
    '/jersey-city',
    '/jersey-city?s=per-year&t=ec',
    '/hardyston?s=per-year&y=15-26',
]

describe.skipIf(!SITE)('live cards', () => {
    it('renders', async () => {
        const src: Source = {
            asset: path => fetch(`${SITE}${path}`),
            api: path => fetch(`${API}${path}`),
        }
        const root = join(__dirname, '..', '..')
        await ensureWasm(readFileSync(join(root, 'node_modules/@resvg/resvg-wasm/index_bg.wasm')))
        const fonts = ['Inter-400.ttf', 'Inter-600.ttf'].map(f => new Uint8Array(readFileSync(join(root, 'public/_fonts', f))))
        const out = join(root, '..', 'tmp', 'og')
        mkdirSync(out, { recursive: true })
        const cc2mc2mn = await loadCc2mc2mn(src)
        const curYear = new Date().getFullYear()
        for (const page of PAGES) {
            const pv = pageView(new URL(page, SITE), cc2mc2mn, curYear)
            expect(pv, page).not.toBeNull()
            const png = svgToPng(await cardSvg(pv!, src, cc2mc2mn, curYear), fonts)
            const name = page.replace(/^\//, '').replace(/[/?&=]+/g, '_') || 'index'
            writeFileSync(join(out, `live-${name}.png`), png)
        }
    }, 120_000)
})
