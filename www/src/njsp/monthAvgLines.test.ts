import { describe, expect, it } from "vitest"
import { monthAvgShapes, monthMeans, monthMeanShapes, trailingMonthAvgs } from "./monthAvgLines"

const months = (jan: number | null, feb: number | null) => [jan, feb, ...Array(10).fill(0)]

describe("trailingMonthAvgs", () => {
    const values = new Map([
        [2001, months(10, 4)],
        [2002, months(20, 6)],
        [2003, months(30, null)],  // Feb 2003 incomplete
        [2004, months(40, 8)],
    ])
    it("averages each month over the window ending at each year, from years before the drawn ones too", () => {
        expect(trailingMonthAvgs(values, [2002, 2003, 2004], 2).slice(0, 2)).toEqual([
            { month: 0, points: [{ year: 2002, avg: 15 }, { year: 2003, avg: 25 }, { year: 2004, avg: 35 }] },
            // 2003 lacks Feb, so neither 2003's window nor 2004's is full
            { month: 1, points: [{ year: 2002, avg: 5 }] },
        ])
    })
    it("leaves out years without a full window", () => {
        expect(trailingMonthAvgs(values, [2001, 2002], 3)[0]).toEqual({ month: 0, points: [] })
    })
})

describe("monthAvgShapes", () => {
    it("puts each point over its year's bar in the month's group, joining consecutive years", () => {
        // 4 years: each bar 0.2 wide (0.8 / 4), centered at -0.3, -0.1, 0.1, 0.3 from the month
        const avgs = [{ month: 1, points: [{ year: 2002, avg: 5 }, { year: 2003, avg: 6 }, { year: 2005, avg: 9 }] }]
        const line = { color: "#fff", width: 2 }
        const shapes = monthAvgShapes(avgs, [2002, 2003, 2004, 2005], { color: "#fff" })
        expect(shapes.map(s => ({ ...s, x0: +(s.x0 as number).toFixed(6), x1: +(s.x1 as number).toFixed(6) }))).toEqual([
            { type: "line", xref: "x", yref: "y", x0: 0.7, y0: 5, x1: 0.9, y1: 6, layer: "above", line },
        ])
    })
    it("draws the underlay first", () => {
        const avgs = [{ month: 0, points: [{ year: 2001, avg: 1 }, { year: 2002, avg: 2 }] }]
        const shapes = monthAvgShapes(avgs, [2001, 2002], { color: "#fff", underlay: { color: "#000", width: 4 } })
        expect(shapes.map(s => s.line)).toEqual([{ color: "#000", width: 4 }, { color: "#fff", width: 2 }])
    })
})

describe("monthMeans", () => {
    const values = new Map([
        [2001, months(10, 4)],
        [2002, months(20, null)],  // Feb 2002 incomplete
        [2003, months(30, 8)],
    ])
    it("averages each month over the given years, skipping incomplete months", () => {
        expect(monthMeans(values, [2002, 2003]).slice(0, 3)).toEqual([25, 8, 0])
        expect(monthMeans(values, [2001, 2002, 2003]).slice(0, 2)).toEqual([20, 6])
    })
    it("has no mean for a month no year has", () => {
        expect(monthMeans(values, [2002]).slice(0, 2)).toEqual([20, null])
    })
})

describe("monthMeanShapes", () => {
    it("spans each month's group of bars (1 - bargap wide), flat at its mean; underlay first", () => {
        const means = [12, null, ...Array(10).fill(null)]
        expect(monthMeanShapes(means, { bargap: 0.2, color: "#fff", underlay: { color: "#000", width: 4 } })).toEqual([
            { type: "line", xref: "x", yref: "y", x0: -0.4, y0: 12, x1: 0.4, y1: 12, layer: "above", line: { color: "#000", width: 4 } },
            { type: "line", xref: "x", yref: "y", x0: -0.4, y0: 12, x1: 0.4, y1: 12, layer: "above", line: { color: "#fff", width: 2 } },
        ])
    })
})
