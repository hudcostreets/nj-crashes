/** NJDOT crashes by day and hour (the cube's statewide `d.parquet` files, `njdot cube build`), summed into daily series,
 *  baselines and the cells of a days × years grid (`specs/day-of-year-views.md`). */
import { type Condition, type MeasureKind, type Severity, type VictimType, VictimTypes } from "@/src/njdot/data"
import { dateCol, epochDay, fromEpochDay, isLeap, MONTH_STARTS, MONTHS, MOVING_DAYS, type MovingDay, weekCol, weekday, WEEKDAYS } from "./dates"

const { ceil, floor, log2, max, min, round, sqrt } = Math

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
    /** Hours counted: `[from, to)` ranges */
    hours: readonly (readonly [number, number])[]
}

const allTypes = (q: Pick<DayQuery, "types">) => VictimTypes.every(t => q.types.includes(t))

/** The cube dim a query reads: people from `victim`, vehicles from `total` (`tv`), crashes from `all` (or `role`, for
 *  crashes involving some types). */
export const dayDim = (q: Pick<DayQuery, "measure" | "types">) =>
    q.measure === "people" ? "victim" : q.measure === "vehicles" ? "total" : allTypes(q) ? "all" : "role"
/** Its file: statewide, or a county's (`cc`) */
export const dayFile = (q: Pick<DayQuery, "measure" | "types">, cc?: number) =>
    `/data/njdot/cube/${dayDim(q)}/${cc ? `d/${cc}` : "d"}.parquet`

/** A row's contribution to a query (rows of the dim `dayDim` names). */
export function rowValue(r: DayRow, q: DayQuery, hours = q.hours): number {
    if (!hours.some(([a, b]) => r.h >= a && r.h < b)) return 0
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

/** Columns: dates, weekdays, or a moving day (a `MOVING_DAYS` key): each row then spans a year around that year's
 *  date, so that day is one column (`HolidayCol` says which). */
export type Align = "date" | "weekday" | string
export type Bin = "day" | "week"

/** Lined up on a moving day, its column: where it usually falls (`usual`: each row about Jan–Dec, starting a few days
 *  earlier or later than Jan 1 as the day moves), or in the middle (`middle`: the half year either side of it). */
export type HolidayCol = "usual" | "middle"
export const HOLIDAY_COLS: HolidayCol[] = ["usual", "middle"]

/** Lined up on a moving day in the middle: days (weeks) either side of it. */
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
 *  Saturday ends in column 6 + 365), 54 weeks; on a moving day where it usually falls, 366 days (53 weeks); in the
 *  middle, 365 days (53 weeks: its own, Sunday to Saturday, and 26 either side). */
export const numCols = (align: Align, bin: Bin, hc: HolidayCol = "usual") =>
    alignedOn(align) ? (hc === "usual" ? (bin === "week" ? 53 : 366) : bin === "week" ? 2 * HALF_WEEKS + 1 : 2 * HALF_DAYS + 1)
        : align === "date" ? (bin === "week" ? 53 : 366) : (bin === "week" ? 54 : 372)

/** Years a moving day's usual column is taken over: 28 is a whole cycle of weekdays and leap years. */
const USUAL_YEARS = Array.from({ length: 28 }, (_, i) => 2001 + i)
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[floor(xs.length / 2)]

/** A moving day's column: by day, its usual day of the year (the median, over `USUAL_YEARS`, of days since Jan 1:
 *  Thanksgiving's is 328, Nov 25 in a common year); by week, its week's usual column by weekday (`weekCol` / 7);
 *  or the middle (`HALF_DAYS` / `HALF_WEEKS`). */
export function anchorCol(md: MovingDay, bin: Bin, hc: HolidayCol = "usual"): number {
    if (hc === "middle") return bin === "week" ? HALF_WEEKS : HALF_DAYS
    const k = `${md.key}:${bin}`
    let c = usualCols.get(k)
    if (c === undefined) {
        c = median(USUAL_YEARS.map(y => {
            const a = md.date(y)
            return bin === "week" ? floor(weekCol(a) / 7) : a - epochDay(y, 1, 1)
        }))
        usualCols.set(k, c)
    }
    return c
}
const usualCols = new Map<string, number>()

/** Row `y`'s first day, on a moving day: `anchorCol` days before it, or the Sunday `anchorCol` weeks before its
 *  week's. */
function rowStart(md: MovingDay, y: number, bin: Bin, hc: HolidayCol): number {
    const a = md.date(y), c = anchorCol(md, bin, hc)
    return bin === "day" ? a - c : a - weekday(a) - 7 * c
}

/** Day `e`'s column in year `y`'s row, or `null` if it's not in that row. */
export function colIn(e: number, y: number, align: Align, bin: Bin, hc: HolidayCol = "usual"): number | null {
    const md = alignedOn(align)
    if (!md) return fromEpochDay(e).y === y ? colOf(e, align as "date" | "weekday", bin) : null
    const i = e - rowStart(md, y, bin, hc)
    const c = bin === "week" ? floor(i / 7) : i
    return i >= 0 && c < numCols(align, bin, hc) ? c : null
}

/** Lined up on a moving day: a tick per month, `[column, "Jan"]`, where its 15th falls on the middle row (of the rows
 *  it's in; a month in fewer than half the rows gets none), in column order. */
export function monthTicks(years: number[], align: Align, bin: Bin, hc: HolidayCol = "usual"): [number, string][] {
    const ticks: [number, string][] = []
    for (const off of [-1, 0, 1]) {
        for (let m = 1; m <= 12; m++) {
            const cols = years
                .map(y => colIn(epochDay(y + off, m, 15), y, align, bin, hc))
                .filter((c): c is number => c !== null)
                .sort((a, b) => a - b)
            if (cols.length * 2 >= years.length) ticks.push([cols[floor(cols.length / 2)], MONTHS[m - 1]])
        }
    }
    return ticks.sort((a, b) => a[0] - b[0])
}

/** Where day `e` starts in year `y`'s row, in columns (its cell's left edge; by week, part way into its week: a
 *  Wednesday 3/7 of the way), or `null` if it's not in that row. */
export function dayX(e: number, y: number, align: Align, bin: Bin, hc: HolidayCol = "usual"): number | null {
    if (bin === "day") {
        const c = colIn(e, y, align, bin, hc)
        return c === null ? null : c - 0.5
    }
    const md = alignedOn(align)
    if (md) {
        const i = e - rowStart(md, y, bin, hc)
        return i >= 0 && i < 7 * numCols(align, bin, hc) ? i / 7 - 0.5 : null
    }
    const { y: ey, m, d } = fromEpochDay(e)
    if (ey !== y) return null
    return (align === "date" ? dateCol(m, d) : weekCol(e)) / 7 - 0.5
}

/** Where each month starts, `[from, to, "Mar"]`: the span of the rows' column edges its 1st falls on (a month starting
 *  in fewer than half the rows gets none, and a row's own first day isn't a month's start), in column order. By date,
 *  each span is a single edge. */
export function monthSpans(years: number[], align: Align, bin: Bin, hc: HolidayCol = "usual"): [number, number, string][] {
    const anchored = !!alignedOn(align)
    const spans: [number, number, string][] = []
    for (const off of anchored ? [-1, 0, 1] : [0]) {
        for (let m = anchored ? 1 : 2; m <= 12; m++) {
            const xs = years
                .map(y => dayX(epochDay(y + off, m, 1), y, align, bin, hc))
                .filter((x): x is number => x !== null && x > -0.5)
            if (xs.length && xs.length * 2 >= years.length) spans.push([min(...xs), max(...xs), MONTHS[m - 1]])
        }
    }
    return spans.sort((a, b) => a[0] - b[0])
}

/** About how wide a tick label is, px (10–11px digits and letters), with room either side. */
const labelPx = (text: string) => 6.5 * text.length + 8

/**
 * Zoomed in on days, ticks at them for columns `c0`–`c1` (out past a row's ends too), `[column, label]`:
 * - by date: every day, 2nd or 5th day of the month (as the room allows), with the month's name on each 1st and on the
 *   first tick in view ("Nov 5", 10, 15, …);
 * - by weekday: each column's weekday, "S" or "Sun";
 * - lined up on a moving day: days from it ("−2", "−1", "Thanksgiving", "+1", …).
 *
 * Months' 1sts and the moving day are placed first, then the first tick in view, then the rest, each left out where its
 * label would overlap one placed before it, or run off the plot. `null` where the days are too narrow for ticks of their own (or are
 * weeks): the months' names serve.
 */
export function dayTicks(align: Align, bin: Bin, hc: HolidayCol, c0: number, c1: number, cellPx: number): [number, string][] | null {
    if (bin !== "day") return null
    const ncols = numCols(align, bin, hc)
    const md = alignedOn(align)
    const wrap = (c: number) => ((c % ncols) + ncols) % ncols
    // `[column, label, rank]`: rank 0 placed first (a month's 1st, the moving day), then 1 (the first in view), then 2
    const cands: [number, string, number][] = []
    const [lo, hi] = [Math.ceil(c0) + 0, Math.floor(c1)]
    /** A label centered on column `c` is within the plot (its text, not the room around it) */
    const fits = (c: number, text: string) => {
        const half = labelPx(text) / 2 - 4
        return (c - c0) * cellPx >= half && (c1 - c) * cellPx >= half
    }
    if (md) {
        if (cellPx < 18) return null
        const ac = anchorCol(md, bin, hc)
        for (let c = lo; c <= hi; c++) {
            const off = wrap(c) - ac
            cands.push(off === 0 ? [c, md.label, 0] : [c, off > 0 ? `+${off}` : `−${-off}`, 2])
        }
    } else if (align === "weekday") {
        if (cellPx < 15) return null
        for (let c = lo; c <= hi; c++) {
            const wd = WEEKDAYS[wrap(c) % 7]
            cands.push([c, cellPx >= 30 ? wd : wd[0], 2])
        }
    } else {
        const k = [1, 2, 5].find(k => k * cellPx >= 22)
        if (!k) return null
        let first = true
        for (let c = lo; c <= hi; c++) {
            const col = wrap(c)
            const m = MONTH_STARTS.findIndex(s => s > col) - 1
            const d = col - MONTH_STARTS[m] + 1, len = MONTH_STARTS[m + 1] - MONTH_STARTS[m]
            // Every kth day, but not one so near the month's end that the next 1st crowds it
            if (d !== 1 && (d % k || len - d + 1 < Math.ceil(k * 0.6))) continue
            const cand: [number, string, number] = d === 1 ? [c, `${MONTHS[m]} 1`, 0] : first ? [c, `${MONTHS[m]} ${d}`, 1] : [c, `${d}`, 2]
            // (The month's name goes on the first that fits)
            if (!fits(c, cand[1])) continue
            cands.push(cand)
            first = false
        }
    }
    // By rank, each where its label doesn't overlap one placed before it
    const placed: [number, number][] = []
    const out: [number, string][] = []
    for (const [c, text] of [...cands].sort((a, b) => a[2] - b[2])) {
        const half = labelPx(text) / 2, x = c * cellPx
        if (!fits(c, text) || placed.some(([l, r]) => x + half > l && x - half < r)) continue
        placed.push([x - half, x + half])
        out.push([c, text])
    }
    return out.sort((a, b) => a[0] - b[0])
}

/** Year `y`'s row: its days and their columns. */
export function rowDays(y: number, align: Align, bin: Bin, hc: HolidayCol = "usual"): [number, number][] {
    const md = alignedOn(align)
    if (md) {
        const e0 = rowStart(md, y, bin, hc), n = bin === "week" ? 7 * numCols(align, bin, hc) : numCols(align, bin, hc)
        return Array.from({ length: n }, (_, i) => [e0 + i, bin === "week" ? floor(i / 7) : i])
    }
    const jan1 = epochDay(y, 1, 1)
    return Array.from({ length: isLeap(y) ? 366 : 365 }, (_, i) => [jan1 + i, colOf(jan1 + i, align as "date" | "weekday", bin)])
}

/** The grid's rows (one per year, `y0` first) of cells; `null` where a column has no day (Feb 29 in other years, the
 *  ends of weekday-aligned rows, days outside the series). */
export function gridCells(s: Series, align: Align, bin: Bin, norm: Norm, hc: HolidayCol = "usual"): (Cell | null)[][] {
    const ncols = numCols(align, bin, hc)
    const rows: (Cell | null)[][] = []
    for (let y = s.y0; y <= s.y1; y++) {
        const row: (Cell | null)[] = Array(ncols).fill(null)
        const sums: number[] = Array(ncols).fill(0), counts: number[] = Array(ncols).fill(0)
        const firsts: number[] = Array(ncols).fill(Infinity), lasts: number[] = Array(ncols).fill(-Infinity)
        for (const [e, c] of rowDays(y, align, bin, hc)) {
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

/** A column's average over the years (`columnMeans`), and the band chance alone would move it in */
export type ColumnMean = { col: number, mean: number, lo: number, hi: number, years: number }

/** Each row with the rows either side of it out past its ends, so panning past a row's end carries on into the next
 *  year (or back into the one before): `n` columns of the row before (the year before), the row's own `n`, then `n` of
 *  the row after; columns `−n`…`2n − 1`. The first row's start and the last row's end are empty. */
export function wrapRows<T>(rows: (T | null)[][], n: number): (T | null)[][] {
    const fit = (r: (T | null)[] | undefined) => Array.from({ length: n }, (_, c) => r?.[c] ?? null)
    return rows.map((r, i) => [...fit(rows[i - 1]), ...fit(r), ...fit(rows[i + 1])])
}

/** Each column's average over its rows (the line under the grid): counts' mean; ratios' geometric mean (cells color by
 *  their log, clamped at 1/16×, as here). `lo`–`hi` is ±2 standard errors (sd / √years): where ~95% of averages of
 *  this many noisy years would fall with no effect at all. `null` for a column with fewer than 2 years. */
export function columnMeans(cells: (Cell | null)[][], norm: Norm): (ColumnMean | null)[] {
    const ncols = max(0, ...cells.map(r => r.length))
    const of = (c: Cell) => norm === "count" ? c.value : c.base ? log2(max(c.value / c.base, 1 / 16)) : null
    const back = (v: number) => norm === "count" ? v : 2 ** v
    return Array.from({ length: ncols }, (_, col) => {
        const vs = cells.map(r => r[col]).filter((c): c is Cell => !!c).map(of).filter((v): v is number => v !== null)
        const n = vs.length
        if (n < 2) return null
        const mean = vs.reduce((a, b) => a + b, 0) / n
        const se = sqrt(vs.reduce((a, v) => a + (v - mean) ** 2, 0) / (n - 1) / n)
        return { col, mean: back(mean), lo: back(mean - 2 * se), hi: back(mean + 2 * se), years: n }
    })
}

/** The average line's y range over columns `[c0, c1]`: its 2nd to 98th percentiles (so a few extreme days, as
 *  Christmas, run off it rather than flatten the rest), padded 10%, and with ratios, always 1× */
export function avgRange(means: (ColumnMean | null)[], c0: number, c1: number, ratio: boolean): [number, number] | null {
    return pctRange(means.slice(max(0, floor(c0)), floor(c1) + 1).filter((m): m is ColumnMean => !!m).map(m => m.mean), ratio)
}

/** The 2nd to 98th percentiles of `vs`, padded 10%, and with ratios, always 1× */
export function pctRange(values: number[], ratio: boolean): [number, number] | null {
    const vs = [...values].sort((a, b) => a - b)
    if (!vs.length) return null
    const q = (p: number) => vs[min(vs.length - 1, max(0, round(p * (vs.length - 1))))]
    let lo = q(0.02), hi = q(0.98)
    if (ratio) { lo = min(lo, 1); hi = max(hi, 1) }
    const pad = (hi - lo) * 0.1 || (ratio ? 0.05 : max(1, hi * 0.05))
    return [lo - pad, hi + pad]
}

/** A cell's value on the average's axis: a count, or a ratio (clamped at 1/16×, as cells color); `null` without a
 *  base */
export const cellValue = (c: Cell, norm: Norm): number | null =>
    norm === "count" ? c.value : c.base ? max(c.value / c.base, 1 / 16) : null

/** The average's y range while a row's line is drawn over it: the rows' cells in columns `[c0, c1]` (2nd–98th
 *  percentiles, as `avgRange`), with the average's, so every row's line fits the same range (scrubbing from row to row
 *  doesn't rescale it) */
export function rowsRange(cells: (Cell | null)[][], norm: Norm, c0: number, c1: number, avg: [number, number] | null): [number, number] | null {
    const vs: number[] = []
    for (const r of cells) {
        for (let c = max(0, floor(c0)); c <= min(r.length - 1, floor(c1)); c++) {
            const v = r[c] && cellValue(r[c]!, norm)
            if (v !== null && v !== undefined) vs.push(v)
        }
    }
    const rows = pctRange(vs, norm !== "count")
    return rows && avg ? [min(rows[0], avg[0]), max(rows[1], avg[1])] : rows ?? avg
}

/** Ratio ticks for the average's axis: 1×, and round steps either side, at most `n` in `range` */
export function ratioTicks([lo, hi]: [number, number], n = 3): number[] {
    for (const step of [0.02, 0.05, 0.1, 0.2, 0.25, 0.5]) {
        const ticks: number[] = []
        for (let k = ceil((lo - 1) / step); 1 + k * step <= hi + 1e-9; k++) ticks.push(round((1 + k * step) * 1000) / 1000)
        if (ticks.length <= n) return ticks
    }
    return [1]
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

/** Each day around a date (a Sunday) as a ratio to the same weekday's mean over the `n` weeks before it, summed over
 *  years: `ratios[i + 7n + lead]` for day `anchor(y) + i`, `i` from −7n − `lead` to 7n + 6 (the days of `weeksAround`'s
 *  weeks, and `lead` more before them), over the `years` the span fits in the series, which are also returned.
 *  Comparing each day with its own weekday leaves out the weekly cycle, so days can be read one by one. */
export function dayRatiosAround(s: Series, years: number[], anchor: (y: number) => number, n: number, lead = 0): { ratios: number[], years: number[] } {
    const i0 = -7 * n - lead
    const used = years.filter(y => anchor(y) + i0 >= s.e0 && anchor(y) + 7 * n + 6 < s.e0 + s.v.length)
    const sums: number[] = Array(7 * (n + 1) - i0).fill(0), base: number[] = Array(7).fill(0)
    for (const y of used) {
        const a = anchor(y) - s.e0
        for (let i = i0; i < 7 * n + 7; i++) sums[i - i0] += s.v[a + i]
        for (let r = 0; r < 7; r++) for (let k = 1; k <= n; k++) base[r] += s.v[a + r - 7 * k] / n
    }
    const wd = (j: number) => (((j + i0) % 7) + 7) % 7
    return { ratios: sums.map((t, j) => base[wd(j)] ? t / base[wd(j)] : NaN), years: used }
}

/** The mean of each value and the `k - 1` before it (`NaN` until there are `k`). */
export const trailingMean = (xs: readonly number[], k: number): number[] =>
    xs.map((_, i) => i < k - 1 ? NaN : xs.slice(i - k + 1, i + 1).reduce((a, b) => a + b, 0) / k)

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

/** Years as runs: "2001–06, 2019"; more than `most` runs, "8 years" */
export function yearRuns(years: number[], most = 3): string {
    const ys = [...years].sort((a, b) => a - b), runs: [number, number][] = []
    for (const y of ys) {
        const last = runs[runs.length - 1]
        if (last && y === last[1] + 1) last[1] = y
        else runs.push([y, y])
    }
    if (runs.length > most) return `${ys.length} years`
    return runs.map(([a, b]) => a === b ? String(a) : `${a}–${String(b).slice(floor(a / 100) === floor(b / 100) ? 2 : 0)}`).join(", ")
}
