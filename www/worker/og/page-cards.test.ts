// @vitest-environment node
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { SnapRow } from '../../src/njdot/portal'
import type { Source } from './data'
import { harmonizationCard, PAGE_KINDS, pageCardOfUrl, pageCardSvg, pageMeta, pageOfPath, portalCard } from './page-cards'
import { ensureWasm, svgToPng } from './render'
import { KINDS } from './routes'

const ORIGIN = 'https://crashes.hccs.dev'

/** The card's text, in drawing order. */
const texts = (svg: string): string[] =>
    [...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map(m => m[1].replace(/&amp;/g, '&').replace(/&#39;|&apos;/g, "'"))

describe('routes', () => {
    it('pageOfPath', () => {
        expect(['/njdot/portal', '/njdot/portal/', '/harmonization', '/njdot', '/', '/harmonization/x'].map(pageOfPath))
            .toEqual(['portal', 'portal', 'harmonization', null, null, null])
    })

    it('pageCardOfUrl; page cards are named apart from section cards', () => {
        expect(['/og/portal.png', '/og/harmonization.png', '/og/per-year.png', '/og/portal.jpg'].map(p => pageCardOfUrl(new URL(p, ORIGIN))))
            .toEqual(['portal', 'harmonization', null, null])
        expect(PAGE_KINDS.filter(k => (KINDS as readonly string[]).includes(k))).toEqual([])
    })

    it('pageMeta names the section, and drops other params', () => {
        const meta = (path: string) => {
            const url = new URL(path, ORIGIN)
            return pageMeta(pageOfPath(url.pathname)!, url, ORIGIN)
        }
        expect(meta('/njdot/portal?yr=2025&at=2025-06-01')).toEqual({
            title: "How complete is NJDOT's crash portal? — NJ Car Crash Data",
            description: 'Each NJDOT Crash Data Portal export, compared with the year before and with NJ State Police counts, to show how long crashes take to appear.',
            image: `${ORIGIN}/og/portal.png`,
            url: `${ORIGIN}/njdot/portal`,
        })
        expect(meta('/njdot/portal?s=portal-counties')).toEqual({
            title: "How complete is NJDOT's crash portal? · By County — NJ Car Crash Data",
            description: 'Each NJDOT Crash Data Portal export, compared with the year before and with NJ State Police counts, to show how long crashes take to appear.',
            image: `${ORIGIN}/og/portal.png`,
            url: `${ORIGIN}/njdot/portal?s=portal-counties`,
        })
        // Another page's section: none.
        expect(meta('/harmonization?s=portal-weekly').title).toEqual('Fatal-Crash Harmonization — NJ Car Crash Data')
        expect(meta('/harmonization?s=fatal-lag')).toEqual({
            title: "Fatal-Crash Harmonization · NJDOT's Fatal-Classification Lag — NJ Car Crash Data",
            description: 'Three-way reconciliation of NJ fatal-crash records from NJSP, NJDOT per-table, and NJDOT AASHTO.',
            image: `${ORIGIN}/og/harmonization.png`,
            url: `${ORIGIN}/harmonization?s=fatal-lag`,
        })
    })
})

const snap = (fetched: string, date: string, cc: number, crashes: number): SnapRow =>
    ({ fetched, date: new Date(`${date}T00:00:00Z`), cc, crashes, fatal: 0, deaths: 0, injury: 0 })

/** 2025 (one export) and 2026 (two; the later one counts), 2026 exported Jan 20: weeks 0–1 in full. */
const SNAPS = [
    snap('2026-01-10T08:00:00-05:00', '2025-01-02', 7, 50),
    snap('2026-01-10T08:00:00-05:00', '2025-01-09', 7, 40),
    snap('2026-01-10T08:00:00-05:00', '2025-01-16', 7, 45),
    snap('2026-01-20T08:00:00-05:00', '2026-01-03', 7, 30),
    snap('2026-01-20T08:00:00-05:00', '2026-01-03', 9, 20),
    snap('2026-01-20T08:00:00-05:00', '2026-01-10', 7, 20),
    snap('2026-01-20T08:00:00-05:00', '2026-01-20', 7, 5),
    snap('2026-01-13T08:00:00-05:00', '2026-01-03', 7, 10),
]

describe('cards', () => {
    it('portalCard: the latest year per week, the year before dashed', () => {
        const svg = portalCard(SNAPS)
        expect(texts(svg)).toEqual([
            'NJ Car Crash Data',
            "How complete is NJDOT's crash portal?",
            "Crashes per week, 2026 vs. 2025 · weeks through Jan 7 have 95%+ of 2025's",
            '2026', 'Under 95% of 2025', '2025',
            '0', '10', '20', '30', '40', '50',
            'Jan',
            'crashes.hccs.dev',
            'NJDOT Crash Data Portal, exported Jan 20, 2026',
        ])
        // Week 0 in blue (50 ≥ 95% of 50), week 1 in amber (20 < 95% of 40); 2025's weeks as a step line.
        expect([...svg.matchAll(/<rect [^>]*fill="(#5b8fd9|#e8a33d)"/g)].map(m => m[1])).toEqual(['#5b8fd9', '#e8a33d', '#5b8fd9', '#e8a33d'])
        expect([...svg.matchAll(/<polyline [^>]*stroke-dasharray/g)]).toHaveLength(1)
    })

    it('harmonizationCard: per year by source set, with the share in full agreement', () => {
        const row = (year: number, src: string) => ({ year: BigInt(year), src })
        const rows = [
            row(2022, 'SR'), row(2022, 'SR'), row(2022, 'R'),
            row(2023, 'SRA'), row(2023, 'SA'),
            row(2024, 'SA'), row(2024, 'SA'), row(2024, 'S'),
        ]
        expect(texts(harmonizationCard(rows))).toEqual([
            'NJ Car Crash Data',
            'Fatal-Crash Harmonization',
            'Fatal crashes per year, by the sources listing them · 63% in every source covering their year',
            'All 3 (SP+DOTr+DOTa)', 'SP + DOTr', 'SP + DOTa', 'SP only', 'DOTr only',
            '0', '1', '2', '3',
            '3', "'22", '2', "'23", '3', "'24",
            'crashes.hccs.dev',
            'NJSP and NJDOT data, 2022–2024',
        ])
    })
})

const ROOT = join(__dirname, '..', '..')
const FILES = ['data/njdot/portal-snapshots.parquet', 'data/harmonization/three_way_fatals.parquet']

/** From this checkout's data files (`dvx pull` the harmonization one), written to `tmp/og/` for review. */
describe.skipIf(!FILES.every(f => existsSync(join(ROOT, 'public', f))))('cards from local data', () => {
    it('renders 1200×630 PNGs', async () => {
        const src: Source = {
            asset: async path => new Response(readFileSync(join(ROOT, 'public', path))),
            api: () => { throw new Error('no API') },
        }
        await ensureWasm(readFileSync(join(ROOT, 'node_modules/@resvg/resvg-wasm/index_bg.wasm')))
        const fonts = ['Inter-400.ttf', 'Inter-600.ttf'].map(f => new Uint8Array(readFileSync(join(ROOT, 'public/_fonts', f))))
        const out = join(ROOT, '..', 'tmp', 'og')
        mkdirSync(out, { recursive: true })
        for (const kind of PAGE_KINDS) {
            const png = svgToPng(await pageCardSvg(kind, src), fonts)
            const dv = new DataView(png.buffer, png.byteOffset)
            expect([dv.getUint32(16), dv.getUint32(20)]).toEqual([1200, 630])
            writeFileSync(join(out, `page-${kind}.png`), png)
        }
    }, 60_000)
})
