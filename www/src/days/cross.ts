/** How the tapped (or hovered, or scrubbed) day stands out: its row and column, past the rest of the grid (pltly's
 *  `hovercross`), by any of four styles, each at a fixed strength. Set in the chart's settings ("More"). */
import type { HoverCrossShow, HoverCrossStyle } from "pltly/svg"

/** Which of the day's row and column stand out: both, one, or neither (`?xs=`) */
export type CrossShow = "rc" | "r" | "c" | "none"
export const CROSS_SHOWS: CrossShow[] = ["rc", "r", "c", "none"]
const SHOW: Record<CrossShow, HoverCrossShow> = { rc: "row+column", r: "row", c: "column", none: "none" }

/** The styles, as `?xf=`'s letters (`flagPackParam`: the letters of those not at their default): f(ade) the rest of
 *  the grid, b(righten) the row and column, w(iden) them over their neighbors (what shows a phone's ~1px day), o(utline)
 *  them. Fade and widen are on by default: on /days' dark gray cells a fade alone only dims the bright ones. */
export const CROSS_FLAGS = { f: true, b: false, w: true, o: false }
export type CrossFlags = Record<keyof typeof CROSS_FLAGS, boolean>
export const CROSS_STYLES: { flag: keyof CrossFlags, label: string, tip: string }[] = [
    { flag: "f", label: "Fade", tip: "Dim the rest of the grid" },
    { flag: "b", label: "Brighten", tip: "Lighten the row and column (their own colors, so mildly)" },
    { flag: "w", label: "Widen", tip: "Draw the column wider, and the row taller, over their neighbors" },
    { flag: "o", label: "Outline", tip: "Lines along the row's and column's edges" },
]

/** Each style's strength: the rest veiled at 40%; the row and column lightened 10%, 5px wider (taller), or edged in 1px */
const STRENGTH = { fade: 0.4, brighten: 0.1, widen: 5, outline: 1 }

/** pltly's `hovercross` for a heatmap trace */
export function hovercross(show: CrossShow, flags: CrossFlags): HoverCrossStyle {
    return {
        show: SHOW[show],
        fade: flags.f ? STRENGTH.fade : false,
        brighten: flags.b ? STRENGTH.brighten : false,
        widen: flags.w ? STRENGTH.widen : false,
        outline: flags.o ? STRENGTH.outline : false,
    }
}
