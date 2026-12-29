/** Who represents a place, from electeds (`electeds.hccs.dev`, repo `hccs/electeds`): its `/point` API returns the
 *  areas a point is in (legislative and congressional districts, county, commissioner district, town, ward) and their
 *  officials' current terms. Towns' officials are only there for Hudson County so far. */
import { useEffect, useState } from "react"

export const ELECTEDS_API = "https://electeds-api.hccs.dev"
export const ELECTEDS_SITE = "https://electeds.hccs.dev"

export type ElectedsArea = { id: string, kind: string, name: string, path: string }
export type ElectedsTerm = {
    id: number
    title: string
    party: string | null
    start_date: string | null
    person: { id: string, name: string }
    office: { id: string, type: string }
    seat: { id: string, label: string, area_id: string, area: { id: string, name: string, path: string } }
}
export type PointResponse = { at: string, areas: ElectedsArea[], terms: ElectedsTerm[] }

export const personUrl = (id: string) => `${ELECTEDS_SITE}/people/${id}`
export const areaUrl = (path: string) => `${ELECTEDS_SITE}/${path}`

const cache = new Map<string, Promise<PointResponse>>()

/** `/point` for a spot (5 decimals: about a meter), once per spot per page load. */
export function fetchPoint(lat: number, lon: number): Promise<PointResponse> {
    const key = `${lat.toFixed(5)},${lon.toFixed(5)}`
    let p = cache.get(key)
    if (!p) {
        const [la, lo] = key.split(",")
        p = fetch(`${ELECTEDS_API}/point?lat=${la}&lon=${lo}`).then(r => {
            if (!r.ok) throw new Error(`electeds /point: HTTP ${r.status}`)
            return r.json() as Promise<PointResponse>
        })
        p.catch(() => cache.delete(key))
        cache.set(key, p)
    }
    return p
}

export function usePoint(lat: number | null, lon: number | null): { data?: PointResponse, error?: string } {
    const [state, setState] = useState<{ data?: PointResponse, error?: string }>({})
    useEffect(() => {
        if (lat == null || lon == null) return
        let live = true
        setState({})
        fetchPoint(lat, lon).then(
            data => { if (live) setState({ data }) },
            e => { if (live) setState({ error: String(e?.message ?? e) }) },
        )
        return () => { live = false }
    }, [lat, lon])
    return state
}

/** One line of the "Represented by" list: an area and its officials, by role. */
export type RepGroup = { area: ElectedsArea, roles: { role: string, terms: ElectedsTerm[] }[] }

/** Offices shown, by the area they belong to, broadest last: the town's (Hudson only), the county's, the legislative
 *  district's, the congressional district's, and the governor. U.S. senators, the lieutenant governor and sheriffs
 *  are left out (the same for every spot in the state or county, or not about roads). */
const LEVELS: { kind: string, offices: { type: string, role: (t: ElectedsTerm) => string }[] }[] = [
    {
        kind: "muni", offices: [
            { type: "mayor", role: () => "Mayor" },
            { type: "municipal_council", role: t => t.seat.area_id.includes("-ward-") ? `Council, ${suffix(t)}` : "Council, at-large" },
        ],
    },
    {
        kind: "county", offices: [
            { type: "county_executive", role: () => "Executive" },
            { type: "county_commissioner", role: t => t.seat.area_id.includes("-commissioner-district-") ? `Commissioner, ${suffix(t)}` : "Commissioners, at-large" },
        ],
    },
    {
        kind: "legislative_district", offices: [
            { type: "state_senate", role: () => "State Senate" },
            { type: "state_assembly", role: () => "Assembly" },
        ],
    },
    { kind: "congressional_district", offices: [{ type: "us_house", role: () => "U.S. House" }] },
    { kind: "state", offices: [{ type: "governor", role: () => "Governor" }] },
]

/** "Atlantic County Commissioner, District 3" → "District 3" */
const suffix = (t: ElectedsTerm) => t.title.includes(", ") ? t.title.slice(t.title.lastIndexOf(", ") + 2) : t.seat.label

export function repGroups(r: PointResponse): RepGroup[] {
    const out: RepGroup[] = []
    for (const level of LEVELS) {
        const area = r.areas.find(a => a.kind === level.kind)
        if (!area) continue
        const roles: RepGroup["roles"] = []
        for (const { type, role } of level.offices) {
            for (const t of r.terms.filter(t => t.office.type === type)) {
                const name = role(t)
                const g = roles.find(x => x.role === name)
                if (g) g.terms.push(t)
                else roles.push({ role: name, terms: [t] })
            }
        }
        if (roles.length) out.push({ area, roles })
    }
    return out
}
