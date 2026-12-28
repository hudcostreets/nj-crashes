import { useMemo, useState } from "react"
import type { Trace } from "pltly/svg"
import { slug, toCsv, tracesToTable, type Cell, type PlotTable, type TableOpts } from "./plotTable"
import css from "./PlotData.module.scss"

const { isInteger } = Number

/** Values with thousands separators; the x column (years, months) as it is. */
function fmt(v: Cell, col: number): string {
    if (v === null) return ''
    if (typeof v === 'number' && col > 0) return isInteger(v) ? v.toLocaleString() : v.toFixed(2)
    return String(v)
}

/** Below a chart: "Table" shows the numbers it plots (one row per x value, one column per series), "CSV" downloads
 *  them. The table comes from the chart's `traces` (see `tracesToTable`), or is given (`table`) where the traces
 *  don't map to columns one to one. `name` (e.g. the chart's title and its filters) names the file. */
export function PlotData({ name, ...props }: { name: string } & (
    | ({ traces: Partial<Trace>[], table?: never } & TableOpts)
    | { table: PlotTable, traces?: never }
)) {
    const [open, setOpen] = useState(false)
    const { traces, table: given } = props
    const opts = props as TableOpts
    const table = useMemo(
        () => given ?? tracesToTable(traces!, opts),
        [given, traces, opts.xLabel, opts.include, opts.total, opts.formatX],
    )
    if (!table.rows.length) return null
    const download = () => {
        const url = URL.createObjectURL(new Blob([toCsv(table)], { type: 'text/csv' }))
        const a = document.createElement('a')
        a.href = url
        a.download = `${slug(name)}.csv`
        a.click()
        URL.revokeObjectURL(url)
    }
    return (
        <div className={css.plotData} data-pltly-keep-pin>
            <div className={css.buttons}>
                <button type="button" onClick={() => setOpen(!open)} aria-expanded={open}>
                    {open ? '▾' : '▸'} Table
                </button>
                <button type="button" onClick={download}>⤓ CSV</button>
            </div>
            {open && (
                <div className={css.scroll}>
                    <table>
                        <thead>
                            <tr>{table.columns.map(c => <th key={c}>{c}</th>)}</tr>
                        </thead>
                        <tbody>
                            {table.rows.map(r => (
                                <tr key={String(r[0])}>{r.map((v, i) => <td key={i}>{fmt(v, i)}</td>)}</tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </div>
    )
}
