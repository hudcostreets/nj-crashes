/** NJDOT crashes by day and hour (the cube's statewide `d.parquet` files, `njdot cube build`), summed into daily series,
 *  baselines and the cells of a days × years grid (`specs/day-of-year-views.md`). */
import { type Condition, type MeasureKind, type Severity, type VictimType, VictimTypes } from "@/src/njdot/data"
import { dateCol, epochDay, fromEpochDay, isLeap, MONTHS, MOVING_DAYS, type MovingDay, weekCol, weekday } from "./dates"

const { floor } = Math

/** A `d.parquet` row: `n` crashes with at least one unit of `val`, `k` units, on day `y-m-d` in hour `h` (0–23). */
export type DayRow = { val: string, y: number, m: number, d: number, h: number, s: Severity, n: number, k: number }

/** What's counted, as `CrashPlot`'s "Count" and filters (`MeasureControls`) mean it. */
export type DayQuery = {
    measure: MeasureKind
    /** Crash severities, for every measure. */
    sev: Severity[]
    /** People: who's counted. Crashes: those involving someone of these types (each crash once per type it involves);
     *  all of them: every crash. Vehicles: unused. */
    types: VictimType[]
    /** People: their conditions (the `victim` dim's codes pair them with types, e.g. `pf`, pedestrians killed). */
    conds: Condition[]
    /** Hours `[from, to)`, 0–24. */
    hours: [number, number]
}

const allTypes = (q: Pick<DayQuery, "types">) => VictimTypes.every(t => q.types.includes(t))

/** The cube dim a query reads: people from `victim`, vehicles from `total` (`tv`), crashes from `all` (or `role`, for
 *  crashes involving some types). */
export const dayDim = (q: Pick<DayQuery, "measure" | "types">) =>
    q.measure === "people" ? "victim" : q.measure === "vehicles" ? "total" : allTypes(q) ? "all" : "role"
export const dayFile = (q: Pick<DayQuery, "measure" | "types">) => `/data/njdot/cube/${dayDim(q)}/d.parquet`

/** A row's contribution to a query (rows of the dim `dayDim` names). */
export function rowValue(r: DayRow, q: DayQuery, hours = q.hours): number {
    if (r.h < hours[0] || r.h >= hours[1]) return 0
    if (!q.sev.includes(r.s)) return 0
    if (q.measure === "people") {
        const [role, cond] = r.val as unknown as [VictimType, Condition]
        return q.types.includes(role) && q.conds.includes(cond) ? r.k : 0
    }
    if (q.measure === "vehicles") return r.val === "tv" ? r.k : 0
    if (allTypes(q)) return r.n
    return q.types.includes(r.val as VictimType) ? r.n : 0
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

/** Columns: dates, weekdays, or a moving day (a `MOVING_DAYS` key): each row then spans the half year either side of
 *  that year's date, so that day is one column. */
export type Align = "date" | "weekday" | string
export type Bin = "day" | "week"

/** Lined up on a moving day: days (weeks) either side of it. */
export const HALF_DAYS = 182
export const HALF_WEEKS = 26

export const alignedOn = (align: Align): MovingDay | undefined => MOVING_DAYS.find(md => md.key === align)

/** One cell of the grid: days `[e0, e1]` of year `y`, their mean per day, and its baseline (with `norm`). */
export type Cell = { y: number, col: number, e0: number, e1: number, value: number, base?: number }

/** A day's column in its own year's row: by date (`dateCol`, Feb 29 its own) or weekday (`weekCol`); `week` bins
 *  group 7 columns. */
export function colOf(e: number, align: "date" | "weekday", bin: Bin): number {
    const { m, d } = fromEpochDay(e)
    const c = align === "date" ? dateCol(m, d) : weekCol(e)
    return bin === "week" ? floor(c / 7) : c
}

/** Columns in a row: by date, 366 days (53 weeks, the last of 1 or 2 days); by weekday, 372 (a leap year starting on a
 *  Saturday ends in column 6 + 365), 54 weeks; on a moving day, 365 days (53 weeks: its own, Sunday to Saturday, and
 *  26 either side). */
export const numCols = (align: Align, bin: Bin) =>
    alignedOn(align) ? (bin === "week" ? 2 * HALF_WEEKS + 1 : 2 * HALF_DAYS + 1)
        : align === "date" ? (bin === "week" ? 53 : 366) : (bin === "week" ? 54 : 372)

/** Row `y`'s first day, on a moving day: `HALF_DAYS` before it, or the Sunday `HALF_WEEKS` before its week's. */
function rowStart(md: MovingDay, y: number, bin: Bin): number {
    const a = md.date(y)
    return bin === "day" ? a - HALF_DAYS : a - weekday(a) - 7 * HALF_WEEKS
}

/** Day `e`'s column in year `y`'s row, or `null` if it's not in that row. */
export function colIn(e: number, y: number, align: Align, bin: Bin): number | null {
    const md = alignedOn(align)
    if (!md) return fromEpochDay(e).y === y ? colOf(e, align as "date" | "weekday", bin) : null
    const i = e - rowStart(md, y, bin)
    const c = bin === "week" ? floor(i / 7) : i
    return i >= 0 && c < numCols(align, bin) ? c : null
}

/** Lined up on a moving day: a tick per month, `[column, "Jan"]`, where its 15th falls on the middle row (of the rows
 *  it's in; a month in fewer than half the rows gets none), in column order. */
export function monthTicks(years: number[], align: Align, bin: Bin): [number, string][] {
    const ticks: [number, string][] = []
    for (const off of [-1, 0, 1]) {
        for (let m = 1; m <= 12; m++) {
            const cols = years
                .map(y => colIn(epochDay(y + off, m, 15), y, align, bin))
                .filter((c): c is number => c !== null)
                .sort((a, b) => a - b)
            if (cols.length * 2 >= years.length) ticks.push([cols[floor(cols.length / 2)], MONTHS[m - 1]])
        }
    }
    return ticks.sort((a, b) => a[0] - b[0])
}

/** Year `y`'s row: its days and their columns. */
export function rowDays(y: number, align: Align, bin: Bin): [number, number][] {
    const md = alignedOn(align)
    if (md) {
        const e0 = rowStart(md, y, bin), n = bin === "week" ? 7 * numCols(align, bin) : numCols(align, bin)
        return Array.from({ length: n }, (_, i) => [e0 + i, bin === "week" ? floor(i / 7) : i])
    }
    const jan1 = epochDay(y, 1, 1)
    return Array.from({ length: isLeap(y) ? 366 : 365 }, (_, i) => [jan1 + i, colOf(jan1 + i, align as "date" | "weekday", bin)])
}

/** The grid's rows (one per year, `y0` first) of cells; `null` where a column has no day (Feb 29 in other years, the
 *  ends of weekday-aligned rows, days outside the series). */
export function gridCells(s: Series, align: Align, bin: Bin, norm: Norm): (Cell | null)[][] {
    const ncols = numCols(align, bin)
    const rows: (Cell | null)[][] = []
    for (let y = s.y0; y <= s.y1; y++) {
        const row: (Cell | null)[] = Array(ncols).fill(null)
        const sums: number[] = Array(ncols).fill(0), counts: number[] = Array(ncols).fill(0)
        const firsts: number[] = Array(ncols).fill(Infinity), lasts: number[] = Array(ncols).fill(-Infinity)
        for (const [e, c] of rowDays(y, align, bin)) {
            if (e < s.e0 || e >= s.e0 + s.v.length) continue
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

/** Each day around a date as a ratio to the same weekday in the `LOCAL_WEEKS` weeks either side (`baseline`'s
 *  `local`), averaged over years: `means[i + n]` for day `anchor(y) + i`, over the `years` the span fits in the series
 *  (and has baselines for), which are also returned. */
export function ratiosAround(s: Series, years: number[], anchor: (y: number) => number, n: number): { means: number[], years: number[] } {
    const used = years.filter(y => anchor(y) - n >= s.e0 && anchor(y) + n < s.e0 + s.v.length)
    const sums: number[] = Array(2 * n + 1).fill(0), counts: number[] = Array(2 * n + 1).fill(0)
    for (const y of used) {
        for (let i = -n; i <= n; i++) {
            const e = anchor(y) + i
            const b = baseline(s, e, e, "local")
            if (!b) continue
            sums[i + n] += s.v[e - s.e0] / b
            counts[i + n]++
        }
    }
    return { means: sums.map((t, i) => counts[i] ? t / counts[i] : NaN), years: used }
}
