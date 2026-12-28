import type { Trace } from "pltly/svg"

export type Cell = string | number | null
/** A chart's plotted numbers: one row per x value, one column per series. */
export type PlotTable = { columns: string[]; rows: Cell[][] }

export type TableOpts = {
    /** The first column's header, e.g. "Year". */
    xLabel: string
    /** Which traces are series. Default: named traces shown in the legend (`showlegend !== false`), not hidden
     *  (`visible !== false`): helper traces (12-month averages, totals' text) are left out. */
    include?: (trace: Partial<Trace>) => boolean
    /** Add a "Total" column summing the series (for stacked bars). Default: none. */
    total?: boolean
    /** Shows each x value (after rows are sorted by the raw value), e.g. a date as "Dec 28". */
    formatX?: (x: Cell) => Cell
}

const defaultInclude = (t: Partial<Trace>) => !!t.name && t.showlegend !== false && t.visible !== false

const ISO = /^\d{4}-\d{2}(-\d{2})?/

/** Rows sorted by x when the x values are all numbers or all ISO dates ("2024", "2024-05", "2024-05-01…");
 *  otherwise (categories, e.g. "Jan"…"Dec") in the order the traces give them. */
export function tracesToTable(traces: Partial<Trace>[], { xLabel, include = defaultInclude, total = false, formatX }: TableOpts): PlotTable {
    const series = traces.filter(include)
    const xs: Cell[] = []
    const seen = new Set<string>()
    const cols = series.map(t => {
        const byX = new Map<string, Cell>()
        const tx = (t.x ?? []) as Cell[]
        const ty = (t.y ?? []) as Cell[]
        tx.forEach((x, i) => {
            const k = String(x)
            if (!seen.has(k)) { seen.add(k); xs.push(x) }
            byX.set(k, ty[i] ?? null)
        })
        return byX
    })
    if (xs.every(x => typeof x === 'number')) xs.sort((a, b) => (a as number) - (b as number))
    else if (xs.every(x => typeof x === 'string' && ISO.test(x))) xs.sort()
    const withTotal = total
    const rows = xs.map(x => {
        const vals = cols.map(byX => byX.get(String(x)) ?? null)
        const row: Cell[] = [formatX ? formatX(x) : x, ...vals]
        if (withTotal) {
            const nums = vals.filter((v): v is number => typeof v === 'number')
            row.push(nums.length ? round(nums.reduce((a, b) => a + b, 0)) : null)
        }
        return row
    })
    return {
        columns: [xLabel, ...series.map(t => String(t.name)), ...withTotal ? ['Total'] : []],
        rows: rows.map(r => r.map(v => typeof v === 'number' ? round(v) : v)),
    }
}

/** Whole numbers as they are; others to 2 decimals (percentages, averages). */
function round(v: number): number {
    return Number.isInteger(v) ? v : Math.round(v * 100) / 100
}

function csvCell(v: Cell): string {
    if (v === null) return ''
    const s = String(v)
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function toCsv({ columns, rows }: PlotTable): string {
    return [columns, ...rows].map(r => r.map(csvCell).join(',')).join('\n') + '\n'
}

/** "NJ DOT Crash Data: People, by Victim Type" → "nj-dot-crash-data-people-by-victim-type" */
export function slug(s: string): string {
    return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
}
