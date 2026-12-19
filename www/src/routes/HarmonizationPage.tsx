/** Harmonization page — visualizes the 3-way fatal-crash agreement
 *  between NJSP (SP), NJDOT's per-table archive (DOTr), and NJDOT's
 *  AASHTOWare records (DOTa: the dashboard's Crash.csv for 2023–24, the
 *  portal's raw tables from 2025). Backed by `three_way_fatals.parquet` and
 *  `county_lag.json`, built by `www/public/data/harmonization.dvc`.
 */
import { useEffect, useMemo, useState } from "react"
import { Link } from "react-router-dom"
import type { Layout, PlotData } from "plotly.js"
import { defStringParam, useUrlState } from "use-prms"
import { Head } from "@/src/lib/head"
import PlotWrapper from "@/src/lib/plot-wrapper"
import { useParquet } from "@/src/lib/useParquet"
import { usePlotColors } from "@/src/hooks/usePlotColors"
import { Counties } from "@/src/njdot/data"
import { Tooltip } from "@/src/tooltip"

type ThreeWayRow = {
    src: string  // S, R, A, SR, SA, RA, SRA
    in_sp: boolean
    in_r: boolean
    in_a: boolean
    year: number
    dt: string | Date | null
    cc: number | null
    mc: number | null
    tk_sp: number | null
    tk_r: number | null
    tk_a: number | null
    tk_a_broad: number | null
    road?: string | null
    route?: string | null
    mp?: number | null
}

// Source-set categories in stacking order (bottom → top).
const SRC_ORDER = ["SRA", "SR", "SA", "RA", "S", "R", "A"] as const
type Src = typeof SRC_ORDER[number]

const SRC_LABEL: Record<Src, string> = {
    SRA: "All 3 (SP+DOTr+DOTa)",
    SR:  "SP + DOTr",
    SA:  "SP + DOTa",
    RA:  "DOTr + DOTa (no SP)",
    S:   "SP only",
    R:   "DOTr only",
    A:   "DOTa only",
}

// Color palette: agreement = green, partial = amber, single-source = red
const SRC_COLOR: Record<Src, string> = {
    SRA: "#3a8c3a",  // green — all 3 agree
    SR:  "#7ab87a",
    SA:  "#9bd09b",
    RA:  "#c3e0c3",
    S:   "#d9534f",  // SP-only — fatal not yet in either DOT
    R:   "#f0ad4e",  // DOTr-only — broad-fatal medical-event etc.
    A:   "#5bc0de",  // DOTa-only
}

const PARQUET_URL = "/data/harmonization/three_way_fatals.parquet"

/** The source set a fatal is in when every source covering its year has it:
 *  DOTr ends with 2023, DOTa starts with it. */
function fullAgreement(year: number): Src {
    return year < 2023 ? "SR" : year === 2023 ? "SRA" : "SA"
}

/** A fatal missing from a source that covers its year. */
const disagrees = (r: ThreeWayRow) => r.src !== fullAgreement(Number(r.year))

/** "Dec 4", from "2026-12-04". */
const monthDay = (iso: string) =>
    new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })

const pct = (n: number, d: number) => `${Math.round(100 * n / d)}%`

/** The numbers stories 2 and 3 quote. */
function useStories(data: ThreeWayRow[] | null, lag: CountyLagJson | null) {
    return useMemo(() => {
        if (!data || !lag) return null
        const sum = (rows: ThreeWayRow[], k: "tk_sp" | "tk_r" | "tk_a") => rows.reduce((t, r) => t + Number(r[k] ?? 0), 0)
        const y23 = data.filter(r => Number(r.year) === 2023)
        const r23 = y23.filter(r => r.in_r), a23 = y23.filter(r => r.in_a), sp23 = y23.filter(r => r.in_sp)
        const [yPrev, yCur] = lag.years
        const spOnly = (y: number) => data.filter(r => Number(r.year) === y && r.src === "S")
        const cur = spOnly(yCur)
        const curThrough = cur.filter(r => fmtDt(r.dt).slice(0, 10) <= lag.through).length
        const total = (k: keyof CountyLagRow) => lag.counties.reduce((t, c) => t + c[k], 0)
        // Slowest counties, among those with enough fatal crashes for a ratio to mean something.
        const slowest = lag.counties
            .filter(c => c.f_prev >= 10)
            .sort((a, b) => a.f_cur / a.f_prev - b.f_cur / b.f_prev)
            .slice(0, 3)
            .map(c => `${Counties[c.cc]} (${pct(c.f_cur, c.f_prev)})`)
        return {
            r23: r23.length, rDeaths23: sum(r23, "tk_r"),
            a23: a23.length, aDeaths23: sum(a23, "tk_a"),
            sp23: sp23.length, spDeaths23: sum(sp23, "tk_sp"),
            all3_23: y23.filter(r => r.src === "SRA").length,
            yPrev, yCur, through: monthDay(lag.through),
            spOnlyCur: curThrough, spOnlyCurAfter: cur.length - curThrough,
            spOnlyPrev: spOnly(yPrev).length,
            fPct: pct(total("f_cur"), total("f_prev")),
            iPct: pct(total("i_cur"), total("i_prev")),
            pPct: pct(total("p_cur"), total("p_prev")),
            slowest,
        }
    }, [data, lag])
}

function useCountyLag() {
    const [data, setData] = useState<CountyLagJson | null>(null)
    const [error, setError] = useState<string | null>(null)
    useEffect(() => {
        fetch("/data/harmonization/county_lag.json")
            .then(r => { if (!r.ok) throw new Error(`${r.status}`); return r.json() })
            .then(j => setData(j as CountyLagJson))
            .catch(e => setError(String(e)))
    }, [])
    return { data, error }
}

export default function HarmonizationPage() {
    const { data, loading, error } = useParquet<ThreeWayRow>(PARQUET_URL)
    const lag = useCountyLag()
    const st = useStories(data, lag.data)
    const plotColors = usePlotColors()

    // Pivot: year × src → count
    const { years, traces } = useMemo(() => {
        if (!data) return { years: [], traces: [] as Partial<PlotData>[] }
        const counts = new Map<number, Map<Src, number>>()
        for (const r of data) {
            const y = Number(r.year)
            if (!Number.isFinite(y)) continue
            let inner = counts.get(y)
            if (!inner) { inner = new Map(); counts.set(y, inner) }
            const s = r.src as Src
            inner.set(s, (inner.get(s) ?? 0) + 1)
        }
        const years = [...counts.keys()].sort((a, b) => a - b)
        // Only source sets that occur: DOTr and DOTa overlap only in 2023, and
        // every 2023 fatal in both is also in SP, so "DOTr + DOTa" stays empty.
        const present = SRC_ORDER.filter(src => years.some(y => counts.get(y)?.get(src)))
        const traces: Partial<PlotData>[] = present.map(src => {
            const ys = years.map(y => counts.get(y)?.get(src) ?? 0)
            return {
                x: years,
                y: ys,
                type: "bar",
                name: SRC_LABEL[src],
                marker: { color: SRC_COLOR[src] },
                hovertemplate: `%{y:,}<extra>${SRC_LABEL[src]}</extra>`,
            }
        })
        return { years, traces }
    }, [data])

    const layout: Partial<Layout> = useMemo(() => ({
        barmode: "stack",
        height: 480,
        margin: { l: 50, r: 20, t: 30, b: 60 },
        paper_bgcolor: plotColors.paperBg,
        plot_bgcolor: plotColors.plotBg,
        font: { color: plotColors.textColor },
        hovermode: "x unified",
        hoverlabel: {
            bgcolor: "#1a1a2e",
            bordercolor: plotColors.gridColor,
            font: { color: "#ffffff" },
        },
        xaxis: {
            tickmode: "array",
            tickvals: years,
            ticktext: years.map(y => `'${String(y).slice(2)}`),
            tickfont: { color: plotColors.textColor },
            gridcolor: plotColors.gridColor,
        },
        yaxis: {
            title: { text: "fatal crashes" },
            tickfont: { color: plotColors.textColor },
            gridcolor: plotColors.gridColor,
        },
        legend: {
            orientation: "h",
            y: -0.18,
            x: 0.5,
            xanchor: "center",
            font: { color: plotColors.textColor, size: 11 },
            traceorder: "reversed",
        },
        showlegend: true,
    }), [years, plotColors])

    return (
        <div style={{
            maxWidth: 980, margin: "0 auto", padding: "1em 1.5em 4em",
            fontFamily: "system-ui, -apple-system, sans-serif",
        }}>
            <Head
                title="Fatal-Crash Harmonization — NJ Crashes"
                description="Three-way reconciliation of NJ fatal-crash records from NJSP, NJDOT per-table, and NJDOT AASHTO." />

            <h1 style={{ fontSize: "1.5em", margin: "0 0 0.4em" }}>Fatal-Crash Harmonization</h1>
            <p style={{ fontSize: "0.95em", lineHeight: 1.55, margin: "0 0 0.8em" }}>
                NJ publishes fatal-crash counts via three pipelines that don't always agree:
            </p>
            <ul style={{ fontSize: "0.92em", lineHeight: 1.5, margin: "0 0 1em 1em" }}>
                <li><strong>SP</strong> — <Link to="/">NJSP fatal-crash feed</Link>, daily-updated, 2008+ live (with PDF backfill to 2001).</li>
                <li><strong>DOTr</strong> — NJDOT <Link to="/raw/njdot/data">per-table archive</Link>, fixed-width <code>.txt</code> in per-county zips, 2001–2023.</li>
                <li><strong>DOTa</strong> — NJDOT's AASHTOWare crash records: the dashboard's <Link to="/raw/njdot/data/2024">Crash.csv</Link> (vendor: Numetric; denormalized JSON-in-CSV) for 2023–24, and the portal's <Link to="/raw/njdot/data/portal">raw tables</Link> from 2025 (each crash's latest report version){st && <>, loaded through {st.through}, {st.yCur}</>}.</li>
            </ul>
            <p style={{ fontSize: "0.92em", lineHeight: 1.55, margin: "0 0 1em" }}>
                Each fatal crash is matched across the three sources via <a href="https://github.com/hudcostreets/njsp-crashes/blob/main/njsp/three_way_match.py" target="_blank" rel="noreferrer">a multi-pass matcher</a> (case-number join for DOTr↔DOTa; date+location fuzzy match for SP↔DOT). Each bar below is one year's fatal crashes; segments show which sources contain each crash.
            </p>

            {loading && <p style={{ opacity: 0.7 }}>Loading…</p>}
            {error && <p style={{ color: "salmon" }}>Error: {error}</p>}
            {data && (
                <PlotWrapper data={traces as PlotData[]} layout={layout} />
            )}

            <h2 style={{ fontSize: "1.15em", margin: "2em 0 0.4em" }}>Stories the data tells</h2>

            <h3 style={{ fontSize: "1em", margin: "1em 0 0.3em" }}>1. Two fatal definitions, ~10%/yr apart</h3>
            <p style={{ fontSize: "0.92em", lineHeight: 1.55, margin: "0 0 0.6em" }}>
                AASHTO carries both a <strong>strict</strong> flag (<code>Fatal Crash Indicator='Y'</code>, MMUCC/federal-reportable, NJSP-aligned) and a <strong>broad</strong> count (<code>Total Killed&nbsp;&gt;&nbsp;0</code>, includes ~10%/yr extra deaths where the crash didn't <em>cause</em> the fatality — typically drivers having medical emergencies and striking objects with no traffic injuries). The site uses strict everywhere.
            </p>
            <p style={{ fontSize: "0.92em", lineHeight: 1.55, margin: "0 0 0.6em" }}>
                The <strong>orange "DOTr only"</strong> band before 2023 is mostly this: per-table <code>severity='f'</code> uses the broad definition, so it includes ~10%/yr fatals NJSP doesn't count.
            </p>

            <h3 style={{ fontSize: "1em", margin: "1em 0 0.3em" }}>2. 2023, the one year all three cover</h3>
            {st && <p style={{ fontSize: "0.92em", lineHeight: 1.55, margin: "0 0 0.6em" }}>
                NJDOT's AASHTOWare records have {st.a23} fatal crashes and {st.aDeaths23} deaths in 2023, {st.a23 === st.sp23 && st.aDeaths23 === st.spDeaths23 ? "exactly NJSP's counts" : `against NJSP's ${st.sp23} and ${st.spDeaths23}`}; all three sources agree on {st.all3_23} of those crashes. The per-table archive's {st.r23} fatal crashes ({st.rDeaths23} deaths) include the broad definition's extras from story 1.
            </p>}

            <h3 style={{ fontSize: "1em", margin: "1em 0 0.3em" }}>3. NJDOT's fatal-classification lag</h3>
            {st && <p style={{ fontSize: "0.92em", lineHeight: 1.55, margin: "0 0 0.6em" }}>
                The <strong>red "SP only"</strong> band on {st.yCur} is mostly NJSP fatals that NJDOT's portal doesn't list as fatal yet: {st.spOnlyCur} through {st.through}, the portal's latest crash, plus {st.spOnlyCurAfter} since. It's a lag, not a gap: NJDOT's dashboard data, as of mid-April {st.yCur}, left 111 of NJSP's {st.yPrev} fatals unmatched; the portal's December data leaves {st.spOnlyPrev}.
            </p>}
            {st && <p style={{ fontSize: "0.92em", lineHeight: 1.55, margin: "0 0 0.6em" }}>
                It's <em>not</em> a uniform reporting lag. Through {st.through}, the portal has {st.fPct} as many fatal crashes as in the same days of {st.yPrev}, but {st.iPct} as many injury crashes and {st.pPct} as many property-damage-only ones. Fatal status waits for death-certificate / 30-day-rule confirmation, and some departments are slower to upgrade: slowest are {st.slowest.join(", ")}. The chart below shows each county's ratios. The homepage NJDOT plot adds NJSP's unmatched fatals to NJDOT's, so its bars reflect the true count.
            </p>}
            <CountyLagChart data={lag.data} error={lag.error} />

            <h2 style={{ fontSize: "1.15em", margin: "2em 0 0.4em" }}>Disagreement table</h2>
            <p style={{ fontSize: "0.92em", lineHeight: 1.55, margin: "0 0 0.6em" }}>
                Per-record drill-down for fatals missing from a source that covers their year (DOTr runs through 2023, DOTa from 2023 on). Useful for spot-checking the matcher's edge cases. <strong>{data?.filter(disagrees).length.toLocaleString() ?? "…"}</strong> rows across all years.
            </p>
            <DisagreementTable data={data} />
        </div>
    )
}

type CountyLagRow = {
    cc: number
    f_prev: number
    f_cur: number
    i_prev: number
    i_cur: number
    p_prev: number
    p_cur: number
}

type CountyLagJson = {
    years: [number, number]
    /** The newest year's last crash date; the older year is counted over the same days. */
    through: string
    counties: CountyLagRow[]
}

function CountyLagChart({ data, error }: { data: CountyLagJson | null, error: string | null }) {
    const plotColors = usePlotColors()

    const { traces, layout } = useMemo(() => {
        if (!data) return { traces: [] as Partial<PlotData>[], layout: {} as Partial<Layout> }
        const [yPrev, yCur] = data.years
        const ratio = (cur: number, prev: number) => (prev > 0 ? cur / prev : 0)
        // Sort counties by fatal-ratio ascending (most-laggy at top of horizontal bar chart).
        const rows = [...data.counties].sort((a, b) => ratio(a.f_cur, a.f_prev) - ratio(b.f_cur, b.f_prev))
        const labels = rows.map(r => Counties[r.cc] ?? `cc=${r.cc}`)
        const fRatio = rows.map(r => ratio(r.f_cur, r.f_prev))
        const iRatio = rows.map(r => ratio(r.i_cur, r.i_prev))
        const pRatio = rows.map(r => ratio(r.p_cur, r.p_prev))
        const fCounts = rows.map(r => `${r.f_cur}/${r.f_prev}`)
        const iCounts = rows.map(r => `${r.i_cur}/${r.i_prev}`)
        const pCounts = rows.map(r => `${r.p_cur}/${r.p_prev}`)

        const traces: Partial<PlotData>[] = [
            {
                type: "bar", orientation: "h", name: "Fatal",
                y: labels, x: fRatio, customdata: fCounts,
                marker: { color: "#d9534f" },
                hovertemplate: `<b>%{x:.0%}</b> · %{customdata}<extra>Fatal</extra>`,
            },
            {
                type: "bar", orientation: "h", name: "Injury",
                y: labels, x: iRatio, customdata: iCounts,
                marker: { color: "#f0ad4e" },
                hovertemplate: `<b>%{x:.0%}</b> · %{customdata}<extra>Injury</extra>`,
            },
            {
                type: "bar", orientation: "h", name: "PDO",
                y: labels, x: pRatio, customdata: pCounts,
                marker: { color: "#5bc0de" },
                hovertemplate: `<b>%{x:.0%}</b> · %{customdata}<extra>PDO</extra>`,
            },
        ]

        const layout: Partial<Layout> = {
            barmode: "group",
            height: 560,
            margin: { l: 110, r: 20, t: 40, b: 40 },
            paper_bgcolor: plotColors.paperBg,
            plot_bgcolor: plotColors.plotBg,
            font: { color: plotColors.textColor },
            hovermode: "y unified",
            hoverlabel: {
                bgcolor: "#1a1a2e",
                bordercolor: plotColors.gridColor,
                font: { color: "#ffffff" },
            },
            xaxis: {
                title: { text: `${yCur} / ${yPrev} crashes, Jan 1 – ${monthDay(data.through)}` },
                tickformat: ".0%",
                tickfont: { color: plotColors.textColor },
                gridcolor: plotColors.gridColor,
                zeroline: true,
                range: [0, 1.5],
            },
            yaxis: {
                tickfont: { color: plotColors.textColor, size: 11 },
                automargin: true,
            },
            shapes: [
                {
                    type: "line", xref: "x", yref: "paper",
                    x0: 1, x1: 1, y0: 0, y1: 1,
                    line: { color: plotColors.gridColor, width: 1, dash: "dot" },
                },
            ],
            legend: {
                orientation: "h", y: 1, yanchor: "bottom", x: 0.5, xanchor: "center",
                font: { color: plotColors.textColor, size: 11 },
            },
            showlegend: true,
        }
        return { traces, layout }
    }, [data, plotColors])

    if (error) return <p style={{ color: "salmon" }}>Error loading county lag: {error}</p>
    if (!data) return <p style={{ opacity: 0.7 }}>Loading county lag…</p>
    return <PlotWrapper data={traces as PlotData[]} layout={layout} />
}

// Per-source-set color for the `src` cell badge.
const SRC_BADGE_BG: Record<string, string> = {
    SRA: "#3a8c3a",
    SR:  "#7ab87a",
    SA:  "#9bd09b",
    RA:  "#c3e0c3",
    S:   "#d9534f",
    R:   "#f0ad4e",
    A:   "#5bc0de",
}

function fmtDt(dt: string | Date | null | undefined): string {
    if (!dt) return ""
    const d = typeof dt === "string" ? new Date(dt) : dt
    if (isNaN(d.getTime())) return ""
    return d.toISOString().slice(0, 16).replace("T", " ")
}

/** The `tk` (deaths) sub-columns: label, tooltip. */
const TK_COLS = [
    ["SP", "NJSP"],
    ["R", "DOTr: NJDOT per-table archive"],
    ["A", "DOTa: NJDOT AASHTO"],
] as const

/** What the table's search box matches: date, county, cc·mc, road / route. */
function searchText(r: ThreeWayRow): string {
    const county = r.cc != null ? Counties[r.cc] ?? "" : ""
    return [fmtDt(r.dt), county, `${r.cc ?? "-"}·${r.mc ?? "-"}`, r.road ?? "", r.route ?? ""].join(" ").toLowerCase()
}

function DisagreementTable({ data }: { data: ThreeWayRow[] | null }) {
    const plotColors = usePlotColors()
    const [page, setPage] = useState(0)
    const [pageSize] = useState(25)
    const [srcFilter, setSrcFilter] = useState<Set<string>>(new Set())  // empty = all
    const [query, setQuery] = useUrlState("q", defStringParam(""), { debounce: 200 })

    const rows = useMemo(() => {
        if (!data) return []
        let filtered = data.filter(disagrees)
        if (srcFilter.size > 0) filtered = filtered.filter(r => srcFilter.has(r.src))
        const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
        if (terms.length) filtered = filtered.filter(r => {
            const text = searchText(r)
            return terms.every(t => text.includes(t))
        })
        // Newest first.
        const time = (r: ThreeWayRow) => r.dt ? new Date(r.dt).getTime() || 0 : 0
        return [...filtered].sort((a, b) => time(b) - time(a))
    }, [data, srcFilter, query])

    const total = rows.length
    const pageCount = Math.max(1, Math.ceil(total / pageSize))
    const start = page * pageSize
    const visible = rows.slice(start, start + pageSize)

    const allSrcs = useMemo(() => {
        if (!data) return [] as string[]
        const set = new Set(data.filter(disagrees).map(r => r.src))
        return SRC_ORDER.filter(s => set.has(s))
    }, [data])

    if (!data) return <p style={{ opacity: 0.7 }}>Loading…</p>

    const toggleSrc = (src: string) => {
        const next = new Set(srcFilter)
        if (next.has(src)) next.delete(src)
        else next.add(src)
        setSrcFilter(next)
        setPage(0)
    }

    const cellStyle: React.CSSProperties = {
        padding: "4px 8px",
        borderBottom: `1px solid ${plotColors.gridColor}`,
        fontSize: "0.85em",
        textAlign: "left",
        whiteSpace: "nowrap",
    }
    const numStyle: React.CSSProperties = { textAlign: "center", fontVariantNumeric: "tabular-nums" }
    const headerStyle: React.CSSProperties = {
        ...cellStyle,
        fontWeight: "bold",
        background: "rgba(127,127,127,0.08)",
        position: "sticky",
        top: 0,
    }

    return (
        <div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5em", margin: "0.4em 0 0.8em", alignItems: "center", fontSize: "0.88em" }}>
                <span style={{ opacity: 0.7 }}>Filter by src:</span>
                {allSrcs.map(src => {
                    const active = srcFilter.has(src)
                    return (
                        <Tooltip key={src} title={SRC_LABEL[src as Src]}>
                        <button
                            onClick={() => toggleSrc(src)}
                            style={{
                                background: active ? SRC_BADGE_BG[src] : "transparent",
                                color: active ? "#fff" : plotColors.textColor,
                                border: `1px solid ${SRC_BADGE_BG[src]}`,
                                borderRadius: 4,
                                padding: "2px 8px",
                                cursor: "pointer",
                                fontWeight: active ? "bold" : "normal",
                                fontFamily: "inherit",
                                fontSize: "0.9em",
                            }}
                        >{src}</button>
                        </Tooltip>
                    )
                })}
                {srcFilter.size > 0 && (
                    <button
                        onClick={() => { setSrcFilter(new Set()); setPage(0) }}
                        style={{
                            background: "transparent", color: plotColors.textColor,
                            border: `1px dotted ${plotColors.gridColor}`, borderRadius: 4,
                            padding: "2px 8px", cursor: "pointer",
                            fontFamily: "inherit", fontSize: "0.9em",
                        }}
                    >clear</button>
                )}
                <input
                    type="search"
                    value={query}
                    onChange={e => { setQuery(e.target.value); setPage(0) }}
                    placeholder="Search date, county, road…"
                    aria-label="Search the table"
                    style={{
                        marginLeft: "auto",
                        minWidth: "14em",
                        padding: "3px 8px",
                        background: "transparent",
                        color: plotColors.textColor,
                        border: `1px solid ${plotColors.gridColor}`,
                        borderRadius: 4,
                        fontFamily: "inherit",
                        fontSize: "0.95em",
                    }}
                />
            </div>
            <div style={{ overflowX: "auto", border: `1px solid ${plotColors.gridColor}`, borderRadius: 4 }}>
                <table style={{ width: "100%", borderCollapse: "collapse" }}>
                    <thead>
                        <tr>
                            <th rowSpan={2} style={headerStyle}>src</th>
                            <th rowSpan={2} style={headerStyle}>dt</th>
                            <th rowSpan={2} style={headerStyle}>cc·mc</th>
                            <Tooltip title="Deaths in the crash, per source">
                                <th colSpan={3} style={{ ...headerStyle, ...numStyle }}>tk</th>
                            </Tooltip>
                            <th rowSpan={2} style={{ ...headerStyle, width: "100%" }}>road / route</th>
                        </tr>
                        <tr>
                            {TK_COLS.map(([label, title]) => (
                                <Tooltip key={label} title={title}>
                                    <th style={{ ...headerStyle, ...numStyle }}>{label}</th>
                                </Tooltip>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {visible.map((r, i) => (
                            <tr key={start + i}>
                                <td style={cellStyle}>
                                    <Tooltip title={SRC_LABEL[r.src as Src]}>
                                    <span style={{
                                        background: SRC_BADGE_BG[r.src],
                                        color: "#fff",
                                        padding: "1px 6px",
                                        borderRadius: 3,
                                        fontSize: "0.85em",
                                        fontWeight: "bold",
                                    }}>{r.src}</span>
                                    </Tooltip>
                                </td>
                                <td style={cellStyle}>{fmtDt(r.dt)}</td>
                                <td style={cellStyle}>{r.cc ?? "-"}·{r.mc ?? "-"}</td>
                                {[r.tk_sp, r.tk_r, r.tk_a].map((tk, j) => (
                                    <td key={j} style={{ ...cellStyle, ...numStyle, opacity: tk == null ? 0.4 : undefined }}>{tk ?? "–"}</td>
                                ))}
                                <td style={cellStyle}>{r.road || r.route || "—"}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
            <div style={{ display: "flex", gap: "0.5em", margin: "0.6em 0", alignItems: "center", fontSize: "0.88em" }}>
                <button
                    onClick={() => setPage(Math.max(0, page - 1))}
                    disabled={page === 0}
                    style={{
                        padding: "2px 10px",
                        background: page === 0 ? "rgba(127,127,127,0.1)" : "rgba(127,127,127,0.2)",
                        color: page === 0 ? plotColors.textColor : "inherit",
                        opacity: page === 0 ? 0.5 : 1,
                        border: `1px solid ${plotColors.gridColor}`,
                        borderRadius: 4,
                        cursor: page === 0 ? "default" : "pointer",
                        fontFamily: "inherit",
                    }}
                >‹ prev</button>
                <span style={{ fontVariantNumeric: "tabular-nums", opacity: 0.7 }}>
                    {start + 1}–{Math.min(start + pageSize, total)} of {total.toLocaleString()}
                </span>
                <button
                    onClick={() => setPage(Math.min(pageCount - 1, page + 1))}
                    disabled={page >= pageCount - 1}
                    style={{
                        padding: "2px 10px",
                        background: page >= pageCount - 1 ? "rgba(127,127,127,0.1)" : "rgba(127,127,127,0.2)",
                        color: page >= pageCount - 1 ? plotColors.textColor : "inherit",
                        opacity: page >= pageCount - 1 ? 0.5 : 1,
                        border: `1px solid ${plotColors.gridColor}`,
                        borderRadius: 4,
                        cursor: page >= pageCount - 1 ? "default" : "pointer",
                        fontFamily: "inherit",
                    }}
                >next ›</button>
            </div>
        </div>
    )
}
