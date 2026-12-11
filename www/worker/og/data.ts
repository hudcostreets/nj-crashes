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
export function yearlyFromMonthly(rows: MonthlyRow[], scope: Scope): YearDeaths[] {
    const keep = (r: MonthlyRow) =>
        scope.mc !== null ? num(r.cc) === scope.cc && r.mc != null && num(r.mc) === scope.mc
        : scope.county !== null ? r.county === scope.county && r.mc == null
        : r.county == null && r.cc == null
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
