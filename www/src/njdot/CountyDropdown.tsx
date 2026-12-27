import { useEffect, useRef, useState } from "react"
import { Tooltip } from "@/src/tooltip"
import { Counties, CountyGroups } from "./data"
import css from "./controls.module.css"

const countyEntries = Object.entries(Counties).map(([code, name]) => ({
    code: Number(code),
    name,
})).sort((a, b) => a.name.localeCompare(b.name))

export function CountyDropdown({
    selected,
    onChange,
}: {
    selected: number[]
    onChange: (counties: number[]) => void
}) {
    const [isOpen, setIsOpen] = useState(false)
    const detailsRef = useRef<HTMLDetailsElement>(null)

    const allSelected = selected.length === countyEntries.length
    const noneSelected = selected.length === 0
    const sameSet = (codes: number[]) => codes.length === selected.length && codes.every(c => selected.includes(c))
    const summaryText = allSelected
        ? "All"
        : noneSelected
            ? "None"
            : selected.length === 1
                ? Counties[selected[0]]
                : CountyGroups.find(g => sameSet(g.codes))?.name ?? `${selected.length} counties`

    /** Clicking a name: only it, or all again if it already was the only one */
    const solo = (codes: number[]) => onChange(sameSet(codes) ? countyEntries.map(c => c.code) : codes)
    const toggleGroup = (codes: number[]) => onChange(
        codes.every(c => selected.includes(c))
            ? selected.filter(c => !codes.includes(c))
            : [...selected, ...codes.filter(c => !selected.includes(c))]
    )

    const toggleAll = () => {
        if (allSelected) {
            onChange([])
        } else {
            onChange(countyEntries.map(c => c.code))
        }
    }

    const toggleCounty = (code: number) => {
        if (selected.includes(code)) {
            onChange(selected.filter(c => c !== code))
        } else {
            onChange([...selected, code])
        }
    }

    // Close dropdown when clicking outside
    useEffect(() => {
        if (!isOpen) return

        const handleClickOutside = (e: MouseEvent) => {
            if (detailsRef.current && !detailsRef.current.contains(e.target as Node)) {
                setIsOpen(false)
                detailsRef.current.open = false
            }
        }

        // Use bubbling phase - just close dropdown, let click proceed normally
        document.addEventListener('click', handleClickOutside)
        return () => document.removeEventListener('click', handleClickOutside)
    }, [isOpen])

    return (
        <div className={css.control}>
            <div className={css.controlHeader}>Counties</div>
            <details
                ref={detailsRef}
                className={css.countyDropdown}
                open={isOpen}
                onToggle={(e) => setIsOpen((e.target as HTMLDetailsElement).open)}
            >
                <summary>{summaryText}</summary>
                <div className={css.countyList}>
                    <label className={css.selectAll}>
                        <input
                            type="checkbox"
                            checked={allSelected}
                            onChange={toggleAll}
                        />
                        {allSelected ? "Deselect All" : "Select All"}
                    </label>
                    <div className={css.groupRows}>
                        {CountyGroups.map(({ name, org, codes }) => {
                            const n = codes.filter(c => selected.includes(c)).length
                            return (
                                <label key={name} className={css.muniRow}>
                                    <GroupCheckbox
                                        checked={n === codes.length}
                                        indeterminate={n > 0 && n < codes.length}
                                        onChange={() => toggleGroup(codes)}
                                    />
                                    <Tooltip
                                        describeChild
                                        placement="right"
                                        title={`${org} region: ${codes.map(c => Counties[c]).sort().join(', ')}. Click for only these.`}
                                    >
                                        <span
                                            className={css.muniName}
                                            onClick={(e) => {
                                                e.preventDefault()
                                                solo(codes)
                                            }}
                                        >
                                            {name}
                                        </span>
                                    </Tooltip>
                                </label>
                            )
                        })}
                    </div>
                    {countyEntries.map(({ code, name }) => (
                        <label key={code} className={css.muniRow}>
                            <input
                                type="checkbox"
                                checked={selected.includes(code)}
                                onChange={() => toggleCounty(code)}
                            />
                            <span
                                className={css.muniName}
                                onClick={(e) => {
                                    e.preventDefault()
                                    solo([code])
                                }}
                                title={sameSet([code]) ? 'Show all' : `Only ${name}`}
                            >
                                {name}
                            </span>
                        </label>
                    ))}
                </div>
            </details>
        </div>
    )
}

function GroupCheckbox({ checked, indeterminate, onChange }: { checked: boolean, indeterminate: boolean, onChange: () => void }) {
    const ref = useRef<HTMLInputElement>(null)
    useEffect(() => {
        if (ref.current) ref.current.indeterminate = indeterminate
    }, [indeterminate])
    return <input ref={ref} type="checkbox" checked={checked} onChange={onChange} />
}
