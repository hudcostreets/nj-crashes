// @vitest-environment node
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { crashDate, crashesCard, longDate, perYearCard, projectedText, summaryCard, victims, type PerYear } from './cards'
import { type Crash, projectionFromCsv, yearlyFromMonthly } from './data'
import { Resvg } from '@resvg/resvg-wasm'
import { ensureWasm, svgToPng } from './render'
import type { CardView } from './routes'
import { clip, columnWidths, textWidth, ticks } from './svg'
import { CC2MC2MN } from './fixtures'

const sussex = { cc: 19, mc: null, county: 'Sussex', muni: null }
const ALL = { years: null, types: null }

/** The card's text, in drawing order. */
const texts = (svg: string): string[] =>
    [...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map(m =>
        m[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&'))

const crash = (id: number, dt: string, mc: number, deaths: Partial<Crash['deaths']>, killed: number, location: string | null): Crash => ({
    id, cc: 19, mc, dt, killed, location,
    deaths: { driver: 0, passenger: 0, pedestrian: 0, cyclist: 0, ...deaths },
})

const CRASHES: Crash[] = [
    crash(14965, '2026-12-09 17:35:00.000000', 11, { pedestrian: 1 }, 1, 'Wits End Rd'),
    crash(14967, '2026-12-08 18:29:00.000000', 22, { driver: 1 }, 1, 'County 517'),
    crash(14001, '2025-10-24 14:41:00.000000', 22, { driver: 1, passenger: 2 }, 3, null),
    crash(13000, '2024-01-02 08:00:00.000000', 11, {}, 2, 'Rt 23'),
]

const PER_YEAR: PerYear = {
    years: [
        { year: 2024, total: 12, driver: 8, passenger: 2, pedestrian: 2, cyclist: 0 },
        { year: 2025, total: 11, driver: 7, passenger: 1, pedestrian: 3, cyclist: 0 },
        { year: 2026, total: 11, driver: 8, passenger: 1, pedestrian: 2, cyclist: 0 },
    ],
    projected: {
        driver: 9, passenger: 1, pedestrian: 3, cyclist: 0,
        range: { driver: [8, 10], passenger: [1, 1], pedestrian: [2, 4], cyclist: [0, 0], deaths: [12, 15] },
        trailing: { driver: 8, passenger: 1, pedestrian: 2, cyclist: 0 },
        prior: { driver: 7, passenger: 1, pedestrian: 3, cyclist: 0 },
    },
    curYear: 2026,
    asOf: '2026-12-11',
}

describe('formatting', () => {
    it('dates', () => {
        expect(longDate('2026-12-11 10:00:01-05:00')).toBe('Dec 11, 2026')
        expect(crashDate('2026-12-09 17:35:00.000000', 2026)).toBe('Dec 9')
        expect(crashDate('2025-10-24 14:41:00', 2026)).toBe('Oct 24, 2025')
    })

    it('victims', () => {
        expect(CRASHES.map(victims)).toEqual(['1 pedestrian', '1 driver', '1 driver, 2 passengers', '2 killed'])
    })

    it('clip', () => {
        expect(clip('Parsippany-Troy Hills, Morris', 150, 20)).toBe('Parsippany-T…')
        expect(clip('Vernon', 150, 20)).toBe('Vernon')
    })

    it('column widths: content-sized; the widest are cut to fit', () => {
        expect(columnWidths([100, 200, 100], 500)).toEqual([133.33333333333334, 233.33333333333334, 133.33333333333334])
        expect(columnWidths([100, 400, 300], 600)).toEqual([100, 250, 250])
        expect(columnWidths([100, 400, 150], 600)).toEqual([100, 350, 150])
    })

    it('ticks', () => {
        expect(ticks(12)).toEqual([0, 5, 10, 15])
        expect(ticks(731)).toEqual([0, 200, 400, 600, 800])
        expect(ticks(3)).toEqual([0, 1, 2, 3])
        expect(ticks(0)).toEqual([0, 1])
    })
})

describe('data', () => {
    const rows = [
        { county: null, cc: null, mc: null, year: 2026, fatalities: 500n, driver: 250n, passenger: 50n, pedestrian: 180n, cyclist: 20n },
        { county: 'Sussex', cc: 19n, mc: null, year: 2026, fatalities: 7n, driver: 5n, passenger: 1n, pedestrian: 1n, cyclist: 0n },
        { county: 'Sussex', cc: 19n, mc: null, year: 2026, fatalities: 5n, driver: 3n, passenger: 0n, pedestrian: 1n, cyclist: 0n },
        { county: 'Sussex', cc: 19n, mc: 11n, year: 2026, fatalities: 2n, driver: 1n, passenger: 0n, pedestrian: 1n, cyclist: 0n },
        { county: 'Sussex', cc: 19n, mc: null, year: 2025, fatalities: 11n, driver: 7n, passenger: 1n, pedestrian: 3n, cyclist: 0n },
    ]

    it('yearlyFromMonthly: a county sums its own rows, not its munis\'', () => {
        expect(yearlyFromMonthly(rows, sussex)).toEqual([
            { year: 2025, total: 11, driver: 7, passenger: 1, pedestrian: 3, cyclist: 0 },
            { year: 2026, total: 12, driver: 8, passenger: 1, pedestrian: 2, cyclist: 0 },
        ])
        expect(yearlyFromMonthly(rows, { cc: null, mc: null, county: null, muni: null })).toEqual([
            { year: 2026, total: 500, driver: 250, passenger: 50, pedestrian: 180, cyclist: 20 },
        ])
        expect(yearlyFromMonthly(rows, { cc: 19, mc: 11, county: 'Sussex', muni: 'Hardyston' })).toEqual([
            { year: 2026, total: 2, driver: 1, passenger: 0, pedestrian: 1, cyclist: 0 },
        ])
    })

    it('projectionFromCsv', () => {
        const csv = [
            'cc,mc,county,municipality,crashes,driver,passenger,pedestrian,cyclist,deaths,crashes_lo,crashes_hi,driver_lo,driver_hi,passenger_lo,passenger_hi,pedestrian_lo,pedestrian_hi,cyclist_lo,cyclist_hi,deaths_lo,deaths_hi,trailing_365,trailing_365_driver,trailing_365_passenger,trailing_365_pedestrian,trailing_365_cyclist,prior_365,prior_365_driver,prior_365_passenger,prior_365_pedestrian,prior_365_cyclist',
            ',,,,540,301,62,183,16,561,522,561,292,311,57,67,173,194,16,16,542,583,529,297,60,175,17,527,291,84,169,16',
            ',,Atlantic,,35,21,4,10,1,37,33,37,20,23,4,5,9,12,1,1,35,39,34,21,4,10,1,34,20,4,11,0',
            ',,Sussex,,12,8,1,3,0,12,11,13,7,9,1,2,2,4,0,0,11,14,12,8,1,3,0,12,8,1,2,0',
            '19,11,Sussex,Hardyston Twp,2,1,0,1,0,2,2,2,1,1,0,0,1,1,0,0,2,2,2,1,0,1,0,1,1,0,0,0',
        ].join('\n')
        expect(projectionFromCsv(csv, sussex)).toEqual({
            driver: 8, passenger: 1, pedestrian: 3, cyclist: 0,
            range: { driver: [7, 9], passenger: [1, 2], pedestrian: [2, 4], cyclist: [0, 0], deaths: [11, 14] },
            trailing: { driver: 8, passenger: 1, pedestrian: 3, cyclist: 0 },
            prior: { driver: 8, passenger: 1, pedestrian: 2, cyclist: 0 },
        })
        expect(projectionFromCsv(csv, { cc: null, mc: null, county: null, muni: null })).toEqual({
            driver: 301, passenger: 62, pedestrian: 183, cyclist: 16,
            range: { driver: [292, 311], passenger: [57, 67], pedestrian: [173, 194], cyclist: [16, 16], deaths: [542, 583] },
            trailing: { driver: 297, passenger: 60, pedestrian: 175, cyclist: 17 },
            prior: { driver: 291, passenger: 84, pedestrian: 169, cyclist: 16 },
        })
        expect(projectionFromCsv(csv, { cc: 19, mc: 11, county: 'Sussex', muni: 'Hardyston' })).toEqual({
            driver: 1, passenger: 0, pedestrian: 1, cyclist: 0,
            range: { driver: [1, 1], passenger: [0, 0], pedestrian: [1, 1], cyclist: [0, 0], deaths: [2, 2] },
            trailing: { driver: 1, passenger: 0, pedestrian: 1, cyclist: 0 },
            prior: { driver: 1, passenger: 0, pedestrian: 0, cyclist: 0 },
        })
        expect(projectionFromCsv(csv, { cc: 19, mc: 22, county: 'Sussex', muni: 'Vernon' })).toBeNull()
    })

    it('projectedText: all types, one type, other subsets; none when too wide', () => {
        const p = PER_YEAR.projected
        expect(projectedText(p, ['cyclist', 'driver', 'pedestrian', 'passenger'], true, 13, 2)).toBe(', ~13 projected (12–15)')
        expect(projectedText(p, ['pedestrian'], false, 3, 1)).toBe(', ~3 projected (2–4)')
        expect(projectedText(p, ['pedestrian', 'cyclist'], false, 3, 1)).toBe(', ~3 projected')
        expect(projectedText(p, ['driver'], false, 9, 0)).toBe('')
        // The point (a sum of per-type roundings) outside its range widens the range to it.
        expect(projectedText(p, ['passenger'], false, 2, 1)).toBe(', ~2 projected (1–2)')
        const wide = { ...p!, range: { ...p!.range, deaths: [1, 9] as [number, number] } }
        expect(projectedText(wide, ['cyclist', 'driver', 'pedestrian', 'passenger'], true, 4, 1)).toBe('')
        expect(projectedText(null, ['driver'], false, 9, 1)).toBe('')
    })
})

describe('cards', () => {
    const v = (kind: CardView['kind'], filters: CardView['filters'] = ALL): CardView => ({ kind, scope: sussex, filters })
    const header = (svg: string) => texts(svg).slice(0, 3)
    const footer = (svg: string) => texts(svg).slice(-2)

    it('per-year: header, legend, footer', () => {
        const svg = perYearCard(v('per-year', { years: [2024, 2026], types: null }), PER_YEAR)
        expect(header(svg)).toEqual([
            'NJ Car Crash Data',
            'Sussex County · Car Crash Deaths',
            'Deaths by victim type, 2024–2026 · 11 so far in 2026, ~13 projected (12–15)',
        ])
        expect(texts(svg).slice(3, 7)).toEqual(['Cyclists', 'Drivers', 'Pedestrians', 'Passengers'])
        expect(footer(svg)).toEqual(['crashes.hccs.dev', 'NJ State Police data through Dec 11, 2026'])
    })

    it('per-year: `?t=` keeps only those types, and names them', () => {
        const svg = perYearCard(v('per-year', { years: [2024, 2026], types: ['pedestrian', 'cyclist'] }), PER_YEAR)
        expect(header(svg)[2]).toBe('Pedestrian and cyclist deaths by victim type, 2024–2026 · 2 so far in 2026, ~3 projected')
        expect(texts(svg).slice(3, 5)).toEqual(['Cyclists', 'Pedestrians'])
    })

    it('per-year: deaths of unrecorded type stack as "Unknown"', () => {
        const svg = perYearCard(v('per-year', { years: [2024, 2025], types: null }), { ...PER_YEAR, years: [{ ...PER_YEAR.years[0], total: 14 }, PER_YEAR.years[1]] })
        expect(texts(svg).slice(3, 8)).toEqual(['Cyclists', 'Drivers', 'Pedestrians', 'Passengers', 'Unknown'])
    })

    it('recent crashes: one row per crash', () => {
        const svg = crashesCard(v('njsp-crashes'), { crashes: CRASHES, cc2mc2mn: CC2MC2MN, curYear: 2026, asOf: '2026-12-11' })
        expect(texts(svg).slice(1, -2)).toEqual([
            'Sussex County · Recent Fatal Crashes',
            'Latest first',
            'Date', 'Municipality', 'Killed', 'Location',
            'Dec 9', 'Hardyston', '1 pedestrian', 'Wits End Rd',
            'Dec 8', 'Vernon', '1 driver', 'County 517',
            'Oct 24, 2025', 'Vernon', '1 driver, 2 passengers', '',
            'Jan 2, 2024', 'Hardyston', '2 killed', 'Rt 23',
        ])
    })

    it('recent crashes: statewide names the county too', () => {
        const svg = crashesCard({ ...v('njsp-crashes'), scope: { cc: null, mc: null, county: null, muni: null } }, { crashes: CRASHES.slice(0, 1), cc2mc2mn: CC2MC2MN, curYear: 2026, asOf: '2026-12-11' })
        expect(texts(svg).slice(1, 9)).toEqual([
            'New Jersey · Recent Fatal Crashes', 'Latest first',
            'Date', 'Place', 'Killed', 'Location',
            'Dec 9', 'Hardyston, Sussex',
        ])
    })

    it('recent crashes: a municipality\'s has no place column', () => {
        const svg = crashesCard({ ...v('njsp-crashes'), scope: { cc: 19, mc: 11, county: 'Sussex', muni: 'Hardyston' } }, { crashes: CRASHES.slice(0, 1), cc2mc2mn: CC2MC2MN, curYear: 2026, asOf: '2026-12-11' })
        expect(texts(svg).slice(1, -2)).toEqual([
            'Hardyston, Sussex County · Recent Fatal Crashes', 'Latest first',
            'Date', 'Killed', 'Location',
            'Dec 9', '1 pedestrian', 'Wits End Rd',
        ])
    })

    it('summary: the scope, chart and table', () => {
        const svg = summaryCard(v('summary', { years: [2024, 2026], types: null }), { ...PER_YEAR, crashes: CRASHES.slice(0, 2), cc2mc2mn: CC2MC2MN })
        expect(header(svg)).toEqual(['NJ Car Crash Data', 'Sussex County', 'Deaths per year, 2024–2026 · 11 so far in 2026, ~13 projected (12–15)'])
        expect(texts(svg).slice(-11, -2)).toEqual(['Date', 'Municipality', 'Killed', 'Dec 9', 'Hardyston', '1 pedestrian', 'Dec 8', 'Vernon', '1 driver'])
    })
})

/** PNG IHDR width and height. */
const pngSize = (png: Uint8Array): [number, number] => {
    const dv = new DataView(png.buffer, png.byteOffset)
    return [dv.getUint32(16), dv.getUint32(20)]
}

const root = join(__dirname, '..', '..')
const fonts = ['Inter-400.ttf', 'Inter-600.ttf'].map(f => new Uint8Array(readFileSync(join(root, 'public/_fonts', f))))

it('`textWidth` matches what resvg draws, within 2%', async () => {
    await ensureWasm(readFileSync(join(root, 'node_modules/@resvg/resvg-wasm/index_bg.wasm')))
    const strings = ['Dec 9', 'Parsippany-Troy Hills, Morris', '1 driver, 2 passengers', 'NJ State Police data through Dec 11, 2026', 'Sussex County · Car Crash Deaths']
    const inkWidth = (s: string, weight: number) => {
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="2000" height="100"><text x="10" y="50" font-family="Inter" font-size="40" font-weight="${weight}">${s}</text></svg>`
        const r = new Resvg(svg, { font: { fontBuffers: fonts, defaultFontFamily: 'Inter', loadSystemFonts: false } })
        const w = r.getBBox()!.width
        r.free()
        return w
    }
    for (const weight of [400, 600] as const) {
        // Ink spans less than the advance (side bearings); bracketing with `|` and subtracting `||` leaves the advance.
        const bars = inkWidth('||', weight)
        const ratios = strings.map(s => textWidth(s, 40, weight) / (inkWidth(`|${s}|`, weight) - bars))
        expect(ratios.map(r => Math.abs(r - 1) < 0.02), `${weight}: ${ratios}`).toEqual(strings.map(() => true))
    }
})

it('renders 1200×630 PNGs (written to `tmp/og/` for review)', async () => {
    await ensureWasm(readFileSync(join(root, 'node_modules/@resvg/resvg-wasm/index_bg.wasm')))
    const out = join(root, '..', 'tmp', 'og')
    mkdirSync(out, { recursive: true })
    const cards = {
        'per-year': perYearCard({ kind: 'per-year', scope: sussex, filters: ALL }, {
            ...PER_YEAR,
            years: Array.from({ length: 26 }, (_, i) => ({ year: 2001 + i, total: 10 + (i % 7), driver: 6 + (i % 4), passenger: 2, pedestrian: 2 + (i % 3) % 2, cyclist: i % 5 === 0 ? 1 : 0 })),
        }),
        'njsp-crashes': crashesCard({ kind: 'njsp-crashes', scope: sussex, filters: ALL }, { crashes: CRASHES, cc2mc2mn: CC2MC2MN, curYear: 2026, asOf: '2026-12-11' }),
        'summary': summaryCard({ kind: 'summary', scope: sussex, filters: ALL }, { ...PER_YEAR, crashes: CRASHES, cc2mc2mn: CC2MC2MN }),
    }
    for (const [name, svg] of Object.entries(cards)) {
        const png = svgToPng(svg, fonts)
        expect(pngSize(png)).toEqual([1200, 630])
        writeFileSync(join(out, `fixture-${name}.png`), png)
    }
})
