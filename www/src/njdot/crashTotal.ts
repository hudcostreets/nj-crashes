import { DOTEnd } from "@/src/constants"

/** A row of the monthly count files (`yms`, `ymccs`, `ymccmcs/<cc>`): crashes (`n`) per year, month and severity. */
export type MonthlyCount = { y: number, m: number, s: string, n: number, cc?: number, mc?: number }

export type Scope = { cc: number | null, mc: number | null }

/** The monthly count file for a scope, and the columns the total needs. */
export function monthlyFile({ cc, mc }: Scope): { url: string, columns: string[] } {
    const cols = ['y', 'm', 's', 'n']
    if (cc !== null && mc !== null) return { url: `/data/njdot/ymccmcs/${cc}.parquet`, columns: ['mc', ...cols] }
    if (cc !== null) return { url: '/data/njdot/ymccs.parquet', columns: ['cc', ...cols] }
    return { url: '/data/njdot/yms.parquet', columns: cols }
}

/** Injury and fatal crashes (the severities the crash table lists) in scope, in whole months before `year`-`month`. */
export function crashesBeforeMonth(rows: MonthlyCount[], year: number, month: number, { cc, mc }: Scope): number {
    let total = 0
    for (const r of rows) {
        if (r.s !== 'f' && r.s !== 'i') continue
        if (mc !== null && r.mc !== undefined && r.mc !== mc) continue
        if (cc !== null && mc === null && r.cc !== undefined && r.cc !== cc) continue
        if (r.y < year || (r.y === year && r.m < month)) total += r.n
    }
    return total
}

/** How the table's total for crashes with `dt` ≤ `before` (`YYYY-MM-DD`, the API's bound) splits: whole months, from
 *  the monthly files, and the month `before` falls in, if it's cut short and the data covers it, from the API. */
export function totalPlan(before: string): { year: number, month: number, partial: { after: string, before: string } | null } {
    const year = +before.slice(0, 4)
    const month = +before.slice(5, 7)
    const after = `${before.slice(0, 7)}-01`
    const partial = before > after && after <= DOTEnd ? { after, before } : null
    return { year, month, partial }
}
