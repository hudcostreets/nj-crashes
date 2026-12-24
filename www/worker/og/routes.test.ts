// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { VICTIM_CHAR as PAGE_VICTIM_CHAR } from '../../src/njsp/victim-types'
import { CC2MC2MN } from './fixtures'
import { cardPath, type CardView, ogMeta, pageView, parseCardUrl, scopeOfPath, STATEWIDE, VICTIM_CHAR } from './routes'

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
        expect(pv('/hardyston?s=map')).toEqual({
            kind: 'summary',
            scope: hardyston,
            section: { id: 'map', title: 'Crash Map' },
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

describe('pageView: per-kind filters and scopes', () => {
    const pv = (u: string) => pageView(new URL(u, 'https://crashes.hccs.dev'), CC2MC2MN, CUR)

    it.each([
        ['/c/sussex?s=ytd&y=19-25&t=e', 'ytd', { years: [2019, 2025], types: ['pedestrian'] }],
        ['/c/sussex?s=by-month-bars&y=19-25&t=e', 'by-month-bars', { years: [2019, 2025], types: ['pedestrian'] }],
        ['/c/sussex?s=vs-homicides&y=19-25&t=e', 'vs-homicides', { years: [2019, 2025], types: ['pedestrian'] }],
        ['/c/sussex?s=njdot&y=19-25&t=e', 'njdot', { years: [2019, 2025], types: ['pedestrian'] }],
        ['/c/sussex?s=stats&y=19-25&t=e', 'stats', { years: [2019, 2025], types: null }],
        ['/c/sussex?s=map&y=19-25&t=e', 'summary', { years: [2019, 2025], types: ['pedestrian'] }],
    ])('%s → %s', (u, kind, filters) => {
        expect(pv(u)).toMatchObject({ kind, filters })
    })

    it('vs-homicides is county-level: a municipality page has no such section, so gets its summary card', () => {
        expect(pv('/hardyston?s=vs-homicides')).toMatchObject({ kind: 'summary', section: null })
        expect(parseCardUrl(new URL('/og/vs-homicides.png?cc=19&mc=11', 'https://x'), CC2MC2MN, CUR)).toBeNull()
        expect(parseCardUrl(new URL('/og/vs-homicides.png?cc=19&t=e', 'https://x'), CC2MC2MN, CUR)).toEqual({ kind: 'vs-homicides', scope: sussex, filters: { years: null, types: ['pedestrian'] } })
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
            url: 'https://crashes.hccs.dev/hardyston?s=per-year&t=e',
        })
    })

    const UC = '2 traffic deaths so far in 2026, 3 in 2025, and 31 since 2001.'

    it('a muni, with its summary', () => {
        const url = new URL('/c/sussex/hardyston', 'https://crashes.hccs.dev')
        expect(ogMeta(pageView(url, CC2MC2MN, CUR)!, url.origin, url, UC).description).toBe(UC)
    })

    it('statewide, with its summary: the site, then the numbers', () => {
        const url = new URL('/?s=ytd', 'https://crashes.hccs.dev')
        expect(ogMeta(pageView(url, CC2MC2MN, CUR)!, url.origin, url, UC).description).toBe(
            `Crash data for every NJ county and town, from NJ State Police and NJ DOT. ${UC}`,
        )
    })

    it('a section whose heading names the types', () => {
        expect(meta('/c/sussex?s=by-month-bars&y=19-25&t=ec')).toEqual({
            title: 'Sussex County · Pedestrian + Cyclist Fatalities by Month — NJ Car Crash Data',
            description: 'Car crash data for Sussex County, NJ',
            image: 'https://crashes.hccs.dev/og/by-month-bars.png?cc=19&t=ec&y=19-25',
            url: 'https://crashes.hccs.dev/c/sussex?s=by-month-bars&t=ec&y=19-25',
        })
    })
})

it('`?t=` codes match the page\'s', () => {
    expect(VICTIM_CHAR).toEqual(PAGE_VICTIM_CHAR)
})
