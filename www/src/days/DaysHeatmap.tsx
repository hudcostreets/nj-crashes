/** Days × years: a row per year, a column per day (or week) of the year, colored by a daily series' value, or by its
 *  ratio to a baseline (`specs/day-of-year-views.md`). Columns are dates, weekdays, or days from a moving day (a DST
 *  switch, a holiday), and each year's moving days are marked on its row, above and below the cell so its color shows. */
import { useCallback, useLayoutEffect, useMemo, useState } from "react"
import { alignIcon, type CellRef, type CellsShown, type HeatmapBand, type HeatmapPicks, type HoverCrossStyle, type Layout, type LegendButtons, type LegendButtonState, normalPicks, type ShapeLayout, type Trace } from "pltly/svg"
import { type ColorbarHoverEvent, type SvgBackendProps, useContainerWidth } from "pltly/react/svg"
import { heatmap, pan, strip } from "pltly/svg/modules"
import { CROSS_DEFAULTS, hovercross } from "./cross"
import PlotWrapper from "@/src/lib/plot-wrapper"
import { type PlotColors } from "@/src/hooks/usePlotColors"
import { type Align, alignedOn, anchorCol, type Bin, type Cell, avgRange, cellValue, colIn, type ColumnMean, columnMeans, dayTicks, gridCells, type HolidayCol, monthSpans, monthTicks, type Norm, numCols, ratioTicks, rowsRange, type Series, wrapRows, yearRuns } from "./data"
import { dateCol, epochDay, fmtDay, fmtSpan, fromEpochDay, MONTH_STARTS, MONTHS, MONTHS_LONG, MOVING_DAYS, weekCol, weekday, WEEKDAYS, WEEKDAYS_LONG } from "./dates"
import css from "./DaysHeatmap.module.scss"

const { abs, ceil, floor, log2, max, min, round } = Math

// `pan`: zooming the days (x) in the plot, not the page: a box dragged with the mouse, two fingers' pinch
const MODULES = [heatmap, pan, strip]
// Touch: one finger dragged any way across the days scrubs them (or along the average under them; the readout under the
// grid follows, and stays on lift); the page scrolls from outside them (the margins, the years, the month names); two
// fingers pinch and pan the days (one finger on the month names pans them too), a tap pins a day; a double tap or
// click shows them all again. A finger held still (350ms) magnifies what's under it until it lifts (the cells as they
// are, without the cross), days more than years (about 17 days by 5 years), as the days are thin and the years tall
const CONFIG = { touch: "scrub", scrub: "any", doubleClick: "reset", loupe: { zoom: { x: 8, y: 1.5 } } } as const
const DEFAULT_CROSS = hovercross("rc", CROSS_DEFAULTS)

type Scale = [number, string][]

/** Sequential scales for counts: more is darker on a light page, brighter on a dark one. "Heat" (the default) runs
 *  pale yellow → orange → red (dark: deep red → orange → yellow), so more reads as hotter; "Reds" is one hue; "Blues"
 *  the dataviz palette's blue ramp. */
export type Palette = "heat" | "reds" | "blues"
export const PALETTES: Palette[] = ["heat", "reds", "blues"]
export const PALETTE_LABELS: Record<Palette, string> = { heat: "Heat", reds: "Reds", blues: "Blues" }
const SEQ: Record<Palette, { light: Scale, dark: Scale }> = {
    heat: {
        light: [[0, "#fff1c1"], [0.25, "#fdc25a"], [0.5, "#f47230"], [0.75, "#c42f30"], [1, "#6b0f1a"]],
        dark: [[0, "#2a1418"], [0.25, "#6e1c22"], [0.5, "#c42f30"], [0.75, "#f47230"], [1, "#ffd166"]],
    },
    reds: {
        light: [[0, "#fde4e1"], [0.25, "#f7a29a"], [0.5, "#eb6263"], [0.75, "#c42f30"], [1, "#7a1418"]],
        dark: [[0, "#2a1416"], [0.25, "#5e1c1f"], [0.5, "#9e2a2c"], [0.75, "#eb6263"], [1, "#fcc4bc"]],
    },
    blues: {
        light: [[0, "#cce3fd"], [0.25, "#84b9f3"], [0.5, "#338ced"], [0.75, "#1b64be"], [1, "#0e3d7e"]],
        dark: [[0, "#0e3d7e"], [0.25, "#1757ac"], [0.5, "#257de0"], [0.75, "#6aabf1"], [1, "#cce3fd"]],
    },
}
/** Ratios: blue below the baseline, red above, gray at it. */
const DIV_LIGHT: [number, string][] = [[0, "#1757ac"], [0.25, "#84b9f3"], [0.5, "#efefef"], [0.75, "#f29a9a"], [1, "#c42f30"]]
const DIV_DARK: [number, string][] = [[0, "#338ced"], [0.25, "#1f4f86"], [0.5, "#383838"], [0.75, "#8a3434"], [1, "#eb6263"]]

/** Marker colors for the moving days, from the categorical palette (not blue or red, which color the cells). That
 *  leaves six hues for eleven days, so the later five reuse one, far from its other day, with a dotted mark (`dot`);
 *  Thanksgiving Eve takes Thanksgiving's. */
const ORANGE = { light: "#f47230", dark: "#e76624" }, AQUA = { light: "#00b894", dark: "#00a888" }
const YELLOW = { light: "#f2a600", dark: "#d28e05" }, VIOLET = { light: "#6a4ce2", dark: "#9887ef" }
const MAGENTA = { light: "#ee7fac", dark: "#e24d8b" }, GREEN = { light: "#008a17", dark: "#0aac23" }
export const MOVING_DAY_COLORS: Record<string, { light: string, dark: string, dot?: true }> = {
    "dst-end": ORANGE,
    "dst-start": AQUA,
    "halloween": YELLOW,
    "thanksgiving": VIOLET,
    "memorial": MAGENTA,
    "labor": GREEN,
    "new-year": { ...AQUA, dot: true },
    "super-bowl": { ...ORANGE, dot: true },
    "st-patrick": { ...GREEN, dot: true },
    "july-4": { ...YELLOW, dot: true },
    "thanksgiving-eve": { ...VIOLET, dot: true },
}

/** Ratios color by their log: ½× and 2× sit equally far from 1×, at the scale's ends. */
const RATIO_TICKS: [number, string][] = [[0.5, "½×"], [2 / 3, "⅔×"], [1, "1×"], [1.5, "1.5×"], [2, "2×"]]

export const fmtVal = (v: number) =>
    v >= 100 ? round(v).toLocaleString() : v >= 10 ? v.toFixed(1) : v >= 1 ? v.toFixed(2) : v.toFixed(3)

/** "1.5×", "0.67×" */
const fmtRatio = (r: number) => `${r >= 10 ? round(r) : r.toPrecision(2)}×`

const pctVs = (r: number) => {
    const p = round(abs(r - 1) * 100)
    return p === 0 ? "0%" : `${r >= 1 ? "+" : "−"}${p}%`
}

export const NORM_BASE_LABEL: Record<Exclude<Norm, "count">, string> = {
    year: "its year's average",
    local: "the same weekdays, 4 weeks either side",
}

/** What a value on the colorbar picks out (the rest fade): the cells near it, at or above it, or at or below it. */
export type Pick = "near" | "above" | "below"
export const PICKS: Pick[] = ["near", "above", "below"]

export type DaysAxis = "months" | "weeks"
export const DAYS_AXES: DaysAxis[] = ["months", "weeks"]

export type DaysHeatmapProps = {
    series: Series
    /** "crashes", "pedestrians killed or injured", … */
    unitLabel: string
    align: Align
    bin: Bin
    norm: Norm
    /** Lined up on a moving day: its column where it usually falls (rows about Jan–Dec), or in the middle. */
    hc?: HolidayCol
    /** The holidays marked on each row, or none. */
    marks: boolean
    /** How: a line either side of each one's day (its color shows between them), or one over it */
    markStyle?: MarkStyle
    /** The marks' lines' width, px */
    markWidth?: number
    /** A mark to highlight (the others fade): a legend item under the pointer. */
    hoverMark?: string | null
    setHoverMark: (key: string | null) => void
    /** A legend item lines the rows up on its day (again: back to dates). */
    setAlign: (align: Align) => void
    /** Lined up on a moving day, the x-axis: months (labels at their middles, a span under the grid where each starts),
     *  or weeks from it (every 4, with straight lines). */
    axis?: DaysAxis
    /** Counts' color scale. */
    palette?: Palette
    /** Where rows don't line up by date, a line on each row where its months start (by date, month lines are straight
     *  and always drawn). */
    monthLines?: boolean
    /** How a tapped (or hovered) day's row and column stand out (pltly's `hovercross`). Default: fade the rest, and
     *  widen them. */
    cross?: HoverCrossStyle
    isDark: boolean
    colors: PlotColors
    /** Each year's row, px: 14, or 11.2 on a phone. The figure grows with its legend, so they keep it. */
    rowPx?: number
    /** What hovering the colorbar picks out. */
    pick?: Pick
}

/** A holiday's mark on a row: a line either side of its day, or one over it */
export type MarkStyle = "edges" | "cover"
export const MARK_STYLES: MarkStyle[] = ["edges", "cover"]

/** The hovered or tapped day's year, on the average's strip: its line */
const ROW_COLOR = { dark: "#f2a93b", light: "#b8620a" }

/** Picked columns: as picked (`cols`, in the columns `key` names), and the dates they span in year `y`'s row, to find
 *  them in other columns (lined up on something else, days or weeks) */
type ColPicks = { key: string, cols: number[], y: number, es: number[] }

const sameNums = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((v, i) => v === b[i])

/** Where each marked moving day falls: `[key, row year, column, date]`, for every row its date is in (lined up on a
 *  moving day, a row spans parts of 2 years). */
function markCells(marks: string[], years: number[], align: Align, bin: Bin, hc: HolidayCol): [string, number, number, number][] {
    const out: [string, number, number, number][] = []
    for (const md of MOVING_DAYS.filter(md => marks.includes(md.key))) {
        for (const y of years) {
            for (const yy of [y - 1, y, y + 1]) {
                const e = md.date(yy)
                const c = colIn(e, y, align, bin, hc)
                if (c !== null) out.push([md.key, y, c, e])
            }
        }
    }
    return out
}

const ALL_DAYS = MOVING_DAYS.map(md => md.key)

/** The line under the grid (each column's average over the years): its height, and the gap over it, px */
const AVG_PX = { narrow: 44, wide: 56 }
const AVG_GAP_PX = 10
/** The margin asked for over the plot; the legend's rows push it down past this */
const MARGIN_T = 34

/** `#rrggbb` (or `#rgb`) at `alpha`, for the average's band */
function withAlpha(color: string, alpha: number): string {
    const hex = color.replace("#", "")
    const full = hex.length === 3 ? [...hex].map(c => c + c).join("") : hex
    if (!/^[0-9a-f]{6}$/i.test(full)) return color
    const [r, g, b] = [0, 2, 4].map(i => parseInt(full.slice(i, i + 2), 16))
    return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

/** Without a mouse, the hover readout sits under the grid (pltly's dock, `hover: 'auto'`): its head is the tapped
 *  (pinned) day, and while a finger scrubs across others, a line under it compares the one under the finger. A tap on
 *  the average (the line under the grid) shows its column instead. */
const DOCK: NonNullable<SvgBackendProps["dock"]> = {
    rest: "Tap a day, or drag across the days or their average, for the numbers (hold a finger still to magnify the days under it); a tapped day stays, to compare others with. Tap years to pick them out (hold one, then drag, for a run). Pinch to zoom; drag the months, or two fingers, to pan.",
    render: ({ cells, label, points }) => {
        // The average's line, under the grid: its column over its numbers
        const text = !cells && points?.[0]?.text
        if (text) {
            const [head, ...rest] = text.split("<br>").map(l => l.replace(/<[^>]*>/g, ""))
            return <>
                <div>{head}</div>
                {rest.length > 0 && <div className={css.vs}>{rest.join(" · ")}</div>}
            </>
        }
        const { pinned, hovered } = cells ?? { pinned: null, hovered: null }
        return <>
            <div>{pinned?.label ?? hovered?.label ?? label}</div>
            {pinned && hovered && hovered.label !== pinned.label && <div className={css.vs}>vs. {hovered.label}</div>}
        </>
    },
}

/** pltly's align icon; pressed (the rows lined up on its day), a square in the day's color with the arrows cut out of
 *  it in `ink` (the page's background), so the day they line up on stands out from across the strip */
const alignedIcon = (ink: string) => (state: LegendButtonState) => !state.pressed ? alignIcon(state) : (
    <g>
        <rect x={0.5} y={0.5} width={state.size - 1} height={state.size - 1} rx={3} fill={state.color} />
        {alignIcon({ ...state, pressed: false, textColor: ink })}
    </g>
)

/** Whether the main pointer hovers (a mouse; not a finger) */
const canHover = () => typeof window !== "undefined" && window.matchMedia("(hover: hover)").matches

export default function DaysHeatmap({ series, unitLabel, align, bin, norm, hc = "usual", marks, markStyle = "edges", markWidth = 2, hoverMark, setHoverMark, setAlign, axis = "months", palette = "heat", monthLines = false, cross = DEFAULT_CROSS, isDark, colors, rowPx: rowPxProp, pick = "near" }: DaysHeatmapProps) {
    const { ref, width } = useContainerWidth()
    // Narrow: one-letter months (whole names would rotate into the text below), and the color bar under the grid.
    const narrow = width > 0 && width < 700
    const rowPx = rowPxProp ?? (narrow ? 11.2 : 14)
    const anchor = alignedOn(align)
    // The columns shown (zoomed in: a box dragged, a pinch), as `[first, last]` edges; `null`: all. Back to all when the
    // columns change.
    const [xr, setXr] = useState<[number, number] | null>(null)
    const ncolsNow = numCols(align, bin, hc)
    const [xrCols, setXrCols] = useState(ncolsNow)
    if (xrCols !== ncolsNow) { setXrCols(ncolsNow); setXr(null) }
    // (pltly keeps it inside the grid and a row's width either side of it: `xaxis.minallowed` / `maxallowed`). At most a
    // row's width (a year: 3 would be a third of a pixel a day on a phone), about the same middle. A double click or
    // tap asks for the layout's own range: the rows' own columns.
    const onXRangeChange = useCallback((r: [number, number] | [Date, Date] | null) => setXr(r && (() => {
        const [a, b] = [+r[0], +r[1]], n = ncolsNow
        if (b - a <= n) return [a, b]
        const lo = min(max((a + b - n) / 2, -n - 0.5), n - 0.5)
        return [lo, lo + n]
    })()), [ncolsNow])
    const years = useMemo(() => Array.from({ length: series.y1 - series.y0 + 1 }, (_, i) => series.y0 + i), [series])
    // What the legend's rows (over the plot) and, on a phone, the color bar (under it) take past the margins asked for,
    // px, read off each render: the figure grows by as much, so the rows keep their height however many rows the legend
    // takes (pltly doesn't tell its app this).
    const [pushedPx, setPushedPx] = useState(narrow ? 162 : 22)
    const plotPx = years.length * rowPx + AVG_GAP_PX + (narrow ? AVG_PX.narrow : AVG_PX.wide)
    useLayoutEffect(() => {
        const rs = [...ref.current?.querySelector("svg.pltly-svg")?.querySelectorAll("rect.pltly-plot-bg") ?? []].map(b => b.getBoundingClientRect())
        if (!rs.length) return
        const short = plotPx - (Math.max(...rs.map(r => r.bottom)) - Math.min(...rs.map(r => r.top)))
        if (Math.abs(short) >= 1) setPushedPx(px => px + Math.round(short))
    })
    // The hovered (or scrubbed, else pinned) day's row: its year's line drawn on the average's strip
    const [row, setRow] = useState<number | null>(null)
    const onCellsChange = useCallback(({ hovered, pinned }: CellsShown) => {
        const cell = hovered ?? pinned
        setRow(cell && cell.trace === 0 ? cell.cell[0] : null)
    }, [])
    // A year's label under the mouse: its row, its line on the strip too
    const [bandRow, setBandRow] = useState<number | null>(null)
    const onBandHover = useCallback((band: HeatmapBand | null) => setBandRow(band && band.trace === 0 && band.part === "row" ? band.index : null), [])
    // The tapped day, kept by its date and its row's year: pltly pins a cell by row and column, which once the columns
    // change (lined up on something else, days or weeks, the holiday's column) would be another day
    const [pin, setPin] = useState<{ y: number, e: number } | null>(null)
    // Where each moving day falls: named in its cells' readouts, and marked (when `marks`) with its legend item over
    // its median column. Unmarked, each day's first line is still drawn, invisible, as its legend item.
    const allMarked = useMemo(() => markCells(ALL_DAYS, years, align, bin, hc), [years, align, bin, hc])
    // Names stay the same whatever the rows line up on, so the legend's items keep their places.
    const itemName = useCallback((key: string) => MOVING_DAYS.find(md => md.key === key)!.label, [])
    // Hovering an item fades the other days' marks, with a mouse only: a tap "hovers" too, and nothing unhovers it
    const onLegendItem = useCallback(({ legendgroup: key, kind }: { legendgroup?: string, kind: "click" | "hover" | "unhover" }) => {
        if (!key || !ALL_DAYS.includes(key)) return
        if (kind === "hover") { if (canHover()) setHoverMark(key) }
        else if (kind === "unhover") setHoverMark(null)
    }, [setHoverMark])
    // Each day's item lines the rows up on it (again: back to dates): an align icon, pressed while they are, and its
    // name, which does the same.
    const legendButtons: LegendButtons = useMemo(() => {
        const name = (key?: string) => MOVING_DAYS.find(md => md.key === key)?.label
        return {
            buttons: [
                {
                    key: "align", label: "line up", icon: alignedIcon(isDark ? "#161616" : "#ffffff"),
                    pressed: ({ legendgroup: key }) => anchor?.key === key,
                    onClick: ({ legendgroup: key }) => { if (key && ALL_DAYS.includes(key)) setAlign(anchor?.key === key ? "date" : key) },
                    tip: ({ legendgroup: key }) => name(key) && (anchor?.key === key ? "Back to columns by date" : `Line the rows up on ${name(key)}`),
                },
            ],
            label: "align",
        }
    }, [anchor, setAlign, isDark])

    // Under the grid, each column's average over the years, and the band chance alone would move it in (±2 standard
    // errors): a holiday's effect too small to see in one noisy row (a day varies ±19% from its neighbors) shows here,
    // averaged over 25. Lined up on a moving day, its column is marked.
    const avgFrac = useMemo(() => {
        const avgPx = narrow ? AVG_PX.narrow : AVG_PX.wide
        const gridPx = years.length * rowPx
        return { avg: avgPx / (gridPx + AVG_GAP_PX + avgPx), grid: (avgPx + AVG_GAP_PX) / (gridPx + AVG_GAP_PX + avgPx) }
    }, [narrow, years, rowPx])
    const cells = useMemo(() => gridCells(series, align, bin, norm, hc), [series, align, bin, norm, hc])
    // Panning carries on past a row's ends into the year before and after: each row between the end of the one before
    // and the start of the one after (columns −n…2n − 1, `wrapRows`); the view starts on the rows' own columns
    const n = ncolsNow
    const wide = useMemo(() => wrapRows(cells, n), [cells, n])
    const home = useMemo(() => [-0.5, n - 0.5] as [number, number], [n])
    const onPinnedCellChange = useCallback((ref: CellRef | null) => {
        const c = ref && ref.trace === 0 ? wide[ref.cell[0]]?.[ref.cell[1]] : null
        setPin(ref && c ? { y: years[ref.cell[0]], e: c.e0 } : null)
    }, [wide, years])
    // Its cell now: where the day is in the same row (its own columns, or the year before's or after's either side),
    // else in its own year's row; none while no cell has it (filtered out), the day kept for when one does
    const pinnedCell = useMemo((): CellRef | null => {
        if (!pin) return null
        const has = (c: Cell | null) => !!c && c.e0 <= pin.e && pin.e <= c.e1
        const i = years.indexOf(pin.y), col = i < 0 ? -1 : wide[i].findIndex(has)
        if (col >= 0) return { trace: 0, cell: [i, col] }
        const own = cells.findIndex(r => r.some(has))
        return own < 0 ? null : { trace: 0, cell: [own, cells[own].findIndex(has) + n] }
    }, [pin, years, wide, cells, n])

    // Picked rows and columns (clicked, tapped or dragged along the years, or the average under the grid): rows kept by
    // their years; columns as picked while the columns stay the same, else the columns with the same days in a middle
    // row (as a tapped day stays on its date)
    const [pickYears, setPickYears] = useState<number[]>([])
    const [pickCols, setPickCols] = useState<ColPicks | null>(null)
    const colsKey = `${align}|${bin}|${hc}`
    const refRow = floor(years.length / 2)
    const picks = useMemo((): HeatmapPicks | null => {
        let cols: number[] = []
        if (pickCols?.key === colsKey) cols = pickCols.cols
        else if (pickCols) {
            const i = years.indexOf(pickCols.y), es = new Set(pickCols.es)
            const has = (c: Cell) => { for (let e = c.e0; e <= c.e1; e++) if (es.has(e)) return true; return false }
            cols = i < 0 ? [] : wide[i].flatMap((c, col) => c && has(c) ? [col] : [])
        }
        return normalPicks({ trace: 0, rows: pickYears.map(y => years.indexOf(y)).filter(i => i >= 0), cols })
    }, [pickYears, pickCols, colsKey, years, wide])
    const onPicksChange = useCallback((next: HeatmapPicks | null) => {
        const ours = next && next.trace === 0 ? next : null
        setPickYears(ours ? ours.rows.map(i => years[i]) : [])
        const cols = ours?.cols ?? []
        // Only the rows changed: the columns stay as picked (perhaps in other columns)
        if (sameNums(cols, picks?.cols ?? [])) return
        const es = cols.flatMap(col => {
            const c = wide[refRow]?.[col]
            return c ? Array.from({ length: c.e1 - c.e0 + 1 }, (_, k) => c.e0 + k) : []
        })
        setPickCols(cols.length ? { key: colsKey, cols: [...cols], y: years[refRow], es } : null)
    }, [years, picks, wide, refRow, colsKey])
    // The picked rows' cells (2 or more: the average under the grid is theirs)
    const pickedRows = useMemo(() => picks?.rows ?? [], [picks])
    const avgCells = useMemo(() => pickedRows.length >= 2 ? pickedRows.map(i => cells[i]) : null, [pickedRows, cells])
    // The cells' values (ratios: their log2, clamped at 1/16×), an array kept while they don't change: pltly keeps a
    // heatmap's bitmap (a pixel a cell) by its `z`, so a new one (the settings' styles, the colorbar's) would rebuild it
    const z = useMemo(() => wide.map(row => row.map(c => {
        if (!c) return null
        if (norm === "count") return c.value
        return c.base ? log2(max(c.value / c.base, 1 / 16)) : null
    })), [wide, norm])
    const heat = useMemo(() => {
        const ncols = numCols(align, bin, hc)
        const perDay = bin === "week" ? " a day" : ""

        // Moving days, per (year, column): named in the cell's hover.
        const label = (key: string) => MOVING_DAYS.find(md => md.key === key)!.label
        const cellMarks = new Map<string, string[]>()
        for (const [key, y, c, e] of allMarked) {
            const k = `${y}:${c}`
            cellMarks.set(k, [...cellMarks.get(k) ?? [], bin === "week" ? `${label(key)} (${fmtDay(e)})` : label(key)])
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
        const hovertext = wide.map(row => row.map(c => c ? textOf(c) : ""))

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
            x: Array.from({ length: 3 * ncols }, (_, i) => i - ncols),
            y: years,
            hovertext,
            hovertemplate: "%{hovertext}<extra></extra>",
            colorscale: norm === "count" ? SEQ[palette][isDark ? "dark" : "light"] : (isDark ? DIV_DARK : DIV_LIGHT),
            zmin, zmax, zauto: false,
            ...norm === "count" ? {} : { zmid: 0 },
            hoverongaps: false,
            ygap: 1,
            // The hovered or tapped day's row and column stand out (`cross`: the settings' styles), the column on through
            // the average (whose point there gets a dot); a point tapped or scrubbed on the average shows its column
            hovercross: cross,
            // Narrow: along the figure's foot, under the month names, so the grid runs to the right edge
            colorbar: {
                ...narrow
                    ? { orientation: "h" as const, yref: "container" as const, y: 0, yanchor: "bottom" as const, len: 1 }
                    : { len: 0.9 * (1 - avgFrac.grid), y: (1 + avgFrac.grid) / 2, yanchor: "middle" as const },
                thickness: 10,
                outlinewidth: 0,
                highlight: pick,
                tickfont: { size: 10, color: colors.textColor },
                ...norm === "count" ? {} : {
                    tickmode: "array" as const,
                    tickvals: RATIO_TICKS.map(([r]) => log2(r)),
                    ticktext: RATIO_TICKS.map(([, t]) => t),
                },
            },
        } as Partial<Trace>
    }, [z, cells, wide, years, unitLabel, align, bin, norm, hc, allMarked, palette, isDark, colors, narrow, pick, avgFrac, cross])

    // Each column's average: over the picked years (2 or more), else all of them
    const means = useMemo(() => columnMeans(avgCells ?? cells, norm), [avgCells, cells, norm])
    // Out past the rows' ends, the same columns' averages again (the rows before and after: the same days of the year)
    const wideMeans = useMemo(() => [...means, ...means, ...means], [means])
    // Averaging the picked years, all years' average too, fainter, to compare with
    const allMeans = useMemo(() => {
        if (!avgCells) return null
        const ms = columnMeans(cells, norm)
        return [...ms, ...ms, ...ms]
    }, [avgCells, cells, norm])
    // The average's y range: its columns in view (and all years' average's); with a row's line over it, every row's
    // cells too (`rowsRange`)
    const [c0, c1] = xr ?? [-0.5, ncolsNow - 0.5]
    const avgY = useMemo(() => {
        const r = avgRange(wideMeans, c0 + n, c1 + n, norm !== "count")
        const all = allMeans && avgRange(allMeans, c0 + n, c1 + n, norm !== "count")
        return r && all ? [min(r[0], all[0]), max(r[1], all[1])] as [number, number] : r
    }, [wideMeans, allMeans, c0, c1, n, norm])
    // The row whose line is on the strip: a year's label under the mouse, else the hovered or tapped day's, else the
    // one picked row
    const lineRow = bandRow ?? row ?? (pickedRows.length === 1 ? pickedRows[0] : null)
    const hasRow = lineRow !== null && !!cells[lineRow]
    const rowsY = useMemo(() => hasRow ? rowsRange(wide, norm, c0 + n, c1 + n, avgY) : null, [hasRow, wide, norm, c0, c1, n, avgY])
    const rowColor = ROW_COLOR[isDark ? "dark" : "light"]
    const rowLine = useMemo(() => lineRow === null || !wide[lineRow] ? [] : [{
        type: "scatter" as const, mode: "lines" as const, xaxis: "x" as const, yaxis: "y2" as const, showlegend: false,
        name: String(years[lineRow]), x: wide[lineRow].map((_, i) => i - n), y: wide[lineRow].map(c => c && cellValue(c, norm)),
        line: { color: rowColor, width: 1.25 }, hoverinfo: "skip" as const,
    }] as Partial<Trace>[], [lineRow, wide, n, norm, years, rowColor])
    const avg = useMemo(() => {
        const ac = anchor ? anchorCol(anchor, bin, hc) : 0
        const md = (e: number) => { const { m, d } = fromEpochDay(e); return `${MONTHS[m - 1]} ${d}` }
        /** What a column is, whatever the year: a date, a weekday and its dates, or days (weeks) from the moving day */
        const colLabel = (col: number): string => {
            const cs = cells.map(r => r[col]).filter((c): c is Cell => !!c)
            if (!cs.length) return ""
            const wds = new Set(cs.map(c => weekday(c.e0)))
            const wd = bin === "day" && wds.size === 1 ? [...wds][0] : null
            if (anchor) {
                const k = col - ac, n = abs(k), unit = bin === "week" ? "week" : "day"
                const off = k === 0 ? (bin === "week" ? `The week of ${anchor.label}` : anchor.label)
                    : `${n} ${unit}${n > 1 ? "s" : ""} ${k > 0 ? "after" : "before"} ${anchor.label}`
                return wd !== null ? `${off} (${WEEKDAYS[wd]})` : off
            }
            /** "Nov 24–30", "Nov 28–Dec 4" */
            const span = (e0: number, e1: number) => {
                const a = fromEpochDay(e0), b = fromEpochDay(e1)
                return a.m === b.m ? `${md(e0)}–${b.d}` : `${md(e0)}–${md(e1)}`
            }
            if (align === "date") return bin === "week" ? span(cs[0].e0, cs[0].e1) : md(cs[0].e0)
            // By weekday: the dates its column spans, over the years
            const byDay = (e: number) => { const { m, d } = fromEpochDay(e); return dateCol(m, d) }
            const e0 = cs.map(c => c.e0).sort((a, b) => byDay(a) - byDay(b))[0]
            const e1 = cs.map(c => c.e1).sort((a, b) => byDay(b) - byDay(a))[0]
            return `${wd !== null ? `${WEEKDAYS_LONG[wd]}s, ` : ""}${span(e0, e1)}`
        }
        const perDay = bin === "week" ? " a day" : ""
        const textOf = (m: ColumnMean) => {
            const [avg, lo, hi] = norm === "count"
                ? [`${fmtVal(m.mean)} ${unitLabel}${perDay}`, fmtVal(m.lo), fmtVal(m.hi)]
                : [`${pctVs(m.mean)} vs. ${NORM_BASE_LABEL[norm]}`, pctVs(m.lo), pctVs(m.hi)]
            const over = avgCells ? `${m.years} picked years (${yearRuns(pickedRows.map(i => years[i]))})` : `${m.years} years`
            return [`<b>${colLabel(m.col)}</b>`, `${avg}, averaged over ${over}`, `95% range: ${lo} to ${hi}`].join("<br>")
        }
        const x = wideMeans.map((_, i) => i - n)
        const ys = (f: (m: ColumnMean) => number) => wideMeans.map(m => m ? f(m) : null)
        const ink = colors.textColor
        const common = { type: "scatter" as const, mode: "lines" as const, xaxis: "x" as const, yaxis: "y2" as const, showlegend: false, x }
        return [
            { ...common, name: "avg-lo", y: ys(m => m.lo), line: { width: 0 }, hoverinfo: "skip" },
            { ...common, name: "avg-hi", y: ys(m => m.hi), line: { width: 0 }, fill: "tonexty" as const, fillcolor: withAlpha(ink, 0.2), hoverinfo: "skip" },
            {
                ...common, name: "Average", y: ys(m => m.mean), line: { color: ink, width: 1.5 },
                hovertext: wideMeans.map(m => m ? textOf(m) : ""), hovertemplate: "%{hovertext}<extra></extra>",
            },
            // After the average, so its traces keep their places (a point pinned on it stays)
            ...allMeans ? [{ ...common, name: "All years", y: allMeans.map(m => m ? m.mean : null), line: { color: withAlpha(ink, 0.45), width: 1, dash: "dot" }, hoverinfo: "skip" }] : [],
        ] as Partial<Trace>[]
    }, [cells, wideMeans, allMeans, avgCells, pickedRows, years, n, norm, anchor, bin, hc, align, unitLabel, colors])

    const layout = useMemo(() => {
        const ncols = numCols(align, bin, hc)
        // About how wide the plot is, and a column in it, px
        const plotPx = width - (narrow ? 24 : 40) - 10 - (narrow ? 0 : 60)
        const cellPx = plotPx / (xr ? xr[1] - xr[0] : ncols)
        // Month boundaries: one line down the grid by date; otherwise (if asked) a tick on each row where its months
        // start. Lined up on a moving day with weeks on the x-axis, a line every 4 weeks instead.
        const div = bin === "week" ? 7 : 1
        const line = { color: isDark ? "#191919" : "#ffffff", width: 1 }
        const shapes: Partial<ShapeLayout>[] = []
        // Weeks from the moving day: every 4, as far as the row goes either side
        const ac = anchor ? anchorCol(anchor, bin, hc) : 0, step = bin === "week" ? 4 : 28
        const k0 = ceil(-ac / step), k1 = floor((ncols - 1 - ac) / step)
        const weekKs = Array.from({ length: k1 - k0 + 1 }, (_, i) => k0 + i)
        /** Each of `xs` on the rows' own columns, and again out past their ends (the years before and after) */
        const tiled = (xs: number[]) => [-ncols, 0, ncols].flatMap(d => xs.map(x => x + d))
        if (anchor && axis === "weeks") {
            for (const x of tiled(weekKs.filter(k => k !== 0).map(k => ac + k * step - 0.5).filter(x => x > -0.5))) {
                shapes.push({ type: "line", xref: "x", yref: "paper", x0: x, x1: x, y0: avgFrac.grid, y1: 1, line })
            }
        } else if (align === "date") {
            for (const x of tiled(MONTH_STARTS.slice(0, -1).map(c => c / div - 0.5))) {
                shapes.push({ type: "line", xref: "x", yref: "paper", x0: x, x1: x, y0: avgFrac.grid, y1: 1, line })
            }
        } else if (monthLines) {
            for (const y of years) {
                for (const yy of anchor ? [y - 1, y, y + 1] : [y]) {
                    for (let m = 1; m <= 12; m++) {
                        const e = epochDay(yy, m, 1)
                        const c = anchor ? colIn(e, y, align, bin, hc) : weekCol(e) / div
                        if (c === null || (anchor && c === 0)) continue
                        const x = c - 0.5
                        // On its own row, and out past the ends of the rows either side
                        for (const [yr, dx] of [[y, 0], [y + 1, -ncols], [y - 1, ncols]] as const) {
                            if (years.includes(yr)) shapes.push({ type: "line", xref: "x", yref: "y", x0: x + dx, x1: x + dx, y0: yr - 0.5, y1: yr + 0.5, line })
                        }
                    }
                }
            }
        }

        // Marks: a line just outside each side of the cell, so its color shows between them, and the rows' marks join up
        // (or one line over it, `markStyle: "cover"`); each over a dark casing, so it shows on any cell color (light
        // cells take the mark's own hue: Halloween's orange on a light page's heat scale). Each day's first line is its
        // legend item, over the day's median column.
        const casing = isDark ? "#161616" : "#3a3a3a"
        const casings: Partial<ShapeLayout>[] = [], marksDrawn: Partial<ShapeLayout>[] = []
        const named = new Set<string>()
        const medianCol = (key: string) => {
            const cs = allMarked.filter(([k]) => k === key).map(([, , c]) => c).sort((a, b) => a - b)
            return cs[floor(cs.length / 2)]
        }
        for (const [key, y, c] of allMarked) {
            const { dot } = MOVING_DAY_COLORS[key]
            const color = MOVING_DAY_COLORS[key][isDark ? "dark" : "light"]
            const first = !named.has(key)
            if (!marks && !first) continue
            // Unmarked: only the legend item's line, unseen
            const opacity = !marks ? 0 : hoverMark && hoverMark !== key ? 0.2 : 1
            const item = first ? { name: itemName(key), showlegend: true, legendx: medianCol(key) } : {}
            named.add(key)
            const w = markWidth
            // On its own row, and (marked) out past the ends of the rows either side
            for (const [yr, col] of marks ? [[y, c], [y + 1, c - ncols], [y - 1, c + ncols]] : [[y, c]]) {
                if (!years.includes(yr)) continue
                const own = yr === y
                for (const side of markStyle === "cover" ? [0] : [-1, 1]) {
                    // Edges: each line's inner edge 1px out from the cell's
                    const dx = side * (1 + w / 2)
                    const at = {
                        type: "line" as const, xref: "x" as const, yref: "y" as const, xsizemode: "pixel" as const,
                        xanchor: col + side / 2, x0: dx, x1: dx, y0: yr - 0.5, y1: yr + 0.5, opacity, legendgroup: key,
                    }
                    if (marks) casings.push({ ...at, line: { color: casing, width: w + 4 } })
                    if (marks || side <= 0) marksDrawn.push({ ...at, line: { color, width: w, ...dot && { dash: "dot" as const } }, ...own && side <= 0 ? item : {} })
                }
            }
        }
        shapes.push(...casings, ...marksDrawn)

        // Ticks: months at their middles (by weekday, where they fall in an average year: Jan 1 on a Wednesday); lined
        // up on a moving day, months where their 15ths fall on the middle row (a month shown in at least half the rows),
        // or every 4 weeks from it.
        let tickvals: number[], ticktext: string[]
        if (anchor && axis === "weeks") {
            tickvals = weekKs.map(k => ac + k * step)
            ticktext = weekKs.map(k => k === 0 ? anchor.label : narrow && k % 2 ? "" : `${k > 0 ? "+" : "−"}${4 * Math.abs(k)}w`)
        } else {
            // Month names as long as the room for each allows: "N", "Nov", "November" (zoomed in, more room)
            const monthPx = cellPx * 30.44 / div
            const name = (m: string) => monthPx >= 72 ? MONTHS_LONG[MONTHS.indexOf(m)] : monthPx >= 30 ? m : m[0]
            if (anchor) {
                const ticks = monthTicks(years, align, bin, hc)
                tickvals = ticks.map(([c]) => c)
                ticktext = ticks.map(([, m]) => name(m))
            } else {
                const shift = align === "date" ? 0 : 3
                tickvals = MONTHS.map((_, i) => ((MONTH_STARTS[i] + MONTH_STARTS[i + 1]) / 2 + shift) / div - 0.5)
                ticktext = MONTHS.map(name)
            }
        }
        // Again out past the rows' ends
        tickvals = tiled(tickvals)
        ticktext = [...ticktext, ...ticktext, ...ticktext]
        // Zoomed in on days: the days themselves (dates, weekdays, or days from the moving day), in view
        const days = xr ? dayTicks(align, bin, hc, c0, c1, cellPx) : null
        if (days) {
            tickvals = days.map(([c]) => c)
            ticktext = days.map(([, t]) => t)
        }

        // The average's 1× (ratios), and the moving day's column, lined up on one
        if (norm !== "count") {
            shapes.push({ type: "line", xref: "x", yref: "y2", x0: -ncols - 0.5, x1: 2 * ncols - 0.5, y0: 1, y1: 1, line: { color: colors.textColor, width: 1, dash: "dot" }, opacity: 0.5 })
        }
        if (anchor) {
            for (const x of tiled([ac])) {
                shapes.push({ type: "line", xref: "x", yref: "paper", x0: x, x1: x, y0: 0, y1: avgFrac.avg, line: { color: MOVING_DAY_COLORS[anchor.key][isDark ? "dark" : "light"], width: 1 }, opacity: 0.8 })
            }
        }

        // Under the grid, where each month starts: by date, a tick at its column edge. Where rows line up on weekdays or
        // a holiday, its 1st falls across several columns: a tick at each end of them, and arrows from the ends into a
        // slash at their middle (narrow, a line across them); zoomed in enough, the months' names outside the ticks,
        // where every row is in that month: "Nov |→/←| Dec".
        const annotations: Layout["annotations"] = []
        if (!(anchor && axis === "weeks")) {
            const under = {
                type: "line" as const, xref: "x" as const, yref: "paper" as const, ysizemode: "pixel" as const, yanchor: 0,
                line: { color: colors.textColor, width: 1 }, opacity: 0.7,
            }
            /** A line `(x0, y0)`–`(x1, y1)`, px from column `at` and the plot's bottom */
            const px = (at: number, x0: number, y0: number, x1: number, y1: number) => ({ ...under, xsizemode: "pixel" as const, xanchor: at, x0, x1, y0, y1 })
            const label = { xref: "x" as const, yref: "paper" as const, y: 0, yshift: -6, yanchor: "middle" as const, showarrow: false, font: { size: 10, color: colors.textColor }, opacity: 0.85 }
            for (const [x0, x1, m] of [-ncols, 0, ncols].flatMap(d => monthSpans(years, align, bin, hc).map(([a, b, m]) => [a + d, b + d, m] as const))) {
                shapes.push({ ...under, x0, x1: x0, y0: 0, y1: -6 })
                if (x1 <= x0) continue
                shapes.push({ ...under, x0: x1, x1, y0: 0, y1: -6 })
                const half = (x1 - x0) * cellPx / 2, mid = (x0 + x1) / 2
                if (half < 12) {
                    shapes.push({ ...under, x0, x1, y0: -6, y1: -6 })
                    continue
                }
                shapes.push(
                    px(mid, -half, -6, -5, -6), px(mid, -8, -3, -5, -6), px(mid, -8, -9, -5, -6),
                    px(mid, -2, -10, 2, -2),
                    px(mid, 5, -6, half, -6), px(mid, 8, -3, 5, -6), px(mid, 8, -9, 5, -6),
                )
                if (half >= 20 && x1 >= c0 && x0 <= c1) {
                    const prev = MONTHS[(MONTHS.indexOf(m) + 11) % 12]
                    annotations.push({ ...label, x: x0, xshift: -3, xanchor: "right", text: prev }, { ...label, x: x1, xshift: 3, xanchor: "left", text: m })
                }
            }
        }

        return {
            // Narrow: room under the month names for the color bar. And the average under the grid
            height: MARGIN_T + plotPx + (narrow ? 38 : 30) + pushedPx,
            margin: { t: MARGIN_T, r: 10, b: narrow ? 38 : 30, l: narrow ? 24 : 40 },
            plot_bgcolor: colors.plotBg,
            paper_bgcolor: colors.paperBg,
            font: { color: colors.textColor },
            hovermode: "closest",
            // A box dragged across the days zooms to them (the years stay)
            dragmode: "zoom",
            showlegend: true,
            // Each day's item stands over its column, with its button (`legendButtons`). Their poles bend across a band
            // over the grid, so the items fit in fewer rows (2 on a phone, not 4); the band always has room for 4 lanes
            // (fresh views use 2 on a desktop, 3 on a phone), so lining the rows up elsewhere doesn't grow it
            legend: { placement: "x", poles: "bent", minlanes: 4, x: 0, xanchor: "left", font: { size: 12 } },
            xaxis: {
                // Under the average
                anchor: "y2",
                range: [-0.5, ncols - 0.5],
                // Pans and pinches stop a row's width past the rows' ends (on into the year before and after)
                minallowed: -ncols - 0.5,
                maxallowed: 2 * ncols - 0.5,
                tickmode: "array",
                tickvals,
                ticktext,
                tickangle: 0,
                // No tick marks (the spans above mark the months' edges); the labels sit below them.
                ticks: "outside",
                ticklen: 8,
                tickcolor: "rgba(0, 0, 0, 0)",
                showgrid: false,
                zeroline: false,
                tickfont: { size: 11 },
            },
            yaxis: {
                domain: [avgFrac.grid, 1],
                range: [years[0] - 0.5, years[years.length - 1] + 0.5],
                fixedrange: true,
                // On a phone, "’24" for 2024
                ...narrow ? {
                    tickmode: "array" as const,
                    tickvals: years.filter(y => years.length <= 16 || (years[years.length - 1] - y) % 2 === 0),
                    ticktext: years.filter(y => years.length <= 16 || (years[years.length - 1] - y) % 2 === 0).map(y => `’${String(y).slice(2)}`),
                } : { dtick: years.length > 16 ? 2 : 1 },
                showgrid: false,
                zeroline: false,
                tickfont: { size: 10 },
            },
            // Each column's average over the years: its range from the columns in view (a few extremes run off it)
            yaxis2: {
                domain: [0, avgFrac.avg],
                anchor: "x",
                fixedrange: true,
                ...avgY ? { range: avgY } : {},
                ...norm === "count" || !avgY ? { nticks: 3 } : {
                    tickmode: "array" as const,
                    tickvals: ratioTicks(avgY),
                    ticktext: ratioTicks(avgY).map(v => `${v}×`),
                },
                showgrid: false,
                zeroline: false,
                tickfont: { size: 10 },
            },
            shapes,
            annotations,
        } as Layout
    }, [years, align, bin, hc, norm, anchor, axis, monthLines, allMarked, marks, markStyle, markWidth, itemName, hoverMark, isDark, colors, rowPx, plotPx, pushedPx, narrow, width, xr, c0, c1, avgFrac, avgY])

    // Keys at the strip's top left: the picked years' average (and all years', dotted); a row's line, its year (and the
    // strip's range fits every row's)
    const shown = useMemo(() => {
        const ink = colors.textColor
        const keys: { color: string, dash?: "dot", text: string }[] = []
        if (avgCells) keys.push({ color: ink, text: yearRuns(pickedRows.map(i => years[i])) }, { color: withAlpha(ink, 0.45), dash: "dot", text: "all years" })
        if (hasRow) keys.push({ color: rowColor, text: String(years[lineRow!]) })
        if (!keys.length) return layout
        const top = avgFrac.avg
        const shapes: Partial<ShapeLayout>[] = [], annotations: Layout["annotations"] = []
        let x = 4
        for (const { color, dash, text } of keys) {
            shapes.push({ type: "line", xref: "paper", yref: "paper", xsizemode: "pixel", ysizemode: "pixel", xanchor: 0, yanchor: top, x0: x, x1: x + 12, y0: -7, y1: -7, line: { color, width: 2, ...dash ? { dash } : {} } })
            annotations.push({
                xref: "paper", yref: "paper", x: 0, y: top, xshift: x + 15, yshift: -7, xanchor: "left", yanchor: "middle", showarrow: false,
                text, font: { size: 10, color: ink }, bgcolor: withAlpha(colors.paperBg, 0.7),
            })
            x += 15 + text.length * 5.5 + 10
        }
        return {
            ...layout,
            ...hasRow && rowsY ? {
                yaxis2: {
                    ...layout.yaxis2,
                    range: rowsY,
                    ...norm === "count" ? {} : { tickvals: ratioTicks(rowsY), ticktext: ratioTicks(rowsY).map(v => `${v}×`) },
                },
            } : {},
            shapes: [...layout.shapes ?? [], ...shapes],
            annotations: [...layout.annotations ?? [], ...annotations],
        } as Layout
    }, [layout, avgCells, pickedRows, hasRow, rowsY, lineRow, years, norm, avgFrac, rowColor, colors])

    // The colorbar's marker: a count, or a ratio ("1.5×"; ratios color by their log2).
    const colorbarLabel = useCallback((z: number) => norm === "count" ? fmtVal(z) : fmtRatio(2 ** z), [norm])
    const [picked, setPicked] = useState<ColorbarHoverEvent | null>(null)
    const unitCells = bin === "week" ? "weeks" : "days"
    const perDay = bin === "week" ? " a day" : ""
    const range = picked && (() => {
        const [lo, hi] = picked.range.map(colorbarLabel)
        return pick === "above" ? `${lo} or more` : pick === "below" ? `${hi} or ${norm === "count" ? "fewer" : "less"}` : `${lo}–${hi}`
    })()

    const data = useMemo(() => [heat, ...avg, ...rowLine] as Trace[], [heat, avg, rowLine])
    return <div ref={ref} className={css.heatmap}>
        <PlotWrapper data={data} layout={shown} modules={MODULES} disableSolo
            onLegendItem={onLegendItem} legendButtons={legendButtons} hover="auto" dock={DOCK}
            onCellsChange={onCellsChange} pinnedCell={pinnedCell} onPinnedCellChange={onPinnedCellChange}
            picks={picks} onPicksChange={onPicksChange} onBandHover={onBandHover}
            xRange={xr ?? home} onXRangeChange={onXRangeChange}
            onColorbarHover={setPicked} colorbarLabel={colorbarLabel} config={CONFIG} />
        {/* One line, always there, so nothing below moves as it changes */}
        <p className={css.picked} aria-live="polite">
            {picked
                ? <><b>{picked.cells.toLocaleString()}</b> {unitCells} at {range} {norm === "count" ? `${unitLabel}${perDay}` : NORM_BASE_LABEL[norm]}</>
                : <>Hover the color bar (or drag along it) to pick out the {unitCells} at a value.</>}
        </p>
    </div>
}
