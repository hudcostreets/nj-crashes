import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useParquet } from "@/src/lib/useParquet"
import type { CubeRow } from "./data"
import css from "./controls.module.css"

const STATEWIDE = '/data/njdot/cube/make/s.parquet'

function formatCount(n: number): string {
    if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`
    if (n >= 1e4) return `${Math.round(n / 1e3)}k`
    if (n >= 1e3) return `${(n / 1e3).toFixed(1)}k`
    return String(n)
}

/** Multi-select over vehicle makes, most common first, with a search box. `selected === null` means every make. */
export function MakeDropdown({
    selected,
    onChange,
    label = 'Make',
}: {
    selected: string[] | null
    onChange: (makes: string[] | null) => void
    label?: ReactNode
}) {
    const [isOpen, setIsOpen] = useState(false)
    const [query, setQuery] = useState('')
    const detailsRef = useRef<HTMLDetailsElement>(null)
    const searchRef = useRef<HTMLInputElement>(null)
    // Guard against onToggle firing during parent re-renders
    const suppressToggle = useRef(false)

    // Statewide vehicle counts per make, for ordering and display. Loaded once the list is first needed.
    const { data, error } = useParquet<CubeRow>(isOpen || selected !== null ? STATEWIDE : null, ['val', 'k'])
    const counts = useMemo(() => {
        const totals = new Map<string, number>()
        for (const r of data ?? []) totals.set(r.val, (totals.get(r.val) ?? 0) + Number(r.k))
        return totals
    }, [data])
    const makes = useMemo(
        () => data ? [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name) : selected ?? [],
        [data, counts, selected],
    )

    const isSelected = (name: string) => selected === null || selected.includes(name)
    const allSelected = selected === null
    const summaryText = allSelected ? 'All makes'
        : selected.length === 0 ? 'No makes'
        : selected.length === 1 ? selected[0]
        : `${selected.length} makes`

    const shown = query ? makes.filter(m => m.toLowerCase().includes(query.toLowerCase())) : makes

    const stableOnChange = useCallback((next: string[] | null) => {
        suppressToggle.current = true
        // Every make checked is the same as no filter.
        onChange(next !== null && makes.length > 0 && next.length === makes.length ? null : next)
        requestAnimationFrame(() => {
            if (detailsRef.current) detailsRef.current.open = true
            suppressToggle.current = false
        })
    }, [onChange, makes.length])

    const toggle = (name: string) => {
        const current = selected ?? makes
        stableOnChange(current.includes(name) ? current.filter(m => m !== name) : [...current, name])
    }
    const solo = (name: string) => {
        stableOnChange(selected?.length === 1 && selected[0] === name ? null : [name])
    }

    useEffect(() => {
        if (!isOpen) return
        searchRef.current?.focus()
        const handleClickOutside = (e: MouseEvent) => {
            if (detailsRef.current && !detailsRef.current.contains(e.target as Node)) {
                setIsOpen(false)
                detailsRef.current.open = false
            }
        }
        document.addEventListener('click', handleClickOutside)
        return () => document.removeEventListener('click', handleClickOutside)
    }, [isOpen])

    return (
        <div className={css.control}>
            <div className={css.controlHeader}>{label}</div>
            <details
                ref={detailsRef}
                className={css.countyDropdown}
                open={isOpen}
                onToggle={(e) => {
                    if (suppressToggle.current) {
                        e.preventDefault()
                        return
                    }
                    setIsOpen((e.target as HTMLDetailsElement).open)
                }}
            >
                <summary>{summaryText}</summary>
                <div className={css.countyList}>
                    <input
                        ref={searchRef}
                        className={css.makeSearch}
                        type="search"
                        placeholder="Search makes"
                        value={query}
                        onChange={e => setQuery(e.target.value)}
                        onKeyDown={e => {
                            // Enter solos the only match.
                            if (e.key === 'Enter' && shown.length === 1) solo(shown[0])
                        }}
                    />
                    {!query && (
                        <label className={css.selectAll}>
                            <input type="checkbox" checked={allSelected} onChange={() => stableOnChange(allSelected ? [] : null)} />
                            {allSelected ? 'Deselect All' : 'Select All'}
                        </label>
                    )}
                    {!data && <div className={css.makeCount}>{error ? "Couldn't load the makes" : 'Loading…'}</div>}
                    {shown.map(name => (
                        <label key={name} className={css.muniRow}>
                            <input type="checkbox" checked={isSelected(name)} onChange={() => toggle(name)} />
                            <span
                                className={css.muniName}
                                onClick={(e) => {
                                    e.preventDefault()
                                    solo(name)
                                }}
                                title={selected?.length === 1 && selected[0] === name ? 'Show all' : `Only ${name}`}
                            >
                                {name}
                            </span>
                            {counts.has(name) && <span className={css.makeCount}>{formatCount(counts.get(name)!)}</span>}
                        </label>
                    ))}
                </div>
            </details>
        </div>
    )
}
