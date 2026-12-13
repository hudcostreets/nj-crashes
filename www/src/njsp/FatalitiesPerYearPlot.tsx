import React, { useEffect, useMemo, useRef, useState } from "react"
import { useResetSolo } from "@/src/lib/ResetSoloContext"
import type { Layout, PlotData } from "plotly.js"
import { useDb, useQuery, useQueryState } from "@/src/lib/DuckDbContext"
import { useRegisteredDb, useRegisteredParquetDb } from "@/src/tableData"
import { MonthlyParquet, ProjectedCsv, YtcParquet } from "@/src/paths"
import { fadeColor, lightenColor } from "pltly"
import { LegendRow, LegendItem, useLegendPin } from "pltly/react"
import PlotWrapper from "@/src/lib/plot-wrapper"
import { Annotation } from "./plot"
import A from "@/src/lib/a"
import { GitHub } from "@/src/socials"
import { loadRundate } from "@/src/lib/data"
import { PlotInfo, Cyclist, Driver, Pedestrian, Passenger } from "@/src/icons"
import { repoWithOwner } from "@/src/github"
import { usePlotColors } from "@/src/hooks/usePlotColors"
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

const estimationHref = `https://github.com/${repoWithOwner}/blob/main/njsp/cli/update_projections.py`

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
    const containerRef = useRef<HTMLDivElement>(null)
    const [containerWidth, setContainerWidth] = useState(800)  // Default to reasonable width before ResizeObserver fires
    const [rundate, setRundate] = useState<string | null>(null)
    const [refreshSha, setRefreshSha] = useState<string | null>(null)

    useEffect(() => {
        loadRundate().then(d => { setRundate(d.rundate); setRefreshSha(d.refresh_sha ?? null) }).catch(() => {})
    }, [])

    const asOfShort = rundate
        ? new Date(rundate).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: 'UTC' })
        : null

    // Track container width for responsive annotation sizing
    useEffect(() => {
        const container = containerRef.current
        if (!container) return

        const updateWidth = () => setContainerWidth(container.clientWidth)
        updateWidth()

        const observer = new ResizeObserver(updateWidth)
        observer.observe(container)
        return () => observer.disconnect()
    }, [])

    // Pin the unified hover label at a constant y so it doesn't bob up/down
    // with bar heights as the user moves across x. Plotly anchors the label
    // to the topmost trace value at each x; we override its SVG `transform`
    // attribute with a CSS transform (which wins per spec), so Plotly's
    // re-renders don't fight back.
    useEffect(() => {
        const container = containerRef.current
        if (!container) return
        const ANCHOR_Y = 24  // pixels from plot top
        const reposition = (lg: SVGGElement) => {
            const transform = lg.getAttribute('transform') ?? ''
            const match = transform.match(/translate\(([-\d.]+)[ ,]\s*([-\d.]+)\)/)
            if (!match) return
            const x = parseFloat(match[1])
            lg.style.transform = `translate(${x}px, ${ANCHOR_Y}px)`
        }
        const scan = () => {
            const lg = container.querySelector(
                '.js-plotly-plot .hoverlayer g.legend',
            ) as SVGGElement | null
            if (lg) reposition(lg)
        }
        const observer = new MutationObserver(scan)
        observer.observe(container, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['transform'],
        })
        return () => observer.disconnect()
    }, [])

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

        // Population overlay (y2 axis) — subtle dotted line in a muted hue
        // (`POP_COLOR`). Range starts from 0 so the relative size of the
        // population is legible vs. the absolute fatality counts.
        const POP_COLOR = '#7aa6d8'
        const popAxis = {
            overlaying: 'y' as const,
            side: 'right' as const,
            showgrid: false,
            tickfont: { color: POP_COLOR },
            tickformat: '~s',
            rangemode: 'tozero' as const,
            fixedrange: true,
            title: { text: 'population', font: { color: POP_COLOR } },
            automargin: true,
        }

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
            const traces: PlotData[] = enabledTypes.map(type => {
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
                } as PlotData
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
            } as PlotData)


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
                    } as PlotData)
                }
            }

            const layout: Partial<Layout> = {
                barmode: "stack",
                showlegend: false,
                height,
                margin: { t: 10, b: 30, l: yLabel ? 60 : 40, r: showPop ? 60 : 0 },
                paper_bgcolor: plotColors.paperBg,
                plot_bgcolor: plotColors.plotBg,
                hovermode: "x unified",
                hoverlabel: {
                    bgcolor: '#1a1a2e',
                    bordercolor: plotColors.gridColor,
                    font: { color: '#ffffff' },
                },
                xaxis: (() => {
                    // Trace `x` is numeric ms-since-epoch (see `dates` map
                    // above). Without an explicit date type, Plotly infers
                    // `linear` and coerces `dtick: "M12"` → 1, producing a
                    // tick at every millisecond (empty visually).
                    //
                    // Tick density scales to the year-range span so a 3-year
                    // filter gets quarterly ticks (12 labels) instead of just
                    // 3, and a 25-year default view stays at yearly.
                    const yrs = (yearRange?.[1] ?? curYear) - (yearRange?.[0] ?? 2001) + 1
                    const dtick = yrs <= 3 ? "M3" : yrs <= 8 ? "M6" : "M12"
                    const tickformat = yrs <= 8 ? "%b '%y" : "'%y"
                    return {
                        type: "date",
                        tickfont: { color: plotColors.textColor },
                        gridcolor: plotColors.gridColor,
                        automargin: true,
                        tickangle: -45,
                        tick0: "2001-01-01",
                        dtick,
                        tickformat,
                        hoverformat: "%b '%y",
                        fixedrange: true,
                    }
                })(),
                yaxis: {
                    automargin: true,
                    tickfont: { color: plotColors.textColor },
                    gridcolor: plotColors.gridColor,
                    fixedrange: true,
                    rangemode: "tozero",
                    title: yLabel ? { text: yLabel, font: { color: plotColors.textColor } } : undefined,
                },
                ...(showPop ? { yaxis2: popAxis } : {}),
                dragmode: false,
            }

            return { data: traces, annotations: [], layout }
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
        const traces: PlotData[] = enabledTypes.map(type => {
            const col = typesMap[type]
            const isActive = !activeType || activeType === type
            const isSolo = activeType === type
            // When hovering "Projected", fade all non-current-year bars via per-bar colors
            const colors = highlightProjected
                ? rows.map(r => r.year === curYear ? COLORS[type] : fadeColor(COLORS[type], { opacity: 0.3 }))
                : COLORS[type]
            const textColors = highlightProjected
                ? rows.map(r => r.year === curYear ? '#ffffff' : 'rgba(255,255,255,0.15)')
                : '#ffffff'
            return {
                type: "bar",
                name: type,
                legendgroup: type,
                x: rows.map(r => r.year),
                y: rows.map(r => scale(r[col] as number, r.year)),
                marker: { color: colors },
                texttemplate: `%{y:${yFmt}}`,
                textfont: { color: textColors },
                textposition: isSolo ? "auto" : "inside",
                visible: isActive ? true : 'legendonly',
                hovertemplate: `%{y:${yFmt}}<extra>${type}</extra>`,
            } as PlotData
        })

        // Add invisible trace for total (shows once in unified hover)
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
                marker: { size: 0, opacity: 0 },
                hovertemplate: `<b>%{y:${yFmt}}</b><extra>Total</extra>`,
            } as PlotData)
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
                    } as PlotData)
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
            } as PlotData)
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
                } as PlotData)
            }
        }

        // Build annotations (totals above bars)
        const annotations: Annotation[] = []
        const fmtTotal = (year: number, total: number): string => {
            const v = scale(total, year)
            return effectivePerCapita ? v.toPrecision(2) : String(Math.round(v))
        }
        if (!activeType) {
            // Show all year totals when all types visible (sum only enabled types).
            rows.forEach(row => {
                let actual = 0
                for (const type of enabledTypes) actual += row[typesMap[type]] as number
                // Add projected remainder for current year
                let projected = 0
                if (showProjected && row.year === curYear) {
                    for (const type of enabledTypes) {
                        const col = typesMap[type]
                        projected += projectedRemainder[col] || 0
                    }
                }
                const total = actual + projected
                // Skip if nothing to show
                if (total === 0) return
                const isFaded = highlightProjected && row.year !== curYear
                const totalText = fmtTotal(row.year, total)
                annotations.push({
                    x: row.year,
                    y: scale(total, row.year),
                    text: projected > 0 ? `${totalText}*` : totalText,
                    showarrow: false,
                    yshift: 14,
                    font: { color: isFaded ? 'rgba(255,255,255,0.15)' : plotColors.textColor, size: annotationFontSize },
                })
            })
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
            xaxis: {
                fixedrange: true,
                tickfont: { color: plotColors.textColor },
                gridcolor: plotColors.gridColor,
                tickangle: -45,  // Slant from LL to UR
                automargin: true,
                // By-year: force integer tickvals + tight range so all years
                // in the active window get a labeled bar. By-month: let
                // Plotly pick date ticks; year-range narrows via the row
                // filter above, so no explicit `range` is needed.
                ...(isMonthly ? {} : {
                    dtick: 1,
                    range: [(yearRange?.[0] ?? 2001) - 0.5, (yearRange?.[1] ?? curYear) + 0.5],
                    tickvals: Array.from(
                        { length: (yearRange?.[1] ?? curYear) - (yearRange?.[0] ?? 2001) + 1 },
                        (_, i) => (yearRange?.[0] ?? 2001) + i,
                    ),
                    ticktext: Array.from(
                        { length: (yearRange?.[1] ?? curYear) - (yearRange?.[0] ?? 2001) + 1 },
                        (_, i) => `'${String((yearRange?.[0] ?? 2001) + i).slice(2)}`,
                    ),
                }),
            },
            yaxis: {
                fixedrange: true,
                gridcolor: plotColors.gridColor,
                rangemode: "tozero",
                tickfont: { color: plotColors.textColor },
                title: yLabel ? { text: yLabel, font: { color: plotColors.textColor } } : undefined,
            },
            ...(showPop ? { yaxis2: popAxis } : {}),
            margin: { t: 10, r: showPop ? 60 : 0, b: 30, l: yLabel ? 60 : 40 },
            annotations,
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
    const total2021 = yearTotals[2021]?.actual ?? 0
    const total2022 = yearTotals[2022]?.actual ?? 0
    const countyLabel = regionLabel ?? (county ? `${county} County` : "NJ")
    // Sum trailing-365d only over the active `t=` subset so the header
    // headline tracks the same filter the plot bars reflect.
    const windowSum = (w: 'trailing' | 'prior') => selectedTypeKeys.reduce(
        (sum, t) => sum + (projections[`${w}_365_${t}` as keyof ProjectionRow] as number),
        0,
    )
    const trailing365 = windowSum('trailing')
    const prior365 = windowSum('prior')

    return (
        <div ref={containerRef}>
            <h2 id={id}>
                <SectionLink id={id}>Car Crash Deaths</SectionLink>
            </h2>
            <div className={css.subtitle}>{activeType ? `${TYPE_SINGULAR[activeType]} ` : ''}Fatalities{effectivePerCapita ? ' per 100k population' : ''}, {yearRange ? `${yearRange[0]}–${yearRange[1]}` : '2001–present'}{regionLabel ? ` · ${regionLabel}` : initialCounty ? ` · ${initialCounty} County` : ''}{trailing365 > 0 || prior365 > 0 ? ` · Last 12 months: ${trailing365.toLocaleString()} deaths (${prior365.toLocaleString()} in the 12 before)` : ''}</div>
            <PlotWrapper
                key={`${timeGranularity}-${activeType ?? 'all'}-${highlightProjected}-${showPop ? 'pop' : 'nopop'}`}
                id={id}
                data={data}
                layout={layout}
                disableFade

                onResetSolo={legend.clear}
            />
            <LegendRow
                width={containerWidth}
                center={<>
                    <PlotInfo source="njsp">
                        {!isMonthly && county === null && total2021 > 0 && total2022 > 0 ? (
                            <p style={{ margin: 0 }}>2021 and 2022 were the worst years in the NJSP record (since 2008), with {total2021} and {total2022} deaths, resp.</p>
                        ) : null}
                    </PlotInfo>
                    <div className={css.buttonBar}>
                        {([['year', 'By Year'], ['month', 'By Month']] as const).map(([mode, label]) => (
                            <button
                                key={mode}
                                className={timeGranularity === mode ? css.active : ''}
                                onClick={() => setTimeGranularity(mode)}
                            >{label}</button>
                        ))}
                    </div>
                    <div className={css.buttonBar} style={{ marginLeft: '0.5em' }}>
                        {([[false, 'Total'], [true, 'Per 100k']] as const).map(([val, label]) => (
                            <button
                                key={String(val)}
                                className={perCapita === val ? css.active : ''}
                                onClick={() => setPerCapita(val)}
                            >{label}</button>
                        ))}
                    </div>
                    <div className={css.buttonBar} style={{ marginLeft: '0.5em' }}>
                        <button
                            className={showPop ? css.active : ''}
                            onClick={() => setShowPop(!showPop)}
                            title="Overlay population (right axis)"
                        >Pop</button>
                    </div>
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
                </>}
            />
            {!isMonthly && (curYearActual > 0 || curYearProjectedTotal > 0) && (
                <p className={css.plotStats}>
                    {asOfShort && (
                        <><A href={refreshSha ? `${GitHub.href}/commit/${refreshSha}` : `${GitHub.href}/commits/main`}>As of {asOfShort}</A>, </>
                    )}
                    {curYearActual > 0 ? (
                        <>
                            {countyLabel} has {curYearActual} reported deaths in {curYear} so far
                            {showProjection ? (
                                <>, and <A href={estimationHref}>is on pace</A> for {curYearProjectedTotal}{projRange}{curYearProjectedTotal > prvYearTotal ? `, exceeding ${prvYear}'s ${prvYearTotal}` : ""}</>
                            ) : null}.
                        </>
                    ) : curYearProjectedTotal > 0 && projHi - projLo <= curYearProjectedTotal ? (
                        <>
                            {countyLabel} <A href={estimationHref}>is on pace</A> for {curYearProjectedTotal} deaths in {curYear}{projRange}
                            {curYearProjectedTotal > prvYearTotal ? `, exceeding ${prvYear}'s ${prvYearTotal}` : ""}.
                        </>
                    ) : null}
                </p>
            )}
        </div>
    )
}
