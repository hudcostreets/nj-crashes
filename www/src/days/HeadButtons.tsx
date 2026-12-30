/** Buttons by the heatmap's title, beside the holidays' eye and the settings: what the color bar picks out (a cycle:
 *  ≈ near a value, ≥ at or above it, ≤ at or below it), and lined up on a holiday, whether it's in the middle and
 *  whether the x-axis counts weeks from it. */
import { type ReactNode } from "react"
import { show, Tip } from "@/src/lib/Toggle"
import type { Pick } from "./DaysHeatmap"
import css from "./MoreSettings.module.scss"

function HeadButton({ label, text, tip, icon, pressed, onClick }: {
    /** For screen readers, and as its text while toggles show text */
    label: string
    text?: string
    tip: ReactNode
    icon: ReactNode
    pressed?: boolean
    onClick: () => void
}) {
    const asText = show.useShow() === "text"
    return <Tip content={tip}>
        <button type="button" className={css.button} aria-label={label} aria-pressed={pressed} onClick={onClick}>
            {icon}{asText && text && <span>{text}</span>}
        </button>
    </Tip>
}

const glyph = (g: string) => <span className={css.glyph} aria-hidden>{g}</span>

const PICK_GLYPHS: Record<Pick, string> = { near: "≈", above: "≥", below: "≤" }
const PICK_TIPS: Record<Pick, string> = {
    near: "The color bar picks out the days near a value (tap: at or above it)",
    above: "The color bar picks out the days at or above a value (tap: at or below it)",
    below: "The color bar picks out the days at or below a value (tap: near it)",
}
const NEXT_PICK: Record<Pick, Pick> = { near: "above", above: "below", below: "near" }

export function PicksButton({ pick, setPick }: { pick: Pick, setPick: (p: Pick) => void }) {
    return <HeadButton
        label={`Color bar picks: ${{ near: "near a value", above: "at or above", below: "at or below" }[pick]}`}
        text="Picks" tip={PICK_TIPS[pick]} icon={glyph(PICK_GLYPHS[pick])} onClick={() => setPick(NEXT_PICK[pick])}
    />
}

/** Lines centered on each other (as a text editor's "center" alignment) */
const CenterIcon = () =>
    <svg viewBox="0 0 24 24" width="1.15em" height="1.15em" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden style={{ display: "block" }}>
        <path d="M4 5h16M8 10h8M4 15h16M8 20h8" />
    </svg>

export function MiddleButton({ middle, setMiddle, holiday, halfWeeks }: { middle: boolean, setMiddle: (m: boolean) => void, holiday: string, halfWeeks: number }) {
    return <HeadButton
        label={`${holiday} in the middle`} text="Middle" pressed={middle} icon={<CenterIcon />} onClick={() => setMiddle(!middle)}
        tip={middle
            ? `${holiday} in the middle, ${halfWeeks} weeks either side, into the years before and after (tap: where it usually falls)`
            : `${holiday} where it usually falls, each row about Jan–Dec (tap: in the middle, ${halfWeeks} weeks either side)`}
    />
}

export function WeeksAxisButton({ weeks, setWeeks, holiday }: { weeks: boolean, setWeeks: (w: boolean) => void, holiday: string }) {
    return <HeadButton
        label={`x-axis: weeks from ${holiday}`} text="Weeks" pressed={weeks} icon={glyph("±w")} onClick={() => setWeeks(!weeks)}
        tip={weeks ? `The x-axis counts weeks from ${holiday} (tap: months)` : `The x-axis shows months (tap: weeks from ${holiday})`}
    />
}
