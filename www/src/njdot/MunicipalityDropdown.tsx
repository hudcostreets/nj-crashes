import { useMemo } from "react"
import { MultiSelect } from "tk-multi-select"
import "tk-multi-select/style.css"
import css from "./controls.module.css"

/** The town picker, for one county's towns (tk-multi-select, searchable). Unchecking the last town checks them all
 *  again. */
export function MunicipalityDropdown({
    mc2mn,
    selected,
    onChange,
}: {
    mc2mn: Record<number, string>
    selected: number[]
    onChange: (munis: number[]) => void
}) {
    // tk-multi-select's values are strings: town codes, as text
    const items = useMemo(
        () => Object.entries(mc2mn)
            .map(([code, name]) => ({ value: code, label: name }))
            .sort((a, b) => a.label.localeCompare(b.label)),
        [mc2mn],
    )
    const values = useMemo(() => selected.map(String), [selected])
    return (
        <div className={css.control}>
            <div className={css.controlHeader}>Municipalities</div>
            <MultiSelect
                label="Municipalities"
                items={items}
                selected={values}
                onChange={next => onChange(next.map(Number))}
                summary={sel => sel.length === items.length ? "All" : undefined}
                searchable={12}
            />
        </div>
    )
}
