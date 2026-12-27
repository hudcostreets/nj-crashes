import { describe, expect, it } from "vitest"
import { deadliestYears } from "./deadliestYears"

// NJ's totals, 2001–2025
const NJ = Object.fromEntries([
    707, 734, 701, 675, 714, 763, 722, 590, 584, 556, 627, 589, 542,
    556, 562, 602, 624, 563, 558, 587, 697, 689, 606, 684, 581,
].map((n, i) => [2001 + i, n]))

describe("deadliestYears", () => {
    it("picks the last 10 full years' top 3, and the last year before them as bad", () => {
        expect(deadliestYears({ ...NJ, 2026: 528 }, 2026)).toEqual({
            years: [{ year: 2021, n: 697 }, { year: 2022, n: 689 }, { year: 2024, n: 684 }],
            since: { year: 2007, n: 722 },
            first: 2001,
        })
    })
    it("has no `since` when the top years are a record", () => {
        const totals = { ...NJ, 2025: 800 }
        expect(deadliestYears(totals, 2026)?.since).toEqual({ year: 2007, n: 722 })
        expect(deadliestYears({ ...totals, 2024: 900, 2022: 850 }, 2026)).toEqual({
            years: [{ year: 2022, n: 850 }, { year: 2024, n: 900 }, { year: 2025, n: 800 }],
            since: null,
            first: 2001,
        })
    })
    it("needs a full window", () => {
        expect(deadliestYears({ 2020: 5, 2021: 6 }, 2026)).toBeNull()
    })
})
