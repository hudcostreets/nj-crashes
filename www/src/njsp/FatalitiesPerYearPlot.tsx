import React, { useEffect, useMemo, useState } from "react"
import { deadliestYears, type YearCount } from './deadliestYears'
import { useResetSolo } from "@/src/lib/ResetSoloContext"
import type { AnnotationLayout, Layout, StackTotalsLayout, Trace } from "pltly/svg"
import { useDb, useQuery, useQueryState } from "@/src/lib/DuckDbContext"
import { useRegisteredDb, useRegisteredParquetDb } from "@/src/tableData"
import { MonthlyParquet, ProjectedCsv, YtcParquet } from "@/src/paths"
import { fadeColor, lightenColor } from "pltly/plotly"
import { contrastText } from "@/src/lib/contrast"
import { LegendRow, LegendItem, useLegendPin } from "pltly/react/svg"
import PlotWrapper from "@/src/lib/plot-wrapper"
import { PlotDataTable } from "pltly/react/svg"
import A from "@/src/lib/a"
import { loadRundate } from "@/src/lib/data"
import { PlotInfo, Cyclist, Driver, Pedestrian, Passenger } from "@/src/icons"
import { normalize } from "@/src/county"
import { usePlotColors } from "@/src/hooks/usePlotColors"
import { useElementWidth } from "@/src/hooks/useElementWidth"
import { useSessionStorage } from "@/src/lib/useSessionStorage"
import { useUrlState, boolParam } from "use-prms"
import { getPopulation, usePopulation } from "@/src/census/usePopulation"
import { usePageFilters } from "@/src/PageFiltersContext"
import { VICTIM_TYPES } from "./victim-types"
import { pickYearlyRows } from "./yearlyRows"
import { EmptyRegion } from "./EmptyRegion"
import css from "./plot.module.scss"
import { SectionLink } from "use-prms/sections"

// Latest ACS5 vintage. Years past this reuse 2023's population as the
// denominator (annual pop changes slowly).
const POP_LAST_YEAR = 2023


/** "2021 (697), 2022 (689) and 2024 (684)" */
const listYears = (ys: YearCount[]) => {
    const parts = ys.map(({ year, n }) => `${year} (${n.toLocaleString()})`)
    return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]
}

export type Type = "Cyclists" | "Drivers" | "Pedestrians" | "Passengers"
const Types: Type[] = ["Cyclists", "Drivers", "Pedestrians", "Passengers"]

// Singular adjective form for subtitle ("Pedestrian Fatalities").
const TYPE_SINGULAR: Record<Type, string> = {
    Cyclists: "Cyclist",
    Drivers: "Driver",
    Pedestrians: "Pedestrian",
    Passengers: "Passenger",
}

// Trace colors - lightened for dark mode visibility
const COLORS: Record<Type, string> = {
    Cyclists: "#7c5295",  // Lightened from #320c56
    Drivers: "#a94c9a",   // Lightened from #781c6d
    Pedestrians: "#d85a6a",
    Passengers: "#f08030",
}

// Icon components for each type (used in custom legend)
const TYPE_ICONS: Record<Type, React.FC<{ style?: React.CSSProperties }>> = {
    Cyclists: Cyclist,
    Drivers: Driver,
    Pedestrians: Pedestrian,
    Passengers: Passenger,
}

// Lighter variants for projected data
const PROJECTED_COLORS: Record<Type, string> = {
    Cyclists: "#a888c8",
    Drivers: "#c890b8",
    Pedestrians: "#e8a0a8",
    Passengers: "#f5c080",
}

export type YtRow = {
    year: number
    driver: number
    pedestrian: number
    cyclist: number
    passenger: number
    total: number
}

type TypeCounts = {
    driver: number
    pedestrian: number
    cyclist: number
    passenger: number
}

// Projection row carries trailing-365d totals split by victim type so the
// header can filter to the active `t=` subset client-side. Separate type
// so `keyof TypeCounts` (used by `typesMap` for per-victim-type indexing)
// doesn't pick up the `trailing_365_*` extras.
type ProjectionRow = TypeCounts & {
    /** 80% range of the year-end deaths, all types. */
    deaths_lo: number
    deaths_hi: number
    trailing_365_driver: number
    trailing_365_pedestrian: number
    trailing_365_cyclist: number
    trailing_365_passenger: number
    /** The 365 days before those, as reported a year ago (equally incomplete). */
    prior_365_driver: number
    prior_365_pedestrian: number
    prior_365_cyclist: number
    prior_365_passenger: number
}

const curYear = new Date().getFullYear()

/** A month's date (DuckDB's DATE, as ms since the epoch, UTC) as "2024-05", for the data table */
const yearMonth = (x: string | number | null) => typeof x === 'number' ? new Date(x).toISOString().slice(0, 7) : x
const prvYear = curYear - 1

// Projected current-year totals. `projected.csv` has a statewide row (`county`
// and `mc` NULL), county rows (`mc` NULL, keyed by `county` name) and
// municipality rows (keyed by NJGIN `(cc, mc)`).
// Also returns trailing-365d totals (Phase 2A — `Ytd.trailing_365_crashes`
// in the backend), so the plot header can display "Last 365 days: N".
const typeCountsQuery = (county: string | null, cc: number | null, mc: number | null) => {
    const where =
        cc !== null && mc !== null ? `WHERE cc = ${cc} AND mc = ${mc}`
        : county ? `WHERE county = '${county}' AND mc IS NULL`
        : `WHERE county IS NULL AND mc IS NULL`
    return `
    SELECT
        CAST(sum(driver) as INT) as driver,
        CAST(sum(pedestrian) as INT) as pedestrian,
        CAST(sum(cyclist) as INT) as cyclist,
        CAST(sum(passenger) as INT) as passenger,
        CAST(sum(deaths_lo) as INT) as deaths_lo,
        CAST(sum(deaths_hi) as INT) as deaths_hi,
        CAST(sum(trailing_365_driver) as INT) as trailing_365_driver,
        CAST(sum(trailing_365_pedestrian) as INT) as trailing_365_pedestrian,
        CAST(sum(trailing_365_cyclist) as INT) as trailing_365_cyclist,
        CAST(sum(trailing_365_passenger) as INT) as trailing_365_passenger,
        CAST(sum(prior_365_driver) as INT) as prior_365_driver,
        CAST(sum(prior_365_pedestrian) as INT) as prior_365_pedestrian,
        CAST(sum(prior_365_cyclist) as INT) as prior_365_cyclist,
        CAST(sum(prior_365_passenger) as INT) as prior_365_passenger
    FROM read_csv_auto('projected')
    ${where}
`
}

// Query for ytc data
const ytcQueryFn = (county: string | null) => `
    SELECT
        year,
        CAST(sum(driver) as INT) as driver,
        CAST(sum(pedestrian) as INT) as pedestrian,
        CAST(sum(cyclist) as INT) as cyclist,
        CAST(sum(passenger) as INT) as passenger,
        CAST(sum(driver + pedestrian + cyclist + passenger) as INT) as total
    FROM read_parquet('ytc')
    ${county ? `WHERE county = '${county}'` : ``}
    GROUP BY year
    ORDER BY year
`

const typesMap: Record<Type, keyof TypeCounts> = {
    Cyclists: "cyclist",
    Drivers: "driver",
    Pedestrians: "pedestrian",
    Passengers: "passenger",
}

type MonthlyRow = {
    date: string
    year: number
    month: number
    fatalities: number
    driver: number
    passenger: number
    pedestrian: number
    cyclist: number
    avg_12mo: number
}

const monthlyQueryFn = (county: string | null, cc: number | null, mc: number | null) => {
    let where: string
    if (cc !== null && mc !== null) {
        where = `WHERE cc = ${cc} AND mc = ${mc}`
    } else if (county) {
        where = `WHERE county = '${county}' AND mc IS NULL`
    } else {
        where = `WHERE county IS NULL AND cc IS NULL`
    }
    return `
    SELECT date, year, month, fatalities, driver, passenger, pedestrian, cyclist, avg_12mo
    FROM read_parquet('monthly')
    ${where}
    ORDER BY date
`
}

// Query yearly data from monthly CSV (works for statewide, county, and muni)
const yearlyFromMonthlyQueryForGeo = (county: string | null, cc: number | null, mc: number | null) => {
    let where: string
    if (cc !== null && mc !== null) {
        where = `WHERE cc = ${cc} AND mc = ${mc}`
    } else if (county) {
        where = `WHERE county = '${county}' AND mc IS NULL`
    } else {
        where = `WHERE county IS NULL AND cc IS NULL`
    }
    return `
    SELECT
        year,
        CAST(SUM(driver) as INT) as driver,
        CAST(SUM(pedestrian) as INT) as pedestrian,
        CAST(SUM(cyclist) as INT) as cyclist,
        CAST(SUM(passenger) as INT) as passenger,
        CAST(SUM(fatalities) as INT) as total
    FROM read_parquet('monthly')
    ${where}
    GROUP BY year
    ORDER BY year
`
}

type TimeGranularity = 'year' | 'month'

export type Props = {
    id?: string
    initialCounty?: string | null
    cc?: number | null
    mc?: number | null
    regionLabel?: string | null
    height?: number
}

/** With the population line on: the bars' share of the plot's height, and the population band above them. The gap
 *  leaves room for the totals over the tallest bars. */
const BARS_BAND: [number, number] = [0, 0.74]
const POP_BAND: [number, number] = [0.84, 1]

export function FatalitiesPerYearPlot({ id = "per-year", initialCounty = null, cc: propCc = null, mc: propMc = null, regionLabel, height = 500 }: Props) {
    const db = useDb()
    const plotColors = usePlotColors()
    const county = initialCounty
    // hoverTrace from pltly (unused — no native Plotly legend on this plot)
    const [showProjected, setShowProjected] = useState(true)
    const [projSolidity, setProjSolidity] = useSessionStorage<number>('njsp-deaths-projSolidity', 0.75)
    const [projFgOpacity, setProjFgOpacity] = useSessionStorage<number>('njsp-deaths-projFgOpacity', 1.0)
    const [timeGranularity, setTimeGranularity] = useSessionStorage<TimeGranularity>('njsp-deaths-timeGranularity', 'year')
    const [perCapita, setPerCapita] = useUrlState<boolean>('pc', boolParam)
    const [showPop, setShowPop] = useUrlState<boolean>('pop', boolParam)
    const isMonthly = timeGranularity === 'month'
    const effectivePerCapita = perCapita
    // In state (not a ref), so the effects below run once the container mounts, after the loading state.
    const [container, setContainer] = useState<HTMLDivElement | null>(null)
    const containerWidth = useElementWidth(container, 800)  // Default to reasonable width before ResizeObserver fires
    const [rundate, setRundate] = useState<string | null>(null)

    useEffect(() => {
        loadRundate().then(d => setRundate(d.rundate)).catch(() => {})
    }, [])

    const asOfShort = rundate
        ? new Date(rundate).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: 'UTC' })
        : null

    // Load data sources
    const ytcDb = useRegisteredParquetDb({ db, table: "ytc", url: YtcParquet })
    const monthlyDb = useRegisteredParquetDb({ db, table: "monthly", url: MonthlyParquet })
    const projectionsDb = useRegisteredDb({ db, table: "projected", url: ProjectedCsv })

    // Yearly data: always aggregate from monthly CSV (always up to date)
    // ytc is only used for the county list in the dropdown
    const ytcQueryStr = useMemo(() => ytcQueryFn(county), [county])
    const ytc = useQueryState<YtRow>({ db: ytcDb, query: ytcQueryStr, init: [] })
    const ytcRows = ytc.data
    const yearlyQueryStr = useMemo(
        () => yearlyFromMonthlyQueryForGeo(county, propCc ?? null, propMc ?? null),
        [county, propCc, propMc],
    )
    const yearly = useQueryState<YtRow>({ db: monthlyDb, query: yearlyQueryStr, init: [] })
    const ytRowsAll = pickYearlyRows(yearly.data, ytcRows, propMc ?? null)

    // Projected current-year totals (statewide / county / municipality).
    const projectionsQueryStr = useMemo(() => typeCountsQuery(county, propCc ?? null, propMc ?? null), [county, propCc, propMc])
    const [projections] = useQuery<ProjectionRow>({ db: projectionsDb, query: projectionsQueryStr, init: [{ driver: 0, pedestrian: 0, cyclist: 0, passenger: 0, deaths_lo: 0, deaths_hi: 0, trailing_365_driver: 0, trailing_365_pedestrian: 0, trailing_365_cyclist: 0, trailing_365_passenger: 0, prior_365_driver: 0, prior_365_pedestrian: 0, prior_365_cyclist: 0, prior_365_passenger: 0 }] })
    const monthlyQueryStr = useMemo(() => monthlyQueryFn(county, propCc ?? null, propMc ?? null), [county, propCc, propMc])
    const monthlyRowsAll = useQuery<MonthlyRow>({ db: monthlyDb, query: monthlyQueryStr, init: [] })

    // Section-scoped filters (NjspSection): year-range narrowing (`yearRange`
    // is null when default/wide) + victim-type subset (`visibleTypes` is the
    // subset of `Types` the user has selected — defaults to all 4).
    const filters = usePageFilters()
    const yearRange = filters?.yearRangeActive ? filters.yearRange : null
    const selectedTypeKeys = filters?.selectedTypes ?? VICTIM_TYPES
    const enabledTypes = useMemo<Type[]>(
        () => Types.filter(t => selectedTypeKeys.includes(typesMap[t])),
        [selectedTypeKeys],
    )
    const ytRows = useMemo(
        () => yearRange ? ytRowsAll.filter(r => r.year >= yearRange[0] && r.year <= yearRange[1]) : ytRowsAll,
        [ytRowsAll, yearRange],
    )
    const monthlyRows = useMemo(
        () => yearRange ? monthlyRowsAll.filter(r => r.year >= yearRange[0] && r.year <= yearRange[1]) : monthlyRowsAll,
        [monthlyRowsAll, yearRange],
    )

    // Population data for per-capita scaling. Loaded unconditionally so the user
    // can toggle without a fresh fetch.
    const { lookup: popLookup } = usePopulation()

    // Pinnable legend items: Types + (monthly-only) '12-mo avg'. '* Projected'
    // is a popover trigger (`<details>`), tracked with a simple hover state below.
    type PinItem = Type | '12-mo avg'
    const pinItems = useMemo<readonly PinItem[]>(
        () => isMonthly ? [...enabledTypes, '12-mo avg'] : enabledTypes,
        [isMonthly, enabledTypes],
    )
    const legend = useLegendPin<PinItem>(pinItems)
    const rawActive = legend.activeItem
    const activeType = (rawActive && enabledTypes.includes(rawActive as Type) ? rawActive : null) as Type | null

    // '* Projected' hover-only (no pin): fades non-current-year bars when hovered
    const [projHovered, setProjHovered] = useState(false)
    const highlightProjected = projHovered && !legend.pinnedItem

    useResetSolo(legend.clear)

    // Build plot data
    const { data, annotations, layout } = useMemo(() => {
        // Per-capita scaling. Years past the latest ACS5 vintage reuse the 2023
        // population. For monthly granularity, linterp between Pop[Y] (treated as
        // Jan 1 of Y) and Pop[Y+1]. If pop is missing, fall back to absolute.
        const geo = { cc: propCc ?? null, mc: propMc ?? null }
        const popFor = (year: number, month?: number): number | null => {
            if (!popLookup) return null
            const popA = getPopulation(popLookup, geo, Math.min(year, POP_LAST_YEAR))
            if (popA === null) return null
            if (month === undefined) return popA
            const popB = getPopulation(popLookup, geo, Math.min(year + 1, POP_LAST_YEAR)) ?? popA
            const frac = (month - 1) / 12
            return popA + (popB - popA) * frac
        }
        const scale = (value: number, year: number, month?: number): number => {
            if (!effectivePerCapita) return value
            const pop = popFor(year, month)
            if (!pop) return value
            return (value * 1e5) / pop
        }
        // 2 sig figs for per-capita (annotations get crowded otherwise);
        // integer for absolute counts.
        const yFmt = effectivePerCapita ? '.2g' : 'd'
        const yLabel = effectivePerCapita ? 'fatalities per 100k' : ''

        // Population (y2): a dotted line in a muted hue (`POP_COLOR`), in its own band above the bars and on its own
        // scale (not from 0), so it neither runs through the bars and their totals nor flattens into a line.
        const POP_COLOR = '#7aa6d8'
        const popAxis = {
            domain: POP_BAND,
            anchor: 'x' as const,
            side: 'right' as const,
            gridcolor: plotColors.gridColor,
            nticks: 3,
            tickfont: { color: POP_COLOR },
            tickformat: '.3~s',
            fixedrange: true,
            automargin: true,
        }
        const barsDomain = showPop ? { domain: BARS_BAND } : {}
        const popLabel: Partial<AnnotationLayout>[] = showPop ? [{
            text: 'Population', xref: 'paper', yref: 'paper', x: 0, y: POP_BAND[1],
            xanchor: 'left', yanchor: 'top', showarrow: false, font: { color: POP_COLOR, size: 11 },
        }] : []

        // Monthly mode — stacked bars by victim type + 12-mo avg line
        if (isMonthly) {
            if (!monthlyRows.length) {
                return { data: [], annotations: [], layout: {} as Partial<Layout> }
            }

            const now = new Date()
            const currentYear = now.getFullYear()
            const currentMonth = now.getMonth() + 1
            const filteredRows = monthlyRows.filter(r =>
                r.year < currentYear || (r.year === currentYear && r.month < currentMonth)
            )

            const dates = filteredRows.map(r => r.date)

            // Determine which types are visible (solo trace support)
            const visibleTypes = activeType && enabledTypes.includes(activeType)
                ? new Set([activeType])
                : new Set(enabledTypes)
            const avgActive = activeType === '12-mo avg' as any
            const avgGreyed = activeType !== null && !avgActive

            // Compute 12-mo avg over the currently-active type subset:
            //   - solo'd type (legend hover/pin) → just that one type
            //   - all 4 types enabled + no per-capita → use precomputed
            //     `r.avg_12mo` (fast path, matches statewide DB value)
            //   - otherwise → sum the enabled-type columns each month
            // For per-capita, values are scaled per-month before averaging
            // so each month uses its own linterp'd population.
            const soloType = activeType && enabledTypes.includes(activeType) ? activeType : null
            const targetTypes: Type[] = soloType ? [soloType] : enabledTypes
            const targetCols = targetTypes.map(t => typesMap[t])
            const canUsePrecomputed = !soloType && enabledTypes.length === Types.length && !effectivePerCapita
            const avgValues: (number | null)[] = filteredRows.map((r, i) => {
                if (i < 11) return null
                if (canUsePrecomputed) return r.avg_12mo
                let sum = 0
                for (let j = i - 11; j <= i; j++) {
                    const rj = filteredRows[j]
                    let monthTotal = 0
                    for (const col of targetCols) monthTotal += rj[col] as number
                    sum += effectivePerCapita ? scale(monthTotal, rj.year, rj.month) : monthTotal
                }
                return sum / 12
            })

            // Stacked bars by victim type
            // Fade bars when 12-mo avg is highlighted
            const barsGreyed = avgActive
            const traces: Trace[] = enabledTypes.map(type => {
                const col = typesMap[type]
                const isVisible = visibleTypes.has(type)
                const isGreyed = barsGreyed || (activeType !== null && !isVisible)
                return {
                    type: "bar",
                    name: type,
                    legendgroup: type,
                    x: dates,
                    y: filteredRows.map(r => {
                        const typed = r[col] as number
                        // Pre-2020 data has no type breakdown; show full total on Drivers bar
                        let raw: number
                        if (typed === 0 && r.driver === 0 && r.passenger === 0 && r.pedestrian === 0 && r.cyclist === 0) {
                            raw = type === 'Drivers' ? r.fatalities : 0
                        } else {
                            raw = typed
                        }
                        return scale(raw, r.year, r.month)
                    }),
                    marker: {
                        color: isGreyed ? fadeColor(COLORS[type], { opacity: 0.3 }) : COLORS[type],
                        line: { color: 'transparent', width: 0 },
                    },
                    visible: isVisible || activeType === null || avgActive ? true : 'legendonly',
                    hovertemplate: `%{y:${yFmt}}<extra>${type}</extra>`,
                } as Trace
            })

            // 12-mo avg line — tinted toward solo'd type color, or emphasized when hovered
            const avgColor = soloType
                ? lightenColor(COLORS[soloType], 0.5)
                : plotColors.textColor
            traces.push({
                type: "scatter",
                mode: "lines",
                name: "12-mo avg",
                x: dates,
                y: avgValues,
                line: {
                    color: avgColor,
                    width: avgActive ? 6 : 4,
                },
                hovertemplate: `%{y:.2f}<extra>12-mo avg</extra>`,
            } as Trace)


            // Optional population overlay on y2.
            if (showPop) {
                const popX: string[] = []
                const popY: number[] = []
                for (const r of filteredRows) {
                    const p = popFor(r.year, r.month)
                    if (p !== null) { popX.push(r.date); popY.push(p) }
                }
                if (popY.length > 0) {
                    traces.push({
                        type: "scatter",
                        mode: "lines",
                        name: "Population",
                        x: popX,
                        y: popY,
                        yaxis: "y2",
                        line: { color: POP_COLOR, width: 2, dash: "dot" },
                        hovertemplate: `%{y:,.0f}<extra>Population</extra>`,
                    } as Trace)
                }
            }

            const layout: Partial<Layout> = {
                barmode: "stack",
                showlegend: false,
                // The unified hover lists the stack top first. Stated, because with the bars' legendgroups the default is
                // `grouped+reversed`, which reverses within each (one-trace) group: bottom first
                legend: { traceorder: 'reversed' },
                height,
                margin: { t: 10, b: 30, l: 0, r: showPop ? 60 : 0 },
                paper_bgcolor: plotColors.paperBg,
                plot_bgcolor: plotColors.plotBg,
                hovermode: "x unified",
                hoverlabel: {
                    bgcolor: '#1a1a2e',
                    bordercolor: plotColors.gridColor,
                    font: { color: '#ffffff' },
                },
                // Trace `x` is numeric ms-since-epoch (see `dates` map above),
                // so the axis needs an explicit date type (Plotly would infer
                // `linear`). pltly fits the ticks to the plot's width: months
                // ("Jan '24 Apr Jul …") on shorter ranges, years ('yy) on
                // longer ones.
                xaxis: {
                    type: "date",
                    tickfont: { color: plotColors.textColor },
                    gridcolor: plotColors.gridColor,
                    automargin: true,
                    hoverformat: "%b '%y",
                    fixedrange: true,
                },
                yaxis: {
                    ...barsDomain,
                    automargin: true,
                    tickfont: { color: plotColors.textColor },
                    gridcolor: plotColors.gridColor,
                    fixedrange: true,
                    rangemode: "tozero",
                    title: yLabel ? { text: yLabel, font: { color: plotColors.textColor } } : undefined,
                },
                ...(showPop ? { yaxis2: popAxis } : {}),
                annotations: popLabel,
                dragmode: false,
            }

            return { data: traces, annotations: popLabel, layout }
        }

        // Yearly mode
        if (!ytRows.length) {
            return { data: [], annotations: [], layout: {} as Partial<Layout> }
        }

        const rows = ytRows.map(row => ({ ...row }))

        // Calculate adaptive annotation font size based on available width per bar
        const numBars = ytRows.length + (ytRows.some(r => r.year === curYear) ? 0 : 1)
        const widthPerBar = containerWidth / numBars
        // Scale font from 10px (cramped) to 15px (spacious)
        const annotationFontSize = Math.max(10, Math.min(15, Math.floor(widthPerBar / 2.5)))

        // Add current year row if it doesn't exist (for projections)
        const hasCurrentYear = rows.some(r => r.year === curYear)
        if (!hasCurrentYear && projections) {
            const projTotal = projections.driver + projections.pedestrian + projections.cyclist + projections.passenger
            if (projTotal > 0) {
                rows.push({
                    year: curYear,
                    driver: 0,
                    pedestrian: 0,
                    cyclist: 0,
                    passenger: 0,
                    total: 0,
                })
            }
        }

        const lastRow = rows[rows.length - 1]
        const lastYear = lastRow?.year

        // Calculate projected remainders for current year (per type)
        const projectedRemainder: Record<string, number> = {}
        if (lastYear === curYear && projections) {
            for (const type of enabledTypes) {
                const col = typesMap[type]
                const actual = lastRow[col] || 0
                const projected = projections[col] || 0
                projectedRemainder[col] = Math.max(0, projected - actual)
            }
        }

        // Build traces: actual data for each type
        // Use visible:'legendonly' for solo (removes from stack) — key={activeType} on
        // PlotWrapper forces remount to work around d3 v7 data join bug
        const traces: Trace[] = enabledTypes.map(type => {
            const col = typesMap[type]
            const isActive = !activeType || activeType === type
            const isSolo = activeType === type
            // When hovering "Projected", fade all non-current-year bars via per-bar colors
            const colors = highlightProjected
                ? rows.map(r => r.year === curYear ? COLORS[type] : fadeColor(COLORS[type], { opacity: 0.3 }))
                : COLORS[type]
            // Black or white, whichever reads better on the type's color (black on Passengers' orange)
            const textColor = contrastText(COLORS[type], '#ffffff')
            const textColors = highlightProjected
                ? rows.map(r => r.year === curYear ? textColor : fadeColor(textColor, { opacity: 0.15 }))
                : textColor
            return {
                type: "bar",
                name: type,
                legendgroup: type,
                x: rows.map(r => r.year),
                y: rows.map(r => scale(r[col] as number, r.year)),
                marker: { color: colors },
                texttemplate: `%{y:${yFmt}}`,
                // An upper bound: pltly shrinks each label to fit its bar
                textfont: { color: textColors, size: 14 },
                textposition: isSolo ? "auto" : "inside",
                // Read bottom to top, like the y-axis title, when turned to fit a thin bar
                ...(isSolo ? {} : { textangle: -90 }),
                visible: isActive ? true : 'legendonly',
                hovertemplate: `%{y:${yFmt}}<extra>${type}</extra>`,
            } as Trace
        })

        // Invisible trace for the total: in unified hover its text goes in the box's title (SVG backend; Plotly
        // ignores `hoverplacement` and shows it as a row).
        if (!activeType) {
            traces.push({
                type: "scatter",
                mode: "markers",
                name: "Total",
                showlegend: false,
                x: rows.map(r => r.year),
                y: rows.map(r => {
                    let total = 0
                    for (const type of enabledTypes) total += r[typesMap[type]] as number
                    return scale(total, r.year)
                }),
                marker: { size: 0 },
                hoverplacement: 'title',
                hovertemplate: `%{y:${yFmt}} total<extra></extra>`,
            } as Trace)
        }

        // Add projected remainder traces (only for current year, stacked by type)
        let hasProjected = false
        if (showProjected && lastYear === curYear) {
            for (const type of enabledTypes) {
                const col = typesMap[type]
                const remainder = projectedRemainder[col] || 0
                if (remainder > 0) {
                    hasProjected = true
                    const actual = lastRow[col] || 0
                    const projTotalRaw = actual + remainder
                    const projTotalDisp = effectivePerCapita
                        ? scale(projTotalRaw, curYear).toPrecision(2)
                        : String(projTotalRaw)
                    traces.push({
                        type: "bar",
                        name: `${type} (projected)`,
                        legendgroup: type,  // Same group as actual
                        showlegend: false,  // Don't show separate legend entry
                        x: [curYear],  // Only current year
                        y: [scale(remainder, curYear)],
                        marker: {
                            color: 'transparent',
                            pattern: {
                                shape: '/',
                                size: 6,
                                solidity: projSolidity,
                                fgcolor: fadeColor(COLORS[type], { opacity: projFgOpacity }),
                                fgopacity: 1,
                            },
                        } as any,
                        texttemplate: `%{y:${yFmt}}*`,
                        textposition: "inside",
                        textfont: { color: '#ffffff' },
                        textangle: 0,  // Force upright text
                        hovertemplate: `${curYear} est: ${projTotalDisp} (+%{y:${yFmt}})<extra>${type}*</extra>`,
                        visible: (!activeType || activeType === type) ? true : 'legendonly',
                    } as Trace)
                }
            }
        }

        // Add legend entry for projected
        if (hasProjected) {
            traces.push({
                type: "bar",
                name: "* projected",
                x: [null],
                y: [null],
                marker: { color: "#ccc" },
                showlegend: false,
            } as Trace)
        }

        // Optional population overlay on y2.
        if (showPop) {
            const popX: number[] = []
            const popY: number[] = []
            for (const r of rows) {
                const p = popFor(r.year)
                if (p !== null) { popX.push(r.year); popY.push(p) }
            }
            if (popY.length > 0) {
                traces.push({
                    type: "scatter",
                    mode: "lines+markers",
                    name: "Population",
                    x: popX,
                    y: popY,
                    yaxis: "y2",
                    line: { color: POP_COLOR, width: 2, dash: "dot" },
                    marker: { color: POP_COLOR, size: 5 },
                    hovertemplate: `%{y:,.0f}<extra>Population</extra>`,
                } as Trace)
            }
        }

        // Build annotations (totals above bars)
        const annotations: Partial<AnnotationLayout>[] = []
        const fmtTotal = (year: number, total: number): string => {
            const v = scale(total, year)
            return effectivePerCapita ? v.toPrecision(2) : String(Math.round(v))
        }
        // Each year's total over its bar (pltly's `stacktotals`: the sum of its drawn segments, the projected remainder's
        // included), while no type is solo'd. A bar of one type drops its own label, which would read the same. Where
        // totals would overlap, the interesting ones stay (`annotationoverlap: 'hide'`): the current year, the max and
        // min, the first, then peaks and troughs. Per-year arrays follow `rows`, the order the bars' years appear in.
        let stacktotals: StackTotalsLayout = { visible: false }
        if (!activeType) {
            let projected = 0
            if (showProjected) for (const type of enabledTypes) projected += projectedRemainder[typesMap[type]] || 0
            const curTotal = (row: typeof rows[number]) => {
                let actual = 0
                for (const type of enabledTypes) actual += row[typesMap[type]] as number
                return actual + projected
            }
            stacktotals = {
                texttemplate: effectivePerCapita ? '%{total:.2r}' : '%{total:,.0f}',
                // The current year's, with its projected remainder, is starred
                text: rows.map(r => r.year === curYear && projected > 0 ? `${fmtTotal(r.year, curTotal(r))}*` : null),
                font: {
                    size: annotationFontSize,
                    color: highlightProjected
                        ? rows.map(r => r.year === curYear ? plotColors.textColor : 'rgba(255,255,255,0.15)')
                        : plotColors.textColor,
                },
                pad: 4,
            }
        } else if (activeType && showProjected && lastYear === curYear) {
            // In solo mode, show current year projected total for the active type only
            const col = typesMap[activeType]
            const curYearRow = rows.find(r => r.year === curYear)
            if (curYearRow) {
                const actual = curYearRow[col] || 0
                const projected = projectedRemainder[col] || 0
                const total = actual + projected
                // Skip annotation if actual is 0 (projected bar text already shows total)
                if (projected > 0 && actual > 0) {
                    annotations.push({
                        x: curYear,
                        y: scale(total, curYear),
                        text: `${fmtTotal(curYear, total)}*`,
                        showarrow: false,
                        yshift: 14,
                        font: { color: plotColors.textColor, size: annotationFontSize },
                    })
                }
            }
        }


        const layout: Partial<Layout> = {
            barmode: "stack",
            showlegend: false,
            // The unified hover lists the stack top first. Stated, because with the bars' legendgroups the default is
            // `grouped+reversed`, which reverses within each (one-trace) group: bottom first
            legend: { traceorder: 'reversed' },
            xaxis: {
                fixedrange: true,
                tickfont: { color: plotColors.textColor },
                gridcolor: plotColors.gridColor,
                automargin: true,
                // Every year in the active window gets a bar (tight range).
                range: [(yearRange?.[0] ?? 2001) - 0.5, (yearRange?.[1] ?? curYear) + 0.5],
            },
            yaxis: {
                ...barsDomain,
                fixedrange: true,
                gridcolor: plotColors.gridColor,
                rangemode: "tozero",
                tickfont: { color: plotColors.textColor },
                title: yLabel ? { text: yLabel, font: { color: plotColors.textColor } } : undefined,
                automargin: true,
            },
            ...(showPop ? { yaxis2: popAxis } : {}),
            margin: { t: 10, r: showPop ? 60 : 0, b: 30, l: 0 },
            annotations: [...annotations, ...popLabel],
            stacktotals,
            annotationoverlap: 'hide',
            // Bar labels take part below the totals: a total keeps its place, and a neighbor's label it covers goes
            bartextpriority: -1,
            // Thin bars' labels fill most of their width; ones too small to read (or fit) drop out. Labels share one
            // size, set by the tightest one shown, so a higher floor hides slivers' labels and lets the rest grow.
            bartextpad: 'scaled',
            uniformtext: { mode: 'hide', minsize: widthPerBar >= 20 ? 9 : 7 },
            dragmode: false,
            paper_bgcolor: plotColors.paperBg,
            plot_bgcolor: plotColors.plotBg,
            height,
            hovermode: "x unified",
            hoverlabel: {
                bgcolor: '#1a1a2e',  // Dark background for hover tooltip
                bordercolor: plotColors.gridColor,
                font: { color: '#ffffff' },  // White text
            },
        }

        return { data: traces, annotations, layout, projectedRemainder }
    }, [ytRows, projections, activeType, highlightProjected, showProjected, projSolidity, projFgOpacity, height, plotColors, containerWidth, isMonthly, monthlyRows, effectivePerCapita, popLookup, propCc, propMc, showPop, enabledTypes])

    // Compute year totals for summary text
    const yearTotals = useMemo(() => {
        const totals: Record<number, { actual: number; projected: number }> = {}
        for (const row of ytRows) {
            totals[row.year] = { actual: row.total, projected: 0 }
        }
        // Calculate projected total from projections data
        const projectedTotal = projections
            ? projections.driver + projections.pedestrian + projections.cyclist + projections.passenger
            : 0
        // Add projected remainder to current year (or create entry if no actual data yet)
        if (projectedTotal > 0) {
            const curYearActual = totals[curYear]?.actual ?? 0
            totals[curYear] = {
                actual: curYearActual,
                projected: Math.max(0, projectedTotal - curYearActual),
            }
        }
        return totals
    }, [ytRows, projections])
    const deadliest = useMemo(
        () => deadliestYears(Object.fromEntries(Object.entries(yearTotals).map(([y, t]) => [y, t.actual])), curYear),
        [yearTotals],
    )


    // No traces. Either the queries haven't settled, or this region really
    // has no fatalities — Delanco had none until 2026-08-12, and 42 NJ munis
    // still have none. Conflating the two showed a permanent "Loading...".
    if (!data.length) {
        if (ytc.loading || yearly.loading) {
            return <div style={{ height: `${height}px` }}>Loading...</div>
        }
        return (
            <EmptyRegion
                id={id}
                title="Car Crash Deaths"
                label={regionLabel ?? (county ? `${county} County` : "NJ")}
                span={yearRange ? `${yearRange[0]}\u2013${yearRange[1]}` : undefined}
            />
        )
    }

    // Summary text data
    const curYearData = yearTotals[curYear]
    const prvYearData = yearTotals[prvYear]
    const curYearActual = curYearData?.actual ?? 0
    const curYearProjectedTotal = curYearActual + (curYearData?.projected ?? 0)
    // 80% range of the year-end total; the point (a sum of per-type roundings) can sit a hair outside it.
    const projLo = Math.min(projections?.deaths_lo ?? 0, curYearProjectedTotal)
    const projHi = Math.max(projections?.deaths_hi ?? 0, curYearProjectedTotal)
    const projRange = projHi > projLo ? ` (80% range ${projLo}\u2013${projHi})` : ''
    // A range wider than the projection itself says little (most towns): show none.
    const showProjection = curYearProjectedTotal > curYearActual && projHi - projLo <= curYearProjectedTotal
    const prvYearTotal = prvYearData?.actual ?? 0
    const countyLabel = regionLabel ?? (county ? `${county} County` : "NJ")
    // `/projections`, at this county's row (a town's projection isn't listed there; its county's is)
    const projectionsHref = county ? `/projections#${normalize(county)}` : "/projections"
    // Sum trailing-365d only over the active `t=` subset so the header
    // headline tracks the same filter the plot bars reflect.
    const windowSum = (w: 'trailing' | 'prior') => selectedTypeKeys.reduce(
        (sum, t) => sum + (projections[`${w}_365_${t}` as keyof ProjectionRow] as number),
        0,
    )
    const trailing365 = windowSum('trailing')
    const prior365 = windowSum('prior')

    return (
        <div ref={setContainer}>
            <h2 id={id}>
                <SectionLink id={id}>Car Crash Deaths</SectionLink>
            </h2>
            <div className={css.subtitle}>{activeType ? `${TYPE_SINGULAR[activeType]} ` : ''}Fatalities{effectivePerCapita ? ' per 100k population' : ''}, {yearRange ? `${yearRange[0]}–${yearRange[1]}` : '2001–present'}{regionLabel ? ` · ${regionLabel}` : initialCounty ? ` · ${initialCounty} County` : ''}{trailing365 > 0 || prior365 > 0 ? ` · Last 12 months: ${trailing365.toLocaleString()} deaths (${prior365.toLocaleString()} in the 12 before)` : ''}{' '}
                <PlotInfo source="njsp">
                    {!isMonthly && deadliest && Math.min(...deadliest.years.map(y => y.n)) >= 10 ? (
                        <p style={{ margin: 0 }}>
                            The deadliest of the last 10 years: {listYears(deadliest.years)}
                            {deadliest.since
                                ? <>, more than any year since {deadliest.since.year} ({deadliest.since.n.toLocaleString()}).</>
                                : <>, the most in the State Police record (since {deadliest.first}).</>}
                        </p>
                    ) : null}
                </PlotInfo>
            </div>
            <PlotWrapper
                key={`${timeGranularity}-${activeType ?? 'all'}-${highlightProjected}-${showPop ? 'pop' : 'nopop'}`}
                id={id}
                data={data}
                layout={layout}
                disableFade
                // The unified hover box's top stays 24px below the figure's top, instead of following the bars.
                unifiedHoverY={24}
                onResetSolo={legend.clear}
            />
            <LegendRow
                className="phone-bleed"
                width={containerWidth}
                // Two groups, each wrapping on its own: the legend under the plot, the controls after it (on the same
                // line where both fit).
                center={(() => { const controls = <span className={css.rowGroup} style={{ gap: '0.5em' }}>
                    <div className={css.buttonBar}>
                        {([['year', 'By Year'], ['month', 'By Month']] as const).map(([mode, label]) => (
                            <button
                                key={mode}
                                className={timeGranularity === mode ? css.active : ''}
                                onClick={() => setTimeGranularity(mode)}
                            >{label}</button>
                        ))}
                    </div>
                    <div className={css.buttonBar}>
                        {([[false, 'Total'], [true, 'Per 100k']] as const).map(([val, label]) => (
                            <button
                                key={String(val)}
                                className={perCapita === val ? css.active : ''}
                                onClick={() => setPerCapita(val)}
                            >{label}</button>
                        ))}
                    </div>
                    <div className={css.buttonBar}>
                        <button
                            className={showPop ? css.active : ''}
                            onClick={() => setShowPop(!showPop)}
                            title="Overlay population (right axis)"
                        >Pop</button>
                    </div>
                </span>
                const items = <span className={css.rowGroup}>
                    {enabledTypes.map(type => {
                        const IconComponent = TYPE_ICONS[type]
                        return (
                            <LegendItem
                                key={type}
                                type="icon"
                                color={COLORS[type]}
                                icon={<IconComponent style={{ fill: COLORS[type] }} />}
                                label={type}
                                {...legend.getItemProps(type)}
                            />
                        )
                    })}
                    {isMonthly && (() => {
                        const avgLiColor = activeType ? lightenColor(COLORS[activeType], 0.5) : '#ffffff'
                        return (
                            <LegendItem
                                type="line"
                                color={avgLiColor}
                                label="12-mo avg"
                                {...legend.getItemProps('12-mo avg')}
                            />
                        )
                    })()}
                    {!isMonthly && showProjected && (
                        <details style={{ display: 'inline', position: 'relative', cursor: 'pointer' }}>
                            <summary
                                style={{ opacity: 0.7, listStyle: 'none', display: 'inline-flex', alignItems: 'center', gap: '0.25em', padding: '0 0.4em' }}
                                onMouseEnter={() => setProjHovered(true)}
                                onMouseLeave={() => setProjHovered(false)}
                            >
                                <span style={{
                                    display: 'inline-block', width: 12, height: 12, borderRadius: 2,
                                    background: `repeating-linear-gradient(
                                        -45deg,
                                        rgba(200,200,200,${projFgOpacity}),
                                        rgba(200,200,200,${projFgOpacity}) ${Math.round(projSolidity * 4)}px,
                                        transparent ${Math.round(projSolidity * 4)}px,
                                        transparent 4px
                                    )`,
                                }} />
                                <span>* Projected</span>
                            </summary>
                            <div style={{ position: 'absolute', bottom: '100%', right: 0, zIndex: 100, background: 'var(--bg-secondary)', border: '1px solid var(--border-primary)', borderRadius: 4, padding: '0.4em 0.6em', fontSize: 11, whiteSpace: 'nowrap' }}>
                                {([
                                    ['Stripe', projSolidity, setProjSolidity, 0.1, 1.0],
                                    ['Alpha', projFgOpacity, setProjFgOpacity, 0.05, 1.0],
                                ] as const).map(([label, value, setter, min, max]) => (
                                    <div key={label} style={{ display: 'flex', alignItems: 'center', gap: '0.4em', marginBottom: '0.2em' }}>
                                        <label style={{ minWidth: '3em' }}>{label}:</label>
                                        <input type="range" min={min} max={max} step={0.05} value={value} onChange={e => setter(parseFloat(e.target.value))} style={{ width: 60 }} />
                                        <span style={{ minWidth: '2.5em' }}>{Math.round(value * 100)}%</span>
                                    </div>
                                ))}
                            </div>
                        </details>
                    )}
                </span>
                return <div className={css.rowGroups}>{items}{controls}</div>
                })()}
            />
            <PlotDataTable data={data} layout={layout} name={`Car crash deaths ${countyLabel} ${isMonthly ? 'by month' : 'by year'}`} xLabel={isMonthly ? 'Month' : 'Year'} formatX={isMonthly ? yearMonth : undefined} />
            {!isMonthly && (curYearActual > 0 || curYearProjectedTotal > 0) && (
                <p className={css.plotStats}>
                    {asOfShort && (
                        <><A href="/status">As of {asOfShort}</A>, </>
                    )}
                    {curYearActual > 0 ? (
                        <>
                            {countyLabel} has {curYearActual} reported deaths in {curYear} so far
                            {showProjection ? (
                                <>, and <A href={projectionsHref}>is on pace</A> for {curYearProjectedTotal}{projRange}{curYearProjectedTotal > prvYearTotal ? `, exceeding ${prvYear}'s ${prvYearTotal}` : ""}</>
                            ) : null}.
                        </>
                    ) : curYearProjectedTotal > 0 && projHi - projLo <= curYearProjectedTotal ? (
                        <>
                            {countyLabel} <A href={projectionsHref}>is on pace</A> for {curYearProjectedTotal} deaths in {curYear}{projRange}
                            {curYearProjectedTotal > prvYearTotal ? `, exceeding ${prvYear}'s ${prvYearTotal}` : ""}.
                        </>
                    ) : null}
                </p>
            )}
        </div>
    )
}
