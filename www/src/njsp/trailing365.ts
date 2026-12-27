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

export const ROLLING_DAYS = 30

/** For each window-year of `trailing365Series`, deaths in the `days` days up to each date of its window: a
 *  smoothed daily rate, the density its cumulative curve adds up. `null` where those days reach back before the
 *  data starts. */
export function rollingSeries(
    rows: DailyFatalities[],
    now: Date,
    days: number = ROLLING_DAYS,
): { xDates: string[], series: { year: number, values: (number | null)[] }[] } {
    const endMonth = now.getMonth()
    const endDate = now.getDate()
    const curYear = now.getFullYear()
    const fatByDate = new Map<string, number>()
    for (const r of rows) fatByDate.set(ymd(new Date(r.year, 0, r.day_of_year)), r.fatalities)
    const years = Array.from(new Set(rows.map(r => r.year))).sort((a, b) => a - b)
    const minYear = years.length ? years[0] : curYear
    const firstDate = `${minYear}-01-01`
    const xDates = windowDates(curYear, endMonth, endDate)
    const series = []
    for (let year = minYear; year <= curYear; year++) {
        // The window's dates, preceded by the `days - 1` before it, which the first sums need
        const dates = windowDates(year, endMonth, endDate)
        const lead: string[] = []
        for (let k = days - 1; k >= 1; k--) {
            const d = new Date(dates[0] + 'T00:00:00')
            d.setDate(d.getDate() - k)
            lead.push(ymd(d))
        }
        const all = [...lead, ...dates]
        const values = dates.map((_, k) => {
            const span = all.slice(k, k + days)
            return span[0] < firstDate ? null : span.reduce((sum, iso) => sum + (fatByDate.get(iso) ?? 0), 0)
        })
        series.push({ year, values })
    }
    return { xDates, series }
}
