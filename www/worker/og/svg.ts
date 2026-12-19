/**
 * SVG primitives for the OG cards: text, a card's frame (header, footer), a
 * stacked bar chart and a table. Pure string building; resvg rasterizes
 * (`render.ts`). Inter is the only face (`/_fonts/`); text is measured with
 * its advance widths (`inter-widths.ts`), ignoring kerning.
 */
import { INTER_WIDTHS } from './inter-widths'

export const W = 1200
export const H = 630
export const PAD = 56

export const BG = '#0d1117'
export const INK = '#e6edf3'
export const MUTED = '#8b949e'
export const GRID = '#262c36'

export function esc(s: string): string {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

export type Weight = 400 | 600

/** For a character the table lacks: about a capital's width. */
const WIDE = 0.7

export function textWidth(s: string, size: number, weight: Weight = 400): number {
    const ws = INTER_WIDTHS[weight]
    let em = 0
    for (const ch of s) em += ws[ch] ?? WIDE
    return em * size
}

/** `s`, cut with an ellipsis to fit `px`. */
export function clip(s: string, px: number, size: number, weight: Weight = 400): string {
    if (textWidth(s, size, weight) <= px) return s
    const chars = [...s]
    while (chars.length && textWidth(`${chars.join('').trimEnd()}…`, size, weight) > px) chars.pop()
    return `${chars.join('').trimEnd()}…`
}

export interface TextOpts {
    fill?: string
    weight?: Weight
    anchor?: 'start' | 'middle' | 'end'
}

export function text(x: number, y: number, s: string, size: number, { fill = INK, weight = 400, anchor = 'start' }: TextOpts = {}): string {
    return `<text x="${r1(x)}" y="${r1(y)}" font-family="Inter" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}">${esc(s)}</text>`
}

export const r1 = (n: number): number => Math.round(n * 10) / 10

export function rect(x: number, y: number, w: number, h: number, fill: string): string {
    return `<rect x="${r1(x)}" y="${r1(y)}" width="${r1(w)}" height="${r1(h)}" fill="${fill}"/>`
}

export interface Frame {
    title: string
    subtitle: string
    /** Right side of the footer, e.g. "NJ State Police data through Dec 11, 2026". */
    source: string
}

/** Header (site name, title, subtitle) and footer (site, source) around a body drawn in `BODY`. */
export const BODY = { x: PAD, y: 172, w: W - 2 * PAD, h: 390 }

export function card(frame: Frame, body: string): string {
    return [
        `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`,
        rect(0, 0, W, H, BG),
        text(PAD, 62, 'NJ Car Crash Data', 22, { fill: MUTED, weight: 600 }),
        text(PAD, 112, clip(frame.title, W - 2 * PAD, 42, 600), 42, { weight: 600 }),
        text(PAD, 150, clip(frame.subtitle, W - 2 * PAD, 22), 22, { fill: MUTED }),
        body,
        text(PAD, H - 26, 'crashes.hccs.dev', 20, { fill: MUTED, weight: 600 }),
        text(W - PAD, H - 26, frame.source, 20, { fill: MUTED, anchor: 'end' }),
        '</svg>',
    ].join('')
}

/** Round axis ticks from 0 to at least `max`: 1, 2 or 5 × 10^k apart, about `n` of them. */
export function ticks(max: number, n = 5): number[] {
    if (max <= 0) return [0, 1]
    const raw = max / n
    const mag = 10 ** Math.floor(Math.log10(raw))
    const step = [1, 2, 5, 10].map(m => m * mag).find(s => s >= raw) ?? 10 * mag
    const unit = Math.max(1, step)
    const top = Math.ceil(max / unit) * unit
    const out: number[] = []
    for (let v = 0; v <= top + 1e-9; v += unit) out.push(v)
    return out
}

export interface Series {
    label: string
    color: string
    values: number[]
}

export interface Bars {
    /** One label per bar (years); `xLabel` thins them. */
    x: number[]
    /** Stacked bottom to top. */
    series: Series[]
    /** Drawn above the bars' tops, lighter: e.g. the rest of this year's projection. */
    caps?: Series[]
    /** Which `x` labels to print. */
    xLabel?: (x: number, i: number) => string | null
    /** The total printed above each bar; default: the stack's height. */
    barLabel?: (i: number) => string | null
    /** A dashed step line over the bars, level across each bar's slot (e.g. the same weeks a year before). */
    line?: { color: string; values: number[] }
}

export const fmt = (n: number): string => n >= 10000 ? `${Math.round(n / 1000)}k` : n.toLocaleString('en-US')

interface Axis {
    plotX: number
    plotW: number
    plotH: number
    /** Value → y pixel. */
    yOf: (v: number) => number
    svg: string
}

/** A left value axis with gridlines, for a chart in the box `(x, y, w, h)` whose values reach `max`; the bottom
 * `labelSize + 14` px are left for x labels. */
function yAxis(max: number, x: number, y: number, w: number, h: number, labelSize: number): Axis {
    const ts = ticks(Math.max(max, 1))
    const top = ts[ts.length - 1]
    const axisW = textWidth(fmt(top), labelSize) + 12
    const plotX = x + axisW
    const plotW = w - axisW
    const plotH = h - labelSize - 14
    const yOf = (v: number) => y + plotH - (v / top) * plotH
    const svg = ts.map(t =>
        rect(plotX, yOf(t), plotW, 1, GRID)
        + text(plotX - 10, yOf(t) + labelSize * 0.35, fmt(t), labelSize, { fill: MUTED, anchor: 'end' }),
    ).join('')
    return { plotX, plotW, plotH, yOf, svg }
}

/** A stacked bar chart in the box `(x, y, w, h)`, with a left axis, gridlines and labels under the bars. */
export function stackedBars(b: Bars, x: number, y: number, w: number, h: number, labelSize = 16): string {
    const n = b.x.length
    const sum = (ss: Series[] | undefined, i: number) => (ss ?? []).reduce((s, v) => s + v.values[i], 0)
    const heights = b.x.map((_, i) => sum(b.series, i) + sum(b.caps, i))
    const { plotX, plotW, yOf, svg } = yAxis(Math.max(...heights, ...(b.line?.values ?? [])), x, y, w, h, labelSize)
    const slot = plotW / n
    const barW = slot * 0.74
    const out: string[] = [svg]
    b.x.forEach((xv, i) => {
        const bx = plotX + i * slot + (slot - barW) / 2
        let base = 0
        for (const s of [...b.series, ...(b.caps ?? [])]) {
            const v = s.values[i]
            if (v > 0) out.push(rect(bx, yOf(base + v), barW, yOf(base) - yOf(base + v), s.color))
            base += v
        }
        const label = b.barLabel ? b.barLabel(i) : heights[i] > 0 ? fmt(heights[i]) : null
        if (label && barW >= textWidth(label, labelSize * 0.8) - 2) {
            out.push(text(bx + barW / 2, yOf(heights[i]) - 6, label, labelSize * 0.8, { fill: MUTED, anchor: 'middle' }))
        }
        const xl = b.xLabel ? b.xLabel(xv, i) : String(xv)
        if (xl) out.push(text(bx + barW / 2, y + h, xl, labelSize, { fill: MUTED, anchor: 'middle' }))
    })
    if (b.line) {
        const pts = b.line.values.flatMap((v, i) => [[plotX + i * slot, yOf(v)], [plotX + (i + 1) * slot, yOf(v)]])
            .map(([px, py]) => `${r1(px)},${r1(py)}`).join(' ')
        out.push(`<polyline points="${pts}" fill="none" stroke="${b.line.color}" stroke-width="2" stroke-dasharray="4 3" stroke-linejoin="round"/>`)
    }
    return out.join('')
}

export interface GroupSeries {
    label: string
    color: string
    /** One per group; null: no bar (e.g. not yet happened). */
    values: (number | null)[]
}

export interface Grouped {
    /** One label per group, printed under it; null: none. */
    groups: (string | null)[]
    /** Side by side within each group, in order. */
    series: GroupSeries[]
}

/** Grouped bars in the box `(x, y, w, h)`: each group's series side by side, with a left axis and gridlines. */
export function groupedBars(g: Grouped, x: number, y: number, w: number, h: number, labelSize = 16): string {
    const max = Math.max(...g.series.flatMap(s => s.values.map(v => v ?? 0)))
    const { plotX, plotW, yOf, svg } = yAxis(max, x, y, w, h, labelSize)
    const slot = plotW / g.groups.length
    const inner = slot * (g.series.length > 4 ? 0.9 : 0.78)
    const barW = inner / g.series.length
    const out: string[] = [svg]
    g.groups.forEach((label, i) => {
        const gx = plotX + i * slot + (slot - inner) / 2
        g.series.forEach((s, j) => {
            const v = s.values[i]
            if (v) out.push(rect(gx + j * barW, yOf(v), Math.max(barW - (barW > 4 ? 1 : 0), 1), yOf(0) - yOf(v), s.color))
        })
        if (label) out.push(text(plotX + (i + 0.5) * slot, y + h, label, labelSize, { fill: MUTED, anchor: 'middle' }))
    })
    return out.join('')
}

export interface Line {
    /** `[x, y]`, in order of x. */
    points: [number, number][]
    color: string
    width: number
    opacity?: number
}

export interface Lines {
    lines: Line[]
    /** x runs from 0 to `xMax`. */
    xMax: number
    /** Labels under the x axis, at their x. */
    xLabels: { at: number; label: string }[]
    /** Vertical guides (e.g. today), dashed. */
    guides?: number[]
}

/** A line chart in the box `(x, y, w, h)`, with a left axis and gridlines; lines drawn in order (last on top). */
export function lineChart(c: Lines, x: number, y: number, w: number, h: number, labelSize = 16): string {
    const max = Math.max(...c.lines.flatMap(l => l.points.map(p => p[1])))
    const { plotX, plotW, yOf, svg } = yAxis(max, x, y, w, h, labelSize)
    const xOf = (v: number) => plotX + (v / c.xMax) * plotW
    const out: string[] = [svg]
    for (const g of c.guides ?? []) {
        out.push(`<line x1="${r1(xOf(g))}" y1="${r1(yOf(0))}" x2="${r1(xOf(g))}" y2="${r1(y)}" stroke="${MUTED}" stroke-width="1" stroke-dasharray="4 4"/>`)
    }
    for (const l of c.lines) {
        if (l.points.length < 2) continue
        const pts = l.points.map(([px, py]) => `${r1(xOf(px))},${r1(yOf(py))}`).join(' ')
        const op = l.opacity !== undefined && l.opacity < 1 ? ` stroke-opacity="${l.opacity}"` : ''
        out.push(`<polyline points="${pts}" fill="none" stroke="${l.color}" stroke-width="${l.width}" stroke-linejoin="round"${op}/>`)
    }
    for (const { at, label } of c.xLabels) out.push(text(xOf(at), y + h, label, labelSize, { fill: MUTED, anchor: 'middle' }))
    return out.join('')
}

/** A color scale: `[t, '#rrggbb']` stops, `t` from 0 to 1 (as `src/lib/colorscales.ts`). */
export type ColorScale = [number, string][]

/** The color at `t` (clamped to [0, 1]), interpolated in RGB between `scale`'s stops (as pltly's `getColorAt`). */
export function colorAt(scale: ColorScale, t: number): string {
    const u = Math.min(1, Math.max(0, t))
    const i = Math.max(1, scale.findIndex(([s]) => s >= u))
    const [t0, c0] = scale[i - 1], [t1, c1] = scale[i]
    const f = t1 > t0 ? (u - t0) / (t1 - t0) : 0
    const rgb = (c: string) => [1, 3, 5].map(k => parseInt(c.slice(k, k + 2), 16))
    const a = rgb(c0), b = rgb(c1)
    return `#${a.map((v, k) => Math.round(v + (b[k] - v) * f).toString(16).padStart(2, '0')).join('')}`
}

/** A color ramp (`scale`) between two labels, right-aligned to `right`, on baseline `y`: e.g. years `'01` → `'26`. */
export function rampLegend(scale: ColorScale, left: string, right_: string, right: number, y: number, size = 18): string {
    const rampW = 140
    const sw = size * 0.8
    const rw = textWidth(right_, size)
    const rampX = right - rw - 10 - rampW
    const id = `ramp${Math.round(right)}${Math.round(y)}`
    const stops = scale.map(([t, c]) => `<stop offset="${t}" stop-color="${c}"/>`).join('')
    return `<defs><linearGradient id="${id}" x1="0" x2="1" y1="0" y2="0">${stops}</linearGradient></defs>`
        + text(rampX - 10, y, left, size, { fill: MUTED, anchor: 'end' })
        + `<rect x="${r1(rampX)}" y="${r1(y - sw)}" width="${rampW}" height="${r1(sw)}" fill="url(#${id})"/>`
        + text(right, y, right_, size, { fill: MUTED, anchor: 'end' })
}

/** Legend swatches, right-aligned to `right`, on baseline `y`. */
export function legend(items: { label: string; color: string }[], right: number, y: number, size = 18): string {
    const gap = 22
    const sw = size * 0.8
    const widths = items.map(it => sw + 8 + textWidth(it.label, size))
    let cx = right - widths.reduce((a, b) => a + b, 0) - gap * (items.length - 1)
    const out: string[] = []
    items.forEach((it, i) => {
        out.push(rect(cx, y - sw, sw, sw, it.color))
        out.push(text(cx + sw + 8, y, it.label, size, { fill: MUTED }))
        cx += widths[i] + gap
    })
    return out.join('')
}

export interface Column {
    header: string
    align?: 'start' | 'end'
}

/** Space between columns. */
const GUTTER = 20

/** Column widths summing to `w`: each column's widest cell; when they don't all fit, the widest are cut to a
 * common width (so long cells clip, short columns stay whole); leftover space goes evenly to all. */
export function columnWidths(natural: number[], w: number): number[] {
    const total = natural.reduce((a, b) => a + b, 0)
    if (total <= w) return natural.map(n => n + (w - total) / natural.length)
    const sorted = [...natural].sort((a, b) => a - b)
    let rest = w
    let cap = 0
    for (let i = 0; i < sorted.length; i++) {
        cap = rest / (sorted.length - i)
        if (sorted[i] > cap) break
        rest -= sorted[i]
        cap = Infinity
    }
    return natural.map(n => Math.min(n, cap))
}

/** A table: a header row, then `rows`, in the box `(x, y, w)`; columns sized to their contents (`columnWidths`). */
export function table(cols: Column[], rows: string[][], x: number, y: number, w: number, size: number, rowH: number): string {
    const out: string[] = []
    const natural = cols.map((c, i) => Math.max(
        textWidth(c.header, size, 600),
        ...rows.map(r => textWidth(r[i] ?? '', size)),
    ) + GUTTER)
    const widths = columnWidths(natural, w + GUTTER)
    const xs = widths.reduce<number[]>((acc, _, i) => [...acc, i ? acc[i - 1] + widths[i - 1] : x], [])
    const cell = (s: string, i: number, yy: number, opts: TextOpts) => {
        const cw = widths[i] - GUTTER
        const end = cols[i].align === 'end'
        out.push(text(end ? xs[i] + cw : xs[i], yy, clip(s, cw, size, opts.weight), size, { ...opts, anchor: end ? 'end' : 'start' }))
    }
    cols.forEach((c, i) => cell(c.header, i, y + size, { fill: MUTED, weight: 600 }))
    out.push(rect(x, y + size + 12, w, 1, GRID))
    rows.forEach((row, j) => {
        const yy = y + size + 12 + (j + 1) * rowH - (rowH - size) / 2
        row.forEach((s, i) => cell(s, i, yy, {}))
    })
    return out.join('')
}
