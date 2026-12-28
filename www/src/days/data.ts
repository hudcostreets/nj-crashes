/** NJDOT crashes by day and hour (the cube's statewide `d.parquet` files, `njdot cube build`), summed into daily series,
 *  baselines and the cells of a days × years grid (`specs/day-of-year-views.md`). */
import type { Condition, Severity, VictimType } from "@/src/njdot/data"
import { dateCol, epochDay, fromEpochDay, isLeap, weekCol } from "./dates"

/** A `d.parquet` row: `n` crashes with at least one unit of `val`, `k` units, on day `y-m-d` in hour `h` (0–23). */
export type DayRow = { val: string, y: number, m: number, d: number, h: number, s: Severity, n: number, k: number }

export type Unit = "crashes" | "people"

export type DayQuery = {
    unit: Unit
    /** Crashes: their severities. */
    sev: Severity[]
    /** Crashes: `null` for all, else those with at least one person in this role. */
    role: VictimType | null
    /** People: roles and conditions (the `victim` dim's codes are their pairs, e.g. `pf`, pedestrians killed). */
    roles: VictimType[]
    conds: Condition[]
    /** Hours `[from, to)`, 0–24. */
    hours: [number, number]
}

/** The cube dim a query reads: crashes from `all` (or `role`, for crashes involving one), people from `victim`. */
export const dayDim = (q: Pick<DayQuery, "unit" | "role">) => q.unit === "people" ? "victim" : q.role ? "role" : "all"
export const dayFile = (q: Pick<DayQuery, "unit" | "role">) => `/data/njdot/cube/${dayDim(q)}/d.parquet`

/** Whether a row counts toward a query (of the dim `dayDim` names), and its contribution. */
export function rowValue(r: DayRow, q: DayQuery, hours = q.hours): number {
    if (r.h < hours[0] || r.h >= hours[1]) return 0
    if (q.unit === "people") {
        const [role, cond] = r.val as unknown as [VictimType, Condition]
        return q.roles.includes(role) && q.conds.includes(cond) ? r.k : 0
    }
    if (!q.sev.includes(r.s)) return 0
    if (q.role && r.val !== q.role) return 0
    return r.n
}

/** Values per day, `v[i]` for epoch day `e0 + i`, from Jan 1 of the first year to Dec 31 of the last. Days without
 *  rows are 0. */
export type Series = { e0: number, y0: number, y1: number, v: Float64Array }

export function dailySeries(rows: readonly DayRow[], q: DayQuery, hours = q.hours): Series | null {
    if (!rows.length) return null
    let y0 = Infinity, y1 = -Infinity
    for (const r of rows) {
        if (r.y < y0) y0 = r.y
        if (r.y > y1) y1 = r.y
    }
    const e0 = epochDay(y0, 1, 1)
    const v = new Float64Array(epochDay(y1 + 1, 1, 1) - e0)
    for (const r of rows) {
        const x = rowValue(r, q, hours)
        if (x) v[epochDay(r.y, r.m, r.d) - e0] += x
    }
    return { e0, y0, y1, v }
}

/** Mean per day over epoch days `[a, b]` (inclusive), clipped to the series; `undefined` if none are in it. */
export function meanOver(s: Series, a: number, b: number): number | undefined {
    const i0 = Math.max(a - s.e0, 0), i1 = Math.min(b - s.e0, s.v.length - 1)
    if (i1 < i0) return undefined
    let t = 0
    for (let i = i0; i <= i1; i++) t += s.v[i]
    return t / (i1 - i0 + 1)
}

export type Norm = "count" | "year" | "local"
export const NORMS: Norm[] = ["count", "year", "local"]
/** The local baseline's reach: the same days of the week, this many weeks either side. */
export const LOCAL_WEEKS = 4

/** The baseline for days `[a, b]`: their year's mean per day (`year`), or the mean per day of the same weekdays in the
 *  `LOCAL_WEEKS` weeks before and after (`local`: the span shifted ±7, ±14, … days, so it removes the weekly cycle and
 *  most of the seasonal one). */
export function baseline(s: Series, a: number, b: number, norm: Exclude<Norm, "count">): number | undefined {
    if (norm === "year") {
        const { y } = fromEpochDay(a)
        return meanOver(s, epochDay(y, 1, 1), epochDay(y, 12, 31))
    }
    const means: number[] = []
    for (let w = 1; w <= LOCAL_WEEKS; w++) {
        for (const sh of [-7 * w, 7 * w]) {
            if (a + sh < s.e0 || b + sh >= s.e0 + s.v.length) continue
            means.push(meanOver(s, a + sh, b + sh)!)
        }
    }
    return means.length ? means.reduce((x, y) => x + y, 0) / means.length : undefined
}

export type Align = "date" | "weekday"
export type Bin = "day" | "week"

/** One cell of the grid: days `[e0, e1]` of year `y`, their mean per day, and its baseline (with `norm`). */
export type Cell = { y: number, col: number, e0: number, e1: number, value: number, base?: number }

/** A day's column: by date (`dateCol`, Feb 29 its own) or weekday (`weekCol`); `week` bins group 7 columns. */
export function colOf(e: number, align: Align, bin: Bin): number {
    const { m, d } = fromEpochDay(e)
    const c = align === "date" ? dateCol(m, d) : weekCol(e)
    return bin === "week" ? Math.floor(c / 7) : c
}

/** Columns in a row: by date, 366 days (53 weeks, the last of 1 or 2 days); by weekday, 372 (a leap year starting on a
 *  Saturday ends in column 6 + 365), 54 weeks. */
export const numCols = (align: Align, bin: Bin) =>
    align === "date" ? (bin === "week" ? 53 : 366) : (bin === "week" ? 54 : 372)

/** The grid's rows (one per year, `y0` first) of cells; `null` where a column has no day (Feb 29 in other years, the
 *  ends of weekday-aligned rows). */
export function gridCells(s: Series, align: Align, bin: Bin, norm: Norm): (Cell | null)[][] {
    const ncols = numCols(align, bin)
    const rows: (Cell | null)[][] = []
    for (let y = s.y0; y <= s.y1; y++) {
        const row: (Cell | null)[] = Array(ncols).fill(null)
        const sums: number[] = Array(ncols).fill(0), counts: number[] = Array(ncols).fill(0)
        const firsts: number[] = Array(ncols).fill(Infinity), lasts: number[] = Array(ncols).fill(-Infinity)
        const ndays = isLeap(y) ? 366 : 365
        const jan1 = epochDay(y, 1, 1)
        for (let e = jan1; e < jan1 + ndays; e++) {
            const c = colOf(e, align, bin)
            sums[c] += s.v[e - s.e0]
            counts[c]++
            firsts[c] = Math.min(firsts[c], e)
            lasts[c] = Math.max(lasts[c], e)
        }
        for (let c = 0; c < ncols; c++) {
            if (!counts[c]) continue
            const cell: Cell = { y, col: c, e0: firsts[c], e1: lasts[c], value: sums[c] / counts[c] }
            if (norm !== "count") cell.base = baseline(s, cell.e0, cell.e1, norm)
            row[c] = cell
        }
        rows.push(row)
    }
    return rows
}

/** The weeks around a date in each year: `totals[w + n]` sums days `anchor(y) + 7w` … `+ 7w + 6` over the `years` the
 *  whole span (weeks −n…n) fits in the series, which are also returned. */
export function weeksAround(s: Series, years: number[], anchor: (y: number) => number, n: number): { totals: number[], years: number[] } {
    const totals: number[] = Array(2 * n + 1).fill(0)
    const used = years.filter(y => anchor(y) - 7 * n >= s.e0 && anchor(y) + 7 * n + 6 < s.e0 + s.v.length)
    for (const y of used) {
        const a = anchor(y) - s.e0
        for (let w = -n; w <= n; w++) {
            for (let d = 0; d < 7; d++) totals[w + n] += s.v[a + 7 * w + d]
        }
    }
    return { totals, years: used }
}

/** Each day around a date, averaged over years: `means[i + n]` is day `anchor(y) + i`'s mean over the `years` the span
 *  (−n…n) fits in the series, which are also returned. */
export function daysAround(s: Series, years: number[], anchor: (y: number) => number, n: number): { means: number[], years: number[] } {
    const used = years.filter(y => anchor(y) - n >= s.e0 && anchor(y) + n < s.e0 + s.v.length)
    const means: number[] = Array(2 * n + 1).fill(0)
    for (const y of used) {
        const a = anchor(y) - s.e0
        for (let i = -n; i <= n; i++) means[i + n] += s.v[a + i] / used.length
    }
    return { means, years: used }
}
