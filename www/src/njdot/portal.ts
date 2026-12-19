/** NJDOT Crash Data Portal exports (`portal-snapshots.parquet`, `njdot aashto portal-stats`) and their report
 *  histories (`portal-history/<year>.parquet`, `njdot aashto portal-history`), for `/njdot/portal`. */

const { floor } = Math

export const DAY = 86400e3

export type SnapRow = {
    fetched: string
    date: Date | string | number
    cc: number
    crashes: number
    fatal: number
    deaths: number
    injury: number
}

/** `njdot aashto portal-history`: the change each week's verified report versions make to a day's and county's counts. */
export type HistRow = {
    date: Date | string | number
    cc: number | null
    /** The Sunday ending the week the versions were verified. */
    verified: Date | string | number
    crashes: number
    fatal: number
    deaths: number
    injury: number
}

export type Year = {
    year: number
    /** The export's fetch time; for an "as of" view, the as-of date. */
    fetched: string
    /** Rebuilt from the export's report history, as of `fetched`. */
    asOf?: boolean
    crashes: number
    fatal: number
    last: Date
    rows: (SnapRow & { d: Date })[]
}

export const toDate = (d: Date | string | number) =>
    d instanceof Date ? d : typeof d === "number" ? new Date(d) : new Date(`${d}T00:00:00Z`)
const dayOfYear = (d: Date) => floor((d.getTime() - Date.UTC(d.getUTCFullYear(), 0, 1)) / DAY)
/** Week of the year: week 0 is Jan 1–7, so a week covers the same days every year. */
export const weekOf = (d: Date) => floor(dayOfYear(d) / 7)
export const weekStart = (year: number, week: number) => new Date(Date.UTC(year, 0, 1 + 7 * week))
export const isoDay = (d: Date | string | number) => toDate(d).toISOString().slice(0, 10)

/** Each year's latest snapshot. */
export function latestByYear(data: SnapRow[]): Map<number, Year> {
    const years = new Map<number, Year>()
    for (const r of data) {
        const d = toDate(r.date)
        const year = d.getUTCFullYear()
        let y = years.get(year)
        if (y && y.fetched > r.fetched) continue
        if (!y || y.fetched < r.fetched) {
            y = { year, fetched: r.fetched, crashes: 0, fatal: 0, last: d, rows: [] }
            years.set(year, y)
        }
        y.crashes += Number(r.crashes)
        y.fatal += Number(r.fatal)
        if (d > y.last) y.last = d
        y.rows.push({ ...r, d })
    }
    return years
}

/** `year` as of `at` (`YYYY-MM-DD`): its history's changes verified by then, summed per day and county. */
export function asOfYear(year: number, hist: HistRow[], at: string): Year {
    const byKey = new Map<string, SnapRow & { d: Date }>()
    for (const h of hist) {
        if (isoDay(h.verified) > at) continue
        const d = toDate(h.date)
        const k = `${d.getTime()} ${h.cc}`
        const r = byKey.get(k) ?? { fetched: at, date: d, d, cc: Number(h.cc), crashes: 0, fatal: 0, deaths: 0, injury: 0 }
        r.crashes += Number(h.crashes)
        r.fatal += Number(h.fatal)
        r.deaths += Number(h.deaths)
        r.injury += Number(h.injury)
        byKey.set(k, r)
    }
    const rows = [...byKey.values()].filter(r => r.crashes || r.fatal || r.deaths || r.injury)
    const last = rows.reduce((m, r) => r.crashes && r.d > m ? r.d : m, new Date(Date.UTC(year, 0, 1)))
    return {
        year, fetched: at, asOf: true, rows, last,
        crashes: rows.reduce((s, r) => s + r.crashes, 0),
        fatal: rows.reduce((s, r) => s + r.fatal, 0),
    }
}

/** Crashes per week of the year, optionally for one county. */
export function weekly(y: Year, cc?: number): number[] {
    const n = new Array(53).fill(0)
    for (const r of y.rows) if (cc === undefined || r.cc === cc) n[weekOf(r.d)] += Number(r.crashes)
    return n
}
