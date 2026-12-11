import React, { useMemo, useState } from "react"
import type { Layout, PlotData } from "plotly.js"
import { useDb, useQuery } from "@/src/lib/DuckDbContext"
import { useRegisteredParquetDb } from "@/src/tableData"
import { MonthlyParquet } from "@/src/paths"
import { fadeColor, useSoloTrace } from "pltly"
import PlotWrapper from "@/src/lib/plot-wrapper"
import { PlotInfo } from "@/src/icons"
import { usePlotColors } from "@/src/hooks/usePlotColors"
import css from "./plot.module.scss"
import { SectionLink } from "use-prms/sections"

const HEIGHT = 450

export type Props = {
    id?: string
    county?: string | null
    cc?: number | null
    mc?: number | null
    regionLabel?: string | null
}

type MonthlyRow = {
    date: string
    year: number
    month: number
    fatalities: number
    avg_12mo: number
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
    SELECT date, year, month, fatalities, avg_12mo
    FROM read_parquet('monthly')
    WHERE ${where}
    ORDER BY date
`
}

// Bar color
const BAR_COLOR = '#ba3853'

export function FatalitiesPerMonthPlot({ id = "per-month", county, cc = null, mc = null, regionLabel }: Props) {
    const db = useDb()
    const plotColors = usePlotColors()

    const [hoverTrace, setHoverTrace] = useState<string | null>(null)

    // Load monthly data
    const monthlyDb = useRegisteredParquetDb({ db, table: "monthly", url: MonthlyParquet })
    const monthlyQueryStr = useMemo(() => monthlyQueryFn(county ?? null, cc ?? null, mc ?? null), [county, cc, mc])
    const monthlyRows = useQuery<MonthlyRow>({ db: monthlyDb, query: monthlyQueryStr, init: [] })

    const TRACE_NAMES = useMemo(() => ['Fatalities', '12-mo avg'], [])
    const { activeTrace, onLegendClick, onLegendDoubleClick, resetSolo } = useSoloTrace(TRACE_NAMES, hoverTrace)

    // Build plot data
    const { data, layout } = useMemo(() => {
        if (!monthlyRows.length) {
            return { data: [], layout: {} as Partial<Layout> }
        }

        // Filter out incomplete current month
        const now = new Date()
        const currentYear = now.getFullYear()
        const currentMonth = now.getMonth() + 1  // 1-indexed

        const isMonthComplete = (year: number, month: number) => {
            if (year < currentYear) return true
            if (year === currentYear && month < currentMonth) return true
            return false
        }

        const filteredRows = monthlyRows.filter(r => isMonthComplete(r.year, r.month))

        const dates = filteredRows.map(r => r.date)
        const fatalities = filteredRows.map(r => r.fatalities)
        // Only show 12-mo avg after 12 months of data (first 11 values are partial averages)
        const avg12mo = filteredRows.map((r, i) => i < 11 ? null : r.avg_12mo)

        const fatalitiesActive = activeTrace === 'Fatalities'
        const avgActive = activeTrace === '12-mo avg'
        const fatalitiesGreyed = activeTrace !== null && !fatalitiesActive
        const avgGreyed = activeTrace !== null && !avgActive

        const traces: PlotData[] = [
            // Bar trace for monthly fatalities
            {
                type: "bar",
                name: "Fatalities",
                x: dates,
                y: fatalities,
                marker: {
                    color: fatalitiesGreyed ? fadeColor(BAR_COLOR) : BAR_COLOR,
                    line: { color: 'transparent', width: 0 },
                },
                hovertemplate: `%{y} deaths<extra>Fatalities</extra>`,
            } as PlotData,
            // Line trace for 12-month rolling average
            {
                type: "scatter",
                mode: "lines",
                name: "12-mo avg",
                x: dates,
                y: avg12mo,
                line: {
                    color: avgGreyed ? fadeColor(plotColors.textColor) : plotColors.textColor,
                    width: avgActive ? 6 : (avgGreyed ? 2 : 4),
                },
                hovertemplate: `%{y:.1f}<extra>12-mo avg</extra>`,
            } as PlotData,
        ]

        const layout: Partial<Layout> = {
            showlegend: true,
            height: HEIGHT,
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
                tickangle: -45,
                tick0: "2001-01-01",
                dtick: "M12",
                tickformat: "'%y",
                hoverformat: "%b '%y",
                fixedrange: true,
            },
            yaxis: {
                automargin: true,
                tickfont: { color: plotColors.textColor },
                gridcolor: plotColors.gridColor,
                fixedrange: true,
                rangemode: "tozero",
            },
            legend: {
                font: { color: plotColors.textColor },
                orientation: 'h' as const,
                x: 0.5,
                xanchor: 'center' as const,
                y: -0.08,
                yanchor: 'top' as const,
            },
            dragmode: false,
        }

        return { data: traces, layout }
    }, [monthlyRows, activeTrace, plotColors])


    if (!data.length) {
        return <div style={{ height: HEIGHT }}>Loading...</div>
    }

    return (
        <div>
            <h2 id={id}><SectionLink id={id}>Fatalities per Month</SectionLink></h2>
            <div className={css.subtitle}>Fatalities, 2001–present{regionLabel ? ` · ${regionLabel}` : county ? ` · ${county} County` : ''}</div>
            <PlotWrapper
                id={id}
                data={data}
                layout={layout}

                onLegendClick={onLegendClick}
                onLegendDoubleClick={onLegendDoubleClick}
                onHoverTrace={setHoverTrace}
                onResetSolo={resetSolo}
            />
            <div className={css.plotToolbarCompact}>
                <PlotInfo source="njsp" />
            </div>
        </div>
    )
}
