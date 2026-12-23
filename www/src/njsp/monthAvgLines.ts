import type { ShapeLayout } from "pltly/svg"

/** One month's trailing averages, a point per year that has a full window of years before it. */
export interface MonthAvgs {
    /** 0 (Jan) – 11 (Dec): the month's index on the category x axis. */
    month: number
    points: { year: number, avg: number }[]
}

/**
 * Each month's mean over the `window` years ending at each of `years`. `values` maps a year to its
 * 12 monthly values, `null` where the month isn't complete. A year gets a point only when all
 * `window` years have the month (so years before the first drawn one count, when `values` has them).
 */
export function trailingMonthAvgs(
    values: Map<number, (number | null)[]>,
    years: number[],
    window: number,
): MonthAvgs[] {
    return Array.from({ length: 12 }, (_, month) => {
        const points: MonthAvgs['points'] = []
        for (const year of years) {
            let sum = 0
            let n = 0
            for (let y = year - window + 1; y <= year; y++) {
                const v = values.get(y)?.[month]
                if (v === null || v === undefined) break
                sum += v
                n++
            }
            if (n === window) points.push({ year, avg: sum / window })
        }
        return { month, points }
    })
}

/** Each month's mean over `years`, counting only the years where the month is complete; none without one. */
export function monthMeans(values: Map<number, (number | null)[]>, years: number[]): (number | null)[] {
    return Array.from({ length: 12 }, (_, month) => {
        const vs = years.map(y => values.get(y)?.[month]).filter((v): v is number => v !== null && v !== undefined)
        return vs.length ? vs.reduce((a, b) => a + b, 0) / vs.length : null
    })
}

type Line = { color: string, width: number }
type LineOpts = { bargap?: number, color: string, width?: number, underlay?: Line }
type Segment = [number, number, number, number]

function lineShapes(segments: Segment[], { color, width = 2, underlay }: LineOpts): Partial<ShapeLayout>[] {
    const shape = (line: Line) => ([x0, y0, x1, y1]: Segment): Partial<ShapeLayout> => ({
        type: 'line', xref: 'x', yref: 'y', x0, y0, x1, y1, layer: 'above', line,
    })
    return [
        ...underlay ? segments.map(shape(underlay)) : [],
        ...segments.map(shape({ color, width })),
    ]
}

/** A flat line per month at its mean (`monthMeans`), across the month's group of bars (`1 - bargap` of its slot). */
export function monthMeanShapes(means: (number | null)[], opts: LineOpts): Partial<ShapeLayout>[] {
    const half = (1 - (opts.bargap ?? 0.2)) / 2
    return lineShapes(
        means.flatMap((mean, month): Segment[] => mean === null ? [] : [[month - half, mean, month + half, mean]]),
        opts,
    )
}

/**
 * Line shapes joining each month's averages, each point over its year's bar in the month's group:
 * `barmode: 'group'` splits `1 - bargap` of each category's slot evenly, in trace order (`years`).
 * Consecutive years only; a gap breaks the line. `underlay` is drawn first, wider, for contrast.
 */
export function monthAvgShapes(
    avgs: MonthAvgs[],
    years: number[],
    opts: LineOpts,
): Partial<ShapeLayout>[] {
    const { bargap = 0.2 } = opts
    const n = years.length
    const w = (1 - bargap) / n
    const index = new Map(years.map((y, i) => [y, i]))
    const x = (month: number, year: number) => month + (2 * index.get(year)! + 1 - n) * w / 2
    const segments: Segment[] = []
    for (const { month, points } of avgs) {
        for (let i = 1; i < points.length; i++) {
            const a = points[i - 1], b = points[i]
            if (index.get(b.year)! - index.get(a.year)! !== 1) continue
            segments.push([x(month, a.year), a.avg, x(month, b.year), b.avg])
        }
    }
    return lineShapes(segments, opts)
}
