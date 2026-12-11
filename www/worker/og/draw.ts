/**
 * A card view → its SVG, loading the data it draws. No wasm here (`serve.ts`
 * imports resvg's as a build-time module), so Node tests can import it.
 */
import type { CC2MC2MN } from '../../src/county'
import { crashesCard, CRASH_ROWS, perYearCard, summaryCard, SUMMARY_ROWS, type PerYear } from './cards'
import { projection, recentCrashes, rundate, type Source, yearlyDeaths } from './data'
import type { CardView } from './routes'

export async function loadCc2mc2mn(src: Source): Promise<CC2MC2MN> {
    const res = await src.asset('/njdot/cc2mc2mn.json')
    if (!res.ok) throw new Error(`cc2mc2mn.json: HTTP ${res.status}`)
    return res.json()
}

/** The card's SVG. */
export async function cardSvg(v: CardView, src: Source, cc2mc2mn: CC2MC2MN, curYear: number): Promise<string> {
    const asOf = rundate(src)
    const perYear = async (): Promise<PerYear> => ({
        years: await yearlyDeaths(src, v.scope),
        projected: await projection(src, v.scope),
        curYear,
        asOf: await asOf,
    })
    switch (v.kind) {
        case 'per-year':
            return perYearCard(v, await perYear())
        case 'njsp-crashes':
            return crashesCard(v, { crashes: await recentCrashes(src, v.scope, v.filters, CRASH_ROWS), cc2mc2mn, curYear, asOf: await asOf })
        case 'summary': {
            const [py, crashes] = await Promise.all([perYear(), recentCrashes(src, v.scope, v.filters, SUMMARY_ROWS)])
            return summaryCard(v, { ...py, crashes, cc2mc2mn })
        }
    }
}
