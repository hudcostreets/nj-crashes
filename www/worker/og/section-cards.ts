/**
 * The cards for the page's other sections: YTD deaths, deaths vs. homicides,
 * deaths by month (NJSP), reported crashes and annual statistics (NJ DOT).
 * Each mirrors its section's default view (`src/njsp/*Plot.tsx`,
 * `src/njdot/CrashPlot.tsx`, `src/tables/YearStatsSection.tsx`).
 */
import type { HomicideYear, MonthYear, Projected, SeverityYear, YearStats, YtdYear } from './data'
import { type DailyFatalities, trailing365Series } from '../../src/njsp/trailing365'
import { deathsNoun, longDate, MONTHS, njspSource, orList, SINGULAR, title, yearSpan } from './cards'
import { type CardView, VICTIM_TYPES } from './routes'
import {
    BODY, card, type Column, colorAt, type ColorScale, fmt, groupedBars, legend, type Line, lineChart, PAD,
    rampLegend, stackedBars, table, W,
} from './svg'

/** `src/lib/colorscales.ts` `INFERNO`, the YTD and by-month plots' default year colors. */
const INFERNO: ColorScale = [[0, '#d070d0'], [0.2, '#b84090'], [0.4, '#cc4778'], [0.6, '#ed6925'], [0.8, '#f9b621'], [1, '#fcffa4']]

/** A year's color, as those plots compute it: its place in `[first, last + 1)`. */
const yearColor = (year: number, first: number, last: number) => colorAt(INFERNO, (year - first) / (last + 1 - first))

const yy = (year: number) => `'${String(year).slice(2)}`

/** `2026-12-11` → 345. */
export function dayOfYear(ymd: string): number {
    const [y, m, d] = ymd.slice(0, 10).split('-').map(Number)
    return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(y, 0, 0)) / 86400000)
}

const TOP = BODY.y + 12

export interface Ytd {
    years: YtdYear[]
    curYear: number
    /** NJSP feed date, `YYYY-MM-DD`. */
    asOf: string
    /** The last-365-day and prior counts, from `projected.csv`. */
    projected: Projected | null
}

/** `YtdYear`s' running totals → one row per day with deaths, as `ytd.parquet` gives the page. */
export function dailyRows(years: YtdYear[]): DailyFatalities[] {
    return years.flatMap(y => y.days.map((day, i) => ({ year: y.year, day_of_year: day, fatalities: y.cum[i] - (i ? y.cum[i - 1] : 0) })))
}

/** As `YtdDeathsPlot`'s default ("Last 12 mo") view: for each year, the running total over the 365 days to the feed
 * date's month and day; this year bold. */
export function ytdCard(v: CardView, d: Ytd): string {
    const [y0, y1] = yearSpan(v, d.curYear)
    const [ay, am, ad] = d.asOf.split('-').map(Number)
    const { xDates, series } = trailing365Series(dailyRows(d.years), new Date(ay, am - 1, ad))
    const shown = series.filter(s => s.year >= y0 && s.year <= y1)
    // Colored over the windows shown, as the page's: the first needs the year before it.
    const first = Math.max(y0, shown[0]?.year ?? y0)
    const lines: Line[] = shown.map(s => ({
        points: s.cumulative.flatMap((c, k) => k && s.daily[k] ? [[k, s.cumulative[k - 1]], [k, c]] as [number, number][] : [[k, c] as [number, number]]),
        color: yearColor(s.year, first, y1),
        width: s.year === d.curYear ? 4 : 2,
    }))
    // This year on top.
    lines.sort((a, b) => a.width - b.width)
    const xLabels = xDates.flatMap((iso, k) => iso.endsWith('-15') ? [{ at: k, label: MONTHS[Number(iso.slice(5, 7)) - 1] }] : [])
    const types = v.filters.types ?? VICTIM_TYPES
    const sum = (c: Record<string, number>) => types.reduce((s, t) => s + c[t], 0)
    const vs = d.projected ? `${sum(d.projected.trailing).toLocaleString('en-US')} in the last 12 months, ${sum(d.projected.prior).toLocaleString('en-US')} in the 12 before` : null
    const to = longDate(d.asOf).replace(/, \d+$/, '')
    const subtitle = [`${deathsNoun(v)} in the 365 days to ${to}, ${first < y1 ? `${first}–${y1}` : y1}`, vs].filter(Boolean).join(' · ')
    return card(
        { title: title(v), subtitle, source: njspSource(d.asOf) },
        rampLegend(INFERNO, String(first), String(y1), W - PAD, TOP)
        + lineChart({ lines, xMax: xDates.length - 1, xLabels }, BODY.x, TOP + 22, BODY.w, BODY.y + BODY.h - TOP - 22),
    )
}

export interface ByMonth {
    years: MonthYear[]
    curYear: number
    asOf: string
}

/** As `FatalitiesByMonthBarsPlot`: per month, a bar for each year, colored by year. */
export function byMonthCard(v: CardView, d: ByMonth): string {
    const [y0, y1] = yearSpan(v, d.curYear)
    const years = d.years.filter(y => y.year >= y0 && y.year <= y1)
    // The latest full month, against the same month in the years before it.
    const [ay, am] = d.asOf.split('-').map(Number)
    const [ly, lm] = am === 1 ? [ay - 1, 12] : [ay, am - 1]
    const latest = years.find(y => y.year === ly)?.months[lm - 1]
    const prior = years.filter(y => y.year < ly).map(y => y.months[lm - 1] ?? 0)
    const avg = prior.length ? prior.reduce((a, b) => a + b, 0) / prior.length : null
    const detail = latest != null && avg !== null ? `${MONTHS[lm - 1]} ${ly}: ${latest}, vs. ${Math.round(avg)} avg.` : null
    const subtitle = [`${deathsNoun(v)} per month, ${y0}–${y1}`, detail].filter(Boolean).join(' · ')
    return card(
        { title: title(v), subtitle, source: njspSource(d.asOf) },
        rampLegend(INFERNO, String(y0), String(y1), W - PAD, TOP)
        + groupedBars({
            groups: MONTHS,
            series: years.map(y => ({ label: String(y.year), color: yearColor(y.year, y0, y1), values: y.months })),
        }, BODY.x, TOP + 22, BODY.w, BODY.y + BODY.h - TOP - 22),
    )
}

/** `HomicidesComparisonPlot`'s colors. */
const TRAFFIC = '#e06080'
const HOMICIDE = '#60a0e0'

export interface Homicides {
    years: HomicideYear[]
    curYear: number
    asOf: string
}

/** "2.1× as many traffic deaths as homicides in 2024"; `deaths` names them ("pedestrian deaths"). */
export function ratioText(h: HomicideYear, deaths = 'traffic deaths'): string {
    if (!h.homicides) return `${h.deaths} ${deaths}, no homicides in ${h.year}`
    const r = h.deaths / h.homicides
    return r >= 1
        ? `${r.toFixed(1)}× as many ${deaths} as homicides in ${h.year}`
        : `${(1 / r).toFixed(1)}× as many homicides as ${deaths} in ${h.year}`
}

/** As `HomicidesComparisonPlot` (NJSP): traffic deaths and homicides per year, side by side. */
export function homicidesCard(v: CardView, d: Homicides): string {
    const [y0, y1] = yearSpan(v, d.curYear)
    const years = d.years.filter(y => y.year >= y0 && y.year <= y1)
    const first = years[0]?.year
    const last = years[years.length - 1]
    const every = years.length > 14 ? 5 : years.length > 8 ? 2 : 1
    // "Traffic deaths", or the types': "Pedestrian and cyclist deaths".
    const deaths = v.filters.types ? deathsNoun(v) : 'Traffic deaths'
    const subtitle = last ? `${first}–${last.year} · ${ratioText(last, deaths.toLowerCase())}` : 'No data'
    const fbi = years.filter(y => y.fbi).map(y => y.year)
    const source = last
        ? `NJ State Police data, ${first}–${last.year}${fbi.length ? ` · ${fbi.join(', ')} homicides: FBI, preliminary` : ''}`
        : 'NJ State Police data'
    return card(
        { title: title(v), subtitle, source },
        legend([{ label: deaths, color: TRAFFIC }, { label: 'Homicides', color: HOMICIDE }], W - PAD, TOP)
        + groupedBars({
            groups: years.map((y, i) => i === 0 || i === years.length - 1 || (y.year % every === 0 && y.year - first >= every / 2 && last.year - y.year >= every / 2) ? yy(y.year) : null),
            series: [
                { label: deaths, color: TRAFFIC, values: years.map(y => y.deaths) },
                { label: 'Homicides', color: HOMICIDE, values: years.map(y => y.homicides) },
            ],
        }, BODY.x, TOP + 22, BODY.w, BODY.y + BODY.h - TOP - 22),
    )
}

/** `src/njdot/data.ts` `SeverityColorsDark` and `SeverityLabels`, stacked fatal, injury, other (bottom up). */
const SEVERITIES = [
    { key: 'f', label: 'Fatal', color: '#EF553B' },
    { key: 'i', label: 'Injury', color: '#FFA500' },
    { key: 'p', label: 'Other', color: '#D4C870' },
] as const

export interface Njdot {
    years: SeverityYear[]
    curYear: number
}

const njdotSource = (first: number, last: number) => `NJ DOT crash data, ${first}–${last}`

/** "Crashes reported to police"; "Crashes involving a pedestrian or cyclist". */
const crashesNoun = (v: CardView) => v.filters.types
    ? `Crashes involving a ${orList(v.filters.types.map(t => SINGULAR[t]))}`
    : 'Crashes reported to police'

/** As `CrashPlot`'s default view: crashes per year, stacked by severity. */
export function njdotCard(v: CardView, d: Njdot): string {
    const [y0, y1] = yearSpan(v, d.curYear)
    const years = d.years.filter(y => y.year >= y0 && y.year <= y1)
    if (!years.length) return card({ title: title(v), subtitle: 'No crashes reported', source: 'NJ DOT crash data' }, '')
    const first = years[0].year
    const last = years[years.length - 1]
    const xs = years.map(y => y.year)
    const every = xs.length > 14 ? 5 : xs.length > 8 ? 2 : 1
    const total = (y: SeverityYear) => y.f + y.i + y.p
    const subtitle = `${crashesNoun(v)}, by severity, ${first}–${last.year} · ${last.year}: ${total(last).toLocaleString('en-US')}, ${last.f.toLocaleString('en-US')} fatal`
    return card(
        { title: title(v), subtitle, source: njdotSource(first, last.year) },
        legend(SEVERITIES.map(s => ({ label: s.label, color: s.color })), W - PAD, TOP)
        + stackedBars({
            x: xs,
            series: SEVERITIES.map(s => ({ label: s.label, color: s.color, values: years.map(y => y[s.key]) })),
            xLabel: (x, i) => i === 0 || i === xs.length - 1 || (x % every === 0 && x - first >= every / 2 && last.year - x >= every / 2) ? yy(x) : null,
            barLabel: i => fmt(total(years[i])),
        }, BODY.x, TOP + 22, BODY.w, BODY.y + BODY.h - TOP - 22),
    )
}

export const STATS_ROWS = 8

/** As `YearStatsSection`: the latest years' crashes, and people killed or injured (in `?y=`'s range). */
export function statsCard(v: CardView, d: { years: YearStats[]; curYear: number }): string {
    const [y0, y1] = yearSpan(v, d.curYear)
    const inRange = d.years.filter(y => y.year >= y0 && y.year <= y1)
    const years = inRange.slice(0, STATS_ROWS)
    if (!years.length) return card({ title: title(v), subtitle: 'No crashes reported', source: 'NJ DOT crash data' }, '')
    const n = (x: number) => x.toLocaleString('en-US')
    const cols: Column[] = [
        { header: 'Year' },
        { header: 'Crashes', align: 'end' },
        { header: 'Deaths', align: 'end' },
        { header: 'Serious injuries', align: 'end' },
        { header: 'Minor injuries', align: 'end' },
        { header: 'Other injuries', align: 'end' },
    ]
    const rows = years.map(y => [String(y.year), n(y.crashes), n(y.killed), n(y.serious), n(y.minor), n(y.other)])
    const first = inRange[inRange.length - 1].year
    return card(
        { title: title(v), subtitle: 'Crashes reported to police, and the people killed or injured in them', source: njdotSource(first, years[0].year) },
        table(cols, rows, BODY.x, BODY.y, BODY.w, 22, 40),
    )
}
