// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { SeverityYear, YearDeaths } from './data'
import { regionDescription } from './description'

const CUR = 2026

const deaths = (counts: Record<number, number>): YearDeaths[] => Object.entries(counts).map(([year, total]) => (
    { year: +year, total, driver: 0, passenger: 0, pedestrian: 0, cyclist: 0 }
))
const crashes = (rows: [number, number, number, number][]): SeverityYear[] => rows.map(([year, f, i, p]) => ({ year, f, i, p }))

describe('regionDescription', () => {
    it('deaths this year, last year and since 2001; the latest full year\'s crashes', () => {
        expect(regionDescription({
            deaths: deaths({ 2001: 3, 2016: 2, 2025: 3, 2026: 2 }),
            crashes: crashes([[2001, 1, 500, 2022], [2024, 1, 174, 1142], [2025, 3, 185, 1050]]),
        }, CUR)).toBe(
            '2 traffic deaths so far in 2026, 3 in 2025, and 10 since 2001. '
            + '1,238 crashes were reported in 2025, 188 of them with injuries or deaths.',
        )
    })

    it('one death, none last year; this year\'s partial NJDOT counts are skipped', () => {
        expect(regionDescription({
            deaths: deaths({ 2026: 1 }),
            crashes: crashes([[2024, 0, 2, 8], [2025, 0, 3, 9], [2026, 0, 0, 4]]),
        }, CUR)).toBe(
            '1 traffic death so far in 2026, 0 in 2025, and 1 since 2001. '
            + '12 crashes were reported in 2025, 3 of them with injuries or deaths.',
        )
    })

    it('no deaths ever; crashes without injuries', () => {
        expect(regionDescription({ deaths: [], crashes: crashes([[2025, 0, 0, 2]]) }, CUR)).toBe(
            'No traffic deaths since 2001. 2 crashes were reported in 2025, none with injuries or deaths.',
        )
    })

    it.each([
        [[0, 1, 0], '1 crash was reported in 2025, with injuries or deaths.'],
        [[0, 0, 1], '1 crash was reported in 2025, with no injuries or deaths.'],
    ] as const)('one crash: %j', ([f, i, p], sentence) => {
        expect(regionDescription({ deaths: deaths({ 2025: 1 }), crashes: crashes([[2025, f, i, p]]) }, CUR))
            .toBe(`0 traffic deaths so far in 2026, 1 in 2025, and 1 since 2001. ${sentence}`)
    })

    it('no NJDOT counts: deaths only', () => {
        expect(regionDescription({ deaths: deaths({ 2025: 1200 }), crashes: [] }, CUR))
            .toBe('0 traffic deaths so far in 2026, 1,200 in 2025, and 1,200 since 2001.')
    })
})
