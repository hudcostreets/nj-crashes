/**
 * Per-crash OG cards: `/crash/:year/:cc/:mc/:case` (an NJDOT crash, `CrashDetailPage`)
 * → `/og/crash.png?year=&cc=&mc=&case=`. The card shows the crash's date, place,
 * casualties, people and vehicles, from the crashes API's `/njdot/crash` (the
 * response the page renders).
 */
import type { CC2MC2MN } from '../../src/county'
import { codeLabel, type CodedField } from '../../src/njdot/codes'
import { MONTHS } from './cards'
import type { Source } from './data'
import { SITE_NAME, type OgMeta } from './routes'
import { BODY, card, clip, GRID, INK, MUTED, PAD, rect, text, W, type Weight } from './svg'

export interface CrashKey {
    year: number
    cc: number
    mc: number
    case: string
}

export interface CrashRecord {
    year: number
    cc: number
    mc: number
    case: string
    dt: string
    severity: string
    road?: string | null
    cross_street?: string | null
    route?: number | null
    speed_limit?: number | null
    light_condition?: number | null
    surface_condition?: number | null
    env_condition?: number | null
    tk?: number | null
    ti?: number | null
}

export interface VehicleRecord {
    id: number
    vn: number | null
    make?: string | null
    model?: string | null
    vy?: number | null
    type?: number | null
    hit_run?: boolean | number | null
}

export interface OccupantRecord {
    vehicle_id: number | null
    pos: number | null
    condition: number | null
    age: number | null
    sex: string | null
}

export interface PedestrianRecord {
    condition: number | null
    age: number | null
    sex: string | null
    cyclist?: boolean | number | null
}

export interface CrashDetail {
    crash: CrashRecord
    vehicles: VehicleRecord[]
    occupants: OccupantRecord[]
    pedestrians: PedestrianRecord[]
}

/** `/crash/2023/9/6/23-259337` → its key; null for any other path. */
export function crashKeyOfPath(pathname: string): CrashKey | null {
    const m = pathname.match(/^\/crash\/(\d{4})\/(\d{1,2})\/(\d{1,3})\/([^/]+)\/?$/)
    if (!m) return null
    const caseStr = decodeURIComponent(m[4])
    return caseStr ? { year: +m[1], cc: +m[2], mc: +m[3], case: caseStr } : null
}

export const crashPagePath = ({ year, cc, mc, case: c }: CrashKey) => `/crash/${year}/${cc}/${mc}/${encodeURIComponent(c)}`

export function crashCardPath({ year, cc, mc, case: c }: CrashKey): string {
    const sp = new URLSearchParams({ year: String(year), cc: String(cc), mc: String(mc), case: c })
    return `/og/crash.png?${sp}`
}

/** `/og/crash.png?year=&cc=&mc=&case=` → its key; null if it isn't one, or a param is missing or junk. */
export function parseCrashCardUrl(url: URL): CrashKey | null {
    if (url.pathname !== '/og/crash.png') return null
    const sp = url.searchParams
    const int = (k: string) => /^\d+$/.test(sp.get(k) ?? '') ? Number(sp.get(k)) : null
    const year = int('year'), cc = int('cc'), mc = int('mc'), c = sp.get('case')
    if (year === null || cc === null || mc === null || !c) return null
    return { year, cc, mc, case: c }
}

/** The crash, or null if the API doesn't have it. */
export async function loadCrash(src: Source, key: CrashKey): Promise<CrashDetail | null> {
    const sp = new URLSearchParams({ year: String(key.year), cc: String(key.cc), mc: String(key.mc), case: key.case })
    const res = await src.api(`/njdot/crash?${sp}`)
    if (res.status === 404) return null
    if (!res.ok) throw new Error(`/njdot/crash: HTTP ${res.status}`)
    return res.json()
}

const SEVERITY: Record<string, string> = { f: 'Fatal crash', i: 'Injury crash', p: 'Property-damage crash' }
/** NJTR-1 physical condition (KABCO). */
const CONDITION: Record<number, string> = {
    1: 'killed', 2: 'seriously injured', 3: 'injured', 4: 'possible injury', 5: 'not injured',
}
const KILLED_FILL = '#f0716a'
const INJURED_FILL = '#f2a65a'
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** Words in all caps (as most reports enter them) → title case, keeping route prefixes and codes ("NJ 440", "CR 501"). */
export function titleCase(s: string): string {
    if (s !== s.toUpperCase()) return s
    const KEEP = new Set(['NJ', 'US', 'CR', 'I', 'SR', 'NE', 'NW', 'SE', 'SW', 'PA', 'NY', 'JFK', 'MLK'])
    // `\b`: a word's start, so "12TH" → "12th", not "12Th".
    return s.toLowerCase().replace(/\b[a-z][a-z']*/g, w => KEEP.has(w.toUpperCase()) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1))
}

/** A road name as a report gives it, tidied: title-cased, without the asterisks some reports pad it with. */
function roadName(s: string | null | undefined): string | null {
    const t = s?.replace(/\*+/g, ' ').replace(/\s+/g, ' ').trim()
    return t ? titleCase(t) : null
}

/** `2023-12-19 17:15:00` (local time, as the API returns it) → its parts. */
function parseDt(dt: string) {
    const [y, mo, d, h, mi] = dt.match(/\d+/g)!.map(Number)
    return { y, mo, d, h, mi, dow: new Date(Date.UTC(y, mo - 1, d)).getUTCDay() }
}

/** "5:15 PM". */
export const crashClock = (dt: string) => {
    const { h, mi } = parseDt(dt)
    return `${(h + 11) % 12 + 1}:${String(mi).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}

/** "Dec 19 · 5:15 PM". */
export const crashDayTime = (dt: string) => {
    const { mo, d } = parseDt(dt)
    return `${MONTHS[mo - 1]} ${d} · ${crashClock(dt)}`
}

/** "Dec 19, 2023". */
export const crashDay = (dt: string) => {
    const { y, mo, d } = parseDt(dt)
    return `${MONTHS[mo - 1]} ${d}, ${y}`
}

/** "Tue 5:15 PM". */
export function crashTime(dt: string): string {
    return `${DAYS[parseDt(dt).dow]} ${crashClock(dt)}`
}

/** "Jersey City, Hudson County"; codes when a name's missing. */
export function crashPlace({ cc, mc }: CrashKey | CrashRecord, cc2mc2mn: CC2MC2MN): string {
    const c = cc2mc2mn[cc]
    const muni = c?.mc2mn[mc]
    if (!c) return `County ${cc}`
    return muni ? `${muni}, ${c.cn} County` : `${c.cn} County`
}

/** "NJ 440 & Danforth Ave"; one of them, or null. */
export function crashLocation(c: CrashRecord): string | null {
    const road = roadName(c.road)
    const cross = roadName(c.cross_street)
    return road && cross ? `${road} & ${cross}` : road ?? cross
}

/** "2018 Jeep Ren"; "Unknown vehicle". */
export function vehicleName(v: VehicleRecord): string {
    const parts = [v.vy ? String(v.vy) : null, v.make ? titleCase(v.make) : null, v.model ? titleCase(v.model) : null].filter(Boolean)
    return parts.length ? parts.join(' ') : 'Unknown vehicle'
}

export interface Person {
    /** "Pedestrian, 58F". */
    who: string
    condition: string
    /** Lower sorts first: killed, then injured, then the rest. */
    rank: number
}

const ageSex = (age: number | null, sex: string | null) =>
    `${age ? age : ''}${sex === 'M' || sex === 'F' ? sex : ''}`

/** Everyone in the crash, worst-hurt first: pedestrians and cyclists, then each vehicle's driver and passengers. */
export function people(d: CrashDetail): Person[] {
    const vn = new Map(d.vehicles.map(v => [v.id, v.vn]))
    const person = (role: string, age: number | null, sex: string | null, cond: number | null): Person => {
        const as = ageSex(age, sex)
        return { who: as ? `${role}, ${as}` : role, condition: CONDITION[cond ?? 0] ?? 'condition unknown', rank: cond && cond <= 4 ? cond : 9 }
    }
    const all = [
        ...d.pedestrians.map(p => person(p.cyclist ? 'Cyclist' : 'Pedestrian', p.age, p.sex, p.condition)),
        ...d.occupants.map(o => {
            const n = o.vehicle_id !== null ? vn.get(o.vehicle_id) : null
            return person(`${o.pos === 1 ? 'Driver' : 'Passenger'}${n ? ` (vehicle ${n})` : ''}`, o.age, o.sex, o.condition)
        }),
    ]
    return all.map((p, i) => ({ p, i })).sort((a, b) => a.p.rank - b.p.rank || a.i - b.i).map(({ p }) => p)
}

/** "1 killed · 3 injured"; "No injuries". */
export function casualties(c: CrashRecord): string {
    const parts = [c.tk ? `${c.tk} killed` : null, c.ti ? `${c.ti} injured` : null].filter(Boolean)
    return parts.length ? parts.join(' · ') : 'No injuries'
}

/** A coded field's label in the crash year's key (NJDOT renumbered some); null if unknown or missing. */
function label(f: CodedField, v: number | null | undefined, year: number): string | null {
    const l = codeLabel(f, v, year)
    return l === '—' || l === 'Unknown' || l.startsWith('code ') ? null : l
}

/** Up to two lines: the light ("Dark (street lights on, continuous)"), then "Dry · Clear · 25 mph". */
export function conditions(c: CrashRecord): string[] {
    const rest = [
        label('surface_condition', c.surface_condition, c.year),
        label('env_condition', c.env_condition, c.year),
        c.speed_limit ? `${c.speed_limit} mph` : null,
    ].filter(Boolean).join(' · ')
    return [label('light_condition', c.light_condition, c.year), rest].filter((l): l is string => !!l)
}

/** "2018 Jeep Ren"; with its type unless it's an ordinary car ("2019 Freightliner · Truck tractor"). */
export function vehicleLine(v: VehicleRecord, year: number): string {
    const type = label('vehicle_type', v.type, year)
    return [
        `${v.vn ? `${v.vn}. ` : ''}${vehicleName(v)}`,
        type && !type.startsWith('Car') ? type : null,
        v.hit_run ? 'hit-and-run' : null,
    ].filter(Boolean).join(' · ')
}

const ROWS = 7
const ROW_H = 40

function list(x: number, w: number, heading: string, rows: { s: string; fill?: string; weight?: Weight }[], more: number): string {
    const out = [text(x, BODY.y + 26, heading, 20, { fill: MUTED, weight: 600 }), rect(x, BODY.y + 40, w, 1, GRID)]
    rows.forEach((r, i) => out.push(text(x, BODY.y + 78 + i * ROW_H, clip(r.s, w, 24, r.weight), 24, { fill: r.fill ?? INK, weight: r.weight })))
    if (more > 0) out.push(text(x, BODY.y + 78 + rows.length * ROW_H, `+ ${more} more`, 20, { fill: MUTED }))
    return out.join('')
}

export function crashCard(d: CrashDetail, cc2mc2mn: CC2MC2MN): string {
    const c = d.crash
    const where = crashLocation(c)
    const subtitle = [crashPlace(c, cc2mc2mn), crashTime(c.dt), where].filter(Boolean).join(' · ')
    const colW = (W - 2 * PAD - 60) / 2
    const ps = people(d)
    const shownP = ps.slice(0, ps.length > ROWS ? ROWS - 1 : ROWS)
    const peopleRows = shownP.map(p => ({
        s: `${p.who}: ${p.condition}`,
        fill: p.rank === 1 ? KILLED_FILL : p.rank <= 3 ? INJURED_FILL : INK,
        weight: (p.rank === 1 ? 600 : 400) as Weight,
    }))
    const vehicles = [...d.vehicles].sort((a, b) => (a.vn ?? 99) - (b.vn ?? 99))
    const cond = conditions(c)
    // Leave the last rows for the conditions.
    const vRows = Math.min(vehicles.length, cond.length ? ROWS - 3 : ROWS)
    const shownV = vehicles.slice(0, vehicles.length > vRows ? vRows - 1 : vRows)
    const vehicleRows = shownV.map(v => ({ s: vehicleLine(v, c.year) }))
    const right = PAD + colW + 60
    const body = [
        list(PAD, colW, `People · ${casualties(c)}`, peopleRows, ps.length - shownP.length),
        list(right, colW, `Vehicles (${vehicles.length})`, vehicleRows, vehicles.length - shownV.length),
    ]
    if (cond.length) {
        const y = BODY.y + 78 + (ROWS - 3) * ROW_H + 30
        body.push(text(right, y, 'Conditions', 20, { fill: MUTED, weight: 600 }))
        cond.forEach((l, i) => body.push(text(right, y + 36 + i * 32, clip(l, colW, 22), 22)))
    }
    return card(
        { title: `${SEVERITY[c.severity] ?? 'Crash'} · ${crashDay(c.dt)}`, subtitle, source: `NJDOT crash report, case ${c.case}` },
        body.join(''),
    )
}

/** The crash page's tags; without the crash's details if they can't be loaded. */
export function crashMeta(key: CrashKey, d: CrashDetail | null, cc2mc2mn: CC2MC2MN, origin: string): OgMeta {
    const c = d?.crash
    const place = crashPlace(key, cc2mc2mn)
    const what = c ? `${SEVERITY[c.severity] ?? 'Crash'} · ${crashDay(c.dt)} · ${place}` : `Crash ${key.case} · ${place}`
    return {
        title: `${what} — ${SITE_NAME}`,
        description: c ? [casualties(c), crashLocation(c)].filter(Boolean).join(' · ') : `NJDOT crash report, case ${key.case}`,
        image: `${origin}${crashCardPath(key)}`,
        url: `${origin}${crashPagePath(key)}`,
    }
}
