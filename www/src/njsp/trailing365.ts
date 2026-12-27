/** Trailing-365 windowing for `YtdDeathsPlot` — pure, so it can be unit-tested
 *  without the React/Plotly component. */

/** A day's fatality count, as stored in `ytd.parquet`. */
export type DailyFatalities = { year: number; day_of_year: number; fatalities: number }

export const TRAILING_WINDOW = 365

export type TrailingSeries = {
    /** Shared x-axis: the current window's 365 calendar dates (`YYYY-MM-DD`).
     *  Past window-years are plotted against these by day-offset. */
    xDates: string[]
    /** One entry per window-year (oldest first): cumulative deaths over its
     *  365-day window, plus the per-day delta (for hover). The first year's
     *  window reaches back before the data starts: its values are `null` up to
     *  `start`, the index of its Jan 1, and it counts from there. */
    series: { year: number; cumulative: (number | null)[]; daily: number[]; start: number }[]
}

/** Local-time `YYYY-MM-DD` (avoids `toISOString`, which would UTC-shift the date). */
export function ymd(d: Date): string {
    const m = String(d.getMonth() + 1).padStart(2, '0')
    const day = String(d.getDate()).padStart(2, '0')
    return `${d.getFullYear()}-${m}-${day}`
}

/** The 365 calendar dates ending on `year`'s `endMonth`/`endDate`. */
function windowDates(year: number, endMonth: number, endDate: number): string[] {
    const out: string[] = []
    for (let k = 0; k < TRAILING_WINDOW; k++) {
        const d = new Date(year, endMonth, endDate)
        d.setDate(d.getDate() - (TRAILING_WINDOW - 1 - k))
        out.push(ymd(d))
    }
    return out
}

/** For each year, the cumulative fatality curve over the 365 days ending on
 *  `now`'s month/day. Every window ends on the same date, so the curves are
 *  directly comparable — unlike Jan-1-anchored YTD. Each needs the prior
 *  year's tail, so the first data year's window is partial, from its Jan 1. */
export function trailing365Series(rows: DailyFatalities[], now: Date): TrailingSeries {
    const endMonth = now.getMonth()
    const endDate = now.getDate()
    const curYear = now.getFullYear()

    const fatByDate = new Map<string, number>()
    for (const r of rows) {
        fatByDate.set(ymd(new Date(r.year, 0, r.day_of_year)), r.fatalities)
    }

    const xDates = windowDates(curYear, endMonth, endDate)

    const years = Array.from(new Set(rows.map(r => r.year))).sort((a, b) => a - b)
    const minYear = years.length ? years[0] : curYear

    const firstDate = `${minYear}-01-01`
    const series: TrailingSeries['series'] = []
    for (let year = minYear; year <= curYear; year++) {
        const dates = windowDates(year, endMonth, endDate)
        const start = Math.max(0, dates.findIndex(iso => iso >= firstDate))
        const cumulative: (number | null)[] = []
        const daily: number[] = []
        let cum = 0
        dates.forEach((iso, k) => {
            const f = fatByDate.get(iso) ?? 0
            cum += f
            cumulative.push(k < start ? null : cum)
            daily.push(f)
        })
        series.push({ year, cumulative, daily, start })
    }
    return { xDates, series }
}

/** A rolling window: the `n` days, weeks or calendar months up to each date. */
export type RollUnit = 'd' | 'w' | 'mo'
export type RollWindow = { n: number, unit: RollUnit }
export const ROLL_UNITS: readonly RollUnit[] = ['d', 'w', 'mo']
export const DEFAULT_ROLL: RollWindow = { n: 30, unit: 'd' }
/** Up to a year of each unit. */
export const ROLL_MAX: Record<RollUnit, number> = { d: 365, w: 52, mo: 12 }
export const ROLL_UNIT_NAMES: Record<RollUnit, [string, string]> = { d: ['day', 'days'], w: ['week', 'weeks'], mo: ['month', 'months'] }

/** `30d`, `2w`, `3mo` (as in `?yv=`); `null` for anything else, or a count outside 1 … `ROLL_MAX`. */
export function parseRollWindow(s: string | undefined): RollWindow | null {
    const m = s ? /^(\d+)(d|w|mo)$/.exec(s) : null
    if (!m) return null
    const n = Number(m[1])
    const unit = m[2] as RollUnit
    return n >= 1 && n <= ROLL_MAX[unit] ? { n, unit } : null
}

export const formatRollWindow = ({ n, unit }: RollWindow) => `${n}${unit}`

/** "30 days", "1 week", "3 months"; `{ bare: true }` drops a count of 1 ("week"). */
export function rollWindowLabel({ n, unit }: RollWindow, { bare = false }: { bare?: boolean } = {}): string {
    const [one, many] = ROLL_UNIT_NAMES[unit]
    return n === 1 ? (bare ? one : `1 ${one}`) : `${n} ${many}`
}

/** "30-day", "2-week", "3-month" (button labels). */
export const rollWindowAdjective = ({ n, unit }: RollWindow) => `${n}-${ROLL_UNIT_NAMES[unit][0]}`

const DAY_MS = 86_400_000
/** Days since the epoch, for a calendar date (UTC, so no DST hour). */
const dayNum = (y: number, m: number, d: number) => Math.round(Date.UTC(y, m, d) / DAY_MS)
const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate()

/** The first day (as `dayNum`) of the window ending on `y`-`m`-`d`. Calendar months end on the same day of the
 *  month, clamped to the month's length: the month up to Mar 31 starts Mar 1, the one up to Apr 1 starts Mar 2. */
function windowStart(y: number, m: number, d: number, { n, unit }: RollWindow): number {
    if (unit === 'mo') {
        const back = new Date(Date.UTC(y, m - n, 1))
        const by = back.getUTCFullYear(), bm = back.getUTCMonth()
        return dayNum(by, bm, Math.min(d, daysInMonth(by, bm))) + 1
    }
    return dayNum(y, m, d) - (unit === 'w' ? 7 * n : n) + 1
}

/** For each window-year of `trailing365Series`, deaths in the `window` up to each date of its window: a smoothed
 *  daily rate, the density its cumulative curve adds up. `null` where the window reaches back before the data
 *  starts. */
export function rollingSeries(
    rows: DailyFatalities[],
    now: Date,
    window: RollWindow = DEFAULT_ROLL,
): { xDates: string[], series: { year: number, values: (number | null)[] }[] } {
    const endMonth = now.getMonth()
    const endDate = now.getDate()
    const curYear = now.getFullYear()
    const years = Array.from(new Set(rows.map(r => r.year))).sort((a, b) => a - b)
    const minYear = years.length ? years[0] : curYear
    const first = dayNum(minYear, 0, 1)
    const last = dayNum(curYear, endMonth, endDate)
    // `cum[k]`: deaths from the data's first day through the day before `first + k`
    const daily = new Array<number>(Math.max(0, last - first + 1)).fill(0)
    for (const r of rows) {
        const k = dayNum(r.year, 0, r.day_of_year) - first
        if (k >= 0 && k < daily.length) daily[k] = r.fatalities
    }
    const cum = [0]
    daily.forEach((f, k) => cum.push(cum[k] + f))
    const xDates = windowDates(curYear, endMonth, endDate)
    const series = []
    for (let year = minYear; year <= curYear; year++) {
        const values = windowDates(year, endMonth, endDate).map(iso => {
            const [y, m, d] = iso.split('-').map(Number)
            const start = windowStart(y, m - 1, d, window)
            return start < first ? null : cum[dayNum(y, m - 1, d) - first + 1] - cum[start - first]
        })
        series.push({ year, values })
    }
    return { xDates, series }
}
