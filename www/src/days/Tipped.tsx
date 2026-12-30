/** A control with a tip: hovered (a mouse) or long-pressed (a finger: MUI's), it shows; a long press's release doesn't
 *  also click the control (open a dropdown), as a tap does. */
import { type ReactNode, useRef } from "react"
import { Tip } from "@/src/lib/Toggle"
import css from "@/src/routes/DaysPage.module.scss"

/** A press this long is for the tip */
const LONG_MS = 500

export function Tipped({ tip, children }: { tip: ReactNode, children: ReactNode }) {
    const since = useRef(0)
    return <Tip content={tip}>
        <span
            className={css.tipped}
            onTouchStart={() => { since.current = Date.now() }}
            onClickCapture={e => {
                if (since.current && Date.now() - since.current > LONG_MS) { e.preventDefault(); e.stopPropagation() }
                since.current = 0
            }}
        >{children}</span>
    </Tip>
}
