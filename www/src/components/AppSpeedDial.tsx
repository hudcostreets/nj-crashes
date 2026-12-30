/** SpeedDial actions used app-wide: GitHub link + theme cycler.
 *
 *  These used to live in a separate scroll-triggered `<ThemeToggle>` widget
 *  at bottom-right, which collided with use-kbd's own `<SpeedDial>` at the
 *  same corner. Folding them in as SD actions removes the second floating
 *  widget — everything sits behind the search button now. */
import { useEffect, useMemo, useState } from "react"
import { FaGithub } from "react-icons/fa"
import { MdBrightnessAuto, MdDarkMode, MdLightMode } from "react-icons/md"
import { SpeedDial, type SpeedDialAction, useAction } from "use-kbd"
import { useTheme } from "@/src/contexts/ThemeContext"
import { GitHub } from "@/src/socials"
import { show } from "@/src/lib/Toggle"
import { ControlStyleIcon } from "@/src/days/controlIcons"

const { abs } = Math

/** On a touch screen, whether the page last scrolled down (past its top): the SpeedDial gets out of the way then, as
 *  it would sit over whatever scrolls under it (e.g. `/days`'s chart, where a drag that starts on it never reaches
 *  the chart), and comes back when the page scrolls up */
function useScrolledDown(): boolean {
    const [down, setDown] = useState(false)
    useEffect(() => {
        if (!matchMedia("(pointer: coarse)").matches) return
        let last = scrollY
        const onScroll = () => {
            const y = scrollY
            // Moves under 8px add up until they reach it
            if (abs(y - last) < 8) return
            setDown(y > last && y > 80)
            last = y
        }
        addEventListener("scroll", onScroll, { passive: true })
        return () => removeEventListener("scroll", onScroll)
    }, [])
    return down
}

export function AppSpeedDial() {
    const { theme, setTheme } = useTheme()
    const themeIcon =
        theme === "light" ? <MdLightMode /> :
        theme === "dark"  ? <MdDarkMode /> :
                            <MdBrightnessAuto />
    // Toggles' icons or text (`Toggle`'s `show`): here, and Shift+I
    const to = show.useShow() === "icons" ? "text" : "icons"
    useAction("controls:show", {
        label: "Buttons: icons / text",
        group: "Controls",
        keywords: ["icons", "text", "labels", "buttons", "toggles"],
        defaultBindings: ["shift+i"],
        handler: show.toggle,
    })
    const themeLabel =
        theme === "light" ? "Light" :
        theme === "dark"  ? "Dark" :
                            "System"
    const actions: SpeedDialAction[] = useMemo(() => [
        {
            key: "github",
            label: "View on GitHub",
            icon: <FaGithub />,
            href: GitHub.href,
            external: true,
        },
        {
            key: "theme",
            label: `Theme: ${themeLabel} (click to cycle)`,
            icon: themeIcon,
            onClick: () => setTheme(theme === "light" ? "dark" : theme === "dark" ? "system" : "light"),
        },
        {
            key: "controls",
            label: `Show button ${to} (Shift+I)`,
            icon: <ControlStyleIcon to={to} />,
            onClick: show.toggle,
        },
    ], [theme, themeIcon, themeLabel, setTheme, to])
    const away = useScrolledDown()
    return <SpeedDial actions={actions} className={away ? "speed-dial-away" : undefined} />
}
