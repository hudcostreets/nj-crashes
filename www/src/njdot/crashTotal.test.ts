import { describe, expect, it } from "vitest"
import { crashesBeforeMonth, monthlyFile, MonthlyCount, totalPlan } from "./crashTotal"
import { EndYear } from "@/src/constants"

describe("totalPlan", () => {
    it("the default view (data's end + 1 day) needs no API count", () => {
        expect(totalPlan(`${EndYear + 1}-01-01`)).toEqual({ year: EndYear + 1, month: 1, partial: null })
    })
    it("a date inside a month counts that month's first days from the API", () => {
        expect(totalPlan("2019-06-17")).toEqual({ year: 2019, month: 6, partial: { after: "2019-06-01", before: "2019-06-17" } })
    })
    it("the first of a month needs only whole months", () => {
        expect(totalPlan("2019-06-01")).toEqual({ year: 2019, month: 6, partial: null })
    })
    it("a month past the data needs no API count", () => {
        expect(totalPlan(`${EndYear + 2}-03-15`)).toEqual({ year: EndYear + 2, month: 3, partial: null })
    })
})

describe("crashesBeforeMonth", () => {
    const rows: MonthlyCount[] = [
        { cc: 9, mc: 2, y: 2019, m: 5, s: 'f', n: 1 },
        { cc: 9, mc: 2, y: 2019, m: 5, s: 'i', n: 10 },
        { cc: 9, mc: 2, y: 2019, m: 5, s: 'p', n: 100 },
        { cc: 9, mc: 2, y: 2019, m: 6, s: 'i', n: 20 },
        { cc: 9, mc: 6, y: 2019, m: 5, s: 'i', n: 1000 },
        { cc: 9, mc: 2, y: 2018, m: 12, s: 'i', n: 5 },
    ]
    it("sums injury and fatal crashes in whole months before the given one, in the town", () => {
        expect(crashesBeforeMonth(rows, 2019, 6, { cc: 9, mc: 2 })).toEqual(16)
        expect(crashesBeforeMonth(rows, 2019, 7, { cc: 9, mc: 2 })).toEqual(36)
        expect(crashesBeforeMonth(rows, 2019, 1, { cc: 9, mc: 2 })).toEqual(5)
    })
    it("a county's rows are filtered by `cc`", () => {
        const county: MonthlyCount[] = [{ cc: 9, y: 2019, m: 5, s: 'i', n: 7 }, { cc: 2, y: 2019, m: 5, s: 'i', n: 70 }]
        expect(crashesBeforeMonth(county, 2020, 1, { cc: 9, mc: null })).toEqual(7)
    })
})

describe("monthlyFile", () => {
    it("picks the town, county or state file", () => {
        expect(monthlyFile({ cc: 9, mc: 2 })).toEqual({ url: "/data/njdot/ymccmcs/9.parquet", columns: ['mc', 'y', 'm', 's', 'n'] })
        expect(monthlyFile({ cc: 9, mc: null })).toEqual({ url: "/data/njdot/ymccs.parquet", columns: ['cc', 'y', 'm', 's', 'n'] })
        expect(monthlyFile({ cc: null, mc: null })).toEqual({ url: "/data/njdot/yms.parquet", columns: ['y', 'm', 's', 'n'] })
    })
})
