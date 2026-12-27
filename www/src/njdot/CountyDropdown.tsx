import { useMemo } from "react"
import { MultiSelect, type TipProps } from "tk-multi-select"
import "tk-multi-select/style.css"
import { Tooltip } from "@/src/tooltip"
import { Counties, CountyGroups } from "./data"
import css from "./controls.module.css"

const countyEntries = Object.entries(Counties).map(([code, name]) => ({
    code: Number(code),
    name,
})).sort((a, b) => a.name.localeCompare(b.name))

// tk-multi-select's values are strings: county codes, as text
const ITEMS = countyEntries.map(({ code, name }) => ({ value: String(code), label: name }))
const GROUP_SECTIONS = [{
    heading: "Regions (MPOs)",
    groups: CountyGroups.map(({ name, org, codes }) => ({
        label: name,
        values: codes.map(String),
        tip: `${org}: ${codes.map(c => Counties[c]).sort().join(", ")}`,
    })),
}]

/** tk-multi-select's tips, in the site's tooltip */
const Tip = ({ content, children }: TipProps) => <Tooltip title={content} placement="right" describeChild>{children}</Tooltip>

/** The County picker: counties, and NJ's three planning regions (MPOs) as groups. Unchecking the last county checks
 *  them all again. */
export function CountyDropdown({
    selected,
    onChange,
}: {
    selected: number[]
    onChange: (counties: number[]) => void
}) {
    const values = useMemo(() => selected.map(String), [selected])
    const summary = (sel: readonly string[]) => {
        if (sel.length === ITEMS.length) return "All"
        const region = CountyGroups.find(g => g.codes.length === sel.length && g.codes.every(c => sel.includes(String(c))))
        return region?.name
    }
    return (
        <div className={css.control}>
            <div className={css.controlHeader}>Counties</div>
            <MultiSelect
                label="Counties"
                items={ITEMS}
                groupSections={GROUP_SECTIONS}
                selected={values}
                onChange={next => onChange(next.map(Number))}
                summary={summary}
                Tip={Tip}
            />
        </div>
    )
}
