import { describe, expect, it } from "vitest"
import { type HistRow, asOfYear, weekly } from "./portal"

const d = (iso: string) => new Date(`${iso}T00:00:00Z`)

/** Two crashes on Jan 2 (Essex), one reported a week later than the other; one on Jan 9 (Hudson), whose first version
 *  is non-fatal and whose amended version, two weeks on, is fatal with one death. */
const HIST: HistRow[] = [
    { date: d("2025-01-02"), cc: 7, verified: d("2025-01-05"), crashes: 1, fatal: 0, deaths: 0, injury: 1 },
    { date: d("2025-01-02"), cc: 7, verified: d("2025-01-12"), crashes: 1, fatal: 0, deaths: 0, injury: 0 },
    { date: d("2025-01-09"), cc: 9, verified: d("2025-01-12"), crashes: 1, fatal: 0, deaths: 0, injury: 2 },
    { date: d("2025-01-09"), cc: 9, verified: d("2025-01-26"), crashes: 0, fatal: 1, deaths: 1, injury: -1 },
]

const summary = (at: string) => {
    const y = asOfYear(2025, HIST, at)
    return {
        crashes: y.crashes, fatal: y.fatal, last: y.last.toISOString().slice(0, 10),
        rows: y.rows.map(r => [r.d.toISOString().slice(0, 10), r.cc, r.crashes, r.fatal, r.deaths, r.injury]),
    }
}

describe("asOfYear", () => {
    it("is empty before the first verified week", () => {
        expect(summary("2025-01-04")).toEqual({ crashes: 0, fatal: 0, last: "2025-01-01", rows: [] })
    })
    it("counts the versions verified by then", () => {
        expect(summary("2025-01-05")).toEqual({
            crashes: 1, fatal: 0, last: "2025-01-02",
            rows: [["2025-01-02", 7, 1, 0, 0, 1]],
        })
        // A date between weeks: the weeks ending by then.
        expect(summary("2025-01-20")).toEqual({
            crashes: 3, fatal: 0, last: "2025-01-09",
            rows: [["2025-01-02", 7, 2, 0, 0, 1], ["2025-01-09", 9, 1, 0, 0, 2]],
        })
    })
    it("applies amendments", () => {
        expect(summary("2025-01-26")).toEqual({
            crashes: 3, fatal: 1, last: "2025-01-09",
            rows: [["2025-01-02", 7, 2, 0, 0, 1], ["2025-01-09", 9, 1, 1, 1, 1]],
        })
    })
    it("feeds the weekly counts", () => {
        expect(weekly(asOfYear(2025, HIST, "2025-01-12")).slice(0, 3)).toEqual([2, 1, 0])
        expect(weekly(asOfYear(2025, HIST, "2025-01-12"), 9).slice(0, 3)).toEqual([0, 1, 0])
    })
})
