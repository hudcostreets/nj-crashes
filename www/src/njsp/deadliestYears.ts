export interface YearCount { year: number, n: number }

export interface DeadliestYears {
    /** The window's `k` deadliest full years, in year order. */
    years: YearCount[]
    /** The last earlier year with at least as many deaths as the fewest of `years`; null if none (a record). */
    since: YearCount | null
    /** The first year with data. */
    first: number
}

/**
 * The deadliest `k` of the last `window` full years (before `curYear`), and the last year before them that was as bad,
 * for a note like "2021, 2022 and 2024 had more deaths than any year since 2007 (722)".
 */
export function deadliestYears(totals: Record<number, number>, curYear: number, window = 10, k = 3): DeadliestYears | null {
    const full = Object.entries(totals)
        .map(([y, n]) => ({ year: Number(y), n }))
        .filter(({ year }) => year < curYear)
        .sort((a, b) => a.year - b.year)
    if (full.length < window) return null
    const recent = full.slice(-window)
    const top = [...recent].sort((a, b) => b.n - a.n || b.year - a.year).slice(0, k)
    const topYears = new Set(top.map(t => t.year))
    const floor = Math.min(...top.map(t => t.n))
    const earliest = Math.min(...topYears)
    const since = full.filter(t => t.year < earliest && !topYears.has(t.year) && t.n >= floor).at(-1) ?? null
    return { years: top.sort((a, b) => a.year - b.year), since, first: full[0].year }
}
