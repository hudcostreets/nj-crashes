/** A "More" button whose options open over the page (a popover), so opening them doesn't move the chart below. */
import { type ReactNode, useState } from "react"
import Popover from "@mui/material/Popover"
import css from "./MoreSettings.module.scss"

export function MoreSettings({ children, label = "More" }: { children: ReactNode, label?: string }) {
    const [anchor, setAnchor] = useState<HTMLElement | null>(null)
    return <>
        <button type="button" className={css.button} aria-haspopup="dialog" aria-expanded={!!anchor} onClick={e => setAnchor(anchor ? null : e.currentTarget)}>
            ⚙ {label}
        </button>
        <Popover
            open={!!anchor} anchorEl={anchor} onClose={() => setAnchor(null)}
            anchorOrigin={{ vertical: "bottom", horizontal: "left" }}
            slotProps={{ paper: { className: css.paper } }}
        >
            <div role="dialog" aria-label={label} className={css.content}>{children}</div>
        </Popover>
    </>
}
