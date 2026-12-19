/**
 * The home page's sections, DOM-free (the FE Worker imports it too). The scroll
 * spy (`useSectionSpy`, param mode) names the section in view as `?s=<id>`,
 * which, unlike a `#fragment`, reaches the server: the Worker draws that
 * section's OG card. Ids are the sections' `h2` ids.
 */
export const SECTION_KEY = 's'

export interface Section {
    id: string
    title: string
}

/** In page order. */
export const SECTIONS: readonly Section[] = [
    { id: 'map', title: 'Crash Map' },
    { id: 'per-year', title: 'Car Crash Deaths' },
    { id: 'njsp-crashes', title: 'Recent Fatal Crashes' },
    // Titled for the section's default view (the last 12 months); YTD is a toggle.
    { id: 'ytd', title: 'Last 12 Months' },
    { id: 'vs-homicides', title: 'Car Crash Deaths vs. Homicides' },
    { id: 'by-month-bars', title: 'Fatalities by Month' },
    { id: 'njdot', title: 'Reported Crashes' },
    { id: 'stats', title: 'Annual Statistics' },
    { id: 'njdot-crashes', title: 'Crash Details' },
]

const BY_ID = new Map(SECTIONS.map(s => [s.id, s]))

/** The section a query names (`?s=ytd`), or null. */
export function sectionOf(sp: URLSearchParams): Section | null {
    const id = sp.get(SECTION_KEY)
    return id == null ? null : BY_ID.get(id) ?? null
}

/** `/crash/:id` page sections (`CrashDetailPage`), in page order. */
export const CRASH_SECTION_IDS = ['location', 'conditions', 'casualties', 'vehicles', 'pedestrians'] as const

/** `/njdot/portal` sections (`PortalPage`), in page order; titles for the page's OG meta. */
export const PORTAL_SECTIONS: readonly Section[] = [
    { id: 'portal-weekly', title: 'Crashes per Week' },
    { id: 'portal-counties', title: 'By County' },
    { id: 'portal-deaths', title: 'Deaths per Month' },
]

/** `/harmonization` sections (`HarmonizationPage`), in page order. */
export const HARMONIZATION_SECTIONS: readonly Section[] = [
    { id: 'stories', title: 'Stories the Data Tells' },
    { id: 'fatal-definitions', title: 'Two Fatal Definitions' },
    { id: 'year-2023', title: '2023, the One Year All Three Cover' },
    { id: 'fatal-lag', title: "NJDOT's Fatal-Classification Lag" },
    { id: 'disagreements', title: 'Disagreement Table' },
]

/**
 * Every page's sections, for the scroll spy. Listed rather than discovered
 * from the DOM, so a deep link (`?s=`, or an older `#id`, which the spy moves
 * into `?s=`) is recognized before its lazily-mounted section exists. Pages'
 * ids are disjoint, and the spy skips ids missing from the page.
 */
export const SPY_IDS: readonly string[] = [
    ...SECTIONS.map(s => s.id), ...CRASH_SECTION_IDS, ...PORTAL_SECTIONS.map(s => s.id), ...HARMONIZATION_SECTIONS.map(s => s.id),
]
