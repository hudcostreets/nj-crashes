import React, { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useResetSolo } from "@/src/lib/ResetSoloContext"
import type { Layout, ShapeLayout, Trace } from "pltly/svg"
import { useDb, useQueryState } from "@/src/lib/DuckDbContext"
import { EmptyRegion } from "./EmptyRegion"
import { useRegisteredParquetDb } from "@/src/tableData"
import { YtdParquet } from "@/src/paths"
import { fadeColor } from "pltly/plotly"
import { useCustomHover } from "pltly/react/svg"
import PlotWrapper from "@/src/lib/plot-wrapper"
import { useDataTable } from "pltly/react/datatable"
import { PlotInfo } from "@/src/icons"
import { usePlotColors } from "@/src/hooks/usePlotColors"
import { useSessionStorage } from "@/src/lib/useSessionStorage"
import { COLORSCALES, ColorScaleName, getColorAt } from "@/src/lib/colorscales"
import { ControlsGear } from "@/src/components/ControlsGear"
import {
    DEFAULT_ROLL, formatRollWindow, parseRollWindow, ROLL_MAX, ROLL_UNIT_NAMES, ROLL_UNITS, RollUnit, rollingSeries, rollWindowAdjective,
    rollWindowLabel, trailing365Series,
} from "./trailing365"
import { usePageFilters } from "@/src/PageFiltersContext"
import { VICTIM_TYPES, VICTIM_LABEL_SINGULAR, type VictimType } from "./victim-types"
import css from "./plot.module.scss"
import { SectionLink } from "use-prms/sections"
import { type Param, useUrlState } from "use-prms"
import { isPhoneWidth } from "@/src/lib/phone"
import { yearLegend } from "./yearLegend"

/** Years other than the current one are drawn a little see-through, so the current year stands out. */
const OTHER_YEARS_OPACITY = 0.7
/** A year's line color: `hex` for the current year, see-through otherwise; `extra` fades it further (a future part). */
const yearColor = (hex: string, isCurrent: boolean, extra = 1) => {
    const opacity = (isCurrent ? 1 : OTHER_YEARS_OPACITY) * extra
    return opacity >= 1 ? hex : fadeColor(hex, { opacity })
}

const HEIGHT = 450

export type Props = {
    id?: string
    county?: string | null
    cc?: number | null
    mc?: number | null
    regionLabel?: string | null
}

type YtdRow = {
    year: number
    day_of_year: number
    date_label: string
    fatalities: number
    cumulative: number
}

/** Per-victim-type column suffixes in `ytd.parquet`. Matches the
 *  `VictimType` codes in `victim-types.tsx`. */
const TYPE_COLS: Record<VictimType, string> = {
    driver: 'driver',
    passenger: 'passenger',
    pedestrian: 'pedestrian',
    cyclist: 'cyclist',
}

// Query to get YTD data (filtered by geo level + victim-type subset).
// `selectedTypes` of all 4 (or omitted) → use the precomputed `fatalities`/
// `cumulative` totals; a narrowed subset sums the per-type columns instead.
const ytdQueryFn = (county: string | null, cc: number | null, mc: number | null, selectedTypes: VictimType[]) => {
    let where: string
    if (cc !== null && mc !== null) {
        where = `cc = ${cc} AND mc = ${mc}`
    } else if (county) {
        where = `county = '${county}' AND mc IS NULL`
    } else {
        where = `county IS NULL AND cc IS NULL`
    }
    const allTypes = selectedTypes.length === 4 || selectedTypes.length === 0
    const fatExpr = allTypes
        ? 'fatalities'
        : selectedTypes.map(t => TYPE_COLS[t]).join(' + ')
    const cumExpr = allTypes
        ? 'cumulative'
        : selectedTypes.map(t => `${TYPE_COLS[t]}_cumulative`).join(' + ')
    return `
    SELECT year, day_of_year, date_label,
      (${fatExpr}) AS fatalities,
      (${cumExpr}) AS cumulative
    FROM read_parquet('ytd')
    WHERE ${where}
    ORDER BY year, day_of_year
`
}

// Check if a year is a leap year
function isLeapYear(year: number): boolean {
    return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
}

// Convert (year, day_of_year) to a reference date in year 2000 (leap year)
// This ensures consistent x-axis alignment: Feb 29 always exists, Mar 1 always at same position
function toRefDate(year: number, dayOfYear: number): string {
    let refDay = dayOfYear
    // Non-leap years: day 60 = Mar 1, but in ref year 2000, Mar 1 = day 61
    // So shift days >= 60 by +1 to align calendar dates
    if (!isLeapYear(year) && dayOfYear >= 60) {
        refDay = dayOfYear + 1
    }
    const date = new Date(2000, 0, refDay)  // Jan refDay, 2000
    return date.toISOString().split('T')[0]  // "2000-01-15"
}

// Convert day_of_year to reference date (for tick values, assume leap year)
function dayToRefDate(dayOfYear: number): string {
    const date = new Date(2000, 0, dayOfYear)
    return date.toISOString().split('T')[0]
}

// Dotted vertical line at the hovered date. Plotly's own hover labels are off
// (`hoverinfo: 'none'`): its "x unified" box is taller than the plot once
// there are ~25 years, which cuts off the date and the first years. The
// React tooltip drawn over the plot is used in every mode instead.
function spikes(color: string) {
    return {
        showspikes: true,
        spikemode: 'toaxis+across' as const,
        spikethickness: 1,
        spikedash: 'dot' as const,
        spikecolor: color,
    }
}

// `?yv=`: `ytd`, `faded`, `full`, or a rolling window (`30d`, `2w`, `3mo`: deaths in the days, weeks or months up to
// each date). The default, `year` (cumulative deaths over each year's last 12 months), is left out of the URL.
const FIXED_MODES = ['ytd', 'faded', 'full']
const viewModeParam: Param<string> = {
    encode: v => v === 'year' ? undefined : v,
    decode: s => s && (FIXED_MODES.includes(s) || parseRollWindow(s)) ? s : 'year',
}
const titleCase = (s: string) => s.replace(/\b\w/g, c => c.toUpperCase())
// The table's dates: the x axis' days, without the shared year the traces are drawn on ("2026-12-28" → "Dec 28")
const monthDay = (x: string | number | null) => typeof x === 'string'
    ? new Date(`${x.slice(0, 10)}T00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
    : x

export function YtdDeathsPlot({ id = "ytd", county, cc = null, mc = null, regionLabel }: Props) {
    const db = useDb()
    const plotColors = usePlotColors()

    const [activeTrace, setActiveTrace] = useState<string | null>(null)
    useResetSolo(useCallback(() => setActiveTrace(null), []))

    // Per-plot settings (scoped by plot ID in session storage)
    const [colorScaleName, setColorScaleName] = useSessionStorage<ColorScaleName>(`plot-${id}-colorscale`, 'inferno')
    const [legendPosition, setLegendPosition] = useSessionStorage<'bottom' | 'right'>(`plot-${id}-legend-position`, isPhoneWidth() ? 'bottom' : 'right')
    // Opens on the last 12 months: complete, comparable windows, which don't go flat for weeks after Jan 1.
    const [viewMode, setViewMode] = useUrlState('yv', viewModeParam)
    const trailing = viewMode === 'year'
    const roll = useMemo(() => parseRollWindow(viewMode), [viewMode])
    const rolling = !!roll
    // The rolling window to go back to, from another mode
    const [lastRoll, setLastRoll] = useSessionStorage<string>(`plot-${id}-roll`, formatRollWindow(DEFAULT_ROLL))
    useEffect(() => { if (roll) setLastRoll(viewMode) }, [roll, viewMode, setLastRoll])
    const rollButton = roll ?? parseRollWindow(lastRoll) ?? DEFAULT_ROLL
    // The count as typed: only a valid one goes to the URL, so a cleared box or "3" on the way to "30" doesn't
    const [nDraft, setNDraft] = useState(String(rollButton.n))
    useEffect(() => { if (roll) setNDraft(String(roll.n)) }, [roll])
    const heading = trailing
        ? 'Last 12 Months'
        : roll ? `Deaths per ${titleCase(rollWindowLabel(roll, { bare: true }))}` : 'YTD Deaths'
    const [controlsOpen, setControlsOpen] = useSessionStorage<boolean>(`plot-${id}-controls-open`, false)
    const [fadeOpacity, setFadeOpacity] = useSessionStorage<number>(`plot-${id}-fade-opacity`, 0.65)
    const [greyOpacity, setGreyOpacity] = useSessionStorage<number>(`plot-${id}-grey-opacity`, 1.0)
    const [futureDash, setFutureDash] = useSessionStorage<string>(`plot-${id}-future-dash`, 'solid')
    // Effective opacity: Full mode forces 1.0, Faded uses stored value
    const effectiveFadeOpacity = viewMode === 'full' ? 1.0 : fadeOpacity
    const colorScale = COLORSCALES[colorScaleName]

    // Section-scoped year-range + victim-type filter (NjspSection). When
    // narrowed, drop year-lines outside the range and sum the selected
    // type columns instead of the precomputed totals; trailing-365 mode
    // applies the same filter when it derives its own per-year series
    // internally.
    const filters = usePageFilters()
    const yearRange = filters?.yearRangeActive ? filters.yearRange : null
    const selectedTypes: VictimType[] = filters?.selectedTypes ?? VICTIM_TYPES

    // Load YTD data
    const ytdDb = useRegisteredParquetDb({ db, table: "ytd", url: YtdParquet })
    const ytdQueryStr = useMemo(
        () => ytdQueryFn(county ?? null, cc ?? null, mc ?? null, selectedTypes),
        [county, cc, mc, selectedTypes],
    )
    const ytd = useQueryState<YtdRow>({ db: ytdDb, query: ytdQueryStr, init: [] })
    const ytdRowsAll = ytd.data
    const ytdRows = useMemo(
        () => yearRange ? ytdRowsAll.filter(r => r.year >= yearRange[0] && r.year <= yearRange[1]) : ytdRowsAll,
        [ytdRowsAll, yearRange],
    )

    // Derive year from string trace name
    const activeYear = useMemo(() => {
        if (!activeTrace) return null
        const match = activeTrace.match(/'(\d{2})/)
        return match ? 2000 + parseInt(match[1]) : null
    }, [activeTrace])

    // Build plot data
    const { data, layout } = useMemo(() => {
        if (!ytdRows.length) {
            return { data: [], layout: {} as Partial<Layout> }
        }

        // Trailing-365 mode: per year, cumulative deaths over the 365 days
        // ending on today's date. Unlike YTD (which compares partial Jan-1
        // slices), every line here is a complete, comparable 365-day window.
        // `30d`: the same windows, as deaths in the 30 days up to each date (the density the 12-month curves add up).
        if (trailing || roll) {
            const curYear = new Date().getFullYear()
            // Windows reach into the year before, so build them from every year, then keep the range's
            const inRange = (year: number) => !yearRange || (year >= yearRange[0] && year <= yearRange[1])
            const { xDates, series } = trailing
                ? (({ xDates, series }) => ({
                    xDates,
                    series: series.map(s => ({
                        year: s.year,
                        values: s.cumulative,
                        hover: s.daily.map(f => f > 0 ? ` +${f}` : ''),
                    })),
                }))(trailing365Series(ytdRowsAll, new Date()))
                : (({ xDates, series }) => ({
                    xDates,
                    series: series.map(s => ({ year: s.year, values: s.values, hover: null as string[] | null })),
                }))(rollingSeries(ytdRowsAll, new Date(), roll ?? DEFAULT_ROLL))
            const shown = series.filter(s => inRange(s.year))

            const minWin = shown[0]?.year ?? curYear
            const maxWin = (shown[shown.length - 1]?.year ?? curYear) + 1
            // Where the windows cross into their own year
            const jan1 = xDates.findIndex(iso => iso.endsWith('-01-01'))
            const traces: Trace[] = shown.map((s, idx) => {
                const color = getColorAt(colorScale, (s.year - minWin) / (maxWin - minWin))
                const yearLabel = `'${String(s.year).slice(2)}`
                // Dotted over the year before's days, solid from Jan 1. The first data year's window starts at its Jan 1
                // (no data before), so it's solid from its start.
                const start = Math.max(0, s.values.findIndex(v => v !== null))
                return {
                    type: "scatter",
                    mode: "lines",
                    name: yearLabel,
                    x: xDates.slice(start),
                    y: s.values.slice(start),
                    ...(s.hover ? { customdata: s.hover.slice(start) } : {}),
                    line: {
                        color: yearColor(color, s.year === curYear),
                        width: s.year === curYear ? 4 : 2,
                        ...(start < jan1 && { segments: [{ x: xDates[start], dash: 'dot' }, { x: xDates[jan1], dash: 'solid' }] }),
                    },
                    legendrank: idx,
                    hoverinfo: 'none',
                } as Trace
            })
            const jan1Shapes: Partial<ShapeLayout>[] = jan1 > 0 ? [{
                type: 'line', xref: 'x', yref: 'paper', x0: xDates[jan1], x1: xDates[jan1], y0: 0, y1: 1,
                line: { color: plotColors.textColor, width: 1, dash: 'dot' }, layer: 'below', opacity: 0.6,
            }] : []

            // Month-boundary ticks across the window.
            const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
            const tickvals: string[] = []
            const ticktext: string[] = []
            for (const iso of xDates) {
                if (iso.endsWith('-01')) {
                    tickvals.push(iso)
                    ticktext.push(MONTHS[parseInt(iso.slice(5, 7), 10) - 1])
                }
            }

            const trailingLayout: Partial<Layout> = {
                shapes: jan1Shapes,
                showlegend: true,
                height: HEIGHT,
                margin: { t: 0, b: legendPosition === 'bottom' ? 80 : 40, l: 0, r: 5 },
                paper_bgcolor: plotColors.paperBg,
                plot_bgcolor: plotColors.plotBg,
                hovermode: "x",
                hoverdistance: -1,
                xaxis: {
                    tickfont: { color: plotColors.textColor, size: 13 },
                    gridcolor: plotColors.gridColor,
                    tickangle: -45,
                    automargin: true,
                    tickmode: 'array',
                    tickvals,
                    ticktext,
                    fixedrange: true,
                    ...spikes(plotColors.gridColor),
                },
                yaxis: {
                    automargin: true,
                    tickfont: { color: plotColors.textColor, size: 11 },
                    gridcolor: plotColors.gridColor,
                    fixedrange: true,
                    rangemode: "tozero",
                    autorange: true,
                },
                legend: yearLegend(legendPosition, plotColors.textColor),
                dragmode: false,
            }
            return { data: traces, layout: trailingLayout }
        }

        // Group data by year
        const yearData = new Map<number, YtdRow[]>()
        for (const row of ytdRows) {
            if (!yearData.has(row.year)) {
                yearData.set(row.year, [])
            }
            yearData.get(row.year)!.push(row)
        }

        // Ensure current year always has a trace (even with 0 deaths) —
        // but skip when the active year range excludes it, otherwise a
        // flat-at-0 line for `curYear` sneaks into e.g. `?yr=2012-2020`
        // views.
        const currentYearNow = new Date().getFullYear()
        const curYearInRange = !yearRange || (currentYearNow >= yearRange[0] && currentYearNow <= yearRange[1])
        if (curYearInRange && !yearData.has(currentYearNow)) {
            yearData.set(currentYearNow, [{ year: currentYearNow, day_of_year: 1, date_label: 'Jan 01', fatalities: 0, cumulative: 0 }])
        }

        // Sort years ascending
        const years = Array.from(yearData.keys()).sort((a, b) => a - b)
        const minYear = Math.min(...years)
        const maxYear = Math.max(...years) + 1  // Extend for projection

        // Current day of year for YTD filtering
        const now = new Date()
        const currentYear = now.getFullYear()
        const dayOfYear = Math.floor((now.getTime() - new Date(currentYear, 0, 0).getTime()) / (1000 * 60 * 60 * 24))
        // Reference date for current day (for x-axis range)
        const currentRefDate = toRefDate(currentYear, dayOfYear)

        const isYtd = viewMode === 'ytd'
        const isFaded = viewMode === 'faded' || viewMode === 'full'

        // Build traces - use reference dates as x values for consistent alignment
        const traces: Trace[] = []
        for (let idx = 0; idx < years.length; idx++) {
            const year = years[idx]
            const rows = yearData.get(year)!
            const t = (year - minYear) / (maxYear - minYear)
            const color = getColorAt(colorScale, t)

            const isCurrentYear = year === currentYear
            // Active-trace highlighting (width-5 active line, color-faded
            // others) used to be baked in here, but rebuilding 51 × 365
            // points on every hover landed at ~200ms lag. Pltly handles
            // hover/pin fade via opacity restyle (after the bar-paint fix
            // in dist.ba3e854). Active-line `width: 5` thicker-line
            // visual is deferred to pltly's planned `activeStyle` prop
            // (see specs/declarative-active-inactive-styling.md).

            // Forward-fill data so every day has a point (for correct hover)
            // For current year: extend to today; for past years: extend to end of their data
            const dataMaxDay = Math.max(...rows.map(r => r.day_of_year))
            const fillToDay = isCurrentYear ? Math.max(dataMaxDay, dayOfYear) : dataMaxDay
            const dayMap = new Map(rows.map(r => [r.day_of_year, r]))
            const filledRows: { day: number; cumulative: number; fatalities: number }[] = []
            let lastCumulative = 0
            for (let d = 1; d <= fillToDay; d++) {
                const row = dayMap.get(d)
                if (row) {
                    lastCumulative = row.cumulative
                    filledRows.push({ day: d, cumulative: row.cumulative, fatalities: row.fatalities })
                } else {
                    filledRows.push({ day: d, cumulative: lastCumulative, fatalities: 0 })
                }
            }

            // Current year gets thicker line by default
            const defaultWidth = isCurrentYear ? 4 : 2

            const yearLabel = `'${String(year).slice(2)}`

            if (isYtd) {
                // YTD mode: clip all traces to today
                const clipped = filledRows.filter(r => r.day <= dayOfYear)
                traces.push({
                    type: "scatter",
                    mode: "lines",
                    name: yearLabel,
                    x: clipped.map(r => toRefDate(year, r.day)),
                    y: clipped.map(r => r.cumulative),
                    customdata: clipped.map(r => r.fatalities > 0 ? ` +${r.fatalities}` : ''),
                    line: { color: yearColor(color, isCurrentYear), width: defaultWidth },
                    legendrank: idx,
                    hoverinfo: 'none',
                } as Trace)
            } else if (isFaded && !isCurrentYear && filledRows.length > 0) {
                // Faded/Full mode: solid + faded future traces
                const solidRows = filledRows.filter(r => r.day <= dayOfYear)
                const futureRows = filledRows.filter(r => r.day >= dayOfYear)

                if (solidRows.length > 0) {
                    traces.push({
                        type: "scatter",
                        mode: "lines",
                        name: yearLabel,
                        x: solidRows.map(r => toRefDate(year, r.day)),
                        y: solidRows.map(r => r.cumulative),
                        customdata: solidRows.map(r => r.fatalities > 0 ? ` +${r.fatalities}` : ''),
                        line: { color: yearColor(color, isCurrentYear), width: defaultWidth },
                        legendrank: idx,
                        legendgroup: yearLabel,
                        hoverinfo: 'none',
                    } as Trace)
                }

                if (futureRows.length > 0) {
                    const futureColor = yearColor(color, isCurrentYear, effectiveFadeOpacity)
                    traces.push({
                        type: "scatter",
                        mode: "lines",
                        name: yearLabel,
                        x: futureRows.map(r => toRefDate(year, r.day)),
                        y: futureRows.map(r => r.cumulative),
                        customdata: futureRows.map(r => r.fatalities > 0 ? ` +${r.fatalities}` : ''),
                        line: {
                            color: futureColor,
                            width: Math.max(1, defaultWidth - 1),
                            dash: effectiveFadeOpacity >= 1.0 ? 'solid' : futureDash,
                        },
                        legendrank: idx,
                        legendgroup: yearLabel,
                        showlegend: false,
                        hoverinfo: 'none',
                    } as Trace)
                }
            } else {
                traces.push({
                    type: "scatter",
                    mode: "lines",
                    name: yearLabel,
                    x: filledRows.map(r => toRefDate(year, r.day)),
                    y: filledRows.map(r => r.cumulative),
                    customdata: filledRows.map(r => r.fatalities > 0 ? ` +${r.fatalities}` : ''),
                    line: { color: yearColor(color, isCurrentYear), width: defaultWidth },
                    legendrank: idx,
                    legendgroup: yearLabel,
                    hoverinfo: 'none',
                } as Trace)
            }
        }

        // Calculate y range for YTD mode
        let yRangeOverride: { range: [number, number] } | {} = {}
        if (isYtd) {
            let maxY = 0
            for (const [, rows] of yearData) {
                for (const row of rows) {
                    if (row.day_of_year <= dayOfYear) {
                        maxY = Math.max(maxY, row.cumulative)
                    }
                }
            }
            yRangeOverride = { range: [0, Math.max(10, Math.ceil(maxY * 1.1))] }
        }

        // Increase bottom margin when legend is at bottom
        const bottomMargin = legendPosition === 'bottom' ? 80 : 40

        // Find max day in data (from any year)
        let maxDayInData = 0
        for (const [, rows] of yearData) {
            for (const row of rows) {
                maxDayInData = Math.max(maxDayInData, row.day_of_year)
            }
        }

        // Choose tick granularity based on data range
        let tickDays: number[]

        if (isYtd) {
            // Choose tick interval based on how many days are shown
            let tickInterval: number
            if (dayOfYear <= 14) {
                tickInterval = 1  // Every day
            } else if (dayOfYear <= 31) {
                tickInterval = 2  // Every 2 days
            } else if (dayOfYear <= 60) {
                tickInterval = 5  // Every 5 days
            } else if (dayOfYear <= 120) {
                tickInterval = 7  // Weekly
            } else {
                tickInterval = 14  // Bi-weekly
            }

            // Generate tick positions at regular intervals
            tickDays = []
            for (let d = 1; d <= dayOfYear; d += tickInterval) {
                tickDays.push(d)
            }
        } else {
            // Full year: show monthly ticks (1st of each month in leap year 2000)
            // Jan 1=1, Feb 1=32, Mar 1=61, Apr 1=92, May 1=122, Jun 1=153,
            // Jul 1=183, Aug 1=214, Sep 1=245, Oct 1=275, Nov 1=306, Dec 1=336
            tickDays = [1, 32, 61, 92, 122, 153, 183, 214, 245, 275, 306, 336]
                .filter(d => d <= maxDayInData)
        }

        // Convert tick days to reference dates
        const tickvals = tickDays.map(d => dayToRefDate(d))

        // Month names for tick labels
        const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

        // Format tick labels from reference dates
        const ticktext = tickDays.map(d => {
            const date = new Date(2000, 0, d)
            const month = MONTH_NAMES[date.getMonth()]
            const day = date.getDate()
            // In non-YTD mode (full year), just show month name
            // In YTD mode, show "Month Day" for non-1st days
            if (!isYtd || day === 1) return month
            return `${month} ${day}`
        })

        // Add a vertical line at "today" in Faded/Full modes
        const shapes: Layout['shapes'] = []
        if (viewMode === 'faded' || viewMode === 'full') {
            shapes.push({
                type: 'line',
                x0: currentRefDate,
                x1: currentRefDate,
                y0: 0,
                y1: 1,
                yref: 'paper',
                line: { color: plotColors.textColor, width: 1, dash: 'dot' },
            })
        }

        const layout: Partial<Layout> = {
            showlegend: true,
            height: HEIGHT,
            margin: { t: 0, b: bottomMargin, l: 0, r: 5 },
            paper_bgcolor: plotColors.paperBg,
            plot_bgcolor: plotColors.plotBg,
            hovermode: "x",
            hoverdistance: -1,  // Always snap to nearest point (no gaps)
            xaxis: {
                tickfont: { color: plotColors.textColor, size: 13 },
                gridcolor: plotColors.gridColor,
                tickangle: -45,
                automargin: true,
                tickmode: 'array',
                tickvals: tickvals,
                ticktext: ticktext,
                fixedrange: true,
                ...spikes(plotColors.gridColor),
                ...(isYtd ? { range: ['1999-12-31', currentRefDate] } : {}),
            },
            yaxis: {
                automargin: true,
                tickfont: { color: plotColors.textColor, size: 11 },
                gridcolor: plotColors.gridColor,
                fixedrange: true,
                rangemode: isYtd ? undefined : "tozero",
                autorange: !isYtd,
                ...yRangeOverride,
            },
            legend: yearLegend(legendPosition, plotColors.textColor),
            shapes,
            dragmode: false,
        }

        return { data: traces, layout }
    }, [ytdRows, ytdRowsAll, yearRange, colorScale, plotColors, legendPosition, viewMode, trailing, roll, effectiveFadeOpacity, futureDash])
    const dataTable = useDataTable({ csv: 'rounded', data, layout, name: `${heading} ${regionLabel ?? county ?? 'NJ'}`, xLabel: 'Date', formatX: monthDay })

    const wrapRef = useRef<HTMLDivElement | null>(null)


    const customHover = useCustomHover({
        data: data as any,
        groupKey: (trace: any) => trace.legendgroup ?? trace.name ?? '',
    })

    if (!data.length) {
        if (ytd.loading) return <div style={{ height: HEIGHT }}>Loading...</div>
        return <EmptyRegion id={id} title={heading} label={regionLabel ?? (county ? `${county} County` : "NJ")} />
    }

    const selectStyle = {
        padding: '2px 6px',
        borderRadius: '4px',
        border: '1px solid var(--border-primary)',
        background: 'var(--bg-secondary)',
        color: 'var(--text-primary)',
        fontSize: '12px',
    }

    return (
        <div>
            <h2 id={id}><SectionLink id={id}>{heading}</SectionLink></h2>
            <div className={css.subtitle}>{(() => {
                const typesActive = filters?.typesActive
                const typeText = typesActive
                    ? VICTIM_TYPES.filter(t => selectedTypes.includes(t)).map(t => VICTIM_LABEL_SINGULAR[t]).join("/") + " fatalities"
                    : "Fatalities"
                const yearText = yearRange ? `${yearRange[0]}–${yearRange[1]}` : '2001–present'
                const geo = regionLabel ? ` · ${regionLabel}` : county ? ` · ${county} County` : ''
                const today = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
                const span = trailing
                    ? ` in the 365 days to ${today}, each year`
                    : roll ? ` in the ${rollWindowLabel(roll, { bare: true })} up to each date, over the year to ${today}` : ''
                return `${typeText.charAt(0).toUpperCase()}${typeText.slice(1)}${span}, ${yearText}${geo}`
            })()}{' '}
                <PlotInfo source="njsp">
                    <p style={{ margin: 0 }}>Some data arrives weeks or months after the fact, so current year numbers are especially subject to change.</p>
                    {(trailing || rolling) && <p style={{ margin: '0.5em 0 0' }}>Each line is a year's window, which starts in the year before: dotted over those days, solid from Jan 1 (the dotted vertical line). The State Police data starts in 2001, so 2001's line starts at its Jan 1.</p>}
                    {roll && <p style={{ margin: '0.5em 0 0' }}>Each point counts the deaths in the {rollWindowLabel(roll, { bare: true })} up to it: how fast deaths were adding up then. "Last 12mo" adds the same days up. Set the window (any number of days, weeks or months, up to a year) beside the mode buttons.</p>}
                </PlotInfo>
            </div>
            <div ref={wrapRef} style={{ position: 'relative' }}>
                <PlotWrapper
                    // One plot for every rolling window, so changing its length redraws in place
                    key={roll ? 'roll' : viewMode}
                    id={id}
                    data={data}
                    layout={layout}
                    onActiveTrace={setActiveTrace}
                    activeStyle={(t: any) => ({
                        'line.width': t.showlegend === false ? 4 : 5,
                    })}
                    onHover={customHover.handleHover}
                    onUnhover={customHover.handleUnhover}
                />
                {customHover.isActive && customHover.position && customHover.x != null && (() => {
                    const { groups, x, position } = customHover
                    const dateLabel = typeof x === 'string' ? (() => {
                        const d = new Date(x + 'T00:00:00')
                        const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']
                        return `${months[d.getMonth()]} ${d.getDate()}`
                    })() : ''
                    // Filter out traces that don't have data at this x (e.g. current year for future dates)
                    const exact = groups.filter(({ point }) => point.x === x)
                    // Sort by trace index (preserves chronological year order)
                    const sorted = [...exact].sort((a, b) => a.point.traceIndex - b.point.traceIndex)
                    // Right half of the plot: put the box left of the cursor, so it stays inside.
                    const flip = position.x > (wrapRef.current?.clientWidth ?? 0) / 2
                    return (
                        <div data-testid="ytd-hover" style={{
                            position: 'absolute',
                            left: flip ? position.x - 10 : position.x + 10,
                            top: HEIGHT / 2,
                            transform: `translate(${flip ? '-100%' : '0'}, -50%)`,
                            background: 'var(--pltly-hover-bg, rgba(26, 26, 46, 0.95))',
                            border: '1px solid var(--pltly-hover-border, #555)',
                            borderRadius: 4,
                            padding: '6px 10px',
                            fontSize: 12,
                            color: 'var(--pltly-hover-color, #eee)',
                            pointerEvents: 'none',
                            whiteSpace: 'nowrap',
                            zIndex: 1000,
                        }}>
                            {dateLabel && <div style={{ fontWeight: 'bold', marginBottom: 2, borderBottom: '1px solid var(--pltly-hover-border, #555)', paddingBottom: 2 }}>{dateLabel}</div>}
                            {sorted.map(({ key, point }) => {
                                const isPinned = key === activeTrace
                                return (
                                    <div key={key} style={{ display: 'flex', alignItems: 'center', gap: '0.4em', fontWeight: isPinned ? 'bold' : undefined }}>
                                        <span style={{
                                            display: 'inline-block',
                                            width: 14,
                                            height: isPinned ? 4 : 3,
                                            background: (point.trace as any).line?.color ?? '#888',
                                        }} />
                                        <span>{key} : {point.y}{point.customdata ? String(point.customdata) : ''}</span>
                                    </div>
                                )
                            })}
                        </div>
                    )
                })()}
            </div>
            <ControlsGear
                open={controlsOpen}
                onToggle={setControlsOpen}
                extra={<>
                    <div className={css.buttonBar}>
                        {([
                            ['year', 'Last 12mo'],
                            [roll ? viewMode : formatRollWindow(rollButton), rollWindowAdjective(rollButton)],
                            ['ytd', 'YTD'],
                            ['faded', 'Faded'],
                            ['full', 'Full'],
                        ] as const).map(([mode, label], i) => (
                            <button
                                key={i}
                                className={viewMode === mode ? css.active : ''}
                                onClick={() => setViewMode(mode)}
                            >{label}</button>
                        ))}
                    </div>
                    {roll && (
                        <span className={css.rollWindow}>
                            <input
                                type="number"
                                aria-label="Rolling window length"
                                min={1}
                                max={ROLL_MAX[roll.unit]}
                                value={nDraft}
                                onChange={e => {
                                    setNDraft(e.target.value)
                                    const w = parseRollWindow(`${e.target.value}${roll.unit}`)
                                    if (w) setViewMode(formatRollWindow(w))
                                }}
                                onBlur={() => setNDraft(String(roll.n))}
                            />
                            <select
                                aria-label="Rolling window unit"
                                value={roll.unit}
                                onChange={e => {
                                    const unit = e.target.value as RollUnit
                                    setViewMode(formatRollWindow({ n: Math.min(roll.n, ROLL_MAX[unit]), unit }))
                                }}
                            >
                                {ROLL_UNITS.map(u => <option key={u} value={u}>{ROLL_UNIT_NAMES[u][roll.n === 1 ? 0 : 1]}</option>)}
                            </select>
                        </span>
                    )}
                </>}
                end={dataTable.buttons}
                bottomLegend={legendPosition === 'bottom'}
            >
                <div>
                    <label style={{ marginRight: '0.5em' }}>Colors:</label>
                    <select
                        value={colorScaleName}
                        onChange={e => setColorScaleName(e.target.value as ColorScaleName)}
                        style={selectStyle}
                    >
                        <option value="inferno">Inferno</option>
                        <option value="viridis">Viridis</option>
                        <option value="plasma">Plasma</option>
                        <option value="grayscale">Grayscale</option>
                        <option value="blueOrange">Blue -&gt; Orange</option>
                    </select>
                </div>
                <div>
                    <label style={{ marginRight: '0.5em' }}>Legend:</label>
                    <select
                        value={legendPosition}
                        onChange={e => setLegendPosition(e.target.value as 'bottom' | 'right')}
                        style={selectStyle}
                    >
                        <option value="bottom">Bottom</option>
                        <option value="right">Right</option>
                    </select>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5em' }}>
                    <label title="Opacity of rest-of-year (future) traces">Future:</label>
                    <input
                        type="range"
                        min={0.05}
                        max={1.0}
                        step={0.05}
                        value={viewMode === 'full' ? 1.0 : fadeOpacity}
                        onChange={e => {
                            const v = parseFloat(e.target.value)
                            setFadeOpacity(v)
                            if (v < 1.0 && viewMode === 'full') setViewMode('faded')
                        }}
                        disabled={viewMode === 'ytd'}
                        title="Opacity of rest-of-year (future) traces"
                        style={{ width: 80 }}
                    />
                    <span style={{ fontSize: 11, minWidth: '2.5em' }}>{Math.round((viewMode === 'full' ? 1.0 : fadeOpacity) * 100)}%</span>
                    <select
                        value={futureDash}
                        onChange={e => setFutureDash(e.target.value)}
                        title="Line style for rest-of-year (future) traces"
                        style={selectStyle}
                    >
                        <option value="dot">Dot</option>
                        <option value="dash">Dash</option>
                        <option value="dashdot">Dash-dot</option>
                        <option value="solid">Solid</option>
                    </select>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5em' }}>
                    <label title="Opacity of non-highlighted traces when hovering/soloing">Dim:</label>
                    <input
                        type="range"
                        min={0.05}
                        max={1.0}
                        title="Opacity of non-highlighted traces when hovering/soloing"
                        step={0.05}
                        value={greyOpacity}
                        onChange={e => setGreyOpacity(parseFloat(e.target.value))}
                        style={{ width: 60 }}
                    />
                    <span style={{ fontSize: 11, minWidth: '2.5em' }}>{Math.round(greyOpacity * 100)}%</span>
                </div>
            </ControlsGear>
            {dataTable.panel}
        </div>
    )
}
