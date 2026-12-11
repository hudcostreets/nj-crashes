import { describe, it, expect } from "vitest"
import { codeLabel } from "./codes"

const labels = (field: Parameters<typeof codeLabel>[0], year: number, codes: number[]) =>
    codes.map(c => codeLabel(field, c, year))

describe("codeLabel", () => {
    it("weather codes 6+ were renumbered in 2017", () => {
        const cs = [5, 6, 7, 8, 9, 10]
        expect(labels("env_condition", 2005, cs)).toEqual(["code 5", "code 6", "code 7", "code 8", "code 9", "code 10"])
        expect(labels("env_condition", 2016, cs)).toEqual([
            "Overcast", "Sleet/hail/freezing rain", "Blowing snow/sand/dirt", "Severe crosswinds", "code 9", "code 10",
        ])
        expect(labels("env_condition", 2017, cs)).toEqual([
            "Overcast", "Sleet/hail", "Freezing rain", "Blowing snow", "Blowing sand/dirt", "Severe crosswinds",
        ])
    })

    it("light codes are the same in every year", () => {
        const want = [
            "Daylight", "Dawn", "Dusk", "Dark (street lights off)", "Dark (no street lights)",
            "Dark (street lights on, continuous)", "Dark (street lights on, spot)",
        ]
        for (const year of [2001, 2010, 2023]) {
            expect(labels("light_condition", year, [1, 2, 3, 4, 5, 6, 7])).toEqual(want)
        }
    })

    it("vehicle types by era", () => {
        expect([2004, 2010, 2020].map(y => codeLabel("vehicle_type", 5, y))).toEqual(["Pickup/SUV", "Pickup", "Pickup"])
        expect([2004, 2010, 2020].map(y => codeLabel("vehicle_type", 31, y))).toEqual(["code 31", "code 31", "Bus (more than 15 seats)"])
    })

    it("missing and catch-all codes", () => {
        expect([null, undefined, 0, 98, 99, 42].map(c => codeLabel("surface_condition", c, 2022))).toEqual([
            "—", "—", "Unknown", "Not applicable", "Other", "code 42",
        ])
    })
})
