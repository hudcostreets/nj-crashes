/** How the tapped (or hovered, or scrubbed) day stands out: its row and column, past the rest of the grid (pltly's
 *  `hovercross`), each style at a strength from the chart's settings ("More"). */
import type { HoverCrossShow, HoverCrossStyle } from "pltly/svg"

/** Which of the day's row and column stand out: both, one, or neither (`?xs=`) */
export type CrossShow = "rc" | "r" | "c" | "none"
export const CROSS_SHOWS: CrossShow[] = ["rc", "r", "c", "none"]
const SHOW: Record<CrossShow, HoverCrossShow> = { rc: "row+column", r: "row", c: "column", none: "none" }
export const crossShow = (row: boolean, col: boolean): CrossShow => row ? (col ? "rc" : "r") : col ? "c" : "none"

/** The styles' strengths, as their URL params (`?cf=` etc.) hold them: the rest of the grid faded (%), the row and
 *  column brightened (%), widened over their neighbors (px: what shows a phone's ~1px day), outlined (px); 0: off */
export type CrossStrengths = { fade: number, brighten: number, widen: number, outline: number }
export const CROSS_STYLES: { key: keyof CrossStrengths, param: string, label: string, tip: string, def: number, max: number, unit: string }[] = [
    { key: "fade", param: "cf", label: "Fade the rest", tip: "How much the rest of the grid dims", def: 60, max: 90, unit: "%" },
    { key: "brighten", param: "cb", label: "Brighten", tip: "How much the row and column lighten (their own colors, so mildly)", def: 15, max: 50, unit: "%" },
    { key: "widen", param: "cw", label: "Widen", tip: "How much wider the column is drawn, and the row taller, over their neighbors", def: 8, max: 20, unit: "px" },
    { key: "outline", param: "co", label: "Outline", tip: "Lines along the row's and column's edges, this wide", def: 0, max: 4, unit: "px" },
]
export const CROSS_DEFAULTS = Object.fromEntries(CROSS_STYLES.map(s => [s.key, s.def])) as CrossStrengths

/** pltly's `hovercross` for a heatmap trace */
export function hovercross(show: CrossShow, { fade, brighten, widen, outline }: CrossStrengths): HoverCrossStyle {
    return {
        show: SHOW[show],
        fade: fade ? fade / 100 : false,
        brighten: brighten ? brighten / 100 : false,
        widen: widen || false,
        outline: outline || false,
    }
}
