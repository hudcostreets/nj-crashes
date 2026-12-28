/** The days around Halloween, averaged over years: aligned on Oct 31 itself, or on the Saturday nearest it (when the
 *  parties are), so that Saturday's bar compares with the Saturdays a week or two away (`specs/day-of-year-views.md`). */
import { useMemo } from "react"
import type { Layout, Trace } from "pltly/svg"
import PlotWrapper from "@/src/lib/plot-wrapper"
import type { PlotColors } from "@/src/hooks/usePlotColors"
import { daysAround, type Series } from "./data"
import { epochDay, fromEpochDay, MONTHS, weekday, WEEKDAYS } from "./dates"
import { fmtVal } from "./DaysHeatmap"

export type HalloweenAlign = "date" | "sat"
export const HALLOWEEN_ALIGN_LABELS: Record<HalloweenAlign, string> = { date: "Oct 31", sat: "The Saturday nearest it" }

const SPAN = 14
const halloween = (y: number) => epochDay(y, 10, 31)
/** The Saturday nearest Oct 31 (Oct 28 – Nov 3). */
export const halloweenSaturday = (y: number) => {
    const e = halloween(y)
    const back = (weekday(e) + 1) % 7  // days since the last Saturday
    return back <= 3 ? e - back : e + 7 - back
}

export default function HalloweenPlot({ series, align, unitLabel, isDark, colors }: {
    series: Series
    align: HalloweenAlign
    unitLabel: string
    isDark: boolean
    colors: PlotColors
}) {
    const { data, layout } = useMemo(() => {
        const years: number[] = []
        for (let y = series.y0; y <= series.y1; y++) years.push(y)
        const anchor = align === "date" ? halloween : halloweenSaturday
        const { means, years: used } = daysAround(series, years, anchor, SPAN)
        const xs = means.map((_, i) => i - SPAN)
        const label = (i: number) => {
            if (align === "date") {
                const { m, d } = fromEpochDay(halloween(2001) + i)
                return `${MONTHS[m - 1]} ${d}`
            }
            return i === 0 ? "Sat" : `${WEEKDAYS[((6 + i) % 7 + 7) % 7]} ${i > 0 ? "+" : ""}${i}`
        }
        const base = isDark ? "#338ced" : "#257de0", hi = isDark ? "#e76624" : "#f47230"
        const mean = means.reduce((a, b) => a + b, 0) / means.length
        const bars: Partial<Trace> = {
            type: "bar",
            name: unitLabel,
            x: xs,
            y: means,
            marker: { color: xs.map(x => x === 0 ? hi : base) },
            hovertext: means.map((v, i) =>
                `<b>${align === "date" ? label(xs[i]) : `${label(xs[i])} days from the Saturday nearest Halloween`}</b>` +
                `<br>${fmtVal(v)} ${unitLabel} a day (${used[0]}–${used[used.length - 1]} avg)` +
                `<br>${Math.round(100 * v / mean)}% of the ${2 * SPAN + 1}-day average`),
            hovertemplate: "%{hovertext}<extra></extra>",
            showlegend: false,
        } as Partial<Trace>
        const layout: Layout = {
            height: 320,
            margin: { t: 10, r: 30, b: 30, l: 40 },
            plot_bgcolor: colors.plotBg,
            paper_bgcolor: colors.paperBg,
            font: { color: colors.textColor },
            hovermode: "closest",
            bargap: 0.15,
            xaxis: {
                tickmode: "array",
                tickvals: xs.filter(x => x % 7 === 0),
                ticktext: xs.filter(x => x % 7 === 0).map(label),
                zeroline: false,
                showgrid: false,
            },
            yaxis: { gridcolor: colors.gridColor, zeroline: false, rangemode: "tozero" },
            shapes: [
                { type: "line", xref: "paper", yref: "y", x0: 0, x1: 1, y0: mean, y1: mean, line: { color: colors.textColor, width: 1, dash: "dot" } },
            ],
        } as Layout
        return { data: [bars] as Trace[], layout }
    }, [series, align, unitLabel, isDark, colors])

    return <PlotWrapper data={data} layout={layout} disableSolo />
}
