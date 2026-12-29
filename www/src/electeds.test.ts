import { describe, expect, it } from "vitest"
import { type ElectedsTerm, type PointResponse, repGroups } from "./electeds"

let id = 0
const term = (type: string, title: string, name: string, area_id: string, party: string | null = "D"): ElectedsTerm => ({
    id: ++id, title, party, start_date: null,
    person: { id: name.toLowerCase().replace(/ /g, "-"), name },
    office: { id: `${area_id}-${type}`, type },
    seat: { id: area_id, label: "", area_id, area: { id: area_id, name: "", path: "" } },
})
const area = (id: string, kind: string, name: string) => ({ id, kind, name, path: id })

describe("repGroups", () => {
    it("groups officials by area, town first, leaving out U.S. senators, the lieutenant governor and sheriffs", () => {
        const r: PointResponse = {
            at: "2026-12-28",
            areas: [
                area("34", "state", "New Jersey"),
                area("34-cd-8", "congressional_district", "New Jersey Congressional District 8"),
                area("34017", "county", "Hudson County"),
                area("3401736000", "muni", "Jersey City"),
                area("34-ld-32", "legislative_district", "New Jersey Legislative District 32"),
            ],
            terms: [
                term("governor", "Governor of New Jersey", "Gov A", "34"),
                term("lieutenant_governor", "Lieutenant Governor of New Jersey", "Lt B", "34"),
                term("state_assembly", "New Jersey Assembly Member, District 32", "Asm C", "34-ld-32"),
                term("state_assembly", "New Jersey Assembly Member, District 32", "Asm D", "34-ld-32"),
                term("state_senate", "New Jersey State Senator, District 32", "Sen E", "34-ld-32"),
                term("us_house", "U.S. Representative from New Jersey, District 8", "Rep F", "34-cd-8"),
                term("us_senate", "U.S. Senator from New Jersey", "Sen G", "34"),
                term("county_commissioner", "Hudson County Commissioner, District 4", "Com H", "34017-commissioner-district-4"),
                term("county_executive", "Hudson County Executive", "Exec I", "34017"),
                term("sheriff", "Hudson County Sheriff", "Sheriff J", "34017"),
                term("municipal_council", "Jersey City Council Member, At-large", "Cm K", "3401736000", null),
                term("municipal_council", "Jersey City Council Member, At-large", "Cm L", "3401736000", null),
                term("municipal_council", "Jersey City Council Member, Ward E", "Cm M", "3401736000-ward-e", null),
                term("mayor", "Mayor of Jersey City", "Mayor N", "3401736000", null),
            ],
        }
        expect(repGroups(r).map(g => [g.area.id, g.roles.map(({ role, terms }) => [role, terms.map(t => t.person.name)])])).toEqual([
            ["3401736000", [["Mayor", ["Mayor N"]], ["Council, at-large", ["Cm K", "Cm L"]], ["Council, Ward E", ["Cm M"]]]],
            ["34017", [["Executive", ["Exec I"]], ["Commissioner, District 4", ["Com H"]]]],
            ["34-ld-32", [["State Senate", ["Sen E"]], ["Assembly", ["Asm C", "Asm D"]]]],
            ["34-cd-8", [["U.S. House", ["Rep F"]]]],
            ["34", [["Governor", ["Gov A"]]]],
        ])
    })

    it("lists at-large commissioners together, and skips areas with no one shown", () => {
        const r: PointResponse = {
            at: "2026-12-28",
            areas: [area("34001", "county", "Atlantic County"), area("34-ld-2", "legislative_district", "LD 2")],
            terms: [
                term("county_commissioner", "Atlantic County Commissioner, At-large", "Com A", "34001", "R"),
                term("county_commissioner", "Atlantic County Commissioner, District 3", "Com B", "34001-commissioner-district-3", "R"),
                term("county_commissioner", "Atlantic County Commissioner, At-large", "Com C", "34001", "R"),
            ],
        }
        expect(repGroups(r).map(g => [g.area.id, g.roles.map(({ role, terms }) => [role, terms.map(t => t.person.name)])])).toEqual([
            ["34001", [["Commissioners, at-large", ["Com A", "Com C"]], ["Commissioner, District 3", ["Com B"]]]],
        ])
    })
})
