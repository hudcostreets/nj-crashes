import { describe, expect, it } from "vitest"
import {
    dateCol, dstEnd, dstStart, epochDay, fmtDay, fmtSpan, fromEpochDay, laborDay, memorialDay, superBowl, thanksgiving,
    thanksgivingEve, weekCol, weekday,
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

    it("finds the Super Bowl, always a Sunday", () => {
        const years = Array.from({ length: 28 }, (_, i) => 2000 + i)
        expect(years.map(y => iso(superBowl(y)))).toEqual([
            "2000-01-30", "2001-01-28", "2002-02-03", "2003-01-26", "2004-02-01", "2005-02-06", "2006-02-05",
            "2007-02-04", "2008-02-03", "2009-02-01", "2010-02-07", "2011-02-06", "2012-02-05", "2013-02-03",
            "2014-02-02", "2015-02-01", "2016-02-07", "2017-02-05", "2018-02-04", "2019-02-03", "2020-02-02",
            "2021-02-07", "2022-02-13", "2023-02-12", "2024-02-11", "2025-02-09", "2026-02-08", "2027-02-14",
        ])
        expect(new Set(years.map(y => weekday(superBowl(y))))).toEqual(new Set([0]))
    })
    it("finds Thanksgiving Eve, a Wednesday", () => {
        expect([2019, 2024].map(y => [iso(thanksgivingEve(y)), weekday(thanksgivingEve(y))])).toEqual([["2019-11-27", 3], ["2024-11-27", 3]])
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
