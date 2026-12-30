/** The times of day counted (`?h=`): any of five, as the other filters' dropdowns (tk-multi-select). */
import { MultiSelect } from "tk-multi-select"
import "tk-multi-select/style.css"
import { Tip } from "@/src/lib/Toggle"
import css from "@/src/njdot/controls.module.css"
import { HOURS } from "./query"

/** The button's text: "Hours All", one time's name, two joined ("Morning + Evening"), or "3 of 5" */
const summary = (selected: readonly string[]) => {
    const names = HOURS.filter(h => selected.includes(h.key)).map(h => h.label)
    const text = names.length === HOURS.length ? "All" : names.length <= 2 ? names.join(" + ") : `${names.length} of ${HOURS.length}`
    return <span className={css.summary}><span className={css.summaryName}>Hours</span> {text}</span>
}

export function HoursDropdown({ selected, onChange }: { selected: readonly string[], onChange: (keys: string[]) => void }) {
    return <MultiSelect<string>
        label="Hours" Tip={Tip} empty="lock" className={css.dropdown}
        items={HOURS.map(h => ({ value: h.key, label: h.label, detail: h.span }))}
        selected={selected} onChange={onChange} summary={summary}
        header={<p className={css.dropdownHelp}>The hours counted: crashes (or people, or vehicles) in any of these.</p>}
    />
}
