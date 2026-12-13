/**
 * Card kinds → SVG, from loaded data (`data.ts`). Each mirrors its section on
 * the page: same data, colors and stacking order.
 */
import type { CC2MC2MN } from '../../src/county'
import type { Crash, Projected, YearDeaths } from './data'
import { SECTIONS } from '../../src/sections'
import { type CardView, scopeLabel, sectionTitle, START_YEAR, VICTIM_TYPES, type VictimType } from './routes'
import { BODY, card, type Column, legend, MUTED, stackedBars, table, W, PAD, type Series } from './svg'

/** As `FatalitiesPerYearPlot` stacks them, bottom to top. */
const STACK: VictimType[] = ['cyclist', 'driver', 'pedestrian', 'passenger']
/** `FatalitiesPerYearPlot` `COLORS` / `PROJECTED_COLORS`. */
const COLORS: Record<VictimType, string> = { cyclist: '#7c5295', driver: '#a94c9a', pedestrian: '#d85a6a', passenger: '#f08030' }
const PROJECTED: Record<VictimType, string> = { cyclist: '#a888c8', driver: '#c890b8', pedestrian: '#e8a0a8', passenger: '#f5c080' }
const UNKNOWN = '#6e7681'
const PLURAL: Record<VictimType, string> = { driver: 'Drivers', passenger: 'Passengers', pedestrian: 'Pedestrians', cyclist: 'Cyclists' }
export const SINGULAR: Record<VictimType, string> = { driver: 'driver', passenger: 'passenger', pedestrian: 'pedestrian', cyclist: 'cyclist' }

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** `2026-12-11` (or a longer timestamp) → `Dec 11, 2026`. */
export function longDate(ymd: string): string {
    const [y, m, d] = ymd.slice(0, 10).split('-').map(Number)
    return `${MONTHS[m - 1]} ${d}, ${y}`
}

/** `2026-12-09 17:35:00` → `Dec 9, 2026`, or `Dec 9` when `year` is the current one. */
export function crashDate(dt: string, curYear: number): string {
    const [y, m, d] = dt.slice(0, 10).split('-').map(Number)
    return y === curYear ? `${MONTHS[m - 1]} ${d}` : `${MONTHS[m - 1]} ${d}, ${y}`
}

/** `1 pedestrian`; `1 driver, 2 passengers`; `3 killed` when no victim type was recorded. */
export function victims(c: Crash): string {
    const parts = VICTIM_TYPES.filter(t => c.deaths[t] > 0).map(t => `${c.deaths[t]} ${SINGULAR[t]}${c.deaths[t] > 1 ? 's' : ''}`)
    return parts.length ? parts.join(', ') : `${c.killed} killed`
}

export interface PerYear {
    years: YearDeaths[]
    /** This year's projected full-year deaths per type; null: none. */
    projected: Projected | null
    curYear: number
    /** NJSP feed date, `YYYY-MM-DD`. */
    asOf: string
}

export interface Recent {
    crashes: Crash[]
    cc2mc2mn: CC2MC2MN
    curYear: number
    asOf: string
}

/** "Sussex County · YTD Deaths": the scope, and the section's title as the page heads it (none for the summary). */
export const title = (v: CardView) => {
    const where = scopeLabel(v.scope)
    const section = v.kind === 'summary' ? null : SECTIONS.find(s => s.id === v.kind)
    const what = section ? sectionTitle(section, v.filters.types) : null
    return what ? `${where} · ${what}` : where
}

export const njspSource = (asOf: string) => `NJ State Police data through ${longDate(asOf)}`

export const yearSpan = (v: CardView, curYear: number): [number, number] => v.filters.years ?? [START_YEAR, curYear]

const list = (conj: string) => (xs: string[]) => xs.length === 1 ? xs[0] : `${xs.slice(0, -1).join(', ')} ${conj} ${xs[xs.length - 1]}`
const andList = list('and')
export const orList = list('or')

/** "Deaths"; "Pedestrian and cyclist deaths". */
export function deathsNoun(v: CardView): string {
    const ts = v.filters.types
    if (!ts) return 'Deaths'
    const s = andList(ts.map(t => SINGULAR[t]))
    return `${s[0].toUpperCase()}${s.slice(1)} deaths`
}

interface Chart {
    bars: Parameters<typeof stackedBars>[0]
    legend: { label: string; color: string }[]
    /** "12 so far in 2026, ~14 projected (12–16)", when the span includes this year. */
    thisYear: string | null
}

/** ", ~14 projected (12–16)", as the page: the range is the 80% one for all types, or for the one type `?t=` keeps
 * (none for other subsets); nothing when there's no remainder or the range is wider than the projection itself. */
export function projectedText(p: Projected | null, types: VictimType[], all: boolean, total: number, rest: number): string {
    if (!p || rest <= 0) return ''
    const r = all ? p.range.deaths : types.length === 1 ? p.range[types[0]] : null
    const [lo, hi] = r ? [Math.min(r[0], total), Math.max(r[1], total)] : [total, total]
    if (hi - lo > total) return ''
    const fmt = (n: number) => n.toLocaleString('en-US')
    return `, ~${fmt(total)} projected${hi > lo ? ` (${fmt(lo)}–${fmt(hi)})` : ''}`
}

/** The per-year stacked bars, as `FatalitiesPerYearPlot` draws them: victim types (only those `?t=` keeps), any
 * deaths of unrecorded type, and this year's projected remainder above it, lighter. */
function perYearChart(v: CardView, d: PerYear): Chart {
    const [y0, y1] = yearSpan(v, d.curYear)
    const types = STACK.filter(t => !v.filters.types || v.filters.types.includes(t))
    const byYear = new Map(d.years.map(y => [y.year, y]))
    const xs = Array.from({ length: y1 - y0 + 1 }, (_, i) => y0 + i)
    const val = (year: number, t: VictimType) => byYear.get(year)?.[t] ?? 0
    const series: Series[] = types.map(t => ({ label: PLURAL[t], color: COLORS[t], values: xs.map(x => val(x, t)) }))
    if (!v.filters.types) {
        const unknown = xs.map(x => {
            const y = byYear.get(x)
            return y ? Math.max(0, y.total - VICTIM_TYPES.reduce((s, t) => s + y[t], 0)) : 0
        })
        if (unknown.some(u => u > 0)) series.unshift({ label: 'Unknown', color: UNKNOWN, values: unknown })
    }
    const cur = xs.indexOf(d.curYear)
    const caps: Series[] = cur >= 0 && d.projected
        ? types.map(t => ({
            label: `${PLURAL[t]} (projected)`,
            color: PROJECTED[t],
            values: xs.map((_, i) => i === cur ? Math.max(0, d.projected![t] - val(d.curYear, t)) : 0),
        }))
        : []
    const actual = (i: number) => series.reduce((s, ser) => s + ser.values[i], 0)
    const rest = cur >= 0 ? caps.reduce((s, c) => s + c.values[cur], 0) : 0
    const thisYear = cur >= 0 ? `${actual(cur).toLocaleString('en-US')} so far in ${d.curYear}${projectedText(d.projected, types, v.filters.types === null, actual(cur) + rest, rest)}` : null
    const every = xs.length > 14 ? 5 : xs.length > 8 ? 2 : 1
    return {
        bars: {
            x: xs,
            series,
            caps,
            // The first and last years, and every `every`th between, but none crowding those two.
            xLabel: (x, i) => i === 0 || i === xs.length - 1 || (x % every === 0 && x - y0 >= every / 2 && y1 - x >= every / 2) ? `'${String(x).slice(2)}` : null,
            // As the page: this year's label is the projected total, starred.
            barLabel: i => {
                const proj = i === cur ? rest : 0
                const total = actual(i) + proj
                return total > 0 ? `${total.toLocaleString('en-US')}${proj > 0 ? '*' : ''}` : null
            },
        },
        // As the page's legend: types in stack order (bottom first), then any unknown.
        legend: [...series.filter(s => s.label !== 'Unknown'), ...series.filter(s => s.label === 'Unknown')].map(s => ({ label: s.label, color: s.color })),
        thisYear,
    }
}

export function perYearCard(v: CardView, d: PerYear): string {
    const [y0, y1] = yearSpan(v, d.curYear)
    const c = perYearChart(v, d)
    const subtitle = [`${deathsNoun(v)} by victim type, ${y0}–${y1}`, c.thisYear].filter(Boolean).join(' · ')
    const top = BODY.y + 12
    return card(
        { title: title(v), subtitle, source: njspSource(d.asOf) },
        legend(c.legend, W - PAD, top) + stackedBars(c.bars, BODY.x, top + 22, BODY.w, BODY.y + BODY.h - top - 22),
    )
}

/** "Hardyston Twsp" (in a county or muni scope); "Hardyston Twsp, Sussex" (statewide). */
function place(c: Crash, v: CardView, cc2mc2mn: CC2MC2MN): string {
    const county = cc2mc2mn[c.cc]
    const muni = county?.mc2mn[c.mc] ?? `#${c.mc}`
    return v.scope.cc === null && county ? `${muni}, ${county.cn}` : muni
}

type Field = 'date' | 'place' | 'killed' | 'location'

/** The crash table's columns and rows. A municipality's page has no place column: it would repeat its name. */
function crashTable(v: CardView, d: Recent, fields: Field[], limit: number): { cols: Column[]; rows: string[][] } {
    const fs = fields.filter(f => f !== 'place' || v.scope.mc === null)
    const header: Record<Field, string> = { date: 'Date', place: v.scope.cc === null ? 'Place' : 'Municipality', killed: 'Killed', location: 'Location' }
    const cell: Record<Field, (c: Crash) => string> = {
        date: c => crashDate(c.dt, d.curYear),
        place: c => place(c, v, d.cc2mc2mn),
        killed: victims,
        location: c => c.location ?? '',
    }
    return {
        cols: fs.map(f => ({ header: header[f] })),
        rows: d.crashes.slice(0, limit).map(c => fs.map(f => cell[f](c))),
    }
}

export const CRASH_ROWS = 8

export function crashesCard(v: CardView, d: Recent): string {
    const { cols, rows } = crashTable(v, d, ['date', 'place', 'killed', 'location'], CRASH_ROWS)
    const body = rows.length ? table(cols, rows, BODY.x, BODY.y, BODY.w, 23, 43) : ''
    const subtitle = !d.crashes.length ? 'No fatal crashes reported'
        : v.filters.types ? `Crashes that killed a ${orList(v.filters.types.map(t => SINGULAR[t]))}, latest first`
        : 'Latest first'
    return card({ title: title(v), subtitle, source: njspSource(d.asOf) }, body)
}

export const SUMMARY_ROWS = 7

/** The scope at a glance, as the homepage mosaic: deaths per year (left), the latest fatal crashes (right). */
export function summaryCard(v: CardView, d: PerYear & Recent): string {
    const [y0, y1] = yearSpan(v, d.curYear)
    const c = perYearChart(v, d)
    const gap = 40
    const leftW = 560
    const rightX = BODY.x + leftW + gap
    const rightW = BODY.x + BODY.w - rightX
    // A municipality's summary shows each crash's location in place of its (own) name.
    const { cols, rows } = crashTable(v, d, v.scope.mc === null ? ['date', 'place', 'killed'] : ['date', 'killed', 'location'], SUMMARY_ROWS)
    const subtitle = [`${deathsNoun(v)} per year, ${y0}–${y1}`, c.thisYear].filter(Boolean).join(' · ')
    const body = stackedBars(c.bars, BODY.x, BODY.y + 8, leftW, BODY.h - 8, 15)
        + (rows.length ? table(cols, rows, rightX, BODY.y + 2, rightW, 19, 41) : '')
        + (rows.length ? '' : `<text x="${rightX}" y="${BODY.y + 24}" font-family="Inter" font-size="19" fill="${MUTED}">No fatal crashes reported</text>`)
    return card({ title: title(v), subtitle, source: njspSource(d.asOf) }, body)
}
