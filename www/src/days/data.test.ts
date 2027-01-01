import { describe, expect, it } from "vitest"
import { anchorCol, avgRange, baseline, type Cell, cellValue, colIn, columnMeans, dayTicks, ratioTicks, rowsRange, dailySeries, dayRatiosAround, type DayQuery, type DayRow, daysAround, gridCells, monthSpans, monthTicks, numCols, ratiosAround, rowValue, trailingMean, weeksAround, wrapRows, yearRuns } from "./data"
import { dstEnd, epochDay, fromEpochDay, MOVING_DAYS, thanksgiving } from "./dates"

const ALL = ["d", "o", "p", "b", "u"] as DayQuery["types"]
const Q: DayQuery = { measure: "crashes", sev: ["f", "i", "p"], types: ALL, conds: [], hours: [[0, 24]] }
const row = (y: number, m: number, d: number, h: number, n: number, rest: Partial<DayRow> = {}): DayRow =>
    ({ val: "", y, m, d, h, s: "p", n, k: n, ...rest })

describe("rowValue", () => {
    it("counts crashes, by severity, the types involved, and hour", () => {
        const all = row(2020, 1, 1, 17, 3, { s: "i" })
        const ped = row(2020, 1, 1, 17, 2, { s: "i", val: "p" })
        expect([
            rowValue(all, Q),
            rowValue(all, { ...Q, sev: ["f"] }),
            rowValue(ped, { ...Q, types: ["p"] }),
            rowValue(ped, { ...Q, types: ["b"] }),
            rowValue(ped, { ...Q, types: ["p", "b"] }),
            rowValue(all, { ...Q, hours: [[16, 20]] }),
            rowValue(all, { ...Q, hours: [[6, 10]] }),
        ]).toEqual([3, 0, 2, 0, 2, 3, 0])
    })

    it("sums people by type × condition, in crashes of the selected severities", () => {
        const q: DayQuery = { ...Q, measure: "people", sev: ["f", "i"], types: ["p", "b"], conds: ["f", "s"] }
        expect([
            rowValue(row(2020, 1, 1, 0, 1, { val: "pf", k: 2, s: "f" }), q),
            rowValue(row(2020, 1, 1, 0, 1, { val: "bs", k: 1, s: "i" }), q),
            rowValue(row(2020, 1, 1, 0, 1, { val: "ps", k: 1, s: "p" }), q),
            rowValue(row(2020, 1, 1, 0, 1, { val: "pm", k: 4, s: "i" }), q),
            rowValue(row(2020, 1, 1, 0, 1, { val: "df", k: 1, s: "f" }), q),
        ]).toEqual([2, 1, 0, 0, 0])
    })

    it("counts vehicles from the crash totals", () => {
        const q: DayQuery = { ...Q, measure: "vehicles" }
        expect([
            rowValue(row(2020, 1, 1, 0, 2, { val: "tv", k: 5 }), q),
            rowValue(row(2020, 1, 1, 0, 1, { val: "tk", k: 1 }), q),
        ]).toEqual([5, 0])
    })
})

describe("dailySeries", () => {
    it("spans whole years, with zeros where there are no rows", () => {
        const s = dailySeries([row(2019, 1, 1, 8, 2), row(2019, 1, 1, 17, 1), row(2020, 12, 31, 3, 5)], Q)!
        expect([s.y0, s.y1, s.e0, s.v.length]).toEqual([2019, 2020, epochDay(2019, 1, 1), 365 + 366])
        expect([s.v[0], s.v[1], s.v[s.v.length - 1]]).toEqual([3, 0, 5])
        expect(dailySeries([row(2019, 1, 1, 8, 2)], Q, [[16, 20]])!.v[0]).toBe(0)
        // Any of several times of day: 8am counts in the morning and evening together
        expect(dailySeries([row(2019, 1, 1, 8, 2)], Q, [[6, 10], [16, 20]])!.v[0]).toBe(2)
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

describe("gridCells on a moving day", () => {
    // 2019–2020: 1 a day, plus 10 on each DST end (Nov 3, 2019; Nov 1, 2020).
    const rows: DayRow[] = []
    for (let e = epochDay(2019, 1, 1); e <= epochDay(2020, 12, 31); e++) {
        const { y, m, d } = fromEpochDay(e)
        rows.push(row(y, m, d, 12, 1 + (e === dstEnd(y) ? 10 : 0)))
    }
    const s = dailySeries(rows, Q)!

    it("in the middle: puts each year's date in the middle column", () => {
        const [r19, r20] = gridCells(s, "dst-end", "day", "count", "middle")
        expect([r19.length, r19[182]?.value, r20[182]?.value, r19[181]?.value]).toEqual([365, 11, 11, 1])
        expect([r19[182]!.e0, r20[182]!.e0]).toEqual([dstEnd(2019), dstEnd(2020)])
        // 2020's row runs past the series' end (May 2021): those columns are empty.
        expect([r20[364], r19[364]?.value]).toEqual([null, 1])
    })

    it("in the middle: bins weeks from the week of the date", () => {
        const [r19] = gridCells(s, "dst-end", "week", "count", "middle")
        expect([r19.length, r19[26]?.e0, r19[26]?.value, r19[25]?.value]).toEqual([53, dstEnd(2019), 17 / 7, 1])
    })

    it("finds other days' columns in a row", () => {
        // Thanksgiving 2019 (Nov 28) is 25 days after DST ended (Nov 3); Thanksgiving 2018 isn't in 2019's row.
        expect([
            colIn(thanksgiving(2019), 2019, "dst-end", "day", "middle"),
            colIn(thanksgiving(2018), 2019, "dst-end", "day", "middle"),
            colIn(thanksgiving(2019), 2019, "dst-end", "week", "middle"),
            colIn(thanksgiving(2019), 2019, "dst-end", "day"),
            colIn(thanksgiving(2019), 2019, "date", "day"),
            colIn(thanksgiving(2019), 2020, "date", "day"),
        ]).toEqual([182 + 25, null, 26 + 3, 306 + 25, 332, null])
    })

    it("where it usually falls: each year's date in its usual column, rows about Jan–Dec", () => {
        const [r19, r20] = gridCells(s, "dst-end", "day", "count")
        expect([r19.length, r19[306]?.value, r20[306]?.value, r19[305]?.value]).toEqual([366, 11, 11, 1])
        // Nov 3 is day 306 of 2019 (from 0), so 2019's row starts on Jan 1; Nov 1 is day 305 of 2020, so its row starts
        // on Dec 31, 2019.
        expect([r19[0]!.e0, r20[0]!.e0, r19[306]!.e0, r20[306]!.e0]).toEqual([
            epochDay(2019, 1, 1), epochDay(2019, 12, 31), dstEnd(2019), dstEnd(2020),
        ])
    })

    it("where it usually falls, by week: its week in its usual column", () => {
        const [r19] = gridCells(s, "dst-end", "week", "count")
        expect([r19.length, r19[44]?.e0, r19[44]?.value, r19[43]?.value]).toEqual([53, dstEnd(2019), 17 / 7, 1])
    })
})

describe("anchorCol", () => {
    it("is each moving day's median day of the year (from 0) over 2001–2028, or its week's column by weekday", () => {
        expect(MOVING_DAYS.map(md => [md.key, anchorCol(md, "day"), anchorCol(md, "week")])).toEqual([
            ["dst-end", 306, 44],
            ["dst-start", 70, 10],
            ["new-year", 0, 0],
            ["super-bowl", 35, 5],
            ["st-patrick", 75, 11],
            ["memorial", 147, 21],
            ["july-4", 184, 26],
            ["labor", 246, 35],
            ["halloween", 303, 43],
            ["thanksgiving-eve", 327, 47],
            ["thanksgiving", 328, 47],
        ])
    })
    it("in the middle: the half year either side", () => {
        expect([anchorCol(MOVING_DAYS[0], "day", "middle"), anchorCol(MOVING_DAYS[0], "week", "middle")]).toEqual([182, 26])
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
    it("finds the last Saturday of October", async () => {
        const { halloweenSaturday } = await import("./HalloweenPlot")
        // Oct 31 2026: a Saturday itself; 2024: a Thursday; 2025: a Friday; 2023: a Tuesday; 2021: a Sunday.
        expect([2026, 2024, 2025, 2023, 2021].map(y => {
            const { m, d } = fromEpochDay(halloweenSaturday(y))
            return `${m}/${d}`
        })).toEqual(["10/31", "10/26", "10/25", "10/28", "10/30"])
    })
})

describe("ratiosAround", () => {
    // 2019: 1 a day, but 2 on Saturdays, and 4 on Thu Oct 31.
    const rows: DayRow[] = []
    for (let e = epochDay(2019, 1, 1); e <= epochDay(2019, 12, 31); e++) {
        const { y, m, d } = fromEpochDay(e)
        rows.push(row(y, m, d, 12, m === 10 && d === 31 ? 4 : new Date(e * 864e5).getUTCDay() === 6 ? 2 : 1))
    }
    const s = dailySeries(rows, Q)!

    it("compares each day with its own weekday", () => {
        // Oct 31: 4 against Thursdays of 1; the Saturday before: 2 against Saturdays of 2; Nov 7, a Thursday a week
        // later, has Oct 31 among its 8 baseline Thursdays: 1 / (11/8).
        const { means, years } = ratiosAround(s, [2019], y => epochDay(y, 10, 31), 7)
        expect(years).toEqual([2019])
        expect([means[7], means[5], means[14]]).toEqual([4, 1, 8 / 11])
    })
})

describe("monthTicks", () => {
    const years = Array.from({ length: 25 }, (_, i) => 2001 + i)
    it("lined up on Memorial Day (column 182), by day: each month where its 15th falls in the middle year (May 28's)", () => {
        expect(monthTicks(years, "memorial", "day", "middle")).toEqual([
            [18, "Dec"], [49, "Jan"], [80, "Feb"], [108, "Mar"], [139, "Apr"], [169, "May"],
            [200, "Jun"], [230, "Jul"], [261, "Aug"], [292, "Sep"], [322, "Oct"], [353, "Nov"],
        ])
    })
    it("by week", () => {
        expect(monthTicks(years, "memorial", "week", "middle")).toEqual([
            [2, "Dec"], [7, "Jan"], [11, "Feb"], [15, "Mar"], [20, "Apr"], [24, "May"],
            [28, "Jun"], [33, "Jul"], [37, "Aug"], [41, "Sep"], [46, "Oct"], [50, "Nov"],
        ])
    })
    it("lined up on Halloween, a date: Oct 15 is 16 days before it", () => {
        expect(monthTicks(years, "halloween", "day", "middle")).toEqual([
            [13, "May"], [44, "Jun"], [74, "Jul"], [105, "Aug"], [136, "Sep"], [166, "Oct"],
            [197, "Nov"], [227, "Dec"], [258, "Jan"], [289, "Feb"], [317, "Mar"], [348, "Apr"],
        ])
    })
    it("lined up on Thanksgiving where it usually falls: Jan–Dec, each at its 15th's day of a common year", () => {
        expect(monthTicks(years, "thanksgiving", "day")).toEqual([
            [14, "Jan"], [45, "Feb"], [73, "Mar"], [104, "Apr"], [134, "May"], [165, "Jun"],
            [195, "Jul"], [226, "Aug"], [257, "Sep"], [287, "Oct"], [318, "Nov"], [348, "Dec"],
        ])
    })
})

describe("dayRatiosAround", () => {
    // 2019: 1 a day, 2 on Saturdays, until DST ends (Sun Nov 3); from then on twice that.
    const switchDay = epochDay(2019, 11, 3)
    const rows: DayRow[] = []
    for (let e = epochDay(2019, 1, 1); e <= epochDay(2019, 12, 31); e++) {
        const { y, m, d } = fromEpochDay(e)
        const n = (new Date(e * 864e5).getUTCDay() === 6 ? 2 : 1) * (e >= switchDay ? 2 : 1)
        rows.push(row(y, m, d, 12, n))
    }
    const s = dailySeries(rows, Q)!

    it("compares each day with its weekday in the 4 weeks before; a trailing 7-day mean ramps up over the week after", () => {
        const { ratios, years } = dayRatiosAround(s, [2019], () => switchDay, 4)
        expect(years).toEqual([2019])
        expect(ratios).toEqual([...Array(28).fill(1), ...Array(35).fill(2)])
        const avg = trailingMean(ratios, 7)
        expect(avg.slice(26, 36).map(v => Number.isNaN(v) ? v : Number(v.toFixed(4)))).toEqual(
            [1, 1, 8 / 7, 9 / 7, 10 / 7, 11 / 7, 12 / 7, 13 / 7, 2, 2].map(v => Number(v.toFixed(4))))
        expect(avg.slice(0, 7).map(Number.isNaN)).toEqual([true, true, true, true, true, true, false])
    })
    it("with lead days before the 4 weeks (same baseline), a trailing mean covers the first day", () => {
        const { ratios } = dayRatiosAround(s, [2019], () => switchDay, 4, 6)
        expect(ratios).toEqual([...Array(34).fill(1), ...Array(35).fill(2)])
        expect(trailingMean(ratios, 7).slice(6, 8)).toEqual([1, 1])
    })
})

describe("monthSpans", () => {
    const years = Array.from({ length: 25 }, (_, i) => 2001 + i)
    it("by date: each month starts on one column edge (Feb 29 has its own column)", () => {
        expect(monthSpans(years, "date", "day")).toEqual([
            [30.5, 30.5, "Feb"], [59.5, 59.5, "Mar"], [90.5, 90.5, "Apr"], [120.5, 120.5, "May"], [151.5, 151.5, "Jun"],
            [181.5, 181.5, "Jul"], [212.5, 212.5, "Aug"], [243.5, 243.5, "Sep"], [273.5, 273.5, "Oct"],
            [304.5, 304.5, "Nov"], [334.5, 334.5, "Dec"],
        ])
    })
    it("weekdays lined up: a month starts on any of 7 columns (Jan 1 on a Sunday … a Saturday)", () => {
        expect(monthSpans(years, "weekday", "day").slice(0, 3)).toEqual([
            [30.5, 36.5, "Feb"], [58.5, 64.5, "Mar"], [89.5, 95.5, "Apr"],
        ])
    })
    it("lined up on Thanksgiving, by week: within a week either side", () => {
        const spans = monthSpans(years, "thanksgiving", "week", "middle")
        expect(spans.map(([, , m]) => m)).toEqual(["Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec", "Jan", "Feb", "Mar", "Apr", "May"])
        expect(spans.map(([a, b]) => b - a).every(w => w > 0 && w <= 1)).toBe(true)
    })
    it("lined up on Thanksgiving where it usually falls, by day: each month's start within a few days of its day of the year, and the next Jan at the end", () => {
        // Rows start Dec 29 – Jan 5 (Thanksgiving, Nov 22–28, is days 325–332 of its year; its column 328): Feb 1, day 31, is at 26.5–33.5
        expect(monthSpans(years, "thanksgiving", "day")).toEqual([
            [26.5, 33.5, "Feb"], [55.5, 61.5, "Mar"], [86.5, 92.5, "Apr"], [116.5, 122.5, "May"], [147.5, 153.5, "Jun"],
            [177.5, 183.5, "Jul"], [208.5, 214.5, "Aug"], [239.5, 245.5, "Sep"], [269.5, 275.5, "Oct"],
            [300.5, 306.5, "Nov"], [330.5, 336.5, "Dec"], [361.5, 364.5, "Jan"],
        ])
    })
})

describe("columnMeans", () => {
    const cell = (y: number, col: number, value: number, base?: number): Cell => ({ y, col, e0: 0, e1: 0, value, base })
    it("averages counts down each column, with ±2 standard errors; a column with under 2 years has none", () => {
        const cells = [
            [cell(2001, 0, 10), cell(2001, 1, 5), null],
            [cell(2002, 0, 14), null, cell(2002, 2, 1)],
        ]
        // col 0: mean 12, sd √8, se √8/√2 = 2
        expect(columnMeans(cells, "count")).toEqual([{ col: 0, mean: 12, lo: 8, hi: 16, years: 2 }, null, null])
    })
    it("averages ratios by their log (½× and 2× average to 1×), skipping cells without a baseline", () => {
        const cells = [
            [cell(2001, 0, 1, 2), cell(2001, 1, 4, 2)],
            [cell(2002, 0, 4, 2), cell(2002, 1, 4)],
            [cell(2003, 0, 2, 2), cell(2003, 1, 8, 4)],
        ]
        const [c0, c1] = columnMeans(cells, "local")
        // col 0: log2s −1, 1, 0: mean 0 (1×), sd 1, se 1/√3
        const fixed = (m: typeof c0) => m && { ...m, lo: m.lo.toFixed(9), hi: m.hi.toFixed(9) }
        expect(fixed(c0)).toEqual({ col: 0, mean: 1, lo: (2 ** (-2 / Math.sqrt(3))).toFixed(9), hi: (2 ** (2 / Math.sqrt(3))).toFixed(9), years: 3 })
        // col 1: log2s 1, 1 (2002's has no baseline): 2×, no spread
        expect(c1).toEqual({ col: 1, mean: 2, lo: 2, hi: 2, years: 2 })
    })
})

describe("avgRange", () => {
    const m = (col: number, mean: number) => ({ col, mean, lo: mean, hi: mean, years: 25 })
    // 100 columns at 1.0–1.2 (steps of 0.002), one at 0.5 (Christmas)
    const means = [...Array.from({ length: 100 }, (_, i) => m(i, 1 + i * 0.002)), m(100, 0.5)]
    it("spans the 2nd to 98th percentiles, padded 10% and including 1×, so one extreme day runs off it", () => {
        const [lo, hi] = avgRange(means, -0.5, 100.5, true)!
        // Sorted, 101 values: 0.5, 1.000, …, 1.198. 2nd percentile: [2] = 1.002, so 1× (lower); 98th: [98] = 1.194;
        // pad 10% of 0.194
        expect([lo.toFixed(4), hi.toFixed(4)]).toEqual(["0.9806", "1.2134"])
    })
    it("only over the columns in view (zoomed)", () => {
        const [lo, hi] = avgRange(means, 49.5, 60.5, false)!
        // Columns 49–60 (each partly in view): 1.098–1.120, padded 10% of 0.022
        expect([lo.toFixed(4), hi.toFixed(4)]).toEqual(["1.0958", "1.1222"])
    })
    it("is null with no averages in view", () => {
        expect(avgRange([null, null], 0, 1, true)).toBe(null)
    })
})

describe("rowsRange", () => {
    const cell = (y: number, col: number, value: number, base?: number): Cell => ({ y, col, e0: 0, e1: 0, value, base })
    // 2 rows of 51 columns: counts 100–150 and 200–250; a gap in row 1's column 0
    const rows = [
        Array.from({ length: 51 }, (_, c) => cell(2001, c, 100 + c)),
        [null, ...Array.from({ length: 50 }, (_, i) => cell(2002, i + 1, 201 + i))],
    ]
    it("spans every row's cells in view (2nd–98th percentiles, padded 10%), and the average's range", () => {
        // 101 values, 100–150 and 201–250: 2nd percentile [2] = 102, 98th [98] = 248; pad 14.6
        expect(rowsRange(rows, "count", -0.5, 50.5, [120, 130])!.map(v => v.toFixed(1))).toEqual(["87.4", "262.6"])
        // An average past the rows' widens it
        expect(rowsRange(rows, "count", -0.5, 50.5, [50, 130])!.map(v => v.toFixed(1))).toEqual(["50.0", "262.6"])
    })
    it("only over the columns in view", () => {
        // Columns 9–20 (each partly in view, as `avgRange`): 109–120 and 209–220, 24 values: [0] = 109 (the 2nd
        // percentile rounds to 0), [23] = 220; pad 11.1
        expect(rowsRange(rows, "count", 9.5, 20.5, null)!.map(v => v.toFixed(1))).toEqual(["97.9", "231.1"])
    })
    it("as ratios: each cell's value over its base, clamped at 1/16×; none without a base", () => {
        expect([cellValue(cell(2001, 0, 3, 2), "local"), cellValue(cell(2001, 0, 0, 2), "local"), cellValue(cell(2001, 0, 3), "year")])
            .toEqual([1.5, 1 / 16, null])
    })
})

describe("wrapRows", () => {
    it("lays each row out between the end of the one before and the start of the one after; empty past the first and last", () => {
        expect(wrapRows([["a1", "a2"], ["b1", null], ["c1", "c2"]], 2)).toEqual([
            [null, null, "a1", "a2", "b1", null],
            ["a1", "a2", "b1", null, "c1", "c2"],
            ["b1", null, "c1", "c2", null, null],
        ])
    })
})

describe("ratioTicks", () => {
    it("is 1× and round steps either side, at most 3", () => {
        expect([
            ratioTicks([0.98, 1.22]),
            ratioTicks([0.75, 1.35]),
            ratioTicks([0.4, 1.4]),
            ratioTicks([0.99, 1.01]),
        ]).toEqual([[1, 1.1, 1.2], [0.8, 1, 1.2], [0.5, 1], [1]])
    })
})

describe("yearRuns", () => {
    it("joins consecutive years into runs, in order, the century shortened within one", () => {
        expect([
            yearRuns([2007, 2008, 2009, 2010]),
            yearRuns([2019, 2001, 2002, 2003, 2004, 2005, 2006]),
            yearRuns([2013]),
            yearRuns([1999, 2000, 2001]),
            yearRuns([2001, 2003, 2005]),
            yearRuns([2001, 2003, 2005, 2007]),
            yearRuns([2001, 2003, 2005, 2007], 4),
        ]).toEqual([
            "2007–10",
            "2001–06, 2019",
            "2013",
            "1999–2001",
            "2001, 2003, 2005",
            "4 years",
            "2001, 2003, 2005, 2007",
        ])
    })
})

describe("dayTicks", () => {
    it("by date: every day as the room allows, the month's name on its 1st and the first in view, no labels overlapping", () => {
        // Oct 28 – Nov 2 (columns 301–306), 30px a day: "Nov 1", then the first in view whose label fits in the plot ("Oct 28"
        // would run off it), then the numbers that fit between them
        expect(dayTicks("date", "day", "usual", 300.5, 306.5, 30)).toEqual([[302, "Oct 29"], [305, "Nov 1"], [306, "2"]])
        // 5px a day: every 5th day; Oct 30 is too near Nov 1, and so is Nov 5 to its label
        expect(dayTicks("date", "day", "usual", 299.5, 321.5, 5)).toEqual([[305, "Nov 1"], [314, "10"], [319, "15"]])
        // Too narrow (4px a day), or weeks: the months' names instead
        expect(dayTicks("date", "day", "usual", 0, 100, 4)).toBeNull()
        expect(dayTicks("date", "week", "usual", 0, 10, 40)).toBeNull()
    })
    it("out past a row's ends: the next year's dates; a 1st wins over the first in view", () => {
        expect(dayTicks("date", "day", "usual", 364.5, 367.5, 30)).toEqual([[366, "Jan 1"], [367, "2"]])
    })
    it("by weekday: each column's", () => {
        expect(dayTicks("weekday", "day", "usual", -0.5, 7.5, 16)).toEqual([0, 1, 2, 3, 4, 5, 6, 7].map(c => [c, "SMTWTFSS"[c]]))
        expect(dayTicks("weekday", "day", "usual", -0.5, 7.5, 12)).toBeNull()
        expect(dayTicks("weekday", "day", "usual", 0.5, 2.5, 30)).toEqual([[1, "Mon"], [2, "Tue"]])
    })
    it("lined up on a moving day: days from it, its name first", () => {
        expect(dayTicks("thanksgiving", "day", "usual", 322.5, 333.5, 20)).toEqual([[323, "−5"], [325, "−3"], [328, "Thanksgiving"], [331, "+3"], [333, "+5"]])
    })
})
