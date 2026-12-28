import { describe, expect, it } from "vitest"
import {
    dateCol, dstEnd, dstStart, epochDay, fmtDay, fmtSpan, fromEpochDay, laborDay, memorialDay, thanksgiving, weekCol,
    weekday,
} from "./dates"

const iso = (e: number) => {
    const { y, m, d } = fromEpochDay(e)
    return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`
}

describe("dates", () => {
    it("round-trips epoch days", () => {
        expect(epochDay(1970, 1, 1)).toBe(0)
        expect(fromEpochDay(epochDay(2024, 2, 29))).toEqual({ y: 2024, m: 2, d: 29 })
        expect(weekday(epochDay(2026, 12, 28))).toBe(1)  // a Monday
    })

    it("gives Feb 29 its own column", () => {
        expect([dateCol(1, 1), dateCol(2, 28), dateCol(2, 29), dateCol(3, 1), dateCol(10, 31), dateCol(12, 31)])
            .toEqual([0, 58, 59, 60, 304, 365])
    })

    it("lines weekdays up", () => {
        // Jan 1 2023 was a Sunday (column 0); Jan 1 2025 a Wednesday (column 3).
        expect([weekCol(epochDay(2023, 1, 1)), weekCol(epochDay(2023, 1, 8))]).toEqual([0, 7])
        expect([weekCol(epochDay(2025, 1, 1)), weekCol(epochDay(2025, 1, 5)), weekCol(epochDay(2025, 12, 31))])
            .toEqual([3, 7, 367])
    })

    it("finds the DST switches", () => {
        // 2001–2006: last Sunday of October, first of April; since 2007: first Sunday of November, second of March.
        expect([2001, 2006, 2007, 2019, 2024, 2025].map(y => [iso(dstStart(y)), iso(dstEnd(y))])).toEqual([
            ["2001-04-01", "2001-10-28"],
            ["2006-04-02", "2006-10-29"],
            ["2007-03-11", "2007-11-04"],
            ["2019-03-10", "2019-11-03"],
            ["2024-03-10", "2024-11-03"],
            ["2025-03-09", "2025-11-02"],
        ])
    })

    it("finds the holidays", () => {
        expect([2019, 2024].map(y => [iso(memorialDay(y)), iso(laborDay(y)), iso(thanksgiving(y))])).toEqual([
            ["2019-05-27", "2019-09-02", "2019-11-28"],
            ["2024-05-27", "2024-09-02", "2024-11-28"],
        ])
    })

    it("formats days and spans", () => {
        expect(fmtDay(epochDay(2019, 11, 3))).toBe("Sun Nov 3, 2019")
        expect([
            fmtSpan(epochDay(2019, 11, 3), epochDay(2019, 11, 9)),
            fmtSpan(epochDay(2019, 10, 27), epochDay(2019, 11, 2)),
            fmtSpan(epochDay(2019, 12, 29), epochDay(2020, 1, 4)),
        ]).toEqual(["Nov 3–9, 2019", "Oct 27 – Nov 2, 2019", "Dec 29, 2019 – Jan 4, 2020"])
    })
})
