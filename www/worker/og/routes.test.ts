// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { CC2MC2MN } from '../../src/county'
import { VICTIM_CHAR as PAGE_VICTIM_CHAR } from '../../src/njsp/victim-types'
import { cardPath, type CardView, ogMeta, pageView, parseCardUrl, scopeOfPath, STATEWIDE, VICTIM_CHAR } from './routes'

export const CC2MC2MN: CC2MC2MN = {
    2: { cn: 'Bergen', mc2mn: { 66: 'Washington Twp' } },
    3: { cn: 'Burlington', mc2mn: { 36: 'Washington Twp', 39: 'Woodland' } },
    5: { cn: 'Cape May', mc2mn: { 1: 'Avalon' } },
    9: { cn: 'Hudson', mc2mn: { 6: 'Jersey City' } },
    19: { cn: 'Sussex', mc2mn: { 11: 'Hardyston', 22: 'Vernon' } },
    99: { cn: 'Port Authority', mc2mn: { 1: 'Port Authority' } },
}
const CUR = 2026

const sussex = { cc: 19, mc: null, county: 'Sussex', muni: null }
const hardyston = { cc: 19, mc: 11, county: 'Sussex', muni: 'Hardyston' }

describe('scopeOfPath', () => {
    it.each([
        ['/', STATEWIDE],
        ['/c', STATEWIDE],
        ['/c/sussex', sussex],
        ['/c/sussex/', sussex],
        ['/njsp/sussex', sussex],
        ['/c/cape-may', { cc: 5, mc: null, county: 'Cape May', muni: null }],
        ['/c/sussex/hardyston', hardyston],
        ['/hardyston', hardyston],
        ['/jersey-city', { cc: 9, mc: 6, county: 'Hudson', muni: 'Jersey City' }],
        ['/washington-twp-bergen', { cc: 2, mc: 66, county: 'Bergen', muni: 'Washington Twp' }],
        ['/c/burlington/washington-twp', { cc: 3, mc: 36, county: 'Burlington', muni: 'Washington Twp' }],
    ])('%s', (path, scope) => {
        expect(scopeOfPath(path, CC2MC2MN)).toEqual(scope)
    })

    it.each([
        '/washington-twp', // two counties have one
        '/nowhere',
        '/c/nowhere',
        '/c/sussex/nowhere',
        '/c/sussex/jersey-city', // not in Sussex
        '/c/port-authority',
        '/map',
        '/map/sussex',
        '/raw/njdot',
        '/crash/123',
        '/sql',
        '/og',
    ])('%s: no card scope', path => {
        expect(scopeOfPath(path, CC2MC2MN)).toBeNull()
    })
})

describe('pageView', () => {
    const pv = (u: string) => pageView(new URL(u, 'https://crashes.hccs.dev'), CC2MC2MN, CUR)

    it('no section: the summary card', () => {
        expect(pv('/c/sussex')).toEqual({ kind: 'summary', scope: sussex, section: null, filters: { years: null, types: null } })
    })

    it('a section with its own card', () => {
        expect(pv('/c/sussex?s=per-year&y=19-25&t=ed')).toEqual({
            kind: 'per-year',
            scope: sussex,
            section: { id: 'per-year', title: 'Car Crash Deaths' },
            filters: { years: [2019, 2025], types: ['driver', 'pedestrian'] },
        })
    })

    it('a section without one yet: the summary card, titled for the section', () => {
        expect(pv('/hardyston?s=ytd')).toEqual({
            kind: 'summary',
            scope: hardyston,
            section: { id: 'ytd', title: 'YTD Deaths' },
            filters: { years: null, types: null },
        })
    })

    it('filters at their defaults, or junk, are dropped', () => {
        expect(pv('/c/sussex?y=01-26&t=dpec')?.filters).toEqual({ years: null, types: null })
        expect(pv('/c/sussex?y=2001-2026&t=')?.filters).toEqual({ years: null, types: null })
        expect(pv('/c/sussex?y=junk&t=xyz')?.filters).toEqual({ years: null, types: null })
        expect(pv('/c/sussex?y=25-19')?.filters).toEqual({ years: [2019, 2025], types: null })
        expect(pv('/c/sussex?y=1990-2030')?.filters).toEqual({ years: null, types: null })
        expect(pv('/c/sussex?s=nonesuch')?.section).toBeNull()
    })
})

describe('card URLs', () => {
    const view: CardView = { kind: 'per-year', scope: hardyston, filters: { years: [2019, 2025], types: ['pedestrian', 'cyclist'] } }

    it('canonical: only what the card draws, in a fixed order', () => {
        expect(cardPath(view)).toBe('/og/per-year.png?cc=19&mc=11&t=ec&y=19-25')
        expect(cardPath({ kind: 'summary', scope: STATEWIDE, filters: { years: null, types: null } })).toBe('/og/summary.png')
    })

    it('round-trip', () => {
        expect(parseCardUrl(new URL(cardPath(view), 'https://x'), CC2MC2MN, CUR)).toEqual(view)
    })

    it.each([
        '/og/nonesuch.png',
        '/og/summary.png?mc=11',
        '/og/summary.png?cc=42',
        '/og/summary.png?cc=99',
        '/og/summary.png?cc=19&mc=99',
        '/og/summary.png?cc=x',
        '/og/summary.jpg',
    ])('%s: invalid', path => {
        expect(parseCardUrl(new URL(path, 'https://x'), CC2MC2MN, CUR)).toBeNull()
    })
})

describe('ogMeta', () => {
    const meta = (u: string) => {
        const url = new URL(u, 'https://crashes.hccs.dev')
        return ogMeta(pageView(url, CC2MC2MN, CUR)!, url.origin, url)
    }

    it('statewide, no section: the site', () => {
        expect(meta('/')).toEqual({
            title: 'NJ Car Crash Data',
            description: 'Analysis & Visualization of car crash data published by NJ State Police and NJ DOT',
            image: 'https://crashes.hccs.dev/og/summary.png',
            url: 'https://crashes.hccs.dev/',
        })
    })

    it('a muni section, with filters and an unrelated param', () => {
        expect(meta('/hardyston?s=per-year&t=e&llz=1_2_3')).toEqual({
            title: 'Hardyston, Sussex County · Car Crash Deaths — NJ Car Crash Data',
            description: 'Car crash data for Hardyston, Sussex County, NJ',
            image: 'https://crashes.hccs.dev/og/per-year.png?cc=19&mc=11&t=e',
            url: 'https://crashes.hccs.dev/hardyston?s=per-year',
        })
    })
})

it('`?t=` codes match the page\'s', () => {
    expect(VICTIM_CHAR).toEqual(PAGE_VICTIM_CHAR)
})
