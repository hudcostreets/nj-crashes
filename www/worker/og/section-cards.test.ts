// @vitest-environment node
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
    homicidesFromRows, monthYearFromRows, severityFromRows, type YtdYear, yearStatsFromApi, ytdFromRows,
} from './data'
import { ensureWasm, svgToPng } from './render'
import type { CardView } from './routes'
import { byMonthCard, dailyRows, dayOfYear, homicidesCard, njdotCard, ratioText, statsCard, ytdCard } from './section-cards'
import { colorAt } from './svg'

const STATE = { cc: null, mc: null, county: null, muni: null }
const sussex = { cc: 19, mc: null, county: 'Sussex', muni: null }
const hardyston = { cc: 19, mc: 11, county: 'Sussex', muni: 'Hardyston' }
const ALL = { years: null, types: null }
const view = (kind: CardView['kind'], scope = sussex, filters: CardView['filters'] = ALL): CardView => ({ kind, scope, filters })

/** The card's text, in drawing order. */
const texts = (svg: string): string[] =>
    [...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map(m => m[1].replace(/&amp;/g, '&'))

describe('dates and colors', () => {
    it('dayOfYear', () => {
        expect(['2026-01-01', '2026-12-11', '2024-12-31', '2026-12-11 10:00:01-05:00'].map(dayOfYear)).toEqual([1, 345, 366, 345])
    })

    it('colorAt interpolates between stops', () => {
        const scale: [number, string][] = [[0, '#000000'], [0.5, '#ff0000'], [1, '#ffffff']]
        expect([0, 0.25, 0.5, 0.75, 1, 2].map(t => colorAt(scale, t))).toEqual(['#000000', '#800000', '#ff0000', '#ff8080', '#ffffff', '#ffffff'])
    })
})

describe('loaders', () => {
    it('ytdFromRows: per year, of the selected types', () => {
        const row = (county: string | null, cc: number | null, year: number, day: number, cum: number, ped: number) =>
            ({ county, cc, mc: null, year, day_of_year: day, cumulative: cum, driver_cumulative: cum - ped, passenger_cumulative: 0, pedestrian_cumulative: ped, cyclist_cumulative: 0 })
        const rows = [
            row('Sussex', 19, 2026, 40, 2, 1),
            row('Sussex', 19, 2026, 10, 1, 0),
            row('Sussex', 19, 2025, 5, 1, 1),
            row(null, null, 2026, 1, 50, 10),
        ]
        expect(ytdFromRows(rows, sussex, null)).toEqual([
            { year: 2025, days: [5], cum: [1] },
            { year: 2026, days: [10, 40], cum: [1, 2] },
        ])
        expect(ytdFromRows(rows, sussex, ['pedestrian'])).toEqual([
            { year: 2025, days: [5], cum: [1] },
            { year: 2026, days: [10, 40], cum: [0, 1] },
        ])
        expect(dailyRows([{ year: 2026, days: [10, 40], cum: [1, 3] }])).toEqual([
            { year: 2026, day_of_year: 10, fatalities: 1 },
            { year: 2026, day_of_year: 40, fatalities: 2 },
        ])
    })

    it('monthYearFromRows: missing months are 0, except this year\'s still to come; of the selected types', () => {
        const row = (mc: number | null, year: number, month: number, fatalities: number, pedestrian: number) =>
            ({ county: 'Sussex', cc: 19, mc, year, month, fatalities, driver: fatalities - pedestrian, passenger: 0, pedestrian, cyclist: 0 })
        const rows = [row(null, 2025, 3, 2, 1), row(null, 2026, 1, 1, 0), row(null, 2026, 11, 4, 3), row(11, 2026, 2, 9, 9)]
        expect(monthYearFromRows(rows, sussex, null, 2026, 11)).toEqual([
            { year: 2025, months: [0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
            { year: 2026, months: [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 4, null] },
        ])
        expect(monthYearFromRows(rows, sussex, ['pedestrian', 'cyclist'], 2026, 11)).toEqual([
            { year: 2025, months: [0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
            { year: 2026, months: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3, null] },
        ])
    })

    it('homicidesFromRows: NJSP rows; statewide has a blank county', () => {
        const rows = [
            { source: 'njsp', county: '', year: 2024, traffic_deaths: 600, homicides: 250 },
            { source: 'njsp', county: 'Sussex', year: 2024, traffic_deaths: 12, homicides: 0 },
            { source: 'njsp', county: 'Sussex', year: 2025, traffic_deaths: 11, homicides: null },
            { source: 'njdot', county: '', year: 2024, traffic_deaths: 610, homicides: 250 },
        ]
        expect(homicidesFromRows(rows, STATE)).toEqual([{ year: 2024, deaths: 600, homicides: 250 }])
        expect(homicidesFromRows(rows, sussex)).toEqual([{ year: 2024, deaths: 12, homicides: 0 }])
    })

    it("homicidesFromRows: marks the FBI's years", () => {
        const rows = [
            { source: 'njsp', county: '', year: 2024, traffic_deaths: 684, homicides: 231, homicide_source: 'njsp' },
            { source: 'njsp', county: '', year: 2025, traffic_deaths: 581, homicides: 184, homicide_source: 'fbi' },
        ]
        expect(homicidesFromRows(rows, STATE)).toEqual([
            { year: 2024, deaths: 684, homicides: 231 },
            { year: 2025, deaths: 581, homicides: 184, fbi: true },
        ])
    })

    it('homicidesFromRows: with types, their deaths from year-type-county (statewide: summed over counties)', () => {
        const rows = [
            { source: 'njsp', county: '', year: 2023, traffic_deaths: 606, homicides: 270 },
            { source: 'njsp', county: '', year: 2024, traffic_deaths: 600, homicides: 250 },
            { source: 'njsp', county: 'Sussex', year: 2024, traffic_deaths: 12, homicides: 2 },
        ]
        const ytc = [
            { year: 2024, county: 'Sussex', driver: 8, passenger: 1, pedestrian: 2, cyclist: 1 },
            { year: 2024, county: 'Essex', driver: 30, passenger: 5, pedestrian: 20, cyclist: 3 },
        ]
        const types = ['pedestrian', 'cyclist'] as const
        expect(homicidesFromRows(rows, STATE, [...types], ytc)).toEqual([
            { year: 2023, deaths: 0, homicides: 270 },
            { year: 2024, deaths: 26, homicides: 250 },
        ])
        expect(homicidesFromRows(rows, sussex, [...types], ytc)).toEqual([{ year: 2024, deaths: 3, homicides: 2 }])
    })

    it('severityFromRows: per year, of the scope\'s rows', () => {
        const rows = [
            { y: 2025, m: 1, cc: 19, s: 'f', n: 1 },
            { y: 2025, m: 2, cc: 19, s: 'i', n: 10 },
            { y: 2025, m: 2, cc: 19, s: 'p', n: 30 },
            { y: 2025, m: 3, cc: 19, s: 'p', n: 5 },
            { y: 2025, m: 3, cc: 9, s: 'p', n: 500 },
        ]
        expect(severityFromRows(rows, sussex)).toEqual([{ year: 2025, f: 1, i: 10, p: 35 }])
        expect(severityFromRows([{ y: 2024, m: 1, mc: 11, s: 'i', n: 2 }, { y: 2024, m: 1, mc: 22, s: 'i', n: 7 }], hardyston))
            .toEqual([{ year: 2024, f: 0, i: 2, p: 0 }])
    })

    it('severityFromRows: with types, crashes involving each, summed (NJDOT `n_o`: passengers)', () => {
        const rows = [
            { y: 2025, m: 1, s: 'f', n: 3, n_d: 3, n_o: 1, n_p: 1, n_b: 0 },
            { y: 2025, m: 1, s: 'i', n: 50, n_d: 48, n_o: 20, n_p: 4, n_b: 2 },
        ]
        expect(severityFromRows(rows, STATE, ['pedestrian', 'cyclist'])).toEqual([{ year: 2025, f: 1, i: 6, p: 0 }])
        expect(severityFromRows(rows, STATE, ['passenger'])).toEqual([{ year: 2025, f: 1, i: 20, p: 0 }])
    })

    it('yearStatsFromApi: crashes over all conditions, people by condition; latest first', () => {
        const api = [1, 2, 3, 4, 5].flatMap(c => [
            { y: 2024, condition: c, total: c * 10, num_crashes: c },
            { y: 2025, condition: c, total: c * 100, num_crashes: c * 2 },
        ])
        expect(yearStatsFromApi(api)).toEqual([
            { year: 2025, crashes: 30, killed: 100, serious: 200, minor: 300, other: 400 },
            { year: 2024, crashes: 15, killed: 10, serious: 20, minor: 30, other: 40 },
        ])
    })
})

// Windows to Dec 11: 2025's holds 2024-12-15 (day 350) and 2025's first three (4); 2026's, 2025-12-26 and 2026's two (3).
const YTD: YtdYear[] = [
    { year: 2024, days: [350], cum: [1] },
    { year: 2025, days: [20, 200, 340, 360], cum: [1, 2, 3, 4] },
    { year: 2026, days: [30, 300], cum: [1, 2] },
]

const STATS = [
    { year: 2025, crashes: 214, killed: 2, serious: 5, minor: 20, other: 40 },
    { year: 2024, crashes: 149, killed: 0, serious: 3, minor: 15, other: 33 },
]

const cards = {
    ytd: ytdCard(view('ytd', sussex, { years: [2025, 2026], types: null }), {
        years: YTD, curYear: 2026, asOf: '2026-12-11',
        projected: {
            driver: 2, passenger: 0, pedestrian: 1, cyclist: 0,
            range: { driver: [2, 3], passenger: [0, 0], pedestrian: [1, 1], cyclist: [0, 0], deaths: [3, 4] },
            trailing: { driver: 2, passenger: 0, pedestrian: 1, cyclist: 0 },
            prior: { driver: 3, passenger: 1, pedestrian: 1, cyclist: 0 },
        },
    }),
    'by-month-bars': byMonthCard(view('by-month-bars', sussex, { years: [2025, 2026], types: null }), {
        years: [
            { year: 2025, months: [1, 0, 2, 0, 1, 1, 0, 3, 0, 1, 2, 1] },
            { year: 2026, months: [0, 1, 1, 2, 0, 0, 1, 0, 2, 1, 4, 0] },
        ],
        curYear: 2026,
        asOf: '2026-12-11',
    }),
    'vs-homicides': homicidesCard(view('vs-homicides', STATE, { years: [2023, 2024], types: null }), {
        years: [{ year: 2023, deaths: 606, homicides: 270 }, { year: 2024, deaths: 684, homicides: 250 }],
        curYear: 2026,
        asOf: '2026-12-11',
    }),
    njdot: njdotCard(view('njdot', STATE, { years: [2024, 2025], types: null }), {
        years: [{ year: 2024, f: 560, i: 60000, p: 205000 }, { year: 2025, f: 554, i: 58000, p: 202343 }],
        curYear: 2026,
    }),
    stats: statsCard(view('stats', hardyston), { years: STATS, curYear: 2026 }),
    'stats-2024': statsCard(view('stats', hardyston, { years: [2001, 2024], types: null }), { years: STATS, curYear: 2026 }),
    'vs-homicides-fbi': homicidesCard(view('vs-homicides', STATE, { years: [2024, 2025], types: null }), {
        years: [{ year: 2024, deaths: 684, homicides: 231 }, { year: 2025, deaths: 581, homicides: 184, fbi: true }],
        curYear: 2026,
        asOf: '2026-12-11',
    }),
    'vs-homicides-ped': homicidesCard(view('vs-homicides', sussex, { years: null, types: ['pedestrian'] }), {
        years: [{ year: 2023, deaths: 3, homicides: 2 }, { year: 2024, deaths: 1, homicides: 3 }],
        curYear: 2026,
        asOf: '2026-12-11',
    }),
    'njdot-ped-cyc': njdotCard(view('njdot', STATE, { years: [2024, 2025], types: ['pedestrian', 'cyclist'] }), {
        years: [{ year: 2024, f: 180, i: 5000, p: 900 }, { year: 2025, f: 170, i: 4800, p: 880 }],
        curYear: 2026,
    }),
    'by-month-bars-ped': byMonthCard(view('by-month-bars', sussex, { years: [2025, 2026], types: ['pedestrian'] }), {
        years: [{ year: 2025, months: [0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, { year: 2026, months: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3, 0] }],
        curYear: 2026,
        asOf: '2026-12-11',
    }),
}

describe('cards', () => {
    const header = (svg: string) => texts(svg).slice(1, 3)

    it('ytd: each year\'s 365 days to the feed date; the last 12 months vs. the 12 before', () => {
        expect(header(cards.ytd)).toEqual(['Sussex County · Last 12 Months', 'Deaths in the 365 days to Dec 11, 2025–2026 · 3 in the last 12 months, 5 in the 12 before'])
        expect(texts(cards.ytd).slice(3, 5)).toEqual(['2025', '2026'])
    })

    it('by month: the latest full month vs. its average', () => {
        expect(header(cards['by-month-bars'])).toEqual(['Sussex County · Fatalities by Month', 'Deaths per month, 2025–2026 · Nov 2026: 4, vs. 2 avg.'])
        expect(header(cards['by-month-bars-ped'])).toEqual(['Sussex County · Pedestrian Fatalities by Month', 'Pedestrian deaths per month, 2025–2026 · Nov 2026: 3, vs. 0 avg.'])
    })

    it('vs. homicides', () => {
        expect(header(cards['vs-homicides'])).toEqual(['New Jersey · Car Crash Deaths vs. Homicides', '2023–2024 · 2.7× as many traffic deaths as homicides in 2024'])
        expect(texts(cards['vs-homicides']).slice(-1)).toEqual(['NJ State Police data, 2023–2024'])
        expect(texts(cards['vs-homicides-fbi']).slice(-1)).toEqual(['NJ State Police data, 2024–2025 · 2025 homicides: FBI, preliminary'])
        expect([
            { year: 2024, deaths: 12, homicides: 0 },
            { year: 2024, deaths: 10, homicides: 25 },
        ].map(h => ratioText(h))).toEqual([
            '12 traffic deaths, no homicides in 2024',
            '2.5× as many homicides as traffic deaths in 2024',
        ])
    })

    it('vs. homicides, of the selected types', () => {
        expect(header(cards['vs-homicides-ped'])).toEqual(['Sussex County · Pedestrian Deaths vs. Homicides', '2023–2024 · 3.0× as many homicides as pedestrian deaths in 2024'])
        expect(texts(cards['vs-homicides-ped']).slice(3, 5)).toEqual(['Pedestrian deaths', 'Homicides'])
    })

    it('njdot: stacked by severity', () => {
        expect(header(cards.njdot)).toEqual(['New Jersey · Reported Crashes', 'Crashes reported to police, by severity, 2024–2025 · 2025: 260,897, 554 fatal'])
        expect(texts(cards.njdot).slice(3, 6)).toEqual(['Fatal', 'Injury', 'Other'])
        expect(texts(cards.njdot).slice(-1)).toEqual(['NJ DOT crash data, 2024–2025'])
        expect(header(cards['njdot-ped-cyc'])).toEqual(['New Jersey · Reported Crashes', 'Crashes involving a pedestrian or cyclist, by severity, 2024–2025 · 2025: 5,850, 170 fatal'])
    })

    it('stats: a row per year, latest first', () => {
        expect(texts(cards.stats).slice(1, -2)).toEqual([
            'Hardyston, Sussex County · Annual Statistics',
            'Crashes reported to police, and the people killed or injured in them',
            'Year', 'Crashes', 'Deaths', 'Serious injuries', 'Minor injuries', 'Other injuries',
            '2025', '214', '2', '5', '20', '40',
            '2024', '149', '0', '3', '15', '33',
        ])
        expect(texts(cards['stats-2024']).slice(9, -2)).toEqual(['2024', '149', '0', '3', '15', '33'])
    })
})

it('renders 1200×630 PNGs (written to `tmp/og/` for review)', async () => {
    const root = join(__dirname, '..', '..')
    await ensureWasm(readFileSync(join(root, 'node_modules/@resvg/resvg-wasm/index_bg.wasm')))
    const fonts = ['Inter-400.ttf', 'Inter-600.ttf'].map(f => new Uint8Array(readFileSync(join(root, 'public/_fonts', f))))
    const out = join(root, '..', 'tmp', 'og')
    mkdirSync(out, { recursive: true })
    for (const [name, svg] of Object.entries(cards)) {
        const png = svgToPng(svg, fonts)
        const dv = new DataView(png.buffer, png.byteOffset)
        expect([dv.getUint32(16), dv.getUint32(20)]).toEqual([1200, 630])
        writeFileSync(join(out, `fixture-${name}.png`), png)
    }
})
