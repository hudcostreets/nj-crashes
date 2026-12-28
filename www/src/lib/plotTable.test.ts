import { describe, expect, it } from "vitest"
import { slug, toCsv, tracesToTable } from "./plotTable"

describe("tracesToTable", () => {
    it("pivots stacked bars by x, with a Total, leaving out helper traces", () => {
        const table = tracesToTable([
            { type: 'bar', name: 'Fatal', x: [2024, 2023], y: [685, 606] },
            { type: 'bar', name: 'Injury', x: [2023, 2024, 2025], y: [53000, 59000, 58000] },
            { type: 'scatter', name: 'Total (12mo)', showlegend: false, x: [2023], y: [1] },
        ], { xLabel: 'Year', total: true })
        expect(table).toEqual({
            columns: ['Year', 'Fatal', 'Injury', 'Total'],
            rows: [
                [2023, 606, 53000, 53606],
                [2024, 685, 59000, 59685],
                [2025, null, 58000, 58000],
            ],
        })
    })

    it("ISO dates sort, then format; categories keep their order", () => {
        expect(tracesToTable([
            { type: 'scatter', name: "'01", x: ['2026-01-01', '2026-01-02'], y: [1, 2] },
            { type: 'scatter', name: "'02", x: ['2025-12-31', '2026-01-01', '2026-01-02'], y: [5, 6, 7] },
        ], { xLabel: 'Date', formatX: x => String(x).slice(5) })).toEqual({
            columns: ['Date', "'01", "'02"],
            rows: [['12-31', null, 5], ['01-01', 1, 6], ['01-02', 2, 7]],
        })
        expect(tracesToTable([
            { type: 'bar', name: '2024', x: ['Jan', 'Feb', 'Mar'], y: [1, 2, 3] },
        ], { xLabel: 'Month' }).rows.map(r => r[0])).toEqual(['Jan', 'Feb', 'Mar'])
    })

    it("one series: no Total; non-integers to 2 decimals", () => {
        expect(tracesToTable([
            { type: 'scatter', name: 'Ratio', x: ['2023-01', '2023-02'], y: [1.23456, 2] },
        ], { xLabel: 'Month' })).toEqual({
            columns: ['Month', 'Ratio'],
            rows: [['2023-01', 1.23], ['2023-02', 2]],
        })
    })

    it("a custom include and forced total", () => {
        expect(tracesToTable([
            { type: 'scatter', name: 'a', x: [1], y: [1] },
            { type: 'scatter', name: 'b', x: [1], y: [2] },
            { type: 'scatter', name: 'c', x: [1], y: [4] },
        ], { xLabel: 'x', include: t => t.name !== 'c', total: true })).toEqual({
            columns: ['x', 'a', 'b', 'Total'],
            rows: [[1, 1, 2, 3]],
        })
    })
})

describe("toCsv", () => {
    it("quotes cells with commas or quotes; blanks for nulls", () => {
        expect(toCsv({ columns: ['County', 'n'], rows: [['Bergen, NJ', 1], ['"X"', null]] })).toBe(
            'County,n\n"Bergen, NJ",1\n"""X""",\n'
        )
    })
})

describe("slug", () => {
    it("lowercases and hyphenates", () => {
        expect(slug("NJ DOT Crash Data: People, by Victim Type")).toBe("nj-dot-crash-data-people-by-victim-type")
    })
})
