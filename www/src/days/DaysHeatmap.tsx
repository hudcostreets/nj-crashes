/** Days × years: a row per year, a column per day (or week) of the year, colored by a daily series' value, or by its
 *  ratio to a baseline (`specs/day-of-year-views.md`). Columns are dates, weekdays, or days from a moving day (a DST
 *  switch, a holiday), and each year's moving days are marked on its row, above and below the cell so its color shows. */
import { useCallback, useMemo } from "react"
import type { Layout, ShapeLayout, Trace } from "pltly/svg"
import { useContainerWidth } from "pltly/react/svg"
import type { LegendTipFn } from "pltly/interaction"
import { heatmap } from "pltly/svg/modules"
import PlotWrapper from "@/src/lib/plot-wrapper"
import { type PlotColors } from "@/src/hooks/usePlotColors"
import { type Align, alignedOn, type Bin, type Cell, colIn, gridCells, HALF_DAYS, HALF_WEEKS, monthTicks, type Norm, numCols, type Series } from "./data"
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
    "halloween": { light: "#f2a600", dark: "#d28e05" },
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

export type DaysAxis = "months" | "weeks"
export const DAYS_AXES: DaysAxis[] = ["months", "weeks"]

export type DaysHeatmapProps = {
    series: Series
    /** "crashes", "pedestrians killed or injured", … */
    unitLabel: string
    align: Align
    bin: Bin
    norm: Norm
    /** `MOVING_DAYS` keys to mark, and their changes (a legend item's swatch, "Hide all" / "Show all"). */
    marks: string[]
    setMarks: (marks: string[]) => void
    /** A mark to highlight (the others fade): a legend item under the pointer. */
    hoverMark?: string | null
    setHoverMark: (key: string | null) => void
    /** A legend item's label lines the rows up on its day (again: back to dates). */
    setAlign: (align: Align) => void
    /** Lined up on a moving day, the x-axis: months (labels at their middles, and a line on each row where its months
     *  start), or weeks from it (every 4, with straight lines). */
    axis?: DaysAxis
    isDark: boolean
    colors: PlotColors
    rowPx?: number
}

/** Where each marked moving day falls: `[key, row year, column, date]`, for every row its date is in (lined up on a
 *  moving day, a row spans parts of 2 years). */
function markCells(marks: string[], years: number[], align: Align, bin: Bin): [string, number, number, number][] {
    const out: [string, number, number, number][] = []
    for (const md of MOVING_DAYS.filter(md => marks.includes(md.key))) {
        for (const y of years) {
            for (const yy of [y - 1, y, y + 1]) {
                const e = md.date(yy)
                const c = colIn(e, y, align, bin)
                if (c !== null) out.push([md.key, y, c, e])
            }
        }
    }
    return out
}

const ALL_DAYS = MOVING_DAYS.map(md => md.key)

export default function DaysHeatmap({ series, unitLabel, align, bin, norm, marks, setMarks, hoverMark, setHoverMark, setAlign, axis = "months", isDark, colors, rowPx = 14 }: DaysHeatmapProps) {
    const { ref, width } = useContainerWidth()
    // Narrow: one-letter months (whole names would rotate into the text below), and a thinner colorbar.
    const narrow = width > 0 && width < 700
    const anchor = alignedOn(align)
    const years = useMemo(() => Array.from({ length: series.y1 - series.y0 + 1 }, (_, i) => series.y0 + i), [series])
    const marked = useMemo(() => markCells(marks, years, align, bin), [marks, years, align, bin])
    // Every moving day's marks are drawn, each day a legend item (its marks a `legendgroup`); unmarked days' are hidden.
    const allMarked = useMemo(() => markCells(ALL_DAYS, years, align, bin), [years, align, bin])
    const itemName = useCallback((key: string) => {
        const { label } = MOVING_DAYS.find(md => md.key === key)!
        return anchor?.key === key ? `${label} ⇤⇥` : label
    }, [anchor])
    const hiddenTraces = useMemo(() => ALL_DAYS.filter(k => !marks.includes(k)).map(itemName), [marks, itemName])
    const onHiddenTracesChange = useCallback(
        (names: string[]) => setMarks(ALL_DAYS.filter(k => !names.includes(itemName(k)))),
        [setMarks, itemName],
    )
    const onLegendItem = useCallback(({ legendgroup: key, target, kind }: { legendgroup?: string, target: "swatch" | "label", kind: "click" | "hover" | "unhover" }) => {
        if (!key || !ALL_DAYS.includes(key)) return
        if (kind === "hover") setHoverMark(key)
        else if (kind === "unhover") setHoverMark(null)
        else if (target === "label") {
            setAlign(anchor?.key === key ? "date" : key)
            return false
        }
    }, [anchor, setAlign, setHoverMark])
    const legendTip: LegendTipFn = useCallback(({ legendgroup: key, hidden }, target) => {
        const md = MOVING_DAYS.find(md => md.key === key)
        if (!md) return null
        if (target === "swatch") return hidden ? `Mark ${md.label} on each row` : `Unmark ${md.label}`
        return anchor?.key === key ? "Back to columns by date" : `Line the rows up on ${md.label}`
    }, [anchor])

    const heat = useMemo(() => {
        const cells = gridCells(series, align, bin, norm)
        const ncols = numCols(align, bin)
        const perDay = bin === "week" ? " a day" : ""

        // Moving days, per (year, column): named in the cell's hover.
        const label = (key: string) => MOVING_DAYS.find(md => md.key === key)!.label
        const cellMarks = new Map<string, string[]>()
        for (const [key, y, c, e] of marked) {
            const k = `${y}:${c}`
            cellMarks.set(k, [...cellMarks.get(k) ?? [], bin === "week" ? `${label(key)} (${fmtDay(e)})` : label(key)])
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

        return {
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
    }, [series, years, unitLabel, align, bin, norm, marked, isDark, colors, narrow])

    const layout = useMemo(() => {
        const ncols = numCols(align, bin)
        // Month boundaries: one line down the grid by date; otherwise a tick on each row where its months start. Lined up
        // on a moving day with weeks on the x-axis, a line every 4 weeks instead.
        const div = bin === "week" ? 7 : 1
        const line = { color: isDark ? "#191919" : "#ffffff", width: 1 }
        const shapes: Partial<ShapeLayout>[] = []
        const mid = bin === "week" ? HALF_WEEKS : HALF_DAYS, step = bin === "week" ? 4 : 28
        const weekKs = Array.from({ length: 13 }, (_, i) => i - 6)
        if (anchor && axis === "weeks") {
            for (const k of weekKs) {
                if (k === 0) continue
                const x = mid + k * step - 0.5
                if (x > -0.5 && x < ncols - 0.5) shapes.push({ type: "line", xref: "x", yref: "paper", x0: x, x1: x, y0: 0, y1: 1, line })
            }
        } else if (align === "date") {
            for (const c of MONTH_STARTS.slice(1, -1)) {
                shapes.push({ type: "line", xref: "x", yref: "paper", x0: c / div - 0.5, x1: c / div - 0.5, y0: 0, y1: 1, line })
            }
        } else {
            for (const y of years) {
                for (const yy of anchor ? [y - 1, y, y + 1] : [y]) {
                    for (let m = anchor ? 1 : 2; m <= 12; m++) {
                        const e = epochDay(yy, m, 1)
                        const c = anchor ? colIn(e, y, align, bin) : weekCol(e) / div
                        if (c === null || (anchor && c === 0)) continue
                        const x = c - 0.5
                        shapes.push({ type: "line", xref: "x", yref: "y", x0: x, x1: x, y0: y - 0.5, y1: y + 0.5, line })
                    }
                }
            }
        }

        // Marks: a tick above and below the cell, so its color shows. Lined up on a moving day, its column is outlined.
        // Each day's first tick is its legend item.
        const quarter = 0.25
        const named = new Set<string>()
        for (const [key, y, c] of allMarked) {
            const color = MOVING_DAY_COLORS[key][isDark ? "dark" : "light"]
            const opacity = hoverMark && hoverMark !== key ? 0.2 : 1
            const mline = { color, width: bin === "week" ? 3 : 2 }
            const item = named.has(key) ? {} : { name: itemName(key), showlegend: true }
            named.add(key)
            shapes.push(
                { type: "line", xref: "x", yref: "y", x0: c, x1: c, y0: y + 0.5, y1: y + 0.5 - quarter, line: mline, opacity, legendgroup: key, ...item },
                { type: "line", xref: "x", yref: "y", x0: c, x1: c, y0: y - 0.5, y1: y - 0.5 + quarter, line: mline, opacity, legendgroup: key },
            )
        }
        if (anchor) {
            const c = bin === "week" ? HALF_WEEKS : HALF_DAYS
            shapes.push({
                type: "rect", xref: "x", yref: "paper", x0: c - 0.5, x1: c + 0.5, y0: 0, y1: 1,
                line: { color: MOVING_DAY_COLORS[anchor.key][isDark ? "dark" : "light"], width: 1.5 },
                fillcolor: "rgba(0, 0, 0, 0)",
            })
        }

        // Ticks: months at their middles (by weekday, where they fall in an average year: Jan 1 on a Wednesday); lined
        // up on a moving day, months where their 15ths fall on the middle row (a month shown in at least half the rows),
        // or every 4 weeks from it.
        let tickvals: number[], ticktext: string[]
        if (anchor && axis === "weeks") {
            tickvals = weekKs.map(k => mid + k * step)
            ticktext = weekKs.map(k => k === 0 ? anchor.label : narrow && k % 2 ? "" : `${k > 0 ? "+" : "−"}${4 * Math.abs(k)}w`)
        } else if (anchor) {
            const ticks = monthTicks(years, align, bin)
            tickvals = ticks.map(([c]) => c)
            ticktext = ticks.map(([, m]) => narrow ? m[0] : m)
        } else {
            const shift = align === "date" ? 0 : 3
            tickvals = MONTHS.map((_, i) => ((MONTH_STARTS[i] + MONTH_STARTS[i + 1]) / 2 + shift) / div - 0.5)
            ticktext = narrow ? MONTHS.map(m => m[0]) : MONTHS
        }

        return {
            height: years.length * rowPx + 74,
            margin: { t: 34, r: 10, b: 24, l: narrow ? 32 : 40 },
            plot_bgcolor: colors.plotBg,
            paper_bgcolor: colors.paperBg,
            font: { color: colors.textColor },
            hovermode: "closest",
            showlegend: true,
            // A day's swatch shows or hides its marks; its label lines the rows up on it (`onLegendItem`).
            legend: {
                orientation: "h", x: 0, xanchor: "left", y: 1, yanchor: "bottom", font: { size: 12 },
                swatch: { click: "toggle" }, label: { click: false }, showall: true,
            },
            xaxis: {
                range: [-0.5, ncols - 0.5],
                tickmode: "array",
                tickvals,
                ticktext,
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
    }, [years, align, bin, anchor, axis, allMarked, itemName, hoverMark, isDark, colors, rowPx, narrow])

    const data = useMemo(() => [heat] as Trace[], [heat])
    return <div ref={ref}>
        <PlotWrapper data={data} layout={layout} modules={MODULES} disableSolo
            hiddenTraces={hiddenTraces} onHiddenTracesChange={onHiddenTracesChange} onLegendItem={onLegendItem} legendTip={legendTip} />
    </div>
}
