/** The heatmap's legend for its moving days (DST switches, holidays). Each has two targets, as in awair's legend: the
 *  swatch shows or hides that day's marks, and the label lines the rows up on it (again: back to dates). Hovering
 *  either highlights its marks. */
import { Tooltip } from "@/src/tooltip"
import { MOVING_DAYS } from "./dates"
import { MOVING_DAY_COLORS } from "./DaysHeatmap"
import css from "./HolidayLegend.module.scss"

export default function HolidayLegend({ marks, setMarks, align, setAlign, setHover, isDark }: {
    marks: string[]
    setMarks: (m: string[]) => void
    align: string
    setAlign: (a: string) => void
    setHover: (key: string | null) => void
    isDark: boolean
}) {
    const all = marks.length === MOVING_DAYS.length
    return (
        <div className={css.legend} onMouseLeave={() => setHover(null)}>
            {MOVING_DAYS.map(md => {
                const color = MOVING_DAY_COLORS[md.key][isDark ? "dark" : "light"]
                const on = marks.includes(md.key)
                const aligned = align === md.key
                return (
                    <span key={md.key} className={css.item} onMouseEnter={() => setHover(md.key)}>
                        <Tooltip title={on ? `Hide ${md.label}'s marks` : `Mark ${md.label} on each row`}>
                            <button
                                type="button"
                                className={css.swatch}
                                aria-pressed={on}
                                aria-label={`${md.label}: marks`}
                                style={{ borderColor: color, background: on ? color : "transparent" }}
                                onClick={() => setMarks(on ? marks.filter(k => k !== md.key) : MOVING_DAYS.map(d => d.key).filter(k => k === md.key || marks.includes(k)))}
                            />
                        </Tooltip>
                        <Tooltip title={aligned ? "Back to columns by date" : `Line each year's row up on its ${md.label}`}>
                            <button
                                type="button"
                                className={aligned ? `${css.label} ${css.aligned}` : css.label}
                                aria-pressed={aligned}
                                onClick={() => setAlign(aligned ? "date" : md.key)}
                            >
                                {md.label}{aligned && " ⇤⇥"}
                            </button>
                        </Tooltip>
                    </span>
                )
            })}
            <button type="button" className={css.all} onClick={() => setMarks(all ? [] : MOVING_DAYS.map(d => d.key))}>
                {all ? "Hide all" : "Show all"}
            </button>
        </div>
    )
}
