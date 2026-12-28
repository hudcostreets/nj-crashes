import { describe, expect, it } from "vitest"
import { clockTime } from "./time"

describe("clockTime", () => {
    it("writes the meridiem as one lowercase letter", () => {
        const at = (h: number, m: number) => clockTime(new Date(2025, 11, 31, h, m))
        expect([at(0, 5), at(9, 42), at(11, 59), at(12, 0), at(13, 7), at(23, 58)]).toEqual(
            ["12:05a", "9:42a", "11:59a", "12:00p", "1:07p", "11:58p"],
        )
    })
})
