/**
 * Page URL → what its OG card shows (`specs/section-dogi.md`): the scope (state,
 * county or muni, from the path), the section (`?s=`), and the page filters
 * (`?y=` year range, `?t=` victim types). DOM-free and data-free: the caller
 * passes `cc2mc2mn`.
 */
import { type CC2MC2MN, normalize, resolveMuniSlug } from '../../src/county'
import { SECTION_KEY, sectionOf, type Section } from '../../src/sections'

export const KINDS = ['summary', 'per-year', 'njsp-crashes', 'ytd', 'vs-homicides', 'by-month-bars', 'njdot', 'stats', 'njdot-crashes'] as const
export type Kind = typeof KINDS[number]

/** The sections with a card of their own (each a kind of the same name); the rest get the scope's summary card. */
const SECTION_KINDS = new Set<string>(KINDS.filter(k => k !== 'summary'))

/** The page filters each kind draws, as its section applies them; the others are dropped from its card URL (so
 * pages differing only in those share a card). Annual Statistics has no victim-type breakdown. */
const KIND_FILTERS: Record<Kind, { years: boolean; types: boolean }> = {
    'summary': { years: true, types: true },
    'per-year': { years: true, types: true },
    'njsp-crashes': { years: true, types: true },
    'ytd': { years: true, types: true },
    'vs-homicides': { years: true, types: true },
    'by-month-bars': { years: true, types: true },
    'njdot': { years: true, types: true },
    'stats': { years: true, types: false },
    // The latest reports, unfiltered (the section pages back by date).
    'njdot-crashes': { years: false, types: false },
}

/** Sections the page shows only down to county level (municipal homicide counts aren't published). */
const COUNTY_ONLY = new Set<Kind>(['vs-homicides'])

const forKind = (kind: Kind, f: Filters): Filters => ({
    years: KIND_FILTERS[kind].years ? f.years : null,
    types: KIND_FILTERS[kind].types ? f.types : null,
})

export interface Scope {
    /** Both null: statewide. */
    cc: number | null
    mc: number | null
    county: string | null
    muni: string | null
}

export const STATEWIDE: Scope = { cc: null, mc: null, county: null, muni: null }

export type VictimType = 'driver' | 'passenger' | 'pedestrian' | 'cyclist'
/** `?t=` codes, as `src/njsp/victim-types.tsx` `VICTIM_CHAR` writes them, in its order. */
export const VICTIM_CHAR: Record<VictimType, string> = { driver: 'd', passenger: 'p', pedestrian: 'e', cyclist: 'c' }
export const VICTIM_TYPES = Object.keys(VICTIM_CHAR) as VictimType[]

export const START_YEAR = 2001

export interface Filters {
    /** Inclusive year range; null: all years. */
    years: [number, number] | null
    /** Victim types shown; null: all four. */
    types: VictimType[] | null
}

export const NO_FILTERS: Filters = { years: null, types: null }

export interface CardView {
    kind: Kind
    scope: Scope
    filters: Filters
}

export interface PageView extends CardView {
    section: Section | null
}

/** `?y=` (`19-25` or `2019-2025`, as `PageFiltersContext` reads it); null for the default (all years) or junk. */
export function parseYears(s: string | null, curYear: number): [number, number] | null {
    const m = s?.match(/^(\d{2}|\d{4})-(\d{2}|\d{4})$/)
    if (!m) return null
    const year = (n: string) => n.length === 2 ? 2000 + +n : +n
    const [a, b] = [year(m[1]), year(m[2])].sort((x, y) => x - y)
    const range: [number, number] = [Math.max(a, START_YEAR), Math.min(b, curYear)]
    if (range[0] > range[1]) return null
    return range[0] === START_YEAR && range[1] === curYear ? null : range
}

/** `?t=` (`de`); null for all four types, none, or junk. */
export function parseTypes(s: string | null): VictimType[] | null {
    if (!s) return null
    const types = VICTIM_TYPES.filter(t => s.includes(VICTIM_CHAR[t]))
    return types.length === 0 || types.length === VICTIM_TYPES.length ? null : types
}

export function parseFilters(sp: URLSearchParams, curYear: number): Filters {
    return { years: parseYears(sp.get('y'), curYear), types: parseTypes(sp.get('t')) }
}

/** Top-level paths that are pages of their own, not muni slugs. */
const NOT_MUNI = new Set([
    'api', 'assets', 'c', 'crash', 'data', 'dev', 'duckdb', 'files', 'harmonization', 'map',
    'match-review', 'njdot', 'njsp', 'og', 'raw', 'sql', 'tune', '_fonts',
])

const county = (cc2mc2mn: CC2MC2MN, slug: string): Scope | null => {
    for (const [cc, { cn }] of Object.entries(cc2mc2mn)) {
        if (Number(cc) !== 99 && normalize(cn) === slug) return { cc: Number(cc), mc: null, county: cn, muni: null }
    }
    return null
}

/** The scope a page path shows: `/` (statewide), `/c/:county`, `/c/:county/:muni`, or a muni slug
 * (`/jersey-city`, `/washington-twp-bergen`); null for any other page, or an unknown or ambiguous name. */
export function scopeOfPath(pathname: string, cc2mc2mn: CC2MC2MN): Scope | null {
    const segs = pathname.split('/').filter(Boolean).map(s => decodeURIComponent(s).toLowerCase())
    if (segs.length === 0) return STATEWIDE
    const [head, a, b] = segs
    if (head === 'c' || head === 'njsp') {
        if (!a) return STATEWIDE
        const c = county(cc2mc2mn, a)
        if (!c || segs.length === 2) return segs.length === 2 ? c : null
        if (head !== 'c' || segs.length !== 3) return null
        const [m, ...rest] = resolveMuniSlug(b, cc2mc2mn).filter(m => m.cc === c.cc)
        return m && rest.length === 0 ? { cc: m.cc, mc: m.mc, county: m.cn, muni: m.mn } : null
    }
    if (segs.length !== 1 || NOT_MUNI.has(head)) return null
    const [m, ...rest] = resolveMuniSlug(head, cc2mc2mn)
    return m && rest.length === 0 ? { cc: m.cc, mc: m.mc, county: m.cn, muni: m.mn } : null
}

export function pageView(url: URL, cc2mc2mn: CC2MC2MN, curYear: number): PageView | null {
    const scope = scopeOfPath(url.pathname, cc2mc2mn)
    if (!scope) return null
    let section = sectionOf(url.searchParams)
    // A section the page doesn't show here: the page opens at its top, as for no section.
    if (section && COUNTY_ONLY.has(section.id as Kind) && scope.mc !== null) section = null
    const kind: Kind = section && SECTION_KINDS.has(section.id) ? section.id as Kind : 'summary'
    return { kind, scope, section, filters: forKind(kind, parseFilters(url.searchParams, curYear)) }
}

/** The card's own query: only what it draws, in a fixed order, so links to one view share one image. */
/** Sets `?t=` and `?y=` as the page writes them. */
function setFilters(sp: URLSearchParams, filters: Filters) {
    if (filters.types) sp.set('t', filters.types.map(t => VICTIM_CHAR[t]).join(''))
    if (filters.years) sp.set('y', filters.years.map(y => String(y).slice(2)).join('-'))
}

export function cardQuery({ scope, filters }: CardView): string {
    const sp = new URLSearchParams()
    if (scope.cc !== null) sp.set('cc', String(scope.cc))
    if (scope.mc !== null) sp.set('mc', String(scope.mc))
    setFilters(sp, filters)
    return sp.toString()
}

export function cardPath(v: CardView): string {
    const q = cardQuery(v)
    return `/og/${v.kind}.png${q ? `?${q}` : ''}`
}

/** A card URL (`/og/<kind>.png?cc=&mc=&t=&y=`) → its view; null for an unknown kind or scope. */
export function parseCardUrl(url: URL, cc2mc2mn: CC2MC2MN, curYear: number): CardView | null {
    const m = url.pathname.match(/^\/og\/([a-z-]+)\.png$/)
    const kind = KINDS.find(k => k === m?.[1])
    if (!kind) return null
    const sp = url.searchParams
    const int = (k: string) => sp.has(k) ? Number(sp.get(k)) : null
    const cc = int('cc'), mc = int('mc')
    let scope: Scope
    if (cc === null) {
        if (mc !== null) return null
        scope = STATEWIDE
    } else {
        const c = Number.isInteger(cc) && cc !== 99 ? cc2mc2mn[cc] : undefined
        if (!c) return null
        if (mc === null) scope = { cc, mc: null, county: c.cn, muni: null }
        else {
            const mn = Number.isInteger(mc) ? c.mc2mn[mc] : undefined
            if (!mn) return null
            scope = { cc, mc, county: c.cn, muni: mn }
        }
    }
    if (COUNTY_ONLY.has(kind) && scope.mc !== null) return null
    return { kind, scope, filters: forKind(kind, parseFilters(sp, curYear)) }
}

/** "Jersey City, Hudson County"; "Sussex County"; "New Jersey". */
export function scopeLabel({ county, muni }: Scope): string {
    if (muni) return `${muni}, ${county} County`
    if (county) return `${county} County`
    return 'New Jersey'
}

export interface OgMeta {
    title: string
    description: string
    image: string
    url: string
}

export const SITE_NAME = 'NJ Car Crash Data'

/** A section's heading as the page words it: two name the victim types `?t=` selects, as `victimTypeTitlePhrase`
 * does ("Pedestrian + Cyclist Fatalities by Month"). */
export function sectionTitle(section: Section, types: VictimType[] | null): string {
    const phrase = types?.map(t => `${t[0].toUpperCase()}${t.slice(1)}`).join(' + ')
    if (phrase && section.id === 'vs-homicides') return `${phrase} Deaths vs. Homicides`
    if (phrase && section.id === 'by-month-bars') return `${phrase} Fatalities by Month`
    return section.title
}

/** The site's own description: pages without a card of their own, and the statewide page if its numbers don't load. */
export const SITE_DESCRIPTION = 'Analysis & Visualization of car crash data published by NJ State Police and NJ DOT'

/** `summary`: the scope's deaths and crashes (`description.ts`); without it (its data didn't load), a generic line. */
export function ogMeta(pv: PageView, origin: string, url: URL, summary: string | null = null): OgMeta {
    const where = scopeLabel(pv.scope)
    const what = pv.section ? ` · ${sectionTitle(pv.section, pv.filters.types)}` : ''
    // The page, with what its card draws (scrapers that follow `og:url` get the same card).
    const page = new URL(url.pathname, origin)
    if (pv.section) page.searchParams.set(SECTION_KEY, pv.section.id)
    setFilters(page.searchParams, pv.filters)
    return {
        title: `${pv.scope.cc === null && !pv.section ? SITE_NAME : `${where}${what} — ${SITE_NAME}`}`,
        description: pv.scope.cc === null
            ? summary ? `Crash data for every NJ county and town, from NJ State Police and NJ DOT. ${summary}` : SITE_DESCRIPTION
            : summary ?? `Car crash data for ${where}, NJ`,
        image: `${origin}${cardPath(pv)}`,
        url: page.toString(),
    }
}
