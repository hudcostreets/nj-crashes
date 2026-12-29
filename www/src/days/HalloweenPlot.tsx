/** The days around Halloween, averaged over years: aligned on Oct 31 itself, or on the last Saturday of October (the
 *  Saturday on or before it, when parties tend to be). Each day is a ratio to the same weekday in the 4 weeks either
 *  side by default, so a busy weekday doesn't look like a spike (`specs/day-of-year-views.md`). */
import { useMemo } from "react"
import type { Layout, Trace } from "pltly/svg"
import PlotWrapper from "@/src/lib/plot-wrapper"
import { type PlotColors, themedHoverLabel } from "@/src/hooks/usePlotColors"
import { daysAround, ratiosAround, type Series } from "./data"
import { epochDay, fromEpochDay, MONTHS, weekday, WEEKDAYS } from "./dates"
import { fmtVal } from "./DaysHeatmap"

export type HalloweenAlign = "date" | "sat"
export const HALLOWEEN_ALIGN_LABELS: Record<HalloweenAlign, string> = { date: "Oct 31", sat: "The last Saturday of October" }
export type HalloweenMeasure = "ratio" | "count"
export const HALLOWEEN_MEASURE_LABELS: Record<HalloweenMeasure, string> = { ratio: "vs. the same weekday nearby", count: "Per day" }

const SPAN = 14
const halloween = (y: number) => epochDay(y, 10, 31)
/** The last Saturday of October: Oct 31 itself when it's a Saturday, else the one before (Oct 25–30). */
export const halloweenSaturday = (y: number) => {
    const e = halloween(y)
    return e - (weekday(e) + 1) % 7
}

const pct = (r: number) => `${r >= 1 ? "+" : "−"}${Math.round(Math.abs(r - 1) * 100)}%`

export default function HalloweenPlot({ series, align, measure, unitLabel, isDark, colors }: {
    series: Series
    align: HalloweenAlign
    measure: HalloweenMeasure
    unitLabel: string
    isDark: boolean
    colors: PlotColors
}) {
    const { data, layout, caption } = useMemo(() => {
        const years: number[] = []
        for (let y = series.y0; y <= series.y1; y++) years.push(y)
        const anchor = align === "date" ? halloween : halloweenSaturday
        const counts = daysAround(series, years, anchor, SPAN)
        const ratios = ratiosAround(series, years, anchor, SPAN)
        // Ratios: bars up or down from 100%
        const ys = measure === "ratio" ? ratios.means.map(r => 100 * (r - 1)) : counts.means
        const used = counts.years
        const xs = ys.map((_, i) => i - SPAN)
        const label = (i: number) => {
            if (align === "date") {
                const { m, d } = fromEpochDay(halloween(2001) + i)
                return `${MONTHS[m - 1]} ${d}`
            }
            return i === 0 ? "Sat" : `${WEEKDAYS[((6 + i) % 7 + 7) % 7]} ${i > 0 ? "+" : "−"}${Math.abs(i)}`
        }
        const base = isDark ? "#338ced" : "#257de0", hi = isDark ? "#e76624" : "#f47230"
        const span = `${used[0]}–${used[used.length - 1]} avg`
        const bars: Partial<Trace> = {
            type: "bar",
            name: unitLabel,
            x: xs.map(label),
            y: ys,
            ...measure === "ratio" ? { base: 100 } : {},
            marker: { color: xs.map(x => x === 0 ? hi : base) },
            hovertext: xs.map((_, i) =>
                `${fmtVal(counts.means[i])} ${unitLabel} a day (${span})` +
                (isNaN(ratios.means[i]) ? "" : `<br>${pct(ratios.means[i])} vs. the same weekday, 4 weeks either side`)),
            hovertemplate: "%{hovertext}<extra></extra>",
            showlegend: false,
        } as Partial<Trace>
        const mean = counts.means.reduce((a, b) => a + b, 0) / counts.means.length
        const ref = measure === "ratio" ? 100 : mean
        const layout: Layout = {
            height: 320,
            margin: { t: 10, r: 30, b: 30, l: 45 },
            plot_bgcolor: colors.plotBg,
            paper_bgcolor: colors.paperBg,
            font: { color: colors.textColor },
            hovermode: "x unified",
            hoverlabel: themedHoverLabel(colors, isDark),
            bargap: 0.15,
            xaxis: {
                type: "category",
                tickmode: "array",
                tickvals: xs.filter(x => x % 7 === 0).map(label),
                zeroline: false,
                showgrid: false,
            },
            yaxis: { gridcolor: colors.gridColor, zeroline: false, ...measure === "ratio" ? { ticksuffix: "%" } : { rangemode: "tozero" } },
            shapes: [
                { type: "line", xref: "paper", yref: "y", x0: 0, x1: 1, y0: ref, y1: ref, line: { color: colors.textColor, width: 1, dash: "dot" } },
            ],
        } as Layout
        const r0 = ratios.means[SPAN]
        const caption = isNaN(r0) ? "" :
            `${align === "date" ? "Oct 31" : "The last Saturday of October"}: ${pct(r0)} vs. the same weekday in the 4 weeks either side (${used.length} years, ${used[0]}–${used[used.length - 1]}).`
        return { data: [bars] as Trace[], layout, caption }
    }, [series, align, measure, unitLabel, isDark, colors])

    return <>
        <PlotWrapper data={data} layout={layout} disableSolo />
        {caption && <p style={{ fontSize: "0.85em", opacity: 0.8 }}>{caption}</p>}
    </>
}
