/** tk-toggle's row of radios (as path's controls), with the site's tooltips. */
import { type ReactElement, type ReactNode } from "react"
import { Toggle as TkToggle, type ToggleProps } from "tk-toggle"
import "tk-toggle/style.css"
import { Tooltip } from "@/src/tooltip"

/** tk's tip slot (tk-toggle's and tk-multi-select's `Tip`), as the site's MUI tooltip */
export function Tip({ content, children }: { content: ReactNode, children: ReactElement }) {
    // `describeChild`: the tip describes the control; its own text still names it
    return <Tooltip describeChild title={content}>{children}</Tooltip>
}

export function Toggle<V extends string>(props: ToggleProps<V>) {
    return <TkToggle Tip={Tip} show="text" {...props} />
}
