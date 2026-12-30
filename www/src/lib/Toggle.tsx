/** tk-toggle's row of radios (as path's controls), with the site's tooltips, and its icons or text site-wide. */
import { type ReactElement, type ReactNode } from "react"
import { showSetting, Toggle as TkToggle, ToggleButton as TkToggleButton, type ToggleButtonProps, type ToggleProps } from "tk-toggle"
import "tk-toggle/style.css"
import { Tooltip } from "@/src/tooltip"

/** Whether toggles show their icons or their text, site-wide: Shift+I, or the SpeedDial's "Aa" action. Kept in
 *  `localStorage`, and followed by other tabs. */
export const show = showSetting("nj-crashes:control-style", "icons")

/** tk's tip slot (tk-toggle's and tk-multi-select's `Tip`), as the site's MUI tooltip */
export function Tip({ content, children }: { content: ReactNode, children: ReactElement }) {
    // `describeChild`: the tip describes the control; its own text still names it
    return <Tooltip describeChild title={content}>{children}</Tooltip>
}

export function Toggle<V extends string>(props: ToggleProps<V>) {
    return <TkToggle Tip={Tip} show={show.useShow()} {...props} />
}

/** One on/off button, drawn like one of `Toggle`'s, with the site's tooltips */
export function ToggleButton(props: ToggleButtonProps) {
    return <TkToggleButton Tip={Tip} show={show.useShow()} {...props} />
}
