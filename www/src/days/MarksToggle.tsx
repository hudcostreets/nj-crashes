/** Marks every holiday on each row, or none: an eye, and "Holidays" while toggles show text (`show`). */
import { show, Tip } from "@/src/lib/Toggle"
import css from "./MoreSettings.module.scss"

/** An eye, struck through while off */
function EyeIcon({ on }: { on: boolean }) {
    return <svg viewBox="0 0 24 24" width="1.15em" height="1.15em" fill="none" stroke="currentColor" strokeWidth={1.8} aria-hidden style={{ display: "block" }}>
        <path d="M1.5 12s3.8-7 10.5-7 10.5 7 10.5 7-3.8 7-10.5 7S1.5 12 1.5 12z" />
        <circle cx="12" cy="12" r="3.2" fill={on ? "currentColor" : "none"} />
        {!on && <path d="M3 3l18 18" />}
    </svg>
}

export function MarksToggle({ on, set }: { on: boolean, set: (on: boolean) => void }) {
    const text = show.useShow() === "text"
    return <Tip content={on ? "Unmark the holidays" : "Mark the holidays on each row: a line either side of each one's day"}>
        <button type="button" className={css.button} aria-pressed={on} aria-label="Mark holidays" onClick={() => set(!on)}>
            <EyeIcon on={on} />{text && <span>Holidays</span>}
        </button>
    </Tip>
}
