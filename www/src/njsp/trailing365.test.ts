import { describe, expect, it } from "vitest"
import { rollingSeries, TRAILING_WINDOW, trailing365Series, ymd } from "./trailing365"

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
