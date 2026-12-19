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

/** This year's projected full-year deaths per type, with 80% ranges per type and for all types (`deaths`); and deaths
 * per type in the last 365 days (`trailing`) and the 365 before those, as reported a year ago (`prior`). */
export type Projected = TypeCounts & {
    range: Record<VictimType | 'deaths', [number, number]>
    trailing: TypeCounts
    prior: TypeCounts
}

/** This year's projection at `scope`, from `njsp/projected.csv`: its statewide row (blank `county` and `mc`), a
 * county's (keyed by name, blank `mc`) or a municipality's (keyed by `(cc, mc)`); null if it has no row for `scope`. */
export function projectionFromCsv(text: string, scope: Scope): Projected | null {
    const [header, ...lines] = text.trim().split('\n')
    const cols = header.split(',')
    const col = (name: string) => {
        const i = cols.indexOf(name)
        if (i < 0) throw new Error(`projected.csv: no "${name}" column`)
        return i
    }
    const [cc, mc, county] = [col('cc'), col('mc'), col('county')]
    for (const line of lines) {
        const f = line.split(',')
        const match = scope.mc !== null ? f[cc] === String(scope.cc) && f[mc] === String(scope.mc)
            : f[county] === (scope.county ?? '') && f[mc] === ''
        if (!match) continue
        const get = (name: string) => num(f[col(name)])
        const range = (name: string): [number, number] => [get(`${name}_lo`), get(`${name}_hi`)]
        const counts = (prefix: string) => Object.fromEntries(VICTIM_TYPES.map(t => [t, get(`${prefix}${t}`)])) as TypeCounts
        return {
            ...counts(''),
            trailing: counts('trailing_365_'),
            prior: counts('prior_365_'),
            range: {
                ...Object.fromEntries(VICTIM_TYPES.map(t => [t, range(t)])) as Record<VictimType, [number, number]>,
                deaths: range('deaths'),
            },
        }
    }
    return null
}

export async function projection(src: Source, scope: Scope): Promise<Projected | null> {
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

export async function parquetRows(src: Source, path: string, columns: string[]): Promise<MonthlyRow[]> {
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

/** Deaths in a `monthly.parquet` row: all, or of `types` only. */
const deathsOf = (r: MonthlyRow, types: VictimType[] | null) =>
    types ? types.reduce((s, t) => s + num(r[t]), 0) : num(r.fatalities)

/** From `njsp/monthly.parquet`'s rows, as `FatalitiesByMonthBarsPlot` reads them. Months without a row had no
 * deaths, except this year's, which haven't happened yet from `curMonth` on. */
export function monthYearFromRows(
    rows: MonthlyRow[],
    scope: Scope,
    types: VictimType[] | null,
    curYear: number,
    curMonth: number,
): MonthYear[] {
    const keep = inScope(scope)
    const byYear = new Map<number, (number | null)[]>()
    for (const r of rows) {
        if (!keep(r)) continue
        const year = num(r.year)
        const months = byYear.get(year) ?? Array.from({ length: 12 }, (_, i) => year === curYear && i + 1 > curMonth ? null : 0)
        months[num(r.month) - 1] = deathsOf(r, types)
        byYear.set(year, months)
    }
    return [...byYear.entries()].sort(([a], [b]) => a - b).map(([year, months]) => ({ year, months }))
}

export async function monthYears(
    src: Source,
    scope: Scope,
    types: VictimType[] | null,
    curYear: number,
    curMonth: number,
): Promise<MonthYear[]> {
    const rows = await parquetRows(src, '/njsp/monthly.parquet', ['county', 'cc', 'mc', 'year', 'month', 'fatalities', ...VICTIM_TYPES])
    return monthYearFromRows(rows, scope, types, curYear, curMonth)
}

export interface HomicideYear {
    year: number
    deaths: number
    homicides: number
    /** Homicides are the FBI's preliminary count (NJSP hasn't published the year; `njsp/homicides.py`). */
    fbi?: true
}

/** From `njsp/crash-homicide.parquet`'s NJSP rows (statewide: blank county), years with both counts. With `types`,
 * deaths are those types' only, from `njsp/year-type-county.parquet` (`ytcRows`; statewide: all counties), as
 * `HomicidesComparisonPlot` does; a year without a row there counts 0. */
export function homicidesFromRows(
    rows: MonthlyRow[],
    scope: Scope,
    types: VictimType[] | null = null,
    ytcRows: MonthlyRow[] = [],
): HomicideYear[] {
    const typed = new Map<number, number>()
    if (types) {
        for (const r of ytcRows) {
            if (scope.county !== null && r.county !== scope.county) continue
            const year = num(r.year)
            typed.set(year, (typed.get(year) ?? 0) + types.reduce((s, t) => s + num(r[t]), 0))
        }
    }
    return rows
        .filter(r => r.source === 'njsp' && (scope.county !== null ? r.county === scope.county : !r.county))
        .filter(r => r.traffic_deaths != null && r.homicides != null)
        .map(r => ({
            year: num(r.year),
            deaths: types ? typed.get(num(r.year)) ?? 0 : num(r.traffic_deaths),
            homicides: num(r.homicides),
            ...r.homicide_source === 'fbi' && { fbi: true as const },
        }))
        .sort((a, b) => a.year - b.year)
}

export async function homicideYears(src: Source, scope: Scope, types: VictimType[] | null): Promise<HomicideYear[]> {
    const [rows, ytcRows] = await Promise.all([
        parquetRows(src, '/njsp/crash-homicide.parquet', ['source', 'county', 'year', 'traffic_deaths', 'homicides', 'homicide_source']),
        types ? parquetRows(src, '/njsp/year-type-county.parquet', ['year', 'county', ...VICTIM_TYPES]) : [],
    ])
    return homicidesFromRows(rows, scope, types, ytcRows)
}

/** Crashes per year by severity: fatal, injury, other (property damage only). */
export interface SeverityYear {
    year: number
    f: number
    i: number
    p: number
}

/** NJSP victim type → NJDOT's per-type crash-count column (`n_o`: occupants, i.e. passengers), as `CrashPlot` maps
 * the page's `?t=`. */
const DOT_TYPE_COL: Record<VictimType, string> = { driver: 'n_d', passenger: 'n_o', pedestrian: 'n_p', cyclist: 'n_b' }
const DOT_TYPE_COLS = VICTIM_TYPES.map(t => DOT_TYPE_COL[t])

/** From NJDOT's per-month, per-severity files (`y`, `s`, `n`, plus `cc` / `mc` where scoped). With `types`, crashes
 * involving each type, summed over the types (a crash involving two counts twice), as `CrashPlot` does. */
export function severityFromRows(rows: MonthlyRow[], scope: Scope, types: VictimType[] | null = null): SeverityYear[] {
    const byYear = new Map<number, SeverityYear>()
    for (const r of rows) {
        if (scope.cc !== null && 'cc' in r && num(r.cc) !== scope.cc) continue
        if (scope.mc !== null && num(r.mc) !== scope.mc) continue
        const year = num(r.y)
        const y = byYear.get(year) ?? { year, f: 0, i: 0, p: 0 }
        const s = r.s as 'f' | 'i' | 'p'
        if (s in y) y[s] += types ? types.reduce((n, t) => n + num(r[DOT_TYPE_COL[t]]), 0) : num(r.n)
        byYear.set(year, y)
    }
    return [...byYear.values()].sort((a, b) => a.year - b.year)
}

export async function severityYears(src: Source, scope: Scope, types: VictimType[] | null): Promise<SeverityYear[]> {
    const cols = ['y', 's', types ? DOT_TYPE_COLS : 'n'].flat()
    const rows = scope.mc !== null ? await parquetRows(src, `/data/njdot/ymccmcs/${scope.cc}.parquet`, ['mc', ...cols])
        : scope.cc !== null ? await parquetRows(src, '/data/njdot/ymccs.parquet', ['cc', ...cols])
        : await parquetRows(src, '/data/njdot/yms.parquet', cols)
    return severityFromRows(rows, scope, types)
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
