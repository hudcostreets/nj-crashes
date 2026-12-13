// @vitest-environment node
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
    crashCard, crashCardPath, crashKeyOfPath, crashLocation, crashMeta, crashTime, type CrashDetail, parseCrashCardUrl,
    people, titleCase,
} from './crash-card'
import { ensureWasm, svgToPng } from './render'
import { CC2MC2MN } from './fixtures'
import { njdotCrashesCard } from './njdot-crashes-card'

const texts = (svg: string): string[] =>
    [...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map(m =>
        m[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&'))

/** A 2023 Jersey City fatal crash, as the API returns it (fields the card reads). */
const DETAIL: CrashDetail = {
    crash: {
        year: 2023, cc: 9, mc: 6, case: '23-259337', dt: '2023-12-19 17:15:00.000000', severity: 'f',
        road: 'NJ 440', cross_street: 'DANFORTH AVE', route: 440, speed_limit: 45,
        light_condition: 6, surface_condition: 1, env_condition: 1, tk: 1, ti: 0,
    },
    vehicles: [
        { id: 11, vn: 1, make: 'JEEP', model: 'REN', vy: 2018, type: 1, hit_run: 0 },
        { id: 12, vn: 2, make: 'HYUNDAI', model: 'SONATA', vy: 2014, type: 1, hit_run: 0 },
        { id: 13, vn: 3, make: 'NISSAN', model: 'SEN', vy: 2006, type: 1, hit_run: 0 },
        { id: 16, vn: 6, make: 'FORD', model: 'EXP', vy: 2005, type: 1, hit_run: 0 },
    ],
    occupants: [
        { vehicle_id: 11, pos: 1, condition: null, age: 19, sex: 'F' },
        { vehicle_id: 12, pos: 1, condition: 5, age: 40, sex: 'F' },
        { vehicle_id: 13, pos: 1, condition: 5, age: 32, sex: 'M' },
        { vehicle_id: 16, pos: 1, condition: null, age: 0, sex: 'M' },
    ],
    pedestrians: [{ condition: 1, age: 58, sex: 'F', cyclist: 0 }],
}
const KEY = { year: 2023, cc: 9, mc: 6, case: '23-259337' }

describe('crash card URLs', () => {
    it('reads page paths', () => {
        expect(crashKeyOfPath('/crash/2023/9/6/23-259337')).toEqual(KEY)
        expect(crashKeyOfPath('/crash/2023/9/6/23%2F1')).toEqual({ ...KEY, case: '23/1' })
        expect(crashKeyOfPath('/crash/2023/9/6')).toBeNull()
        expect(crashKeyOfPath('/crash/14965')).toBeNull()
    })
    it('round-trips card URLs', () => {
        const path = crashCardPath({ ...KEY, case: '23 1&2' })
        expect(path).toBe('/og/crash.png?year=2023&cc=9&mc=6&case=23+1%262')
        expect(parseCrashCardUrl(new URL(path, 'https://x'))).toEqual({ ...KEY, case: '23 1&2' })
        expect(parseCrashCardUrl(new URL('/og/crash.png?year=2023&cc=9&case=1', 'https://x'))).toBeNull()
        expect(parseCrashCardUrl(new URL('/og/crash.png?year=2023&cc=9&mc=x&case=1', 'https://x'))).toBeNull()
    })
})

describe('crash card text', () => {
    it('formats', () => {
        expect(titleCase('PATERSON PLANK ROAD (HUDSON COUNTY 681)')).toBe('Paterson Plank Road (Hudson County 681)')
        expect(titleCase('NJ 440 RAMP TO US 1&9')).toBe('NJ 440 Ramp To US 1&9')
        expect(titleCase('Storms Avenue')).toBe('Storms Avenue')
        expect(titleCase('ROUTE 501 / JFK BLVD')).toBe('Route 501 / JFK Blvd')
        expect(titleCase('12TH ST')).toBe('12th St')
        expect(crashTime('2023-12-19 17:15:00.000000')).toBe('Tue 5:15 PM')
        expect(crashTime('2023-10-16 00:44:00.000000')).toBe('Mon 12:44 AM')
        expect(crashLocation(DETAIL.crash)).toBe('NJ 440 & Danforth Ave')
        expect(crashLocation({ ...DETAIL.crash, cross_street: ' ' })).toBe('NJ 440')
    })
    it('lists people worst-hurt first', () => {
        expect(people(DETAIL).map(p => `${p.who}: ${p.condition}`)).toEqual([
            'Pedestrian, 58F: killed',
            'Driver (vehicle 1), 19F: condition unknown',
            'Driver (vehicle 2), 40F: not injured',
            'Driver (vehicle 3), 32M: not injured',
            'Driver (vehicle 6), M: condition unknown',
        ])
    })
    it('draws', () => {
        expect(texts(crashCard(DETAIL, CC2MC2MN))).toEqual([
            'NJ Car Crash Data',
            'Fatal crash · Dec 19, 2023',
            'Jersey City, Hudson County · Tue 5:15 PM · NJ 440 & Danforth Ave',
            'People · 1 killed',
            'Pedestrian, 58F: killed',
            'Driver (vehicle 1), 19F: condition unknown',
            'Driver (vehicle 2), 40F: not injured',
            'Driver (vehicle 3), 32M: not injured',
            'Driver (vehicle 6), M: condition unknown',
            'Vehicles (4)',
            '1. 2018 Jeep Ren',
            '2. 2014 Hyundai Sonata',
            '3. 2006 Nissan Sen',
            '6. 2005 Ford Exp',
            'Conditions',
            'Dark (street lights on, continuous)',
            'Dry · Clear · 45 mph',
            'crashes.hccs.dev',
            'NJDOT crash report, case 23-259337',
        ])
    })
    it('meta', () => {
        expect(crashMeta(KEY, DETAIL, CC2MC2MN, 'https://crashes.hccs.dev')).toEqual({
            title: 'Fatal crash · Dec 19, 2023 · Jersey City, Hudson County — NJ Car Crash Data',
            description: '1 killed · NJ 440 & Danforth Ave',
            image: 'https://crashes.hccs.dev/og/crash.png?year=2023&cc=9&mc=6&case=23-259337',
            url: 'https://crashes.hccs.dev/crash/2023/9/6/23-259337',
        })
        expect(crashMeta(KEY, null, CC2MC2MN, 'https://crashes.hccs.dev').title).toBe('Crash 23-259337 · Jersey City, Hudson County — NJ Car Crash Data')
    })
    it('renders a 1200×630 PNG (written to `tmp/og/` for review)', async () => {
        const root = join(__dirname, '..', '..')
        await ensureWasm(readFileSync(join(root, 'node_modules/@resvg/resvg-wasm/index_bg.wasm')))
        const fonts = ['Inter-400.ttf', 'Inter-600.ttf'].map(f => new Uint8Array(readFileSync(join(root, 'public/_fonts', f))))
        const png = svgToPng(crashCard(DETAIL, CC2MC2MN), fonts)
        const dv = new DataView(png.buffer, png.byteOffset)
        expect([dv.getUint32(16), dv.getUint32(20)]).toEqual([1200, 630])
        const out = join(root, '..', 'tmp', 'og')
        mkdirSync(out, { recursive: true })
        writeFileSync(join(out, 'crash.png'), png)
    })
})

describe('njdot-crashes card', () => {
    const rows = [
        { ...DETAIL.crash },
        { ...DETAIL.crash, case: '23-259000', dt: '2023-12-18 08:05:00.000000', severity: 'i', road: '12TH ST **', cross_street: 'JERSEY AVE', tk: 0, ti: 2 },
        { ...DETAIL.crash, case: '23-258000', dt: '2023-12-17 11:00:00.000000', severity: 'p', road: null, cross_street: null, tk: 0, ti: 0 },
    ]
    const hudson = { cc: 9, mc: null, county: 'Hudson', muni: null }
    it('draws a county\'s latest reports', () => {
        const svg = njdotCrashesCard({ kind: 'njdot-crashes', scope: hudson, filters: { years: null, types: null } }, { crashes: rows, cc2mc2mn: CC2MC2MN })
        expect(texts(svg)).toEqual([
            'NJ Car Crash Data',
            'Hudson County · Crash Details',
            'Latest NJDOT crash reports, through Dec 19, 2023',
            'Date', 'Municipality', 'Outcome', 'Location',
            'Dec 19 · 5:15 PM', 'Jersey City', '1 killed', 'NJ 440 & Danforth Ave',
            'Dec 18 · 8:05 AM', 'Jersey City', '2 injured', '12th St & Jersey Ave',
            'Dec 17 · 11:00 AM', 'Jersey City', 'Property damage', '',
            'crashes.hccs.dev',
            'NJDOT crash reports',
        ])
    })
    it('drops the place column for a municipality', () => {
        const jc = { cc: 9, mc: 6, county: 'Hudson', muni: 'Jersey City' }
        const svg = njdotCrashesCard({ kind: 'njdot-crashes', scope: jc, filters: { years: null, types: null } }, { crashes: rows.slice(0, 1), cc2mc2mn: CC2MC2MN })
        expect(texts(svg).slice(1, -2)).toEqual([
            'Jersey City, Hudson County · Crash Details',
            'Latest NJDOT crash reports, from Dec 19, 2023',
            'Time', 'Outcome', 'Location',
            '5:15 PM', '1 killed', 'NJ 440 & Danforth Ave',
        ])
    })
})
