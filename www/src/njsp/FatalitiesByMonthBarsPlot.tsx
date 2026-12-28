import { useCallback, useMemo, useState } from "react"
import { useResetSolo } from "@/src/lib/ResetSoloContext"
import { trailingGroupMeans, type GroupMeansLayout, type Layout, type Trace } from "pltly/svg"
import { labelCoverageOptions, type LabelCoverage } from "pltly/core"
import { barLabels } from "pltly/plotly"
import { useTheme } from "pltly/react/svg"
import { useDb, useQueryState } from "@/src/lib/DuckDbContext"
import { EmptyRegion } from "./EmptyRegion"
import { useRegisteredParquetDb } from "@/src/tableData"
import { MonthlyParquet } from "@/src/paths"
import PlotWrapper from "@/src/lib/plot-wrapper"
import { PlotDataTable } from "pltly/react/svg"
import { PlotInfo } from "@/src/icons"
import { usePlotColors } from "@/src/hooks/usePlotColors"
import { useSessionStorage } from "@/src/lib/useSessionStorage"
import { COLORSCALES, ColorScaleName, getColorAt } from "@/src/lib/colorscales"
import { ControlsGear } from "@/src/components/ControlsGear"
import { usePageFilters, YEAR_RANGE_DEFAULT } from "@/src/PageFiltersContext"
import { VICTIM_TYPES, victimTypeTitlePhrase, type VictimType } from "./victim-types"
import css from "./plot.module.scss"
import { SectionLink } from "use-prms/sections"
import { isPhoneWidth } from "@/src/lib/phone"
import { yearLegend } from "./yearLegend"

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
/** `lo`…`hi`, inclusive; empty when `hi < lo`. */
const range = (lo: number, hi: number) => Array.from({ length: Math.max(0, hi - lo + 1) }, (_, i) => lo + i)

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** Lines over each month's bars: its mean over the years shown (flat), or its trailing n-year mean at each year */
const AVG_MODES = ['all', '10', '5', '3', 'off'] as const
type AvgMode = typeof AVG_MODES[number]
const AVG_LABELS: Record<AvgMode, string> = { all: 'all years', 10: '10-yr', 5: '5-yr', 3: '3-yr', off: 'off' }
/** Bar labels: none (the hovered year's still show), each month's highest year (count and year), or every bar's
 *  count, as many as fit without overlapping (later years first): pltly's `barLabels` */
const LABEL_MODES = labelCoverageOptions('group').map(o => o.coverage)
type LabelMode = LabelCoverage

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

        // Every year in range, through this one: a year with no rows had no deaths (the State Police data covers every
        // town). Trailing means' windows count traces, so they span calendar years.
        if (!yearData.size) {
            return { data: [], layout: {} as Partial<Layout> }
        }
        const [y0, y1] = yearRange ?? YEAR_RANGE_DEFAULT
        const years = range(y0, Math.min(y1, currentYear))

        const minYear = Math.min(...years)
        const maxYear = Math.max(...years) + 1

        // Compute bar values: sum of selected victim types (or total fatalities if all selected)
        const getValue = (row: MonthlyRow): number => {
            if (allSelected) return row.fatalities
            return selectedTypes.reduce((sum, t) => sum + row[t], 0)
        }

        // Build traces (one bar trace per year). Active-trace styling
        // (width/zorder/text labels) is declared via pltly's `activeStyle`
        // prop on the wrapper — pltly applies it via Plotly.restyle so
        // hovering doesn't trigger a Plotly.react redraw of all 25 traces.
        const yearValues = years.map(year => MONTH_NAMES.map((_, i) => {
            const month = i + 1
            const row = yearData.get(year)?.get(month)
            if (row) return getValue(row)
            if (year === currentYear && month >= currentMonth) return null
            return 0
        }))
        // `highs`: each month's highest year, its count over its name ("82<br>'21"; ties: the later year). `all`: every
        // bar's count, turned; where they overlap, they shrink to 7px, then the earlier year's give way.
        const labels = barLabels(
            years.map((year, idx) => ({ name: `'${String(year).slice(2)}`, values: yearValues[idx] })),
            labelMode,
            { format: String, minSize: 7 },
        )
        const traces: Trace[] = years.map((year, idx) => {
            const t = (year - minYear) / (maxYear - minYear)
            const color = getColorAt(colorScale, t)
            const values = yearValues[idx]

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
                ...labels.traces[idx],
                textfont: { ...labels.traces[idx].textfont, color: plotColors.textColor, shadow: 'auto' },
            }

            return trace as Trace
        })

        // pltly's `groupmeans`: each month's mean over the years shown, flat across its bars, in the hover box's title;
        // or each year's trailing n-year mean, a point over its bar, joined across the years. The n - 1 years before
        // the first shown count, as hidden traces, so a year range filter doesn't shorten the lines.
        let groupmeans: GroupMeansLayout | undefined
        let data: Trace[] = traces
        if (avgMode !== 'off') {
            const { line, underlay } = avgColors(isDark)
            const lines = { line: { color: line, width: 2, opacity: 1 }, underlay: { color: underlay, width: 4, opacity: 1 } }
            if (avgMode === 'all') {
                groupmeans = { ...lines, hovertemplate: 'avg %{groupmean:.1f}' }
            } else {
                const window = Number(avgMode)
                const firstYear = Math.min(...monthlyRowsAll.map(r => r.year))
                const before = range(Math.max(firstYear, years[0] - window + 1), years[0] - 1)
                const priorValues = new Map<number, (number | null)[]>(before.map(year => [
                    year, MONTH_NAMES.map((_, i) => isMonthComplete(year, i + 1) ? 0 : null),
                ]))
                for (const row of monthlyRowsAll) {
                    const vs = priorValues.get(row.year)
                    if (vs && isMonthComplete(row.year, row.month)) vs[row.month - 1] = getValue(row)
                }
                const prior: Trace[] = before.map(year => ({
                    type: "bar",
                    name: `'${String(year).slice(2)}`,
                    x: MONTH_NAMES,
                    y: priorValues.get(year)!,
                    visible: 'legendonly',
                    showlegend: false,
                } as Trace))
                data = [...prior, ...traces]
                groupmeans = { ...lines, window }
                // Each year's row in the hover box: its value, then its trailing mean (where it has one)
                const means = trailingGroupMeans(data, window)
                means.slice(prior.length).forEach(({ means: ms }, idx) => {
                    const trace = traces[idx] as any
                    trace.customdata = ms.map(m => m === null ? '' : ` (${window}-yr avg ${m.toFixed(1)})`)
                    trace.hovertemplate = `%{y}%{customdata}<extra>${trace.name}</extra>`
                })
            }
        }

        // Increase bottom margin when legend is at bottom
        const bottomMargin = legendPosition === 'bottom' ? 80 : 40

        const layout: Partial<Layout> = {
            barmode: "group",
            bargap: BARGAP,
            ...groupmeans && { groupmeans },
            showlegend: true,
            height: HEIGHT,
            margin: { t: labels.room, b: bottomMargin, l: 0, r: 0 },
            ...labels.layout,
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

        return { data, layout }
    }, [monthlyRows, monthlyRowsAll, yearRange, colorScale, plotColors, isDark, legendPosition, selectedTypes, allSelected, avgMode, labelMode])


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
                    <p style={{ margin: '0.5em 0 0' }}>Labels: "highs", each month's worst year, with its count; "all", every bar's count, as many as fit without overlapping: crowded ones shrink, then earlier years give way to later ones.</p>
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
                            {LABEL_MODES.map(m => <option key={m} value={m}>{m}</option>)}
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
            <PlotDataTable
                data={data}
                layout={layout}
                name={`${typeTitlePhrase ? `${typeTitlePhrase} fatalities` : 'Fatalities'} by month ${regionLabel ?? county ?? 'NJ'}`}
                xLabel="Month"
            />
        </div>
    )
}
