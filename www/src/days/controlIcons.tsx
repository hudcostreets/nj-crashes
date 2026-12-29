/** Icons for `/days`'s toggles (tk-toggle's `icon`, shown while toggles show icons): 1em, in the text's color. */
const box = { width: "1.15em", height: "1.15em", display: "block" } as const

/** Crashes: a burst */
export const CrashIcon = () =>
    <svg viewBox="0 0 24 24" style={box} fill="currentColor" aria-hidden>
        <path d="M12 1.5l2.2 5.6 5.4-2.9-1.9 5.8 5.8 1.9-5.4 2.9 2.9 5.4-5.8-1.9L12.9 24l-2.2-5.6-5.4 2.9 1.9-5.8-5.8-1.9 5.4-2.9L3.9 5.3l5.8 1.9z" />
    </svg>

/** People: a head and shoulders */
export const PeopleIcon = () =>
    <svg viewBox="0 0 24 24" style={box} fill="currentColor" aria-hidden>
        <circle cx="12" cy="7" r="4.5" />
        <path d="M3 22c0-5 4-8.5 9-8.5s9 3.5 9 8.5z" />
    </svg>

/** Vehicles: a car, side on */
export const VehicleIcon = () =>
    <svg viewBox="0 0 24 24" style={box} fill="currentColor" aria-hidden>
        <path d="M5.5 6.5h9.2l3.6 4.3 2.9.7c.5.1.8.5.8 1v3.7c0 .5-.4.8-.8.8h-1.5a2.6 2.6 0 0 0-5.1 0H9.4a2.6 2.6 0 0 0-5.1 0H2.8c-.5 0-.8-.4-.8-.8v-3.5c0-.4.2-.7.6-.8l1.1-.3zm1 1.6l-1.6 2.6h5.8V8.1zm5.7 0v2.6h4.2l-2.2-2.6z" />
        <circle cx="6.85" cy="17.3" r="1.9" /><circle cx="17.15" cy="17.3" r="1.9" />
    </svg>

/** Cells, a day each: a fine grid */
export const DaysIcon = () =>
    <svg viewBox="0 0 24 24" style={box} fill="currentColor" aria-hidden>
        {[3, 9.5, 16].flatMap(y => [2, 7, 12, 17].map(x => <rect key={`${x},${y}`} x={x} y={y} width="4" height="5" rx="0.6" />))}
    </svg>

/** Cells, a week each: a coarse grid */
export const WeeksIcon = () =>
    <svg viewBox="0 0 24 24" style={box} fill="currentColor" aria-hidden>
        {[3, 9.5, 16].flatMap(y => [2, 12.5].map(x => <rect key={`${x},${y}`} x={x} y={y} width="9.5" height="5" rx="0.6" />))}
    </svg>

/** What the "icons / text" switch switches to: "Aa" for text, a row of bars for icons (as path's) */
export function ControlStyleIcon({ to }: { to: "icons" | "text" }) {
    return to === "text"
        ? <span style={{ fontSize: "0.8em", fontWeight: 600, lineHeight: 1 }}>Aa</span>
        : <svg viewBox="0 0 20 16" style={{ width: "1.1em", height: "1em" }} fill="currentColor" aria-hidden>
            <rect x="2" y="7" width="4" height="7" rx="0.8" />
            <rect x="8" y="3" width="4" height="11" rx="0.8" />
            <rect x="14" y="5" width="4" height="9" rx="0.8" />
        </svg>
}
