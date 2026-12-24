/**
 * A region page's description (`og:description`, `<meta name="description">`): its deaths and crashes in two
 * sentences, from the files its charts plot, so a shared link says what the page shows.
 */
import { type SeverityYear, severityYears, type Source, type YearDeaths, yearlyDeaths } from './data'
import { type Scope, START_YEAR } from './routes'

export interface RegionStats {
    /** NJSP deaths per year (years without any are absent). */
    deaths: YearDeaths[]
    /** NJDOT crashes per year, by severity. */
    crashes: SeverityYear[]
}

const fmt = (n: number) => n.toLocaleString('en-US')

/** "2 traffic deaths so far in 2026, 3 in 2025, and 31 since 2001." */
function deathsSentence(deaths: YearDeaths[], curYear: number): string {
    const inYear = (y: number) => deaths.find(d => d.year === y)?.total ?? 0
    const cur = inYear(curYear)
    const total = deaths.reduce((s, d) => s + d.total, 0)
    if (total === 0) return `No traffic deaths since ${START_YEAR}.`
    return `${fmt(cur)} traffic death${cur === 1 ? '' : 's'} so far in ${curYear}, ${fmt(inYear(curYear - 1))} in ${curYear - 1}, and ${fmt(total)} since ${START_YEAR}.`
}

/** "1,238 crashes were reported in 2025, 188 of them with injuries or deaths.", for the latest full year NJDOT has;
 * null if it has none. No comparison with earlier years: some towns' reports to NJDOT drop off for years at a time
 * (Hoboken's from 2023), or arrive months late, which a trend would present as safer streets. */
function crashesSentence(crashes: SeverityYear[], curYear: number): string | null {
    const last = crashes.filter(c => c.year < curYear).at(-1)
    if (!last) return null
    const n = last.f + last.i + last.p
    const hurt = last.f + last.i
    if (n === 1) return `1 crash was reported in ${last.year}, with ${hurt ? '' : 'no '}injuries or deaths.`
    return `${fmt(n)} crashes were reported in ${last.year}, ${hurt ? `${fmt(hurt)} of them` : 'none'} with injuries or deaths.`
}

export function regionDescription({ deaths, crashes }: RegionStats, curYear: number): string {
    return [deathsSentence(deaths, curYear), crashesSentence(crashes, curYear)].filter(Boolean).join(' ')
}

export async function regionStats(src: Source, scope: Scope): Promise<RegionStats> {
    const [deaths, crashes] = await Promise.all([yearlyDeaths(src, scope), severityYears(src, scope, null)])
    return { deaths, crashes }
}

/** Per isolate, i.e. per deployment, like the files they're drawn from. */
const memo = new Map<string, Promise<string>>()

export function regionSummary(src: Source, scope: Scope, curYear: number): Promise<string> {
    const key = `${curYear}:${scope.cc}:${scope.mc}`
    let p = memo.get(key)
    if (!p) {
        p = regionStats(src, scope).then(stats => regionDescription(stats, curYear))
        p.catch(() => memo.delete(key))
        memo.set(key, p)
    }
    return p
}
