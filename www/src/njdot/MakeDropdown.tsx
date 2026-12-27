import { type ReactNode, useMemo, useState } from "react"
import { MultiSelect } from "tk-multi-select"
import "tk-multi-select/style.css"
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

/** Multi-select over vehicle makes, most common first, each with its statewide vehicle count, and a search box
 *  (tk-multi-select). `selected === null` means every make. */
export function MakeDropdown({
    selected,
    onChange,
    label = 'Make',
}: {
    selected: string[] | null
    onChange: (makes: string[] | null) => void
    label?: ReactNode
}) {
    // The counts file (~180 KB) loads once the picker is about to be used (pointer over it, or focus in it), or a
    // make is already picked
    const [wanted, setWanted] = useState(false)
    const { data, error } = useParquet<CubeRow>(wanted || selected !== null ? STATEWIDE : null, ['val', 'k'])
    const counts = useMemo(() => {
        const totals = new Map<string, number>()
        for (const r of data ?? []) totals.set(r.val, (totals.get(r.val) ?? 0) + Number(r.k))
        return totals
    }, [data])
    const items = useMemo(
        () => data
            ? [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([name, n]) => ({ value: name, detail: formatCount(n) }))
            : (selected ?? []).map(name => ({ value: name })),
        [data, counts, selected],
    )
    const all = useMemo(() => items.map(i => i.value), [items])
    return (
        <div className={css.control} onPointerEnter={() => setWanted(true)} onFocus={() => setWanted(true)}>
            <div className={css.controlHeader}>{label}</div>
            <MultiSelect
                label="Makes"
                items={items}
                selected={selected ?? all}
                // Every make checked is the same as no filter
                onChange={next => onChange(data && next.length === all.length ? null : next)}
                summary={() => selected === null ? "All" : undefined}
                searchable
                header={!data ? <div className={css.makeCount}>{error ? "Couldn't load the makes" : "Loading…"}</div> : undefined}
            />
        </div>
    )
}
