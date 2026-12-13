/**
 * A card view → its SVG, loading the data it draws. No wasm here (`serve.ts`
 * imports resvg's as a build-time module), so Node tests can import it.
 */
import type { CC2MC2MN } from '../../src/county'
import { crashesCard, CRASH_ROWS, perYearCard, summaryCard, SUMMARY_ROWS, type PerYear } from './cards'
import {
    homicideYears, monthYears, projection, recentCrashes, rundate, severityYears, type Source, yearlyDeaths, yearStats,
    ytdYears,
} from './data'
import { byMonthCard, homicidesCard, njdotCard, statsCard, ytdCard } from './section-cards'
import type { CardView } from './routes'
import { latestNjdotCrashes, njdotCrashesCard } from './njdot-crashes-card'

export async function loadCc2mc2mn(src: Source): Promise<CC2MC2MN> {
    const res = await src.asset('/njdot/cc2mc2mn.json')
    if (!res.ok) throw new Error(`cc2mc2mn.json: HTTP ${res.status}`)
    return res.json()
}

/** The card's SVG. */
export async function cardSvg(v: CardView, src: Source, cc2mc2mn: CC2MC2MN, curYear: number): Promise<string> {
    // Fetched only by cards that print it, once.
    let asOfP: Promise<string> | null = null
    const asOf = () => asOfP ??= rundate(src)
    const perYear = async (): Promise<PerYear> => ({
        years: await yearlyDeaths(src, v.scope),
        projected: await projection(src, v.scope),
        curYear,
        asOf: await asOf(),
    })
    switch (v.kind) {
        case 'per-year':
            return perYearCard(v, await perYear())
        case 'njsp-crashes':
            return crashesCard(v, { crashes: await recentCrashes(src, v.scope, v.filters, CRASH_ROWS), cc2mc2mn, curYear, asOf: await asOf() })
        case 'summary': {
            const [py, crashes] = await Promise.all([perYear(), recentCrashes(src, v.scope, v.filters, SUMMARY_ROWS)])
            return summaryCard(v, { ...py, crashes, cc2mc2mn })
        }
        case 'ytd':
            return ytdCard(v, { years: await ytdYears(src, v.scope, v.filters.types), curYear, asOf: await asOf(), projected: await projection(src, v.scope) })
        case 'by-month-bars': {
            const date = await asOf()
            const [y, m] = date.split('-').map(Number)
            return byMonthCard(v, { years: await monthYears(src, v.scope, v.filters.types, y, m), curYear, asOf: date })
        }
        case 'vs-homicides':
            return homicidesCard(v, { years: await homicideYears(src, v.scope, v.filters.types), curYear, asOf: await asOf() })
        case 'njdot':
            return njdotCard(v, { years: await severityYears(src, v.scope, v.filters.types), curYear })
        case 'stats':
            return statsCard(v, { years: await yearStats(src, v.scope), curYear })
        case 'njdot-crashes':
            return njdotCrashesCard(v, { crashes: await latestNjdotCrashes(src, v.scope), cc2mc2mn })
    }
}
