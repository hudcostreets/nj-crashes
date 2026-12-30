/** The day views' shared filter, in the URL, and how to name what it counts. */
import { useMemo } from "react"
import { defStringParam, enumParam, useUrlState } from "use-prms"
import {
    type Condition, Conditions, type MeasureKind, MeasureKinds, type Severity, Severities, type VictimType, VictimTypes,
} from "@/src/njdot/data"
import type { DayQuery } from "./data"

/** People counted unless picked otherwise: everyone killed or injured (not "No Apparent Injury") */
export const DEFAULT_CONDS: Condition[] = ["f", "s", "m", "p"]

/** Times of day, `[from, to)` hours: any of them are counted (`?h=`, their keys) */
export const HOURS: { key: string, label: string, span: string, hours: [number, number] }[] = [
    { key: "0-6", label: "Night", span: "12–6am", hours: [0, 6] },
    { key: "6-10", label: "Morning", span: "6–10am", hours: [6, 10] },
    { key: "10-16", label: "Midday", span: "10am–4pm", hours: [10, 16] },
    { key: "16-20", label: "Evening", span: "4–8pm", hours: [16, 20] },
    { key: "20-24", label: "Late", span: "8pm–12am", hours: [20, 24] },
]
export const HOUR_KEYS = HOURS.map(h => h.key)
export const hoursLabel = (h: typeof HOURS[number]) => `${h.label} (${h.span})`
/** `?h=`'s keys (comma-separated; none: all day), in `HOURS`' order */
const hourKeys = (s: string) => s ? HOURS.filter(h => s.split(",").includes(h.key)).map(h => h.key) : HOUR_KEYS

const codes = <T extends string>(s: string, all: readonly T[]) => all.filter(c => s.includes(c))

/** The query in the URL: `u` (crashes, people, vehicles), `s` (crash severities), `v` (victim types), `c` (people's
 *  conditions; default: all but uninjured, as on the homepage), `h` (hours). */
export function useDayQuery() {
    const [measure, setMeasure] = useUrlState("u", enumParam<MeasureKind>("crashes", MeasureKinds))
    const [sevs, setSevs] = useUrlState("s", defStringParam("fip"))
    const [types, setTypes] = useUrlState("v", defStringParam("dopbu"))
    const [conds, setConds] = useUrlState("c", defStringParam(DEFAULT_CONDS.join("")))
    const [hours, setHours] = useUrlState("h", defStringParam(""))
    const hourSel = useMemo(() => hourKeys(hours), [hours])
    const q: DayQuery = useMemo(() => ({
        measure,
        sev: codes(sevs, Severities),
        types: codes(types, VictimTypes),
        conds: codes(conds, Conditions),
        hours: HOURS.filter(h => hourSel.includes(h.key)).map(h => h.hours),
    }), [measure, sevs, types, conds, hourSel])
    return {
        q, hours: hourSel,
        setMeasure,
        setSev: (s: Severity[]) => setSevs(Severities.filter(x => s.includes(x)).join("")),
        setTypes: (t: VictimType[]) => setTypes(VictimTypes.filter(x => t.includes(x)).join("")),
        setConds: (c: Condition[]) => setConds(Conditions.filter(x => c.includes(x)).join("")),
        setHours: (keys: string[]) => setHours(keys.length === HOURS.length ? "" : HOURS.filter(h => keys.includes(h.key)).map(h => h.key).join(",")),
    }
}


const or = (xs: string[]) => xs.length < 3 ? xs.join(" or ") : `${xs.slice(0, -1).join(", ")} or ${xs[xs.length - 1]}`

const PLURAL: Record<VictimType, string> = { d: "drivers", o: "passengers", p: "pedestrians", b: "cyclists", u: "people of unknown role" }
const ARTICLE: Record<VictimType, string> = { d: "a driver", o: "a passenger", p: "a pedestrian", b: "a cyclist", u: "someone of unknown role" }

function condPhrase(conds: Condition[]): string {
    const key = Conditions.filter(c => conds.includes(c)).join("")
    const named: Record<string, string> = {
        f: "killed", fs: "killed or seriously injured", fsm: "killed or injured (serious or minor)", fsmp: "killed or injured",
        s: "seriously injured", sm: "injured (serious or minor)", smp: "injured", fsmpn: "",
    }
    if (key in named) return named[key]
    return conds.map(c => ({ f: "killed", s: "seriously injured", m: "with minor injuries", p: "possibly injured", n: "uninjured" })[c]).join(" or ")
}

/** "crashes", "fatal crashes involving a pedestrian", "pedestrians killed or seriously injured", "vehicles in fatal
 *  crashes", … */
export function unitLabel(q: DayQuery): string {
    const sev = q.sev.length === Severities.length ? "" : or(q.sev.map(s => ({ f: "fatal", i: "injury", p: "property-damage" })[s]))
    const inSev = sev ? ` in ${sev} crashes` : ""
    if (!q.sev.length) return `${q.measure} (in no crashes)`
    if (q.measure === "people") {
        const who = q.types.length === VictimTypes.length ? "people" : q.types.map(r => PLURAL[r]).join(" and ")
        return [who || "nobody", condPhrase(q.conds)].filter(Boolean).join(" ") + inSev
    }
    if (q.measure === "vehicles") return `vehicles${inSev || " in crashes"}`
    const crashes = [sev, "crashes"].filter(Boolean).join(" ")
    if (q.types.length === VictimTypes.length) return crashes
    return q.types.length ? `${crashes} involving ${or(q.types.map(t => ARTICLE[t]))}` : "(no crashes)"
}
