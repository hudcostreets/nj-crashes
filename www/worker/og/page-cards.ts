/**
 * Cards for pages that aren't a place: `/njdot/portal` (how complete NJDOT's crash portal is) and `/harmonization`
 * (fatal crashes by the sources listing them). One card per page, whichever section `?s=` names; the title names
 * the section. Each card draws its page's lead chart, from the same file and with the same logic
 * (`src/njdot/portal.ts`, `src/harmonization.ts`).
 */
import { fullAgreement, SRC_COLOR, SRC_LABEL, SRC_ORDER, type Src, THREE_WAY_PARQUET } from '../../src/harmonization'
import {
    COMPLETE, completeness, DAY, latestByYear, PORTAL_SNAPSHOTS, type SnapRow, weekStart,
} from '../../src/njdot/portal'
import { HARMONIZATION_SECTIONS, PORTAL_SECTIONS, SECTION_KEY, type Section } from '../../src/sections'
import { longDate, MONTHS } from './cards'
import { type MonthlyRow, parquetRows, type Source } from './data'
import { type OgMeta, SITE_NAME } from './routes'
import { BODY, card, fmt, INK, legend, stackedBars, textWidth, W, PAD } from './svg'

interface Page {
    path: string
    title: string
    description: string
    sections: readonly Section[]
}

export const PAGES = {
    portal: {
        path: '/njdot/portal',
        title: "How complete is NJDOT's crash portal?",
        description: 'Each NJDOT Crash Data Portal export, compared with the year before and with NJ State Police counts, to show how long crashes take to appear.',
        sections: PORTAL_SECTIONS,
    },
    harmonization: {
        path: '/harmonization',
        title: 'Fatal-Crash Harmonization',
        description: 'Three-way reconciliation of NJ fatal-crash records from NJSP, NJDOT per-table, and NJDOT AASHTO.',
        sections: HARMONIZATION_SECTIONS,
    },
} as const satisfies Record<string, Page>

export type PageKind = keyof typeof PAGES
export const PAGE_KINDS = Object.keys(PAGES) as PageKind[]

/** The page a path is (trailing slash or not); null for any other. */
export function pageOfPath(pathname: string): PageKind | null {
    const path = pathname.replace(/\/+$/, '') || '/'
    return PAGE_KINDS.find(k => PAGES[k].path === path) ?? null
}

/** `/og/<kind>.png` → its page; null for any other path. */
export function pageCardOfUrl(url: URL): PageKind | null {
    const m = url.pathname.match(/^\/og\/([a-z-]+)\.png$/)
    return PAGE_KINDS.find(k => k === m?.[1]) ?? null
}

export const pageCardPath = (kind: PageKind) => `/og/${kind}.png`

export function pageMeta(kind: PageKind, url: URL, origin: string): OgMeta {
    const page: Page = PAGES[kind]
    const id = url.searchParams.get(SECTION_KEY)
    const section = page.sections.find(s => s.id === id) ?? null
    const canonical = new URL(page.path, origin)
    if (section) canonical.searchParams.set(SECTION_KEY, section.id)
    return {
        title: `${page.title}${section ? ` · ${section.title}` : ''} — ${SITE_NAME}`,
        description: page.description,
        image: `${origin}${pageCardPath(kind)}`,
        url: canonical.toString(),
    }
}

export async function pageCardSvg(kind: PageKind, src: Source): Promise<string> {
    switch (kind) {
        case 'portal':
            return portalCard(await parquetRows(src, PORTAL_SNAPSHOTS, ['fetched', 'date', 'cc', 'crashes', 'fatal', 'deaths', 'injury']) as unknown as SnapRow[])
        case 'harmonization':
            return harmonizationCard(await parquetRows(src, THREE_WAY_PARQUET, ['year', 'src']))
    }
}

/** `PortalPage`'s colors. */
const BLUE = '#5b8fd9'
const AMBER = '#e8a33d'

const TOP = BODY.y + 12
const pct = (r: number) => `${Math.round(100 * r)}%`
const monthDay = (d: Date) => `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`

/** As `PortalPage`'s weekly chart: the latest year's crashes per week, from its latest export, against the year
 * before's (dashed). */
export function portalCard(rows: SnapRow[]): string {
    const years = latestByYear(rows)
    const cur = years.get(Math.max(...years.keys()))!
    const prev = years.get(cur.year - 1)
    const { lastWeek, curW, prevW, completeThrough } = completeness(cur, prev)
    const weeks = [...Array(lastWeek + 1).keys()]
    const complete = (w: number) => completeThrough === null || w <= completeThrough
    const short = completeThrough !== null && completeThrough < lastWeek
    const vs = prev ? ` vs. ${prev.year}` : ''
    const status = completeThrough === null ? ''
        : completeThrough === -1 ? ` · no week has ${pct(COMPLETE)} of ${prev!.year}'s yet`
        : short ? ` · weeks through ${monthDay(new Date(weekStart(cur.year, completeThrough + 1).getTime() - DAY))} have ${pct(COMPLETE)}+ of ${prev!.year}'s`
        : ` · every week has ${pct(COMPLETE)}+ of ${prev!.year}'s`
    return card(
        {
            title: PAGES.portal.title,
            subtitle: `Crashes per week, ${cur.year}${vs}${status}`,
            source: `NJDOT Crash Data Portal, exported ${longDate(cur.fetched)}`,
        },
        legend([
            { label: String(cur.year), color: BLUE },
            ...short && prev ? [{ label: `Under ${pct(COMPLETE)} of ${prev.year}`, color: AMBER }] : [],
            ...prev ? [{ label: String(prev.year), color: INK }] : [],
        ], W - PAD, TOP)
        + stackedBars({
            x: weeks,
            series: [
                { label: String(cur.year), color: BLUE, values: weeks.map(w => complete(w) ? curW[w] : 0) },
                { label: 'Short', color: AMBER, values: weeks.map(w => complete(w) ? 0 : curW[w]) },
            ],
            // A month's name under the week its 1st falls in.
            xLabel: w => {
                const d = weekStart(cur.year, w)
                return d.getUTCDate() <= 7 ? MONTHS[d.getUTCMonth()] : null
            },
            barLabel: () => null,
            line: prevW ? { color: INK, values: weeks.map(w => prevW[w]) } : undefined,
        }, BODY.x, TOP + 22, BODY.w, BODY.y + BODY.h - TOP - 22),
    )
}

const yy = (year: number) => `'${String(year).slice(2)}`

/** Legend rows, split in two when one would overrun the card. */
function legendRows(items: { label: string; color: string }[], size: number): { rows: string; height: number } {
    const width = (its: typeof items) => its.reduce((s, it) => s + size * 0.8 + 8 + textWidth(it.label, size) + 22, -22)
    if (width(items) <= BODY.w) return { rows: legend(items, W - PAD, TOP, size), height: 22 }
    const half = Math.ceil(items.length / 2)
    return {
        rows: legend(items.slice(0, half), W - PAD, TOP, size) + legend(items.slice(half), W - PAD, TOP + size + 8, size),
        height: 22 + size + 8,
    }
}

/** As `HarmonizationPage`'s chart: fatal crashes per year, stacked by the source set listing them. */
export function harmonizationCard(rows: MonthlyRow[]): string {
    const counts = new Map<number, Map<Src, number>>()
    let agree = 0
    for (const r of rows) {
        const year = Number(r.year)
        const src = r.src as Src
        let c = counts.get(year)
        if (!c) counts.set(year, c = new Map())
        c.set(src, (c.get(src) ?? 0) + 1)
        if (src === fullAgreement(year)) agree++
    }
    const years = [...counts.keys()].sort((a, b) => a - b)
    if (!years.length) return card({ title: PAGES.harmonization.title, subtitle: 'No data', source: 'NJSP and NJDOT data' }, '')
    const [first, last] = [years[0], years[years.length - 1]]
    const present = SRC_ORDER.filter(s => years.some(y => counts.get(y)!.get(s)))
    const every = years.length > 14 ? 5 : years.length > 8 ? 2 : 1
    const { rows: legendSvg, height } = legendRows(present.map(s => ({ label: SRC_LABEL[s], color: SRC_COLOR[s] })), 17)
    return card(
        {
            title: PAGES.harmonization.title,
            subtitle: `Fatal crashes per year, by the sources listing them · ${pct(agree / rows.length)} in every source covering their year`,
            source: `NJSP and NJDOT data, ${first}–${last}`,
        },
        legendSvg
        + stackedBars({
            x: years,
            series: present.map(s => ({ label: SRC_LABEL[s], color: SRC_COLOR[s], values: years.map(y => counts.get(y)!.get(s) ?? 0) })),
            xLabel: (x, i) => i === 0 || i === years.length - 1 || (x % every === 0 && x - first >= every / 2 && last - x >= every / 2) ? yy(x) : null,
            barLabel: i => fmt([...counts.get(years[i])!.values()].reduce((a, b) => a + b, 0)),
        }, BODY.x, TOP + height, BODY.w, BODY.y + BODY.h - TOP - height),
    )
}
