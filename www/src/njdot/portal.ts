/** NJDOT Crash Data Portal exports (`portal-snapshots.parquet`, `njdot aashto portal-stats`) and their report
 *  histories (`portal-history/<year>.parquet`, `njdot aashto portal-history`), for `/njdot/portal`. */

const { floor, min } = Math

/** Each export's crashes per day and county (`njdot aashto portal-stats`). */
export const PORTAL_SNAPSHOTS = "/data/njdot/portal-snapshots.parquet"

export const DAY = 86400e3
/** Portal snapshots count as complete for a week with at least this share of last year's crashes. */
export const COMPLETE = 0.95
/** The last week charted: week 52 is a stub (Dec 31; Dec 30–31 in leap years), so a year's last bar would always look
 * short next to the year before's. */
export const LAST_WEEK = 51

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

export interface Completeness {
    /** The last week `cur` covers in full. */
    lastWeek: number
    /** Crashes per week. */
    curW: number[]
    prevW: number[] | null
    /** The last week, counting back from `lastWeek`, with at least `COMPLETE` of the year before's crashes; -1: none
     * has; null: no year before to compare with. */
    completeThrough: number | null
}

/** How far `cur`'s weeks have filled in, against `prev` (the year before). */
export function completeness(cur: Year, prev: Year | undefined): Completeness {
    const next = new Date(cur.last.getTime() + DAY)
    const lastWeek = min(LAST_WEEK, next.getUTCFullYear() > cur.year ? weekOf(cur.last) : weekOf(next) - 1)
    const curW = weekly(cur)
    const prevW = prev ? weekly(prev) : null
    let completeThrough: number | null = prevW ? -1 : null
    if (prevW) for (let w = lastWeek; w >= 0; w--) if (curW[w] >= COMPLETE * prevW[w]) { completeThrough = w; break }
    return { lastWeek, curW, prevW, completeThrough }
}
