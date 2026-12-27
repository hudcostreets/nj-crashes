import { useCallback, useMemo, useState } from "react"
import { useResetSolo } from "@/src/lib/ResetSoloContext"
import type { Layout, ShapeLayout, Trace } from "pltly/svg"
import { useTheme } from "pltly/react/svg"
import { useDb, useQueryState } from "@/src/lib/DuckDbContext"
import { EmptyRegion } from "./EmptyRegion"
import { useRegisteredParquetDb } from "@/src/tableData"
import { MonthlyParquet } from "@/src/paths"
import PlotWrapper from "@/src/lib/plot-wrapper"
import { PlotInfo } from "@/src/icons"
import { usePlotColors } from "@/src/hooks/usePlotColors"
import { useSessionStorage } from "@/src/lib/useSessionStorage"
import { COLORSCALES, ColorScaleName, getColorAt } from "@/src/lib/colorscales"
import { ControlsGear } from "@/src/components/ControlsGear"
import { usePageFilters } from "@/src/PageFiltersContext"
import { VICTIM_TYPES, victimTypeTitlePhrase, type VictimType } from "./victim-types"
import css from "./plot.module.scss"
import { SectionLink } from "use-prms/sections"
import { isPhoneWidth } from "@/src/lib/phone"
import { yearLegend } from "./yearLegend"
import { monthAvgShapes, monthMeans, monthMeanShapes, trailingMonthAvgs } from "./monthAvgLines"

/** The average lines: light over a dark edge on the dark theme, dark over a light one on the light theme */
const avgColors = (isDark: boolean) => isDark
    ? { line: 'rgba(255,255,255,0.9)', underlay: 'rgba(0,0,0,0.5)' }
    : { line: 'rgba(0,0,0,0.8)', underlay: 'rgba(255,255,255,0.7)' }

const selectStyle = {
    padding: '2px 6px',
    borderRadius: '4px',
    border: '1px solid var(--border-primary)',
    background: 'var(--bg-secondary)',
    color: 'var(--text-primary)',
    fontSize: '12px',
}

const HEIGHT = 550
const BARGAP = 0.2

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** Lines over each month's bars: its mean over the years shown (flat), or its trailing n-year mean at each year */
const AVG_MODES = ['all', '10', '5', '3', 'off'] as const
type AvgMode = typeof AVG_MODES[number]
const AVG_LABELS: Record<AvgMode, string> = { all: 'all years', 10: '10-yr', 5: '5-yr', 3: '3-yr', off: 'off' }
/** Bar labels: none (the hovered year's still show), each month's highest year (count and year), or every bar's
 *  count, as many as fit without overlapping (later years first) */
const LABEL_MODES = ['none', 'highs', 'all'] as const
type LabelMode = typeof LABEL_MODES[number]
const LABEL_LABELS: Record<LabelMode, string> = { none: 'none', highs: 'highs', all: 'all' }

export type Props = {
    id?: string
    county?: string | null
    cc?: number | null
    mc?: number | null
    regionLabel?: string | null
}

type MonthlyRow = {
    year: number
    month: number
    fatalities: number
    driver: number
    passenger: number
    pedestrian: number
    cyclist: number
}

// Query to get monthly data (filtered by geo level)
const monthlyQueryFn = (county: string | null, cc: number | null, mc: number | null) => {
    let where: string
    if (cc !== null && mc !== null) {
        where = `cc = ${cc} AND mc = ${mc}`
    } else if (county) {
        where = `county = '${county}' AND mc IS NULL`
    } else {
        where = `county IS NULL AND cc IS NULL`
    }
    return `
    SELECT year, month, fatalities, driver, passenger, pedestrian, cyclist
    FROM read_parquet('monthly')
    WHERE ${where}
    ORDER BY year, month
`
}

export function FatalitiesByMonthBarsPlot({ id = "by-month-bars", county, cc = null, mc = null, regionLabel }: Props) {
    const db = useDb()
    const plotColors = usePlotColors()
    const { isDark } = useTheme()

    const [activeTrace, setActiveTrace] = useState<string | null>(null)
    useResetSolo(useCallback(() => setActiveTrace(null), []))

    // Per-plot settings (scoped by plot ID in session storage)
    const [colorScaleName, setColorScaleName] = useSessionStorage<ColorScaleName>(`plot-${id}-colorscale`, 'inferno')
    const [legendPosition, setLegendPosition] = useSessionStorage<'bottom' | 'right'>(`plot-${id}-legend-position`, isPhoneWidth() ? 'bottom' : 'right')
    const [controlsOpen, setControlsOpen] = useSessionStorage<boolean>(`plot-${id}-controls-open`, false)
    const [avgMode, setAvgMode] = useSessionStorage<AvgMode>(`plot-${id}-avg`, 'all')
    const [labelMode, setLabelMode] = useSessionStorage<LabelMode>(`plot-${id}-labels`, 'highs')
    const colorScale = COLORSCALES[colorScaleName]

    // Load monthly data
    const monthlyDb = useRegisteredParquetDb({ db, table: "monthly", url: MonthlyParquet })
    const monthlyQueryStr = useMemo(() => monthlyQueryFn(county ?? null, cc ?? null, mc ?? null), [county, cc, mc])
    const monthly = useQueryState<MonthlyRow>({ db: monthlyDb, query: monthlyQueryStr, init: [] })
    const monthlyRowsAll = monthly.data

    // Section-scoped filters (NjspSection): year-range + victim-type subset.
    // The victim-type subset drives which `row[t]` values get summed below.
    const filters = usePageFilters()
    const yearRange = filters?.yearRangeActive ? filters.yearRange : null
    const selectedTypes = filters?.selectedTypes ?? VICTIM_TYPES
    const monthlyRows = useMemo(
        () => yearRange ? monthlyRowsAll.filter(r => r.year >= yearRange[0] && r.year <= yearRange[1]) : monthlyRowsAll,
        [monthlyRowsAll, yearRange],
    )

    // Derive year from active trace name
    const activeYear = useMemo(() => {
        if (!activeTrace) return null
        const match = activeTrace.match(/'(\d{2})/)
        return match ? 2000 + parseInt(match[1]) : null
    }, [activeTrace])

    const allSelected = selectedTypes.length === VICTIM_TYPES.length
    const typeTitlePhrase = victimTypeTitlePhrase(selectedTypes)

    // Build plot data
    const { data, layout } = useMemo(() => {
        if (!monthlyRows.length) {
            return { data: [], layout: {} as Partial<Layout> }
        }

        // Determine which months are complete (current month is incomplete)
        const now = new Date()
        const currentYear = now.getFullYear()
        const currentMonth = now.getMonth() + 1  // 1-indexed

        const isMonthComplete = (year: number, month: number) => {
            if (year < currentYear) return true
            if (year === currentYear && month < currentMonth) return true
            return false
        }

        // Group data by year, only including complete months
        const yearData = new Map<number, Map<number, MonthlyRow>>()
        for (const row of monthlyRows) {
            if (!isMonthComplete(row.year, row.month)) continue
            if (!yearData.has(row.year)) {
                yearData.set(row.year, new Map())
            }
            yearData.get(row.year)!.set(row.month, row)
        }

        // Sort years ascending
        const years = Array.from(yearData.keys()).sort((a, b) => a - b)
        if (!years.length) {
            return { data: [], layout: {} as Partial<Layout> }
        }

        const minYear = Math.min(...years)
        const maxYear = Math.max(...years) + 1

        // Compute bar values: sum of selected victim types (or total fatalities if all selected)
        const getValue = (row: MonthlyRow): number => {
            if (allSelected) return row.fatalities
            return selectedTypes.reduce((sum, t) => sum + row[t], 0)
        }

        // Each month's highest count, and the latest year that reached it (ties label once)
        const highs = MONTH_NAMES.map((_, i) => {
            let best: { year: number, value: number } | null = null
            for (const year of years) {
                const row = yearData.get(year)!.get(i + 1)
                const value = row ? getValue(row) : 0
                if (value > 0 && (!best || value >= best.value)) best = { year, value }
            }
            return best
        })

        // Build traces (one bar trace per year). Active-trace styling
        // (width/zorder/text labels) is declared via pltly's `activeStyle`
        // prop on the wrapper — pltly applies it via Plotly.restyle so
        // hovering doesn't trigger a Plotly.react redraw of all 25 traces.
        const traces: Trace[] = years.map((year, idx) => {
            const monthData = yearData.get(year)!
            const t = (year - minYear) / (maxYear - minYear)
            const color = getColorAt(colorScale, t)

            const isCurrentYear = year === currentYear
            const values = MONTH_NAMES.map((_, i) => {
                const month = i + 1
                const row = monthData.get(month)
                if (row) return getValue(row)
                if (isCurrentYear && month >= currentMonth) return null
                return 0
            })

            const trace: any = {
                type: "bar",
                name: `'${String(year).slice(2)}`,
                x: MONTH_NAMES,
                y: values,
                marker: {
                    color,
                    line: { color: 'transparent', width: 0 },
                },
                legendrank: idx,
                hovertemplate: `%{y}<extra>'${String(year).slice(2)}</extra>`,
                cliponaxis: false,
                textposition: 'outside',
                textfont: { color: plotColors.textColor, size: 11 },
                textangle: 0,
                constraintext: 'none',
                // Over the month's tallest bar, wider than the bar
                ...(labelMode === 'highs' && {
                    text: values.map((v, i) => highs[i]?.year === year ? `${v}<br>'${String(year).slice(2)}` : ''),
                }),
                // Bottom to top over each bar; where two overlap, the earlier year's gives way (`bartextpriority`)
                ...(labelMode === 'all' && {
                    text: values.map(v => v ? String(v) : ''),
                    textangle: -90,
                    textfont: { color: plotColors.textColor, size: 9 },
                }),
            }

            return trace as Trace
        })

        // Each month's mean over the years shown, flat across its bars; or its trailing n-year mean over each year's
        // bar, where years before the first drawn one count (a year range filter doesn't shorten the lines). A year
        // with no rows had no deaths.
        let shapes: Partial<ShapeLayout>[] = []
        if (avgMode !== 'off') {
            const values = new Map<number, (number | null)[]>()
            const firstYear = Math.min(...monthlyRowsAll.map(r => r.year))
            for (let year = firstYear; year <= currentYear; year++) {
                values.set(year, MONTH_NAMES.map((_, i) => isMonthComplete(year, i + 1) ? 0 : null))
            }
            for (const row of monthlyRowsAll) {
                if (isMonthComplete(row.year, row.month)) values.get(row.year)![row.month - 1] = getValue(row)
            }
            const opts = { bargap: BARGAP, color: avgColors(isDark).line, underlay: { color: avgColors(isDark).underlay, width: 4 } }
            if (avgMode === 'all') {
                const means = monthMeans(values, years)
                shapes = monthMeanShapes(means, opts)
                // The month's mean, in the hover box's title (an invisible trace; see `hoverplacement`)
                traces.push({
                    type: "scatter",
                    mode: "markers",
                    name: "Average",
                    showlegend: false,
                    x: MONTH_NAMES,
                    y: means,
                    marker: { size: 0 },
                    hoverplacement: 'title',
                    hovertemplate: `avg %{y:.1f}<extra></extra>`,
                } as Trace)
            } else {
                const window = Number(avgMode)
                const avgs = trailingMonthAvgs(values, years, window)
                shapes = monthAvgShapes(avgs, years, opts)
                // Each year's row in the hover box: its value, then its trailing average
                traces.forEach((trace, idx) => {
                    const year = years[idx]
                    ;(trace as any).customdata = avgs.map(({ points }) => {
                        const avg = points.find(pt => pt.year === year)?.avg
                        return avg === undefined ? '' : ` (${window}-yr avg ${avg.toFixed(1)})`
                    })
                    ;(trace as any).hovertemplate = `%{y}%{customdata}<extra>'${String(year).slice(2)}</extra>`
                })
            }
        }

        // Increase bottom margin when legend is at bottom
        const bottomMargin = legendPosition === 'bottom' ? 80 : 40

        const layout: Partial<Layout> = {
            barmode: "group",
            bargap: BARGAP,
            shapes,
            showlegend: true,
            height: HEIGHT,
            margin: { t: labelMode === 'none' ? 0 : 30, b: bottomMargin, l: 0, r: 0 },
            ...(labelMode === 'all' && { annotationoverlap: 'hide', bartextpriority: 0 }),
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
                tickangle: -45,
                fixedrange: true,
            },
            yaxis: {
                automargin: true,
                tickfont: { color: plotColors.textColor },
                gridcolor: plotColors.gridColor,
                fixedrange: true,
                rangemode: "tozero",
            },
            legend: yearLegend(legendPosition, plotColors.textColor),
            dragmode: false,
        }

        return { data: traces, layout }
    }, [monthlyRows, monthlyRowsAll, colorScale, plotColors, isDark, legendPosition, selectedTypes, allSelected, avgMode, labelMode])


    if (!data.length) {
        if (monthly.loading) return <div style={{ height: HEIGHT }}>Loading...</div>
        return <EmptyRegion id={id} title="Fatalities by Month" label={regionLabel ?? (county ? `${county} County` : "NJ")} />
    }

    return (
        <div>
            <h2 id={id}><SectionLink id={id}>{typeTitlePhrase ? `${typeTitlePhrase} Fatalities` : 'Fatalities'} by Month</SectionLink></h2>
            <div className={css.subtitle}>{yearRange ? `${yearRange[0]}–${yearRange[1]}` : '2001–present'}{regionLabel ? ` · ${regionLabel}` : county ? ` · ${county} County` : ''}{' '}
                <PlotInfo source="njsp">
                    <p style={{ margin: 0 }}>Lines ("Avg", by the gear): each month's mean over the years shown, or its mean over the 3, 5 or 10 years up to each year, over that year's bar.</p>
                    <p style={{ margin: '0.5em 0 0' }}>Labels: "highs", each month's worst year, with its count; "all", every bar's count, as many as fit without overlapping (later years first).</p>
                </PlotInfo>
            </div>
            <PlotWrapper
                id={id}
                data={data}
                layout={layout}
                onActiveTrace={setActiveTrace}
                activeStyle={(t: any) => ({
                    width: 0.25,
                    zorder: 100,
                    text: (t.y as Array<number | null> | undefined)?.map(v => v && v > 0 ? `<b>${v}</b>` : '') ?? '',
                    textposition: 'outside',
                    textfont: { color: plotColors.textColor, size: 14 },
                    textangle: 0,
                    constraintext: 'none',
                })}
            />
            <ControlsGear
                open={controlsOpen}
                onToggle={setControlsOpen}
                extra={<span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.8em', fontSize: 13 }}>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4em', opacity: avgMode === 'off' ? 0.6 : 1 }}>
                        <span style={{ display: 'inline-block', width: 18, height: 2, background: avgColors(isDark).line, boxShadow: `0 0 0 1px ${avgColors(isDark).underlay}` }} />
                        Avg
                        <select value={avgMode} onChange={e => setAvgMode(e.target.value as AvgMode)} style={selectStyle}>
                            {AVG_MODES.map(m => <option key={m} value={m}>{AVG_LABELS[m]}</option>)}
                        </select>
                    </label>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4em' }}>
                        Labels
                        <select value={labelMode} onChange={e => setLabelMode(e.target.value as LabelMode)} style={selectStyle}>
                            {LABEL_MODES.map(m => <option key={m} value={m}>{LABEL_LABELS[m]}</option>)}
                        </select>
                    </label>
                </span>}
                bottomLegend={legendPosition === 'bottom'}
            >
                <div>
                    <label style={{ marginRight: '0.5em' }}>Colors:</label>
                    <select
                        value={colorScaleName}
                        onChange={e => setColorScaleName(e.target.value as ColorScaleName)}
                        style={{
                            padding: '2px 6px',
                            borderRadius: '4px',
                            border: '1px solid var(--border-primary)',
                            background: 'var(--bg-secondary)',
                            color: 'var(--text-primary)',
                            fontSize: '12px',
                        }}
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
                        style={{
                            padding: '2px 6px',
                            borderRadius: '4px',
                            border: '1px solid var(--border-primary)',
                            background: 'var(--bg-secondary)',
                            color: 'var(--text-primary)',
                            fontSize: '12px',
                        }}
                    >
                        <option value="bottom">Bottom</option>
                        <option value="right">Right</option>
                    </select>
                </div>
            </ControlsGear>
        </div>
    )
}
