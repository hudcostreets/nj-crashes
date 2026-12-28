import { describe, expect, it } from "vitest"
import { baseline, dailySeries, type DayQuery, type DayRow, daysAround, gridCells, numCols, rowValue, weeksAround } from "./data"
import { epochDay, fromEpochDay } from "./dates"

const Q: DayQuery = { unit: "crashes", sev: ["f", "i", "p"], role: null, roles: [], conds: [], hours: [0, 24] }
const row = (y: number, m: number, d: number, h: number, n: number, rest: Partial<DayRow> = {}): DayRow =>
    ({ val: "", y, m, d, h, s: "p", n, k: n, ...rest })

describe("rowValue", () => {
    it("filters by severity, role and hour", () => {
        const r = row(2020, 1, 1, 17, 3, { s: "i", val: "p" })
        expect([
            rowValue(r, Q),
            rowValue(r, { ...Q, sev: ["f"] }),
            rowValue(r, { ...Q, role: "p" }),
            rowValue(r, { ...Q, role: "b" }),
            rowValue(r, { ...Q, hours: [16, 20] }),
            rowValue(r, { ...Q, hours: [6, 10] }),
        ]).toEqual([3, 0, 3, 0, 3, 0])
    })

    it("sums people by role × condition, any crash severity", () => {
        const q: DayQuery = { ...Q, unit: "people", sev: [], roles: ["p", "b"], conds: ["f", "s"] }
        expect([
            rowValue(row(2020, 1, 1, 0, 1, { val: "pf", k: 2 }), q),
            rowValue(row(2020, 1, 1, 0, 1, { val: "bs", k: 1, s: "i" }), q),
            rowValue(row(2020, 1, 1, 0, 1, { val: "pm", k: 4 }), q),
            rowValue(row(2020, 1, 1, 0, 1, { val: "df", k: 1 }), q),
        ]).toEqual([2, 1, 0, 0])
    })
})

describe("dailySeries", () => {
    it("spans whole years, with zeros where there are no rows", () => {
        const s = dailySeries([row(2019, 1, 1, 8, 2), row(2019, 1, 1, 17, 1), row(2020, 12, 31, 3, 5)], Q)!
        expect([s.y0, s.y1, s.e0, s.v.length]).toEqual([2019, 2020, epochDay(2019, 1, 1), 365 + 366])
        expect([s.v[0], s.v[1], s.v[s.v.length - 1]]).toEqual([3, 0, 5])
        expect(dailySeries([row(2019, 1, 1, 8, 2)], Q, [16, 20])!.v[0]).toBe(0)
    })
})

describe("baseline", () => {
    // 2019: 1 a day, but 10 on Wednesdays, and 31 on Wed Mar 13.
    const rows: DayRow[] = []
    for (let e = epochDay(2019, 1, 1); e <= epochDay(2019, 12, 31); e++) {
        const dt = new Date(e * 864e5)
        const [y, m, d] = [dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate()]
        rows.push(row(y, m, d, 12, m === 3 && d === 13 ? 31 : dt.getUTCDay() === 3 ? 10 : 1))
    }
    const s = dailySeries(rows, Q)!
    const mar13 = epochDay(2019, 3, 13)

    it("compares a day with the same weekday nearby", () => {
        expect(baseline(s, mar13, mar13, "local")).toBe(10)
        expect(baseline(s, mar13 + 1, mar13 + 1, "local")).toBe(1)
        // A week: the 8 weeks around it, each with one Wednesday (10) and six other days (1).
        expect(baseline(s, mar13 - 3, mar13 + 3, "local")).toBeCloseTo(16 / 7)
        // Near the series' start, only the weeks after count.
        expect(baseline(s, epochDay(2019, 1, 2), epochDay(2019, 1, 2), "local")).toBe(10)
    })

    it("compares a day with its year", () => {
        // 52 Wednesdays of 10 (one of them 31), 313 other days of 1.
        expect(baseline(s, mar13, mar13, "year")).toBeCloseTo((51 * 10 + 31 + 313) / 365)
    })
})

describe("gridCells", () => {
    const s = dailySeries([row(2019, 1, 1, 0, 7), row(2020, 2, 29, 0, 4), row(2020, 3, 1, 0, 2)], Q)!

    it("gives Feb 29 its own column by date", () => {
        const [r19, r20] = gridCells(s, "date", "day", "count")
        expect([r19.length, r20.length]).toEqual([numCols("date", "day"), 366])
        expect([r19[0]?.value, r19[59], r20[59]?.value, r20[60]?.value]).toEqual([7, null, 4, 2])
    })

    it("lines weekdays up", () => {
        // Jan 1 2019 was a Tuesday (column 2); Jan 1 2020 a Wednesday (column 3).
        const [r19, r20] = gridCells(s, "weekday", "day", "count")
        expect([r19[1], r19[2]?.value, r20[2], r20[3]?.value]).toEqual([null, 7, null, 0])
        expect(r19.length).toBe(372)
    })

    it("averages weeks per day", () => {
        // 2020's week of Feb 26 – Mar 3 (by date: columns 56–62): 4 + 2 over 7 days.
        const [r19, r20] = gridCells(s, "date", "week", "count")
        expect([r19[0]?.value, r20[8]?.value, r20[8]?.e1 && r20[8]!.e1 - r20[8]!.e0]).toEqual([1, 6 / 7, 6])
        // 2019 has no Feb 29: that week has 6 days.
        expect(r19[8]!.e1 - r19[8]!.e0).toBe(5)
    })
})

describe("around a date", () => {
    // 2019–2020: 1 a day, plus 10 on each Oct 31.
    const rows: DayRow[] = []
    for (let e = epochDay(2019, 1, 1); e <= epochDay(2020, 12, 31); e++) {
        const dt = new Date(e * 864e5)
        const [y, m, d] = [dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate()]
        rows.push(row(y, m, d, 12, 1 + (m === 10 && d === 31 ? 10 : 0)))
    }
    const s = dailySeries(rows, Q)!
    const halloween = (y: number) => epochDay(y, 10, 31)

    it("averages each day over years", () => {
        expect(daysAround(s, [2019, 2020], halloween, 2)).toEqual({ means: [1, 1, 11, 1, 1], years: [2019, 2020] })
        // 2021 isn't in the series.
        expect(daysAround(s, [2019, 2021], halloween, 1)).toEqual({ means: [1, 11, 1], years: [2019] })
    })

    it("sums weeks", () => {
        // Week 0 starts on Oct 31; 2020's week +9 would run past the series' end, so only 2019 counts there.
        expect(weeksAround(s, [2019, 2020], halloween, 1)).toEqual({ totals: [14, 34, 14], years: [2019, 2020] })
        expect(weeksAround(s, [2019, 2020], halloween, 9).years).toEqual([2019])
    })
})

describe("halloweenSaturday", () => {
    it("finds the Saturday nearest Oct 31", async () => {
        const { halloweenSaturday } = await import("./HalloweenPlot")
        // 2026: a Saturday itself; 2024: a Thursday (Nov 2); 2025: a Friday (Nov 1); 2023: a Tuesday (Oct 28).
        expect([2026, 2024, 2025, 2023].map(y => {
            const { m, d } = fromEpochDay(halloweenSaturday(y))
            return `${m}/${d}`
        })).toEqual(["10/31", "11/2", "11/1", "10/28"])
    })
})
