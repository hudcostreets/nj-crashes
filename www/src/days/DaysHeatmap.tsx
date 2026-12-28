/** Days × years: a row per year, a column per day (or week) of the year, colored by a daily series' value, or by its
 *  ratio to a baseline (`specs/day-of-year-views.md`). Each year's moving days (DST switches, holidays) are marked on
 *  its row. */
import { useMemo } from "react"
import type { Layout, ShapeLayout, Trace } from "pltly/svg"
import { useContainerWidth } from "pltly/react/svg"
import { heatmap } from "pltly/svg/modules"
import PlotWrapper from "@/src/lib/plot-wrapper"
import type { PlotColors } from "@/src/hooks/usePlotColors"
import { type Align, type Bin, type Cell, colOf, gridCells, type Norm, numCols, type Series } from "./data"
import { epochDay, fmtDay, fmtSpan, MONTH_STARTS, MONTHS, MOVING_DAYS, weekCol } from "./dates"

const { floor, log2, max, min, round } = Math

const MODULES = [heatmap]

/** Sequential (one hue, light → dark on a light page, dark → light on a dark one) and diverging (blue below the
 *  baseline, red above, gray at it) scales, from the dataviz palette's blue ramp and red. */
const SEQ_LIGHT: [number, string][] = [[0, "#cce3fd"], [0.25, "#84b9f3"], [0.5, "#338ced"], [0.75, "#1b64be"], [1, "#0e3d7e"]]
const SEQ_DARK: [number, string][] = [[0, "#0e3d7e"], [0.25, "#1757ac"], [0.5, "#257de0"], [0.75, "#6aabf1"], [1, "#cce3fd"]]
const DIV_LIGHT: [number, string][] = [[0, "#1757ac"], [0.25, "#84b9f3"], [0.5, "#efefef"], [0.75, "#f29a9a"], [1, "#c42f30"]]
const DIV_DARK: [number, string][] = [[0, "#338ced"], [0.25, "#1f4f86"], [0.5, "#383838"], [0.75, "#8a3434"], [1, "#eb6263"]]

/** Marker colors for the moving days, from the categorical palette (not blue or red, which color the cells). */
export const MOVING_DAY_COLORS: Record<string, { light: string, dark: string }> = {
    "dst-end": { light: "#f47230", dark: "#e76624" },
    "dst-start": { light: "#00b894", dark: "#00a888" },
    "thanksgiving": { light: "#6a4ce2", dark: "#9887ef" },
    "memorial": { light: "#ee7fac", dark: "#e24d8b" },
    "labor": { light: "#008a17", dark: "#0aac23" },
}

/** Ratios color by their log: ½× and 2× sit equally far from 1×, at the scale's ends. */
const RATIO_TICKS: [number, string][] = [[0.5, "½×"], [2 / 3, "⅔×"], [1, "1×"], [1.5, "1.5×"], [2, "2×"]]

export const fmtVal = (v: number) =>
    v >= 100 ? round(v).toLocaleString() : v >= 10 ? v.toFixed(1) : v >= 1 ? v.toFixed(2) : v.toFixed(3)

const pctVs = (r: number) => `${r >= 1 ? "+" : "−"}${round(Math.abs(r - 1) * 100)}%`

export const NORM_BASE_LABEL: Record<Exclude<Norm, "count">, string> = {
    year: "its year's average",
    local: "the same weekdays, 4 weeks either side",
}

export type DaysHeatmapProps = {
    series: Series
    /** "crashes", "pedestrians killed or injured", … */
    unitLabel: string
    align: Align
    bin: Bin
    norm: Norm
    /** `MOVING_DAYS` keys to mark. */
    marks: string[]
    isDark: boolean
    colors: PlotColors
    rowPx?: number
}

export default function DaysHeatmap({ series, unitLabel, align, bin, norm, marks, isDark, colors, rowPx = 14 }: DaysHeatmapProps) {
    const { ref, width } = useContainerWidth()
    // Narrow: one-letter months (whole names would rotate into the text below), and a thinner colorbar.
    const narrow = width > 0 && width < 700
    const { data, layout } = useMemo(() => {
        const cells = gridCells(series, align, bin, norm)
        const years = cells.map((_, i) => series.y0 + i)
        const ncols = numCols(align, bin)
        const perDay = bin === "week" ? " a day" : ""

        // Moving days, per (year, column): named in the cell's hover, marked on its row.
        const marked = MOVING_DAYS.filter(md => marks.includes(md.key))
        const cellMarks = new Map<string, string[]>()
        for (const md of marked) {
            for (const y of years) {
                const e = md.date(y)
                const k = `${y}:${colOf(e, align, bin)}`
                cellMarks.set(k, [...cellMarks.get(k) ?? [], bin === "week" ? `${md.label} (${fmtDay(e)})` : md.label])
            }
        }

        const zOf = (c: Cell): number | null => {
            if (norm === "count") return c.value
            if (!c.base) return null
            return log2(max(c.value / c.base, 1 / 16))
        }
        const textOf = (c: Cell): string => {
            const when = c.e0 === c.e1 ? fmtDay(c.e0) : fmtSpan(c.e0, c.e1)
            const lines = [`<b>${when}</b>`, `${fmtVal(c.value)} ${unitLabel}${perDay}`]
            if (norm !== "count") {
                lines.push(c.base
                    ? `${pctVs(c.value / c.base)} vs. ${NORM_BASE_LABEL[norm]} (${fmtVal(c.base)})`
                    : `no baseline (${NORM_BASE_LABEL[norm]})`)
            }
            for (const m of cellMarks.get(`${c.y}:${c.col}`) ?? []) lines.push(m)
            return lines.join("<br>")
        }
        const z = cells.map(row => row.map(c => c ? zOf(c) : null))
        const hovertext = cells.map(row => row.map(c => c ? textOf(c) : ""))

        // Counts: the color range stops at the 99.5th percentile, so a few extreme days (storms, holidays) don't wash
        // out the rest.
        let zmin = 0, zmax = 1
        if (norm === "count") {
            const vals = cells.flat().filter((c): c is Cell => !!c).map(c => c.value).sort((a, b) => a - b)
            zmax = vals[min(vals.length - 1, floor(vals.length * 0.995))] || 1
        } else {
            zmin = -1
        }

        const heat: Partial<Trace> = {
            type: "heatmap",
            z,
            x: Array.from({ length: ncols }, (_, i) => i),
            y: years,
            hovertext,
            hovertemplate: "%{hovertext}<extra></extra>",
            colorscale: norm === "count" ? (isDark ? SEQ_DARK : SEQ_LIGHT) : (isDark ? DIV_DARK : DIV_LIGHT),
            zmin, zmax, zauto: false,
            ...norm === "count" ? {} : { zmid: 0 },
            hoverongaps: false,
            ygap: 1,
            colorbar: {
                thickness: narrow ? 6 : 10,
                len: 0.9,
                outlinewidth: 0,
                tickfont: { size: 10, color: colors.textColor },
                ...norm === "count" ? {} : {
                    tickmode: "array" as const,
                    tickvals: RATIO_TICKS.map(([r]) => log2(r)),
                    ticktext: RATIO_TICKS.map(([, t]) => t),
                },
            },
        } as Partial<Trace>

        const markTraces: Partial<Trace>[] = marked.map(md => ({
            type: "scatter",
            mode: "markers",
            name: md.label,
            x: years.map(y => colOf(md.date(y), align, bin)),
            y: years,
            marker: {
                symbol: "line-ns",
                size: rowPx - 2,
                line: { width: bin === "week" ? 3 : 2, color: MOVING_DAY_COLORS[md.key][isDark ? "dark" : "light"] },
            },
            hoverinfo: "skip",
            showlegend: true,
        }) as Partial<Trace>)

        // Month boundaries: one line down the grid by date; by weekday, a tick on each row where its month starts.
        const div = bin === "week" ? 7 : 1
        const line = { color: isDark ? "#191919" : "#ffffff", width: 1 }
        const shapes: Partial<ShapeLayout>[] = []
        if (align === "date") {
            for (const c of MONTH_STARTS.slice(1, -1)) {
                shapes.push({ type: "line", xref: "x", yref: "paper", x0: c / div - 0.5, x1: c / div - 0.5, y0: 0, y1: 1, line })
            }
        } else {
            for (const y of years) {
                for (let m = 2; m <= 12; m++) {
                    const x = weekCol(epochDay(y, m, 1)) / div - 0.5
                    shapes.push({ type: "line", xref: "x", yref: "y", x0: x, x1: x, y0: y - 0.5, y1: y + 0.5, line })
                }
            }
        }
        // Month labels at their middles (by weekday, where they fall in an average year: Jan 1 on a Wednesday).
        const shift = align === "date" ? 0 : 3
        const tickvals = MONTHS.map((_, i) => ((MONTH_STARTS[i] + MONTH_STARTS[i + 1]) / 2 + shift) / div - 0.5)

        const layout: Layout = {
            height: years.length * rowPx + 70,
            margin: { t: 30, r: 10, b: 24, l: narrow ? 32 : 40 },
            plot_bgcolor: colors.plotBg,
            paper_bgcolor: colors.paperBg,
            font: { color: colors.textColor },
            hovermode: "closest",
            showlegend: marked.length > 0,
            legend: { orientation: "h", x: 0, y: 1, yanchor: "bottom", font: { size: 11 } },
            xaxis: {
                range: [-0.5, ncols - 0.5],
                tickmode: "array",
                tickvals,
                ticktext: narrow ? MONTHS.map(m => m[0]) : MONTHS,
                tickangle: 0,
                showgrid: false,
                zeroline: false,
                tickfont: { size: 11 },
            },
            yaxis: {
                range: [years[0] - 0.5, years[years.length - 1] + 0.5],
                dtick: years.length > 16 ? 2 : 1,
                showgrid: false,
                zeroline: false,
                tickfont: { size: 10 },
            },
            shapes,
        } as Layout
        return { data: [heat, ...markTraces] as Trace[], layout }
    }, [series, unitLabel, align, bin, norm, marks, isDark, colors, rowPx, narrow])

    return <div ref={ref}><PlotWrapper data={data} layout={layout} modules={MODULES} disableSolo /></div>
}
