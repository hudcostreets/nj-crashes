import { describe, expect, it } from "vitest"
import {
    formatRollWindow, parseRollWindow, rollingSeries, rollWindowAdjective, rollWindowLabel, TRAILING_WINDOW,
    trailing365Series, ymd,
} from "./trailing365"

// Fixed "now" so the windowing is deterministic: May 21, 2026.
const NOW = new Date(2026, 4, 21)

describe("ymd", () => {
    it("formats local-time Y-M-D, zero-padded", () => {
        expect(ymd(new Date(2026, 0, 3))).toBe("2026-01-03")
        expect(ymd(new Date(2025, 11, 31))).toBe("2025-12-31")
    })
})

describe("trailing365Series", () => {
    it("builds a 365-date window ending on now's date", () => {
        const { xDates } = trailing365Series([{ year: 2026, day_of_year: 1, fatalities: 0 }], NOW)
        expect(xDates.length).toBe(TRAILING_WINDOW)
        expect(xDates[0]).toBe("2025-05-22")
        expect(xDates[TRAILING_WINDOW - 1]).toBe("2026-05-21")
    })

    it("emits one window-year per year; the first is partial, from its Jan 1", () => {
        const rows = [
            { year: 2024, day_of_year: 100, fatalities: 1 },
            { year: 2025, day_of_year: 100, fatalities: 1 },
            { year: 2026, day_of_year: 100, fatalities: 1 },
        ]
        const { series } = trailing365Series(rows, NOW)
        expect(series.map(s => [s.year, s.start])).toEqual([[2024, 223], [2025, 0], [2026, 0]])
        // 2024's window starts May 23 2023 (2024 has a Feb 29), so Jan 1 2024 is 223 days in
        const w2024 = series[0]
        expect([w2024.cumulative[222], w2024.cumulative[223], w2024.cumulative[TRAILING_WINDOW - 1]]).toEqual([null, 0, 1])
        expect(series[1].cumulative[0]).toBe(0)
    })

    it("cumulates daily fatalities across the year boundary", () => {
        // Dec 16 2025 (prior-year tail) + Jan 1 2026 (this-year head), both
        // inside window-year 2026's May'25 -> May'26 window.
        const rows = [
            { year: 2025, day_of_year: 350, fatalities: 3 },  // Dec 16 2025
            { year: 2026, day_of_year: 1, fatalities: 2 },     // Jan 1 2026
        ]
        const w2026 = trailing365Series(rows, NOW).series.find(s => s.year === 2026)!
        expect(w2026.cumulative[0]).toBe(0)
        expect(w2026.cumulative[TRAILING_WINDOW - 1]).toBe(5)
        // The daily delta lands on Jan 1 and Dec 16 only.
        expect(w2026.daily.filter(d => d > 0)).toEqual([3, 2])
    })

    it("excludes crashes outside the trailing window", () => {
        // May 1 2025 predates window-year 2026's start (May 22 2025).
        const rows = [{ year: 2025, day_of_year: 121, fatalities: 9 }]
        const w2026 = trailing365Series(rows, NOW).series.find(s => s.year === 2026)!
        expect(w2026.cumulative[TRAILING_WINDOW - 1]).toBe(0)
    })
})

describe("rollingSeries", () => {
    it("counts deaths in the 30 days up to each date, across the year boundary", () => {
        const rows = [
            { year: 2025, day_of_year: 350, fatalities: 3 },  // Dec 16 2025
            { year: 2026, day_of_year: 1, fatalities: 2 },     // Jan 1 2026
        ]
        const { xDates, series } = rollingSeries(rows, NOW)
        const w2026 = series.find(s => s.year === 2026)!.values
        const at = (iso: string) => w2026[xDates.indexOf(iso)]
        expect([at("2025-12-15"), at("2025-12-16"), at("2026-01-01"), at("2026-01-14"), at("2026-01-15"), at("2026-01-30"), at("2026-01-31")])
            .toEqual([0, 3, 5, 5, 2, 2, 0])
    })
    it("leaves dates whose 30 days reach before the data unset", () => {
        const rows = [{ year: 2025, day_of_year: 1, fatalities: 4 }]
        const { series } = rollingSeries(rows, NOW)
        const w2025 = series.find(s => s.year === 2025)!.values
        // 2025's window: May 22 2024 – May 21 2025; data starts Jan 1 2025, so Jan 30 2025 is the first full sum
        const firstSet = w2025.findIndex(v => v !== null)
        expect([firstSet, w2025[firstSet], w2025[firstSet - 1]]).toEqual([253, 4, null])
    })
})

describe("rollingSeries windows", () => {
    // Feb 1, Feb 2 and Mar 1 2026, in 2026's window (May 22 2025 – May 21 2026)
    const rows = [
        { year: 2026, day_of_year: 32, fatalities: 1 },
        { year: 2026, day_of_year: 33, fatalities: 10 },
        { year: 2026, day_of_year: 60, fatalities: 100 },
    ]
    const at = (window: Parameters<typeof rollingSeries>[2], dates: string[]) => {
        const { xDates, series } = rollingSeries(rows, NOW, window)
        const w2026 = series.find(s => s.year === 2026)!.values
        return dates.map(iso => w2026[xDates.indexOf(iso)])
    }
    it("weeks are 7 days each", () => {
        expect(at({ n: 2, unit: 'w' }, ["2026-02-14", "2026-02-15", "2026-02-16", "2026-03-14", "2026-03-15"]))
            .toEqual([11, 10, 0, 100, 0])
    })
    it("calendar months end on the same day of the month, clamped to the month's length", () => {
        // Up to Feb 28: Jan 29 – Feb 28. Up to Mar 1: Feb 2 – Mar 1. Up to Mar 30 and 31: from Mar 1 (Feb has 28
        // days). Up to Apr 1: Mar 2 – Apr 1.
        expect(at({ n: 1, unit: 'mo' }, ["2026-02-28", "2026-03-01", "2026-03-30", "2026-03-31", "2026-04-01"]))
            .toEqual([11, 110, 100, 100, 0])
        // Up to Apr 30: Jan 31 – Apr 30. Up to May 1: Feb 2 – May 1. Up to May 2: Feb 3 – May 2.
        expect(at({ n: 3, unit: 'mo' }, ["2026-04-30", "2026-05-01", "2026-05-02"])).toEqual([111, 110, 100])
    })
    it("1 day is each day's own count", () => {
        expect(at({ n: 1, unit: 'd' }, ["2026-01-31", "2026-02-01", "2026-02-02", "2026-02-03"])).toEqual([0, 1, 10, 0])
    })
})

describe("roll windows", () => {
    it("parse from the URL, within a year of each unit", () => {
        expect(["30d", "1d", "365d", "2w", "52w", "3mo", "12mo"].map(parseRollWindow)).toEqual([
            { n: 30, unit: 'd' }, { n: 1, unit: 'd' }, { n: 365, unit: 'd' },
            { n: 2, unit: 'w' }, { n: 52, unit: 'w' }, { n: 3, unit: 'mo' }, { n: 12, unit: 'mo' },
        ])
        expect(["0d", "366d", "53w", "13mo", "3m", "ytd", "d", "", undefined].map(parseRollWindow))
            .toEqual([null, null, null, null, null, null, null, null, null])
    })
    it("format for the URL, headings and buttons", () => {
        const ws = [{ n: 30, unit: 'd' }, { n: 1, unit: 'w' }, { n: 3, unit: 'mo' }] as const
        expect(ws.map(formatRollWindow)).toEqual(["30d", "1w", "3mo"])
        expect(ws.map(w => rollWindowLabel(w))).toEqual(["30 days", "1 week", "3 months"])
        expect(ws.map(w => rollWindowLabel(w, { bare: true }))).toEqual(["30 days", "week", "3 months"])
        expect(ws.map(rollWindowAdjective)).toEqual(["30-day", "1-week", "3-month"])
    })
})
