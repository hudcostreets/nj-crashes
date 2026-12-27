import { describe, expect, it } from "vitest"
import { ago, duration } from "./durations"

const MIN = 60_000
const HR = 60 * MIN

describe("ago", () => {
    it("rounds down to minutes, then hours (under 2 days), then days", () => {
        expect([0.5 * MIN, MIN, 59 * MIN, HR, 25 * HR, 47.9 * HR, 48 * HR, 100 * HR].map(ago)).toEqual([
            "just now", "1 minute ago", "59 minutes ago", "1 hour ago", "25 hours ago", "47 hours ago", "2 days ago", "4 days ago",
        ])
    })
})

describe("duration", () => {
    it("shows seconds, minutes and seconds, or hours and minutes", () => {
        expect([12_400, 60_000, 404_000, HR + 3 * MIN + 20_000].map(duration)).toEqual(["12s", "1m 0s", "6m 44s", "1h 3m"])
    })
})
