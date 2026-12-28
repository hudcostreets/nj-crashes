import React, { type CSSProperties, useEffect, useMemo, useState } from "react"
import { useResetSolo } from "@/src/lib/ResetSoloContext"
import type { Layout, Trace } from "pltly/svg"
import { useDb, useQuery } from "@/src/lib/DuckDbContext"
import { useRegisteredParquetDb } from "@/src/tableData"
import { CrashHomicideParquet, MonthlyParquet, YtcParquet } from "@/src/paths"
import { VICTIM_LABEL_SINGULAR, VICTIM_TYPES, victimTypeTitlePhrase, type VictimType } from "./victim-types"
import { useAlignedDualAxes, LegendRow, LegendItem, useLegendPin } from "pltly/react/svg"
import PlotWrapper from "@/src/lib/plot-wrapper"
import { PlotData } from "@/src/lib/PlotData"
import type { PlotTable } from "@/src/lib/plotTable"
import { PlotInfo, DataSource } from "@/src/icons"
import A from "@/src/lib/a"
import { FbiCde, NjspUcr } from "@/src/urls"
import { usePlotColors } from "@/src/hooks/usePlotColors"
import { useElementWidth } from "@/src/hooks/useElementWidth"
import { useSessionStorage } from "@/src/lib/useSessionStorage"
import { useAnnotations } from "@/src/annotations/useAnnotations"
import { toPlotLayers } from "@/src/annotations/plot"
import { AnnotationTrigger, AnnotationBody, useAnnotationOpenState } from "@/src/annotations/AnnotationDetails"
import type { Annotation } from "@/src/annotations/types"
import { usePageFilters } from "@/src/PageFiltersContext"
import css from "./plot.module.scss"
import { SectionLink } from "use-prms/sections"

const { abs, floor, max, min, round, sqrt } = Math

const HEIGHT = 450

/** Whole numbers as such; model estimates with a fractional part to one decimal (a town's 0.4 isn't 0). */
const fmtCount = (v: number) => abs(v - round(v)) < 0.05 ? String(round(v)) : v.toFixed(1)

type CrashSource = 'njsp' | 'njdot'

// Data sources for this plot
const SOURCES: DataSource[] = [
    { label: "NJ State Police", href: "https://njsp.njoag.gov/fatal-crash-statistics/", note: "Car crash deaths" },
    { label: "NJ State Police UCR", href: NjspUcr, note: "Homicides per town (2001–2017) and per police department (2018–)" },
    { label: "FBI Crime Data Explorer", href: FbiCde, note: "Monthly homicides per police department, 2001–" },
]

// Original colors from the JSON spec
const TRAFFIC_COLOR = '#e06080'  // Pinkish red
const HOMICIDE_COLOR = '#60a0e0'  // Light blue

// Legend item keys — also the plot trace names, so `legend.activeItem`
// matches a trace `name` directly.
const LEGEND_ITEMS = ['Car crash deaths', 'Homicides', 'Ratio'] as const
type LegendKey = typeof LEGEND_ITEMS[number]

/** First year towns the State Police patrol get a population share of its county count (the PDFs before it are by
 *  town; the 2017 report is by police agency). */
const PATROL_SHARE_FROM = 2017

/** Ratio windows (years) offered by the picker. */
const RATIO_WINDOWS = [1, 3, 5]
/** A window's ratio is mostly noise above this relative error. Counts vary from year to year by about √n, so a ratio
 *  of two counts by about √(1/deaths + 1/homicides): ±35% at 16 of each, or 10 homicides and 100 deaths. */
const MAX_RATIO_NOISE = 0.35

type Window = { first: number, deaths: number, homicides: number, reported: number }
type Counts = { year: number, traffic_deaths: number, homicides: number, homicides_filled?: number, homicides_months?: number | null }

/** Trailing `n`-year sums of crash deaths, homicides, and homicides reported (not estimated), for each year whose `n`
 *  years are all in `rows` and have homicide reports. */
function trailing(rows: Counts[], n: number): Map<number, Window> {
    const byYear = new Map(rows.map(r => [r.year, r]))
    const out = new Map<number, Window>()
    for (const { year } of rows) {
        let deaths = 0, homicides = 0, reported = 0, full = true
        for (let y = year - n + 1; y <= year; y++) {
            const r = byYear.get(y)
            if (!r || r.homicides_months === 0) { full = false; break }
            deaths += r.traffic_deaths
            homicides += r.homicides
            reported += r.homicides - (r.homicides_filled ?? 0)
        }
        if (full) out.set(year, { first: year - n + 1, deaths, homicides, reported })
    }
    return out
}

const ratioNoise = ({ deaths, homicides }: Window) => sqrt((deaths ? 1 / deaths : Infinity) + (homicides ? 1 / homicides : Infinity))

/** The shortest window whose ratio's noise is typically (median) at most `MAX_RATIO_NOISE`; else the longest. */
function autoRatioWindow(rows: Counts[]): number {
    for (const n of RATIO_WINDOWS) {
        const noise = [...trailing(rows, n).values()].map(ratioNoise).sort((a, b) => a - b)
        if (noise.length && noise[floor(noise.length / 2)] <= MAX_RATIO_NOISE) return n
    }
    return RATIO_WINDOWS[RATIO_WINDOWS.length - 1]
}

/** Windows (years) the caption's "Over the last N years" offers. */
const CAPTION_WINDOWS = [3, 5, 10, 15]

/** The caption's default window, ending in the latest year: of those whose ratio isn't mostly noise, the one where crash
 *  deaths most outnumber homicides (the shorter on a tie); else the least noisy. */
function captionWindow(rows: Counts[]): number | null {
    if (!rows.length) return null
    const latest = rows[rows.length - 1].year
    const windows = CAPTION_WINDOWS
        .filter(n => n <= rows.length)
        .flatMap(n => {
            const w = trailing(rows, n).get(latest)
            return w && w.homicides >= 1 ? [{ n, ratio: w.deaths / w.homicides, noise: ratioNoise(w) }] : []
        })
    if (!windows.length) return null
    const quiet = windows.filter(w => w.noise <= MAX_RATIO_NOISE)
    const pick = quiet.length
        ? quiet.reduce((a, b) => b.ratio > a.ratio ? b : a)
        : windows.reduce((a, b) => b.noise < a.noise ? b : a)
    return pick.n
}

/** A ratio to 2 significant figures, without trailing zeros: "2×", "2.5×", "0.46×", "12×". */
const fmtTimes = (r: number) => `${+r.toPrecision(2)}×`

/** A window's ratio, and (`max`) the ratio counting only its reported homicides: `Infinity` if none were reported. */
type Ratio = { ratio: number, max: number }
/** Whether a window's estimated homicides move its ratio enough (3%) to draw and mention. */
const banded = (p: Ratio | null): p is Ratio => !!p && p.max > p.ratio * 1.03

function windowRatio(w: Window | undefined): Ratio | null {
    if (!w || w.homicides < 1) return null
    const ratio = w.deaths / w.homicides
    const reportedOnly = w.reported >= 0.5 ? w.deaths / w.reported : w.deaths ? Infinity : ratio
    return { ratio, max: max(ratio, reportedOnly) }
}

/** Runs of consecutive years whose homicide reports cover part of the year (`homicides_months` < 12), as annotations:
 *  a ⚠ over years with no reports, ⚑ over partial ones. `stateCounty`: for a town the State Police patrol, its county
 *  (from `PATROL_SHARE_FROM` their reports are per county). */
function reportGaps(
    rows: CrashHomicideRow[], cc: number, mc: number, town: string, stateCounty: string | null, preliminary: Set<number>,
): Annotation[] {
    const short = rows.filter(r => r.homicides_months != null && r.homicides_months < 12)
    const runs: CrashHomicideRow[][] = []
    for (const r of short) {
        const run = runs[runs.length - 1]
        if (run && run[run.length - 1].year === r.year - 1) run.push(r)
        else runs.push([r])
    }
    return runs.map(run => {
        const [y0, y1] = [run[0].year, run[run.length - 1].year]
        const span = y0 === y1 ? `${y0}` : `${y0}–${y1}`
        const none = run.filter(r => r.homicides_months === 0).length
        const lines = run.map(r => {
            const months = r.homicides_months!
            if (stateCounty && r.year >= PATROL_SHARE_FROM) {
                return `${r.year}: the State Police's reports for their ${stateCounty} towns cover ${months} of 12 months; the rest are estimated at their usual rate.`
            }
            if (months === 0) return `${r.year}: no reports${preliminary.has(r.year) ? ' yet' : ''} from ${town}'s police; no homicides shown.`
            const filled = r.homicides_filled ?? 0
            const reported = r.homicides - filled
            const n = reported < 0.05 ? 'no homicides' : `${fmtCount(reported)} homicide${abs(reported - 1) < 0.05 ? '' : 's'}`
            const est = filled >= 0.05 ? `; ${fmtCount(filled)} more estimated for the other ${12 - months}, at its usual rate` : ''
            return `${r.year}: ${town}'s police reported ${months} of 12 months, with ${n}${est}.`
        })
        return {
            id: `homicide-reports-${y0}-${y1}`,
            title: `${span}: ${none === run.length ? 'no homicide reports' : none ? 'homicide reports missing or partial' : 'homicide reports cover part of the year'}`,
            body: lines.join(' '),
            applies_to: { geo: { cc, mc }, pages: ['homicides-comparison'], year_range: [y0, y1] },
            severity: none ? 'warning' : 'caveat',
            authored: { author: 'the homicide model', date: '' },
            refs: [],
        }
    })
}

const fmtPct = (x: number) => x < 0.01 ? `${(x * 100).toFixed(1)}%` : `${round(x * 100)}%`

const selectStyle: CSSProperties = {
    background: 'transparent', color: 'inherit', border: 'none', borderBottom: '1px dotted currentColor',
    fontFamily: 'inherit', fontSize: 'inherit', cursor: 'pointer', padding: 0,
}

export type Props = {
    id?: string
    county?: string | null
    cc?: number | null
    mc?: number | null
    /** e.g. "Hoboken, Hudson County"; defaults to "<county> County" / "NJ". */
    regionLabel?: string | null
    height?: number
    width?: number
}

type CrashHomicideRow = {
    year: number
    traffic_deaths: number
    homicides: number
    ratio: number | null
    /** The part of `homicides` the model estimated rather than counted: months a police department didn't report,
     *  and (towns NJSP patrols, from 2017) the town's share of NJSP's county count. Absent from files built before the
     *  model (`njsp homicide_model`). */
    homicides_filled?: number
    /** `fbi`: a year NJSP hasn't published, so the FBI's monthly counts per police department. */
    homicides_source?: 'njsp' | 'fbi'
    /** Town rows: patrolled by the State Police, whose counts from 2017 are per county. */
    njsp_patrolled?: boolean | null
    /** Patrolled towns, from 2017: the State Police's count for the county's patrolled towns. */
    njsp_county_homicides?: number | null
    /** Patrolled towns: the town's share of that count (of their population). Null where the count was always 0. */
    njsp_share?: number | null
    /** Town rows: the months of the year police reports cover (12 unless its department, or the State Police for a
     *  town it patrols, reported part of it). Null on state and county rows. */
    homicides_months?: number | null
    /** Town code; null on state and county rows. Absent from files without town rows. */
    mc?: number | null
}

// Per-year, per-victim-type NJSP fatal counts. Used to override the
// pre-aggregated `traffic_deaths` column from `crash_homicide.parquet`
// when the page-level victim-type filter is active.
type YtcRow = {
    year: number
    driver: number
    passenger: number
    pedestrian: number
    cyclist: number
}

// Query to get crash-homicide data (filtered by county and source; town vs. county rows are split in JS, so files
// without an `mc` column still load). `*` rather than named columns, for the same reason.
const crashHomicideQueryFn = (county: string | null, source: CrashSource) => `
    SELECT *
    FROM read_parquet('crash_homicide')
    WHERE source = '${source}'
      AND (${county ? `county = '${county}'` : `county IS NULL OR county = ''`})
    ORDER BY year
`

// Per-town victim types, from the monthly file (`year-type-county` has no towns).
const townTypeQueryFn = (cc: number, mc: number) => `
    SELECT
        year,
        CAST(sum(driver) as INT) as driver,
        CAST(sum(passenger) as INT) as passenger,
        CAST(sum(pedestrian) as INT) as pedestrian,
        CAST(sum(cyclist) as INT) as cyclist
    FROM read_parquet('monthly')
    WHERE cc = ${cc} AND mc = ${mc}
    GROUP BY year
    ORDER BY year
`

const ytcTypeQueryFn = (county: string | null) => `
    SELECT
        year,
        CAST(sum(driver) as INT) as driver,
        CAST(sum(passenger) as INT) as passenger,
        CAST(sum(pedestrian) as INT) as pedestrian,
        CAST(sum(cyclist) as INT) as cyclist
    FROM read_parquet('ytc')
    ${county ? `WHERE county = '${county}'` : ``}
    GROUP BY year
    ORDER BY year
`

export function HomicidesComparisonPlot({ id = "vs-homicides", county, cc = null, mc = null, regionLabel, height: propHeight, width: propWidth }: Props) {
    const plotHeight = propHeight ?? HEIGHT
    const isTown = cc != null && mc != null
    const db = useDb()
    const plotColors = usePlotColors()
    const authoredAnnotations = useAnnotations({ page: 'homicides-comparison', cc, mc })
    const annOpen = useAnnotationOpenState()

    // Page-level victim-type filter (NJSP-only — NJDOT doesn't share our
    // categorization). When the user narrows via `nst`, force the crash
    // source to NJSP so the plot compares filtered NJSP fatalities vs.
    // homicides.
    const filters = usePageFilters()
    const selectedTypes: VictimType[] = filters?.selectedTypes ?? VICTIM_TYPES
    const typesActive = !!filters?.typesActive
    // Only show source toggle for statewide (county data is NJSP-only)
    const [crashSource] = useSessionStorage<CrashSource>('homicides-crash-source', 'njsp')
    // Force NJSP for county views AND when a type filter is active.
    const effectiveSource: CrashSource = (county || typesActive) ? 'njsp' : crashSource

    // Load crash-homicide data
    const crashHomicideDb = useRegisteredParquetDb({ db, table: "crash_homicide", url: CrashHomicideParquet })
    const crashHomicideQuery = useMemo(() => crashHomicideQueryFn(county ?? null, effectiveSource), [county, effectiveSource])
    const rowsQueried = useQuery<CrashHomicideRow>({ db: crashHomicideDb, query: crashHomicideQuery, init: [] })
    const rowsRaw = useMemo(
        () => rowsQueried.filter(r => isTown ? r.mc === mc : r.mc == null),
        [rowsQueried, isTown, mc],
    )

    // Per-victim-type NJSP counts — used to derive filtered `traffic_deaths`
    // when the type filter is active. Loaded unconditionally so toggling
    // the filter doesn't trigger a fetch.
    const ytcDb = useRegisteredParquetDb({ db, table: isTown ? "monthly" : "ytc", url: isTown ? MonthlyParquet : YtcParquet })
    const ytcQuery = useMemo(
        () => isTown ? townTypeQueryFn(cc, mc) : ytcTypeQueryFn(county ?? null),
        [isTown, cc, mc, county],
    )
    const ytcRows = useQuery<YtcRow>({ db: ytcDb, query: ytcQuery, init: [] })

    // Override `traffic_deaths` with the sum of selected type columns when
    // the type filter narrows below all four. Homicides + ratio are
    // recomputed against the filtered traffic total. Years where the type
    // breakdown is missing (e.g. pre-2020 statewide) come through as 0 —
    // acceptable, mirrors what the NJSP plot above shows for the same
    // year+filter combo.
    const rowsAll = useMemo<CrashHomicideRow[]>(() => {
        if (!typesActive) return rowsRaw
        const ytcByYear = new Map(ytcRows.map(r => [r.year, r]))
        return rowsRaw.map(r => {
            const y = ytcByYear.get(r.year)
            let filtered = 0
            if (y) {
                for (const t of selectedTypes) filtered += (y as unknown as Record<VictimType, number>)[t] ?? 0
            }
            return { ...r, traffic_deaths: filtered }
        })
    }, [rowsRaw, ytcRows, typesActive, selectedTypes])

    // Section-scoped year-range filter (PageFilters).
    const yearRange = filters?.yearRangeActive ? filters.yearRange : null
    const rows = useMemo(
        () => yearRange ? rowsAll.filter(r => r.year >= yearRange[0] && r.year <= yearRange[1]) : rowsAll,
        [rowsAll, yearRange],
    )

    // Ratio line: crash deaths over homicides, each summed over a trailing window. Where they're few, one year's ratio
    // is mostly noise, so the default window is the shortest whose noise is typically under `MAX_RATIO_NOISE`.
    const autoRatioYears = useMemo(() => autoRatioWindow(rowsAll), [rowsAll])
    const [ratioYearsPicked, setRatioYears] = useState<number | null>(null)
    useEffect(() => setRatioYears(null), [county, cc, mc])
    const ratioYears = ratioYearsPicked ?? autoRatioYears
    // Caption window ("Over the last N years"): picked, else `captionWindow`'s, per region.
    const autoAvgYears = useMemo(() => captionWindow(rows), [rows])
    const [avgYearsPicked, setAvgYears] = useState<number | null>(null)
    useEffect(() => setAvgYears(null), [county, cc, mc])
    const avgYears = avgYearsPicked ?? autoAvgYears ?? 5
    const ratioWindows = useMemo(() => trailing(rowsAll, ratioYears), [rowsAll, ratioYears])
    const ratioPoints = useMemo(() => rows.map(r => windowRatio(ratioWindows.get(r.year))), [rows, ratioWindows])
    const ratios = useMemo(() => ratioPoints.map(p => p?.ratio ?? null), [ratioPoints])
    // Where some homicides are estimated, a band above the ratio line reaches the ratio counting only reported ones.
    const hasBand = ratioPoints.some(banded)
    const bandUnbounded = ratioPoints.some(p => p && p.max === Infinity)
    const hasRatio = useMemo(
        () => RATIO_WINDOWS.some(n => [...trailing(rowsAll, n).values()].some(w => w.homicides >= 1)),
        [rowsAll],
    )

    // Towns the State Police patrol, from `PATROL_SHARE_FROM`: a population share of the State Police's count for the
    // county's patrolled towns. The query returns the county's other towns too, to count the patrolled ones.
    const patrol = useMemo(() => {
        if (!isTown || !rowsRaw.some(r => r.njsp_patrolled)) return null
        const towns = new Set(rowsQueried.filter(r => r.mc != null && r.njsp_patrolled).map(r => r.mc)).size
        return { towns, share: rowsRaw.find(r => r.njsp_share != null)?.njsp_share ?? null }
    }, [isTown, rowsQueried, rowsRaw])

    const filledTotal = useMemo(() => rows.reduce((s, r) => s + (r.homicides_filled ?? 0), 0), [rows])
    const fbiYears = useMemo(() => rows.filter(r => r.homicides_source === 'fbi').map(r => r.year), [rows])
    const patrolled = rows.some(r => r.njsp_patrolled)

    // Authored notes, plus (towns) years whose homicide reports cover part of the year
    const townName = regionLabel?.split(', ')[0] ?? 'the town'
    const plotAnnotations = useMemo(() => {
        if (cc == null || mc == null) return authoredAnnotations
        const preliminary = new Set(rows.filter(r => r.homicides_source === 'fbi').map(r => r.year))
        return [...authoredAnnotations, ...reportGaps(rows, cc, mc, townName, patrolled ? county ?? null : null, preliminary)]
    }, [authoredAnnotations, rows, cc, mc, patrolled, townName, county])

    // Pin/hover state for the custom legend (`pltly`'s `useLegendPin`),
    // matching `FatalitiesPerYearPlot`.
    const legend = useLegendPin<LegendKey>(LEGEND_ITEMS)
    useResetSolo(legend.clear)

    const [container, setContainer] = useState<HTMLDivElement | null>(null)
    const containerWidth = useElementWidth(container, 800)

    // Pre-compute value arrays for dual-axis alignment hook (must be unconditional)
    const deathValues = useMemo(() => rows.flatMap(r => [r.traffic_deaths, r.homicides_months === 0 ? 0 : r.homicides]), [rows])
    const ratioValues = useMemo(() => ratios.filter((v): v is number => v != null), [ratios])
    // The right axis takes in the band up to 1.5× the line's peak; higher (or unbounded), the band runs off the top.
    const ratioAxisValues = useMemo(() => {
        const cap = max(...ratioValues) * 1.5
        return [...ratioValues, ...ratioPoints.flatMap(p => p ? [min(p.max, cap)] : [])]
    }, [ratioValues, ratioPoints])
    const aligned = useAlignedDualAxes({ values1: deathValues, values2: ratioAxisValues })
    // Under 5 a year, the left axis ticks every whole number (the hook would put ticks at 0.2s or 0.5s), and the right
    // axis' ticks go where the left's are (pltly's `tickmode: 'sync'`)
    const smallCounts = max(...deathValues) < 5
    const axisAlignment = smallCounts ? null : aligned

    // Build plot data
    const { data, layout, highlightRow, avgRatio, table } = useMemo(() => {
        if (!rows.length) {
            return { data: [] as Trace[], layout: {} as Partial<Layout>, highlightRow: null as (CrashHomicideRow & { ratio: number }) | null, avgRatio: null as number | null, table: null as PlotTable | null }
        }

        const years = rows.map(r => r.year)
        const trafficDeaths = rows.map(r => r.traffic_deaths)
        // A year with no homicide reports gets no bar (its estimate is the department's usual rate), and a ⚠ note
        const noReports = rows.map(r => r.homicides_months === 0)
        const homicides = rows.map((r, i) => noReports[i] ? 0 : r.homicides)
        // Homicide bars stack the counted part under the estimated part (hatched)
        const filled = rows.map((r, i) => noReports[i] ? 0 : r.homicides_filled ?? 0)
        const counted = rows.map((r, i) => homicides[i] - filled[i])
        const isActive = (name: string) => legend.activeItem === name
        const isolated = ratios.map((v, i) => v != null && ratios[i - 1] == null && ratios[i + 1] == null)

        // Traces: pltly handles fade, we add extras (width, text, zorder) for active trace
        // Each pair of bars is two offset groups; the homicide group is two traces (counted, then estimated stacked on it
        // via `base`), both named "Homicides" so the legend treats them as one.
        const barTrace = (
            name: string, ys: number[], color: string, offsetgroup: string,
            { base, hatched, hover, labels }: { base?: number[], hatched?: boolean, hover?: string[], labels?: string[] } = {},
        ): Trace => ({
            type: "bar",
            name,
            x: years,
            y: ys,
            base,
            offsetgroup,
            marker: {
                color,
                ...(hatched && { pattern: { shape: '/', fillmode: 'overlay', fgcolor: 'rgba(0, 0, 0, 0.5)', solidity: 0.35 } }),
            },
            customdata: hover,
            ...(hover ? { hovertemplate: `%{customdata}<extra></extra>` } : { hoverinfo: 'skip' }),
            text: isActive(name) && labels ? labels : undefined,
            textposition: isActive(name) ? 'outside' : undefined,
            textfont: isActive(name) ? { color: '#ffffff', size: 11 } : undefined,
            textangle: 0,
            cliponaxis: false,
            constraintext: 'none',
            width: isActive(name) ? 0.6 : undefined,
            zorder: isActive(name) ? 100 : undefined,
        } as any as Trace)

        // The band between the ratio line and the ratio counting only reported homicides: one closed shape per run of
        // years with a ratio. Above the right axis' top (or unbounded), it stops at the top.
        const bandTop = axisAlignment?.yaxis2.range[1] ?? max(...ratioAxisValues) * 1.1
        const ratioBand = (years: number[]): Trace => {
            const x: (number | null)[] = [], y: (number | null)[] = []
            let run: number[] = []
            const flush = () => {
                if (run.length > 1 && run.some(i => banded(ratioPoints[i]))) {
                    if (x.length) { x.push(null); y.push(null) }
                    for (const i of run) { x.push(years[i]); y.push(min(ratioPoints[i]!.max, bandTop)) }
                    for (const i of [...run].reverse()) { x.push(years[i]); y.push(ratioPoints[i]!.ratio) }
                }
                run = []
            }
            ratioPoints.forEach((p, i) => p ? run.push(i) : flush())
            flush()
            return {
                type: "scatter",
                mode: "none",
                name: "Ratio range",
                x, y,
                yaxis: "y2",
                fill: "toself",
                fillcolor: plotColors.textColor,
                opacity: 0.18,
                // pltly's legend fade leaves `hoverinfo: 'skip'` traces alone
                hoverinfo: "skip",
            } as any as Trace
        }

        const traces: Trace[] = [
            barTrace('Car crash deaths', trafficDeaths, TRAFFIC_COLOR, 'deaths', {
                hover: trafficDeaths.map(v => `${v} car crash deaths`),
                labels: trafficDeaths.map(String),
            }),
            barTrace('Homicides', counted, HOMICIDE_COLOR, 'homicides', {
                hover: rows.map((r, i) => {
                    const months = r.homicides_months
                    if (months === 0) return `No homicide reports${r.homicides_source === 'fbi' ? ' yet' : ''}`
                    const h = `${fmtCount(r.homicides)} homicides`
                    const part = months != null && months < 12 ? `<br>Reports cover ${months} of 12 months` : ''
                    if (r.njsp_county_homicides != null && r.njsp_county_homicides >= 0.05 && r.njsp_share != null) {
                        return `${h}, est.: ${fmtPct(r.njsp_share)} of the State Police's ${fmtCount(r.njsp_county_homicides)}${part}`
                    }
                    return `${filled[i] >= 0.05 ? `${h} (${fmtCount(filled[i])} estimated)` : h}${part}`
                }),
            }),
            barTrace('Homicides', filled, HOMICIDE_COLOR, 'homicides', {
                base: counted,
                hatched: true,
                labels: homicides.map(fmtCount),
            }),
            ...(hasBand ? [ratioBand(years)] : []),
            // Ratio line (secondary y-axis). A year whose neighbors have no ratio gets a dot, since a line needs two.
            {
                type: "scatter",
                mode: isolated.some(Boolean) ? "lines+markers" : "lines",
                name: "Ratio",
                x: years,
                y: ratios,
                yaxis: "y2",
                line: {
                    color: plotColors.textColor,
                    width: 5,
                },
                marker: { color: plotColors.textColor, size: isolated.map(b => b ? 10 : 0) },
                customdata: rows.map((r, i) => {
                    const p = ratioPoints[i]
                    if (!p) return ''
                    const span = ratioYears > 1 ? `, ${ratioWindows.get(r.year)?.first ?? ''}–${r.year}` : ''
                    const upTo = p.max === Infinity
                        ? '<br>No homicides reported; all estimated'
                        : banded(p) ? `<br>Up to ${fmtTimes(p.max)}, counting only reported homicides` : ''
                    return `Ratio: ${fmtTimes(p.ratio)}${span}${upTo}`
                }),
                hovertemplate: `%{customdata}<extra></extra>`,
                zorder: isActive('Ratio') ? 100 : undefined,
            } as any as Trace,
        ]

        const layout: Partial<Layout> = {
            showlegend: false,
            height: plotHeight,
            margin: { t: 0, b: 40, l: 0, r: 0 },
            paper_bgcolor: plotColors.paperBg,
            plot_bgcolor: plotColors.plotBg,
            hovermode: "x unified",
            hoverlabel: {
                bgcolor: '#1a1a2e',
                bordercolor: plotColors.gridColor,
                font: { color: '#ffffff' },
            },
            xaxis: {
                tickfont: { color: plotColors.textColor },
                gridcolor: plotColors.gridColor,
                automargin: true,
                fixedrange: true,
                domain: [0.0, 0.94],
            },
            yaxis: {
                automargin: true,
                tickfont: { color: plotColors.textColor },
                gridcolor: plotColors.gridColor,
                fixedrange: true,
                // Add 10% headroom above max bar value so outside text labels aren't cropped
                range: [0, max(...trafficDeaths, ...homicides) * 1.1],
                ...(smallCounts && { dtick: 1 }),
                ...axisAlignment?.yaxis,
            },
            yaxis2: {
                // Towns with no year of ≥1 homicide have no ratio to plot
                visible: ratioValues.length > 0,
                automargin: true,
                tickfont: { color: plotColors.textColor },
                gridcolor: plotColors.gridColor,
                fixedrange: true,
                overlaying: "y",
                side: "right",
                // Explicit, so a band running off the top doesn't stretch the axis
                ...(hasBand && { range: [0, bandTop] }),
                // Where `useAlignedDualAxes` finds no ticks that suit both axes, or isn't used, the right axis' ticks go
                // where the left's are
                ...(axisAlignment ? axisAlignment.yaxis2 : { tickmode: 'sync', syncround: true }),
                // "2×": crash deaths per homicide, in place of an axis title
                ticksuffix: '×',
            },
            dragmode: false,
        }

        // Caption: the last `avgYears` years' crash deaths over their homicides. A ratio of sums, which a year with few
        // homicides doesn't swing the way it swings an average of yearly ratios.
        // None where a year in it has no homicide reports.
        const recent = rows.slice(-avgYears)
        const recentHomicides = recent.reduce((s, r) => s + r.homicides, 0)
        const avgRatio = recentHomicides >= 1 && !recent.some(r => r.homicides_months === 0)
            ? recent.reduce((s, r) => s + r.traffic_deaths, 0) / recentHomicides
            : null
        // The latest year's own ratio, where the ratio is shown yearly. Not where it's smoothed: one year's ratio there
        // is mostly noise.
        const latest = rows.length ? rows[rows.length - 1] : null
        const highlightRow = ratioYears === 1 && latest && latest.homicides >= 1 && latest.homicides_months !== 0
            ? { year: latest.year, ratio: latest.traffic_deaths / latest.homicides }
            : null

        // Inject annotation shapes/icons (e.g. shaded year ranges for known data issues)
        const { shapes: annShapes, annotations: annTextEls } = toPlotLayers(plotAnnotations)
        if (annShapes.length) {
            layout.shapes = [...(layout.shapes || []), ...annShapes]
        }
        if (annTextEls.length) {
            layout.annotations = [...(layout.annotations || []), ...annTextEls]
        }

        // The numbers plotted: homicides with their estimated part as its own column, and the ratio
        const table: PlotTable = {
            columns: ['Year', 'Car crash deaths', 'Homicides', 'Homicides estimated', 'Ratio'],
            rows: rows.map((r, i) => [
                r.year, trafficDeaths[i],
                noReports[i] ? null : round(homicides[i] * 100) / 100,
                noReports[i] ? null : round(filled[i] * 100) / 100,
                ratios[i] == null ? null : round(ratios[i]! * 100) / 100,
            ]),
        }
        return { data: traces, layout, highlightRow, avgRatio, table }
    }, [rows, legend.activeItem, plotColors, axisAlignment, smallCounts, ratioValues, ratioAxisValues, ratios, ratioPoints, hasBand, ratioYears, ratioWindows, avgYears, plotAnnotations])


    if (!data.length) {
        return <div style={{ height: plotHeight }}>Loading...</div>
    }

    const region = regionLabel ?? (county ? `${county} County` : 'NJ')
    // "Frankford, Sussex County" → "Frankford"
    const town = regionLabel ? townName : region
    const minYear = rows.length ? rows[0].year : 2001
    const maxYear = rows.length ? rows[rows.length - 1].year : 2024
    // Title-cased phrase (e.g. `"Pedestrian"`, `"Pedestrian + Cyclist"`)
    // used when narrowing the plot to a subset of victim types.
    const typeTitlePhrase = victimTypeTitlePhrase(selectedTypes)
    const titleText = typeTitlePhrase ? `${typeTitlePhrase} Deaths vs. Homicides` : 'Car Crash Deaths vs. Homicides'
    const typeLabels = VICTIM_TYPES.filter(t => selectedTypes.includes(t)).map(t => VICTIM_LABEL_SINGULAR[t])
    // Plural noun (`pedestrians`) for use as the direct object of
    // "crashes killed X ___". When multiple types are selected, we bail
    // back to the generic "people" phrasing rather than stitch together
    // an awkward "pedestrians/cyclists" phrase.
    const filteredNoun = typesActive && typeLabels.length === 1 ? `${typeLabels[0]}s` : 'people'

    return (
        <div ref={setContainer}>
            <h2 id={id}><SectionLink id={id}>{titleText}</SectionLink></h2>
            <div className={css.subtitle}>
                {minYear}–{maxYear}{regionLabel || county ? ` · ${region}` : ''}{' '}
                <PlotInfo source={SOURCES} showLegendHint={false}>
                    <p style={{ margin: 0 }}>
                        Homicides: <A href={NjspUcr}>NJSP's annual crime reports</A>
                        {fbiYears.length > 0 && <>; for {fbiYears.join(', ')}, which NJSP hasn't published yet, <A href={FbiCde}>the FBI's monthly counts</A> per police department</>}.
                        {filledTotal >= 0.05 && (patrolled
                            ? <> Hatched: estimated. The State Police patrol {town}{patrol && patrol.towns > 1 && <> and {patrol.towns - 1} other {county} towns</>}, and from {PATROL_SHARE_FROM} report one count for all of them (2022–2023: one for the whole state){patrol?.share != null
                                ? <>; {town}, with {fmtPct(patrol.share)} of their population, is given {fmtPct(patrol.share)} of it.</>
                                : <>; each town is given a share by population.</>}</>
                            : <> Hatched: estimated, for months a police department didn't report.</>
                        )}
                        {hasBand && <> Shaded above the ratio line: the ratio counting only reported homicides{bandUnbounded && <> (off the chart where none were)</>}.</>}
                    </p>
                    {hasRatio && <p style={{ margin: '0.5em 0 0' }}>Ratio: crash deaths per homicide, each year, or over the 3 or 5 years up to it. The default is the shortest of those whose ratio isn't mostly noise (±{round(MAX_RATIO_NOISE * 100)}%, typically).</p>}
                </PlotInfo>
            </div>
            <PlotWrapper
                key={rows.length}
                id={id}
                data={data}
                layout={layout}
                onResetSolo={legend.clear}
                onClickAnnotation={() => annOpen.setPinned(!annOpen.pinned)}
                onHoverAnnotation={() => annOpen.setHovered(true)}
                onUnhoverAnnotation={() => annOpen.setHovered(false)}
            />
            <LegendRow
                className="phone-bleed"
                width={containerWidth}
                left={<AnnotationTrigger annotations={plotAnnotations} state={annOpen} />}
                center={<>
                    <LegendItem color={TRAFFIC_COLOR} label="Car crash deaths" {...legend.getItemProps('Car crash deaths')} />
                    <LegendItem color={HOMICIDE_COLOR} label="Homicides" {...legend.getItemProps('Homicides')} />
                    {ratioValues.length > 0 && <span style={{ display: 'inline-flex', alignItems: 'center', whiteSpace: 'nowrap' }}>
                        <LegendItem type="line" color="#fff" label="Ratio" {...legend.getItemProps('Ratio')} />
                        {hasRatio && <select aria-label="Ratio window" value={ratioYears} onChange={e => setRatioYears(parseInt(e.target.value))} style={selectStyle}>
                            {RATIO_WINDOWS.map(n => <option key={n} value={n}>{n}y</option>)}
                        </select>}
                    </span>}
                </>}
            />
            <AnnotationBody annotations={plotAnnotations} state={annOpen} />
            {avgRatio != null && (
                <p className={css.plotStats}>
                    Over the last{' '}
                    <select
                        value={avgYears}
                        onChange={e => setAvgYears(parseInt(e.target.value))}
                        style={{ background: 'transparent', color: 'inherit', border: 'none', borderBottom: '1px dotted currentColor', fontSize: '1.1em', fontWeight: 'bold', fontFamily: 'inherit', cursor: 'pointer', padding: 0, width: `${String(avgYears).length + 0.5}ch`, appearance: 'none', WebkitAppearance: 'none', textAlign: 'center' }}
                    >
                        {[3, 5, 10, 15].filter(n => n <= rows.length).map(n => (
                            <option key={n} value={n}>{n}</option>
                        ))}
                    </select>
                    {' '}years
                    {(() => {
                        // With a type filter active most ratios fall below 1
                        // (e.g. pedestrian deaths vs. all homicides), so we
                        // switch the sub-1x phrasing from "N% fewer" to
                        // "N% as many" — the latter reads more naturally
                        // when the filtered noun differs from the compare
                        // set. Bold segment / trailing segment.
                        const fmtRatio = (r: number): [string, string] => {
                            if (r >= 1.8) return [`${r.toFixed(1)}x as many`, `${filteredNoun} as`]
                            if (r >= 1) return [`${round((r - 1) * 100)}% more`, `${filteredNoun} than`]
                            return [`${round(r * 100)}% as many`, `${filteredNoun} as`]
                        }
                        const [avgBold, avgRest] = fmtRatio(avgRatio)
                        // When a type filter is active we compare filtered
                        // crash deaths against ALL homicides — say so
                        // explicitly, else the phrasing implies pedestrians
                        // (etc.) killed by homicides.
                        const homNoun = typesActive ? 'all homicides' : 'homicides'
                        return <>
                            , car crashes killed <b>{avgBold}</b> {avgRest} {homNoun} in {region}.
                            {highlightRow && <><br />In {highlightRow.year}, crashes killed <b>{fmtRatio(highlightRow.ratio)[0]}</b> {fmtRatio(highlightRow.ratio)[1]} {homNoun}.</>}
                        </>
                    })()}
                </p>
            )}
            {table && <PlotData table={table} name={`${titleText} ${region}`} />}
        </div>
    )
}
