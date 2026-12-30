/** A "More" button whose options open over the page (a popover), so opening them doesn't move the chart below. A
 *  gear, and its name too while toggles show text (`show`). */
import { type ReactNode, useState } from "react"
import Popover from "@mui/material/Popover"
import { show, Tip } from "@/src/lib/Toggle"
import css from "./MoreSettings.module.scss"

export function MoreSettings({ children, label = "More" }: { children: ReactNode, label?: string }) {
    const [anchor, setAnchor] = useState<HTMLElement | null>(null)
    const text = show.useShow() === "text"
    return <>
        <Tip content={`${label} settings`}>
            <button
                type="button" className={css.button} aria-label={`${label} settings`} aria-haspopup="dialog" aria-expanded={!!anchor}
                onClick={e => setAnchor(anchor ? null : e.currentTarget)}
            >
                ⚙{text && ` ${label}`}
            </button>
        </Tip>
        <Popover
            open={!!anchor} anchorEl={anchor} onClose={() => setAnchor(null)}
            anchorOrigin={{ vertical: "bottom", horizontal: "right" }} transformOrigin={{ vertical: "top", horizontal: "right" }}
            slotProps={{ root: { "data-pltly-keep-pin": "" } as object, paper: { className: css.paper } }}
        >
            <div role="dialog" aria-label={`${label} settings`} className={css.content}>{children}</div>
        </Popover>
    </>
}
