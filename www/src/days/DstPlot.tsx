/** The weeks around a DST switch, by time of day: each year aligned on its own switch (the Sunday it happens), each
 *  band's weekly totals as a share of the 4 weeks before; or each day, as a share of its weekday in those 4 weeks, with
 *  a 7-day average. Falling back puts the evening commute in the dark, so the evening band should step up at the
 *  switch, and the morning one down (`specs/day-of-year-views.md`). */
import { useMemo } from "react"
import type { Layout, Trace } from "pltly/svg"
import { useContainerWidth } from "pltly/react/svg"
import PlotWrapper from "@/src/lib/plot-wrapper"
import { type PlotColors } from "@/src/hooks/usePlotColors"
import { dailySeries, dayRatiosAround, type DayQuery, type DayRow, trailingMean, weeksAround } from "./data"
import { dstEnd, dstStart, fmtDay } from "./dates"
import { HOURS, hoursLabel } from "./query"
import { fmtVal } from "./DaysHeatmap"

const { round } = Math

export type Switch = "end" | "start"
export type DstUnit = "week" | "day"
export const DST_UNIT_LABELS: Record<DstUnit, string> = { week: "Week", day: "Day (7-day avg.)" }
export type Era = "2007" | "2001" | "all"
export const ERA_LABELS: Record<Era, string> = { "2007": "2007–", "2001": "2001–06", all: "All" }
const eraYears = (era: Era, y0: number, y1: number) => {
    const ys: number[] = []
    for (let y = y0; y <= y1; y++) if (era === "all" || (era === "2007") === (y >= 2007)) ys.push(y)
    return ys
}

/** Categorical slots 1–5 (dataviz palette), light / dark. */
const BAND_COLORS = [["#257de0", "#338ced"], ["#f47230", "#e76624"], ["#00b894", "#00a888"], ["#f2a600", "#d28e05"], ["#ee7fac", "#e24d8b"]]
const WEEKS = 4
/** Days mode: a trailing average over each day and the 6 before */
const AVG = 7

export default function DstPlot({ rows, q, which, era, unit = "week", isDark, colors }: {
    rows: readonly DayRow[]
    q: DayQuery
    which: Switch
    era: Era
    unit?: DstUnit
    isDark: boolean
    colors: PlotColors
}) {
    // On a phone: the legend in 2 columns, not 3
    const { ref, width } = useContainerWidth()
    const narrow = width > 0 && width < 600
    const { data, layout, nYears } = useMemo(() => {
        const anchor = which === "end" ? dstEnd : dstStart
        const bands = HOURS.slice(1)
        const byDay = unit === "day"
        const xs = byDay
            ? Array.from({ length: 7 * (2 * WEEKS + 1) }, (_, i) => i - 7 * WEEKS)
            : Array.from({ length: 2 * WEEKS + 1 }, (_, i) => i - WEEKS)
        let nYears = 0
        const traces: Partial<Trace>[] = []
        const lines: [string, [number, number], string, number][] = [
            ...bands.map((b, i) => [hoursLabel(b), b.hours, BAND_COLORS[i][isDark ? 1 : 0], 2] as [string, [number, number], string, number]),
            ["All day", [0, 24], isDark ? "#9c9c9c" : "#666666", 3],
        ]
        for (const [name, hours, color, width] of lines) {
            const s = dailySeries(rows, q, [hours])
            if (!s) continue
            if (byDay) {
                const { ratios, years } = dayRatiosAround(s, eraYears(era, s.y0, s.y1), anchor, WEEKS, AVG - 1)
                nYears = years.length
                const avg = trailingMean(ratios, AVG).slice(AVG - 1), daily = ratios.slice(AVG - 1)
                const dash = name === "All day" ? { dash: "dot" as const } : {}
                traces.push(
                    {
                        type: "scatter", mode: "lines", x: xs, y: daily.map(r => 100 * r), legendgroup: name, showlegend: false,
                        line: { color, width: 1, ...dash }, opacity: 0.35, hoverinfo: "skip",
                    },
                    {
                        type: "scatter", mode: "lines", name, legendgroup: name, x: xs, y: avg.map(r => 100 * r),
                        line: { color, width, ...dash },
                        hovertext: avg.map((r, i) => `${name}: ${round(100 * r)}% (that day ${round(100 * daily[i])}%)`),
                        hovertemplate: "%{hovertext}<extra></extra>",
                    },
                )
                continue
            }
            const { totals, years } = weeksAround(s, eraYears(era, s.y0, s.y1), anchor, WEEKS)
            nYears = years.length
            const before = totals.slice(0, WEEKS).reduce((a, b) => a + b, 0) / WEEKS
            if (!before) continue
            traces.push({
                type: "scatter",
                mode: "lines+markers",
                name,
                x: xs,
                y: totals.map(t => 100 * t / before),
                line: { color, width, ...name === "All day" ? { dash: "dot" } : {} },
                marker: { size: 6, color },
                hovertext: totals.map(t => `${name}: ${round(100 * t / before)}% (${fmtVal(t / years.length)} a week)`),
                hovertemplate: "%{hovertext}<extra></extra>",
            } as Partial<Trace>)
        }
        const example = anchor(2024)
        // Days: the hover box's title names that day around 2024's switch (and its weekday)
        if (byDay) traces.push({
            type: "scatter", mode: "markers", x: xs, y: xs.map(() => 100), marker: { size: 0, opacity: 0 }, showlegend: false,
            hoverplacement: "title", hovertext: xs.map(i => `e.g. ${fmtDay(example + i)}`),
            hovertemplate: "%{hovertext}<extra></extra>",
        } as Partial<Trace>)
        const weekTicks = Array.from({ length: 2 * WEEKS + 1 }, (_, i) => i - WEEKS)
        const layout: Layout = {
            height: 380,
            margin: { t: 10, r: 15, b: 40, l: 45 },
            plot_bgcolor: colors.plotBg,
            paper_bgcolor: colors.paperBg,
            font: { color: colors.textColor },
            hovermode: "x unified",
            // Above the plot, in columns (2 on a phone, 3 wider), so nothing under the plot can run into it
            legend: { orientation: "h", x: 0, xanchor: "left", y: 1.02, yanchor: "bottom", entrywidth: narrow ? 0.5 : 0.33, entrywidthmode: "fraction", font: { size: 11 } },
            xaxis: {
                tickmode: "array",
                tickvals: byDay ? weekTicks.map(w => 7 * w) : weekTicks,
                ticktext: weekTicks.map(w => w === 0 ? "Switch" : `${w > 0 ? "+" : "−"}${Math.abs(w)}${byDay ? "w" : ""}`),
                ...byDay ? { unifiedhovertitle: { text: "Day %{x}" } } : {},
                title: {
                    text: byDay
                        ? `Days from the switch (e.g. ${fmtDay(example)})`
                        : `Weeks from the switch (e.g. ${fmtDay(example)})`,
                    font: { size: 11 },
                },
                zeroline: false,
                gridcolor: colors.gridColor,
            },
            yaxis: {
                ticksuffix: "%",
                gridcolor: colors.gridColor,
                zeroline: false,
            },
            shapes: [
                { type: "line", xref: "x", yref: "paper", x0: -0.5, x1: -0.5, y0: 0, y1: 1, line: { color: colors.textColor, width: 1, dash: "dash" } },
                { type: "line", xref: "paper", yref: "y", x0: 0, x1: 1, y0: 100, y1: 100, line: { color: colors.gridColor, width: 1 } },
            ],
        } as Layout
        return { data: traces as Trace[], layout, nYears }
    }, [rows, q, which, era, unit, isDark, colors, narrow])

    return <>
        <div ref={ref}><PlotWrapper data={data} layout={layout} /></div>
        <p style={{ fontSize: "0.85em", opacity: 0.8 }}>{nYears} years aligned on their own switch.</p>
    </>
}
