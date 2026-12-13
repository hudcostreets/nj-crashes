/**
 * The `njdot-crashes` card ("Crash Details"): the scope's latest NJDOT crash
 * reports, as the section's table lists them (crashes API `/njdot/crashes`).
 */
import type { CC2MC2MN } from '../../src/county'
import { title } from './cards'
import { crashClock, crashDay, crashDayTime, crashLocation, type CrashRecord } from './crash-card'
import type { Source } from './data'
import type { CardView, Scope } from './routes'
import { BODY, card, table } from './svg'

export const NJDOT_CRASH_ROWS = 8

/** The scope's latest crash reports, newest first. */
export async function latestNjdotCrashes(src: Source, scope: Scope, limit = NJDOT_CRASH_ROWS): Promise<CrashRecord[]> {
    const sp = new URLSearchParams({ limit: String(limit) })
    if (scope.cc !== null) sp.set('cc', String(scope.cc))
    if (scope.mc !== null) sp.set('mc', String(scope.mc))
    const res = await src.api(`/njdot/crashes?${sp}`)
    if (!res.ok) throw new Error(`/njdot/crashes: HTTP ${res.status}`)
    return res.json()
}

/** "1 killed, 2 injured"; "3 injured"; "Property damage". */
export function outcome(c: CrashRecord): string {
    const parts = [c.tk ? `${c.tk} killed` : null, c.ti ? `${c.ti} injured` : null].filter(Boolean)
    return parts.length ? parts.join(', ') : 'Property damage'
}

export function njdotCrashesCard(v: CardView, d: { crashes: CrashRecord[]; cc2mc2mn: CC2MC2MN }): string {
    const muni = v.scope.mc !== null
    const place = (c: CrashRecord) => {
        const county = d.cc2mc2mn[c.cc]
        const name = county?.mc2mn[c.mc] ?? `#${c.mc}`
        return v.scope.cc === null && county ? `${name}, ${county.cn}` : name
    }
    // The latest reports often share a day (a county's, as the data ends Dec 31): then the subtitle gives the day, and the
    // rows their times. Sharing a year, rows give day and time, and the subtitle the year (in the latest date).
    const shared = (n: number) => d.crashes.length > 0 && new Set(d.crashes.map(c => c.dt.slice(0, n))).size === 1
    const [oneDay, oneYear] = [shared(10), shared(4)]
    const when = oneDay ? crashClock : oneYear ? crashDayTime : crashDay
    const cols = [{ header: oneDay ? 'Time' : 'Date' }, ...(muni ? [] : [{ header: v.scope.cc === null ? 'Place' : 'Municipality' }]), { header: 'Outcome' }, { header: 'Location' }]
    const rows = d.crashes.map(c => [
        when(c.dt),
        ...(muni ? [] : [place(c)]),
        outcome(c),
        crashLocation(c) ?? '',
    ])
    const latest = d.crashes[0]
    const subtitle = !latest ? 'No NJDOT crash reports'
        : oneDay ? `Latest NJDOT crash reports, from ${crashDay(latest.dt)}`
        : `Latest NJDOT crash reports, through ${crashDay(latest.dt)}`
    return card({ title: title(v), subtitle, source: 'NJDOT crash reports' }, rows.length ? table(cols, rows, BODY.x, BODY.y, BODY.w, 23, 43) : '')
}
