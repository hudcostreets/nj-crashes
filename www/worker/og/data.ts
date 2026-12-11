/**
 * The data a card draws: the same files the page plots (static assets, read
 * with hyparquet), and the same API the page's tables query, so a card can't
 * disagree with its page.
 */
import { parquetReadObjects } from 'hyparquet'
import { type Filters, type Scope, VICTIM_CHAR, VICTIM_TYPES, type VictimType } from './routes'

export interface Source {
    /** A static asset of this deployment (`/njsp/monthly.parquet`). */
    asset(path: string): Promise<Response>
    /** The crashes API (`/njsp/crashes?…`). */
    api(path: string): Promise<Response>
}

async function ok(res: Promise<Response>, what: string): Promise<Response> {
    const r = await res
    if (!r.ok) throw new Error(`${what}: HTTP ${r.status}`)
    return r
}

export type TypeCounts = Record<VictimType, number>

export interface YearDeaths extends TypeCounts {
    year: number
    /** All deaths, including any whose victim type wasn't recorded. */
    total: number
}

const num = (v: unknown): number => v == null ? 0 : Number(v)

/** `njsp/monthly.parquet` rows (one per scope and month): statewide rows have no county, county rows no `mc`. */
export type MonthlyRow = Record<string, unknown>

/** Deaths per year at `scope`, from `njsp/monthly.parquet`'s rows. */
/** Whether a row of a per-scope NJSP file (`monthly`, `ytd`, `month-year`) is `scope`'s. */
export const inScope = (scope: Scope) => (r: MonthlyRow): boolean =>
    scope.mc !== null ? num(r.cc) === scope.cc && r.mc != null && num(r.mc) === scope.mc
    : scope.county !== null ? r.county === scope.county && r.mc == null
    : r.county == null && r.cc == null

export function yearlyFromMonthly(rows: MonthlyRow[], scope: Scope): YearDeaths[] {
    const keep = inScope(scope)
    const byYear = new Map<number, YearDeaths>()
    for (const r of rows) {
        if (!keep(r)) continue
        const year = num(r.year)
        const y = byYear.get(year) ?? { year, total: 0, driver: 0, passenger: 0, pedestrian: 0, cyclist: 0 }
        y.total += num(r.fatalities)
        for (const t of VICTIM_TYPES) y[t] += num(r[t])
        byYear.set(year, y)
    }
    return [...byYear.values()].sort((a, b) => a.year - b.year)
}

export async function yearlyDeaths(src: Source, scope: Scope): Promise<YearDeaths[]> {
    const file = await (await ok(src.asset('/njsp/monthly.parquet'), 'monthly.parquet')).arrayBuffer()
    const rows = await parquetReadObjects({
        file,
        columns: ['county', 'cc', 'mc', 'year', 'fatalities', ...VICTIM_TYPES],
    }) as MonthlyRow[]
    return yearlyFromMonthly(rows, scope)
}

/** This year's projected full-year deaths per type at `scope`, from `njsp/projected.csv` (county rows keyed by
 * name, muni rows by `(cc, mc)`; statewide sums the county rows); null if it has no row for `scope`. */
export function projectionFromCsv(text: string, scope: Scope): TypeCounts | null {
    const [header, ...lines] = text.trim().split('\n')
    const cols = header.split(',')
    const col = (name: string) => {
        const i = cols.indexOf(name)
        if (i < 0) throw new Error(`projected.csv: no "${name}" column`)
        return i
    }
    const [cc, mc, county] = [col('cc'), col('mc'), col('county')]
    const types = VICTIM_TYPES.map(t => [t, col(t)] as const)
    let out: TypeCounts | null = null
    for (const line of lines) {
        const f = line.split(',')
        const match = scope.mc !== null ? f[cc] === String(scope.cc) && f[mc] === String(scope.mc)
            : scope.county !== null ? f[county] === scope.county && f[mc] === ''
            : f[mc] === ''
        if (!match) continue
        out ??= { driver: 0, passenger: 0, pedestrian: 0, cyclist: 0 }
        for (const [t, i] of types) out[t] += num(f[i])
    }
    return out
}

export async function projection(src: Source, scope: Scope): Promise<TypeCounts | null> {
    return projectionFromCsv(await (await ok(src.asset('/njsp/projected.csv'), 'projected.csv')).text(), scope)
}

export interface Crash {
    id: number
    cc: number
    mc: number
    /** Local wall-clock time, `2026-12-09 17:35:00`. */
    dt: string
    /** All deaths; `deaths` splits them by victim type, where recorded. */
    killed: number
    deaths: TypeCounts
    location: string | null
}

interface ApiCrash {
    id: number
    cc: number
    mc: number
    dt: string
    tk: number | null
    dk: number | null
    ok: number | null
    pk: number | null
    bk: number | null
    location: string | null
}

/** The most recent fatal crashes at `scope`, as the page's "Recent Fatal Crashes" table lists them. */
export async function recentCrashes(src: Source, scope: Scope, filters: Filters, limit: number): Promise<Crash[]> {
    const sp = new URLSearchParams({ limit: String(limit), offset: '0' })
    if (scope.cc !== null) sp.set('cc', String(scope.cc))
    if (scope.mc !== null) sp.set('mc', String(scope.mc))
    if (filters.years) {
        sp.set('yearFrom', String(filters.years[0]))
        sp.set('yearTo', String(filters.years[1]))
    }
    if (filters.types) sp.set('types', filters.types.map(t => VICTIM_CHAR[t]).join(''))
    const rows = await (await ok(src.api(`/njsp/crashes?${sp}`), 'njsp/crashes')).json() as ApiCrash[]
    return rows.map(r => ({
        id: r.id,
        cc: r.cc,
        mc: r.mc,
        dt: r.dt,
        killed: num(r.tk),
        deaths: { driver: num(r.dk), passenger: num(r.ok), pedestrian: num(r.pk), cyclist: num(r.bk) },
        location: r.location,
    }))
}

/** When the NJSP feed last updated (`njsp/rundate.json`), as `YYYY-MM-DD`. */
export async function rundate(src: Source): Promise<string> {
    const { rundate } = await (await ok(src.asset('/njsp/rundate.json'), 'rundate.json')).json() as { rundate: string }
    return rundate.slice(0, 10)
}

async function parquetRows(src: Source, path: string, columns: string[]): Promise<MonthlyRow[]> {
    const file = await (await ok(src.asset(path), path)).arrayBuffer()
    return await parquetReadObjects({ file, columns }) as MonthlyRow[]
}

/** A year's cumulative deaths, as steps: `cum[i]` from day-of-year `days[i]` on. */
export interface YtdYear {
    year: number
    days: number[]
    cum: number[]
}

/** From `njsp/ytd.parquet`'s rows (one per scope and day with deaths): each year's running total, of `types` only
 * if given. */
export function ytdFromRows(rows: MonthlyRow[], scope: Scope, types: VictimType[] | null): YtdYear[] {
    const keep = inScope(scope)
    const byYear = new Map<number, [number, number][]>()
    for (const r of rows) {
        if (!keep(r)) continue
        const year = num(r.year)
        const cum = types ? types.reduce((s, t) => s + num(r[`${t}_cumulative`]), 0) : num(r.cumulative)
        const pts = byYear.get(year) ?? []
        pts.push([num(r.day_of_year), cum])
        byYear.set(year, pts)
    }
    return [...byYear.entries()].sort(([a], [b]) => a - b).map(([year, pts]) => {
        pts.sort(([a], [b]) => a - b)
        return { year, days: pts.map(p => p[0]), cum: pts.map(p => p[1]) }
    })
}

export async function ytdYears(src: Source, scope: Scope, types: VictimType[] | null): Promise<YtdYear[]> {
    const rows = await parquetRows(src, '/njsp/ytd.parquet', [
        'county', 'cc', 'mc', 'year', 'day_of_year', 'cumulative', ...VICTIM_TYPES.map(t => `${t}_cumulative`),
    ])
    return ytdFromRows(rows, scope, types)
}

export interface MonthYear {
    year: number
    /** Deaths per month, January first; null: not yet reported (this year's later months). */
    months: (number | null)[]
}

/** From `njsp/month-year.parquet`'s rows. Months without a row had no deaths, except this year's, which haven't
 * happened yet from `curMonth` on. */
export function monthYearFromRows(rows: MonthlyRow[], scope: Scope, curYear: number, curMonth: number): MonthYear[] {
    const keep = inScope(scope)
    const byYear = new Map<number, (number | null)[]>()
    for (const r of rows) {
        if (!keep(r)) continue
        const year = num(r.year)
        const months = byYear.get(year) ?? Array.from({ length: 12 }, (_, i) => year === curYear && i + 1 > curMonth ? null : 0)
        months[num(r.month) - 1] = num(r.fatalities)
        byYear.set(year, months)
    }
    return [...byYear.entries()].sort(([a], [b]) => a - b).map(([year, months]) => ({ year, months }))
}

export async function monthYears(src: Source, scope: Scope, curYear: number, curMonth: number): Promise<MonthYear[]> {
    const rows = await parquetRows(src, '/njsp/month-year.parquet', ['county', 'cc', 'mc', 'year', 'month', 'fatalities'])
    return monthYearFromRows(rows, scope, curYear, curMonth)
}

export interface HomicideYear {
    year: number
    deaths: number
    homicides: number
}

/** From `njsp/crash-homicide.parquet`'s NJSP rows (statewide: blank county), years with both counts. */
export function homicidesFromRows(rows: MonthlyRow[], scope: Scope): HomicideYear[] {
    return rows
        .filter(r => r.source === 'njsp' && (scope.county !== null ? r.county === scope.county : !r.county))
        .filter(r => r.traffic_deaths != null && r.homicides != null)
        .map(r => ({ year: num(r.year), deaths: num(r.traffic_deaths), homicides: num(r.homicides) }))
        .sort((a, b) => a.year - b.year)
}

export async function homicideYears(src: Source, scope: Scope): Promise<HomicideYear[]> {
    const rows = await parquetRows(src, '/njsp/crash-homicide.parquet', ['source', 'county', 'year', 'traffic_deaths', 'homicides'])
    return homicidesFromRows(rows, scope)
}

/** Crashes per year by severity: fatal, injury, other (property damage only). */
export interface SeverityYear {
    year: number
    f: number
    i: number
    p: number
}

/** From NJDOT's per-month, per-severity files (`y`, `s`, `n`, plus `cc` / `mc` where scoped). */
export function severityFromRows(rows: MonthlyRow[], scope: Scope): SeverityYear[] {
    const byYear = new Map<number, SeverityYear>()
    for (const r of rows) {
        if (scope.cc !== null && 'cc' in r && num(r.cc) !== scope.cc) continue
        if (scope.mc !== null && num(r.mc) !== scope.mc) continue
        const year = num(r.y)
        const y = byYear.get(year) ?? { year, f: 0, i: 0, p: 0 }
        const s = r.s as 'f' | 'i' | 'p'
        if (s in y) y[s] += num(r.n)
        byYear.set(year, y)
    }
    return [...byYear.values()].sort((a, b) => a.year - b.year)
}

export async function severityYears(src: Source, scope: Scope): Promise<SeverityYear[]> {
    const rows = scope.mc !== null ? await parquetRows(src, `/data/njdot/ymccmcs/${scope.cc}.parquet`, ['y', 'mc', 's', 'n'])
        : scope.cc !== null ? await parquetRows(src, '/data/njdot/ymccs.parquet', ['y', 'cc', 's', 'n'])
        : await parquetRows(src, '/data/njdot/yms.parquet', ['y', 's', 'n'])
    return severityFromRows(rows, scope)
}

/** One year of the page's "Annual Statistics" (`use-year-stats.ts`): crashes, and people by worst injury. */
export interface YearStats {
    year: number
    crashes: number
    killed: number
    serious: number
    minor: number
    other: number
}

/** From the API's `/njdot/year-stats` rows: per year and `condition` (1 killed … 5 uninjured), people (`total`)
 * and crashes (`num_crashes`, by the crash's worst condition). */
export function yearStatsFromApi(rows: { y: number; condition: number; total: number; num_crashes: number }[]): YearStats[] {
    const byYear = new Map<number, YearStats>()
    const key = [null, 'killed', 'serious', 'minor', 'other', null] as const
    for (const { y, condition, total, num_crashes } of rows) {
        const s = byYear.get(y) ?? { year: y, crashes: 0, killed: 0, serious: 0, minor: 0, other: 0 }
        s.crashes += num_crashes
        const k = key[condition]
        if (k) s[k] += total
        byYear.set(y, s)
    }
    return [...byYear.values()].sort((a, b) => b.year - a.year)
}

export async function yearStats(src: Source, scope: Scope): Promise<YearStats[]> {
    const sp = new URLSearchParams()
    if (scope.cc !== null) sp.set('cc', String(scope.cc))
    if (scope.mc !== null) sp.set('mc', String(scope.mc))
    const q = sp.toString()
    const res = await ok(src.api(`/njdot/year-stats${q ? `?${q}` : ''}`), 'year-stats')
    return yearStatsFromApi(await res.json())
}
