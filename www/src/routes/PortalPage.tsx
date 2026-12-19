/** `/njdot/portal`: how complete each NJDOT Crash Data Portal snapshot looks.
 *  Backed by `portal-snapshots.parquet` (`njdot aashto portal-stats`) and NJSP's
 *  monthly deaths. */
import { useEffect, useMemo, useState } from "react"
import { Link } from "react-router-dom"
import type { Layout, PlotData, Shape, Annotations } from "plotly.js"
import { LegendItem, LegendRow, useContainerWidth, useLegendPin } from "pltly/react"
import { boolParam, optIntParam, stringParam, useUrlState } from "use-prms"
import { Head } from "@/src/lib/head"
import PlotWrapper from "@/src/lib/plot-wrapper"
import { useParquet } from "@/src/lib/useParquet"
import { usePlotColors } from "@/src/hooks/usePlotColors"
import { Counties } from "@/src/njdot/data"
import { DAY, type HistRow, type SnapRow, asOfYear, isoDay, latestByYear, weekOf, weekStart, weekly } from "@/src/njdot/portal"
import css from "@/src/njsp/plot.module.scss"

const { max, min } = Math

type NjspMonth = {
    cc: number | null
    year: number
    month: number
    fatalities: number | bigint
}

/** Portal snapshots count as complete for a week with at least this share of last year's crashes. */
const COMPLETE = 0.95
/** The first year whose portal rows carry a `verifieddate` (`portal-history`); earlier years can't be time-travelled. */
const FIRST_HISTORY_YEAR = 2023
/** Play: one frame (a week) every this many ms. */
const FRAME_MS = 300
/** The last week charted: week 52 is a stub (Dec 31; Dec 30–31 in leap years), so a year's last bar would always look
 * short next to the year before's. */
const LAST_WEEK = 51
/** Weeks shown in the county table, ending with the snapshot's last. */
const COUNTY_WEEKS = 10
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
const BLUE = "#5b8fd9"
const AMBER = "#e8a33d"
const RED = "#d9534f"
const TEAL = "#4db6ac"
/** Opacity of the traces a hovered or pinned legend item isn't. */
const FADED = 0.25

const WEEKLY_ITEMS = ["cur", "short", "prev"] as const
type WeeklyItem = typeof WEEKLY_ITEMS[number]
const DEATHS_ITEMS = ["portal", "njsp", "share"] as const
type DeathsItem = typeof DEATHS_ITEMS[number]

const fmtDay = (d: Date) => `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`
const fmtLong = (d: Date) => `${fmtDay(d)}, ${d.getUTCFullYear()}`
/** A fetch time (`2026-12-13T22:39:49-05:00`) → its date where it was fetched, as UTC midnight like the crash dates. */
const fetchedDay = (fetched: string) => new Date(fetched.slice(0, 10))
const pct = (r: number) => `${Math.round(100 * r)}%`
/** Cell fill: clear at `COMPLETE` and above, deepening red below it. */
const shade = (r: number | null) => {
    if (r === null || r >= COMPLETE) return "transparent"
    const a = Math.min(1, (COMPLETE - r) / 0.6)
    return `rgba(217, 83, 79, ${(0.15 + 0.7 * a).toFixed(2)})`
}

export default function PortalPage() {
    const snaps = useParquet<SnapRow>("/data/njdot/portal-snapshots.parquet")
    const njsp = useParquet<NjspMonth>("/njsp/monthly.parquet", ["cc", "mc", "year", "month", "fatalities"])
    const colors = usePlotColors()

    // Time travel: `?yr=` picks a year (default: the latest), `?at=` a week of its report history (default: the export).
    const [yearParam, setYearParam] = useUrlState<number | null>("yr", optIntParam)
    const [atParam, setAtParam] = useUrlState<string | undefined>("at", stringParam(), { debounce: 250 })
    const exports = useMemo(() => snaps.data ? latestByYear(snaps.data) : null, [snaps.data])
    const latestYear = exports ? max(...exports.keys()) : null
    const year = yearParam !== null && exports?.has(yearParam) ? yearParam : latestYear
    const hist = useParquet<HistRow>(year !== null && year >= FIRST_HISTORY_YEAR ? `/data/njdot/portal-history/${year}.parquet` : null)
    /** The history's weeks (each a Sunday), in order; the last one's counts are the export's. */
    const frames = useMemo(() => [...new Set((hist.data ?? []).map(h => isoDay(h.verified)))].sort(), [hist.data])
    // `?at=` between frames means the frame before it; before the first, the first.
    const frame = atParam && frames.length ? max(0, frames.filter(f => f <= atParam).length - 1) : frames.length - 1
    const at = frame >= 0 && frame < frames.length - 1 ? frames[frame] : null
    const [playing, setPlaying] = useState(false)
    const setFrame = (i: number) => setAtParam(i >= frames.length - 1 ? undefined : frames[i])
    useEffect(() => {
        if (!playing) return
        if (frame >= frames.length - 1) { setPlaying(false); return }
        const t = setTimeout(() => setFrame(frame + 1), FRAME_MS)
        return () => clearTimeout(t)
    }, [playing, frame, frames])  // eslint-disable-line react-hooks/exhaustive-deps

    const model = useMemo(() => {
        if (!exports || year === null) return null
        const years = new Map(exports)
        if (at && hist.data) {
            years.set(year, asOfYear(year, hist.data, at))
            // Later years hadn't started.
            for (const y of years.keys()) if (y > year) years.delete(y)
        }
        const cur = years.get(year)!
        const prev = years.get(cur.year - 1)
        // Weeks the current snapshot covers in full.
        const next = new Date(cur.last.getTime() + DAY)
        const lastWeek = min(LAST_WEEK, next.getUTCFullYear() > cur.year ? weekOf(cur.last) : weekOf(next) - 1)
        const curW = weekly(cur)
        const prevW = prev ? weekly(prev) : null
        // The first week, counting back from the last, that's at least `COMPLETE` of last year's.
        // -1: no week is; null: no year before to compare with.
        let completeThrough: number | null = prevW ? -1 : null
        if (prevW) for (let w = lastWeek; w >= 0; w--) if (curW[w] >= COMPLETE * prevW[w]) { completeThrough = w; break }
        // The y-axis top while time-travelling: the export's busiest week, so the axis holds still as weeks fill in.
        const exportW = weekly(exports.get(year)!)
        const yTop = 1.05 * max(...exportW, ...(prevW ?? []))
        return { years, cur, prev, lastWeek, curW, prevW, completeThrough, yTop }
    }, [exports, year, at, hist.data])

    const weeklyLegend = useLegendPin<WeeklyItem>(WEEKLY_ITEMS)
    const deathsLegend = useLegendPin<DeathsItem>(DEATHS_ITEMS)
    const weeklyWidth = useContainerWidth()
    const deathsWidth = useContainerWidth()
    const weeklyOpacity = (k: WeeklyItem) => weeklyLegend.activeItem && weeklyLegend.activeItem !== k ? FADED : 1
    const deathsOpacity = (k: DeathsItem) => deathsLegend.activeItem && deathsLegend.activeItem !== k ? FADED : 1

    const weeklyPlot = useMemo(() => {
        if (!model) return null
        const { cur, prev, lastWeek, curW, prevW, completeThrough } = model
        const weeks = [...Array(lastWeek + 1).keys()]
        const x = weeks.map(w => weekStart(cur.year, w).toISOString().slice(0, 10))
        const complete = (w: number) => completeThrough === null || w <= completeThrough
        const bars = (ws: number[], name: string, color: string, k: WeeklyItem): Partial<PlotData> => ({
            type: "bar", name, x: ws.map(w => x[w]), y: ws.map(w => curW[w]), opacity: weeklyOpacity(k),
            customdata: ws.map(w => prevW && prevW[w] ? pct(curW[w] / prevW[w]) : ""),
            marker: { color },
            hovertemplate: `Week of %{x|%b %-d}: <b>%{y:,}</b> crashes · %{customdata} of ${cur.year - 1}<extra></extra>`,
        })
        const traces: Partial<PlotData>[] = [bars(weeks.filter(complete), String(cur.year), BLUE, "cur")]
        const short = weeks.filter(w => !complete(w))
        if (short.length) traces.push(bars(short, `${cur.year}, under ${pct(COMPLETE)} of ${cur.year - 1}`, AMBER, "short"))
        if (prev && prevW) traces.push({
            type: "scatter", mode: "lines", name: String(prev.year), x, y: weeks.map(w => prevW[w]), opacity: weeklyOpacity("prev"),
            line: { color: colors.textColor, width: 1.5, dash: "dot", shape: "hvh" },
            hovertemplate: `Same week of ${prev.year}: <b>%{y:,}</b><extra></extra>`,
        })
        const layout: Partial<Layout> = {
            height: 380, margin: { t: 10, r: 15, b: 40, l: 55 },
            paper_bgcolor: "transparent", plot_bgcolor: "transparent",
            font: { color: colors.textColor },
            xaxis: {
                type: "date", tickformat: "%b", dtick: "M1", gridcolor: colors.gridColor,
                // While time-travelling, the whole year, so weeks fill in from the left.
                ...(cur.asOf && { range: [new Date(Date.UTC(cur.year, 0, -2)).toISOString(), new Date(Date.UTC(cur.year, 11, 31)).toISOString()] }),
            },
            yaxis: {
                title: { text: "Crashes per week" }, gridcolor: colors.gridColor, rangemode: "tozero",
                ...(cur.asOf && { range: [0, model.yTop] }),
            },
            showlegend: false,
            barmode: "overlay",
            bargap: 0.15,
        }
        return { traces, layout, hasShort: short.length > 0 }
    }, [model, colors, weeklyLegend.activeItem])

    const countyTable = useMemo(() => {
        if (!model?.prev) return null
        const { cur, prev, lastWeek } = model
        const weeks = [...Array(COUNTY_WEEKS).keys()].map(i => lastWeek - COUNTY_WEEKS + 1 + i).filter(w => w >= 0)
        const ccs = Object.keys(Counties).map(Number).filter(cc => cc >= 1 && cc <= 21)
        const rows = ccs.map(cc => {
            const c = weekly(cur, cc), p = weekly(prev, cc)
            return { cc, r: weeks.map(w => p[w] ? c[w] / p[w] : null) }
        })
        // Slowest counties (lowest share over the last 4 weeks) at the top.
        const recent = (r: (number | null)[]) => r.slice(-4).reduce<number>((s, v) => s + (v ?? 0), 0)
        rows.sort((a, b) => recent(a.r) - recent(b.r))
        return { weeks: weeks.map(w => fmtDay(weekStart(cur.year, w))), rows, prevYear: prev.year }
    }, [model])

    const [portalLines, setPortalLines] = useUrlState<boolean>("pl", boolParam)
    const deathsPlot = useMemo(() => {
        if (!model || !njsp.data) return null
        const months: string[] = []
        const portal: number[] = []
        const sp: number[] = []
        const spBy = new Map<string, number>()
        for (const r of njsp.data) if (r.cc === null || r.cc === undefined) spBy.set(`${r.year}-${r.month}`, Number(r.fatalities))
        for (const y of [...model.years.values()].sort((a, b) => a.year - b.year)) {
            const n = new Array(12).fill(0)
            for (const r of y.rows) n[r.d.getUTCMonth()] += Number(r.deaths)
            // Months over before the export (the export's own month is partial).
            const exported = fetchedDay(y.fetched).getTime()
            for (let m = 0; m < 12 && Date.UTC(y.year, m + 1, 1) <= exported; m++) {
                months.push(`${y.year}-${String(m + 1).padStart(2, "0")}-01`)
                portal.push(n[m])
                sp.push(spBy.get(`${y.year}-${m + 1}`) ?? 0)
            }
        }
        const share = portal.map((p, i) => sp[i] ? p / sp[i] : null)
        const traces: Partial<PlotData>[] = [
            portalLines
                ? { type: "scatter", mode: "lines+markers", line: { color: RED, width: 2 }, marker: { size: 4 }, opacity: deathsOpacity("portal") }
                : { type: "bar", marker: { color: RED }, opacity: deathsOpacity("portal") },
            {
                type: "scatter", mode: "lines+markers", name: "NJ State Police", x: months, y: sp,
                line: { color: colors.textColor, width: 1.5 }, marker: { size: 4 }, opacity: deathsOpacity("njsp"),
                hovertemplate: "<b>%{y}</b> NJSP<extra></extra>",
            },
            {
                type: "scatter", mode: "lines", name: "Portal as % of NJSP (right axis)", x: months, y: share, yaxis: "y2",
                line: { color: TEAL, width: 1.5, dash: "dot" }, opacity: deathsOpacity("share"),
                hovertemplate: "<b>%{y:.0%}</b> of NJSP's<extra></extra>",
            },
        ]
        Object.assign(traces[0], {
            name: "NJDOT portal", x: months, y: portal,
            hovertemplate: "<b>%{y}</b> portal<extra></extra>",
        })
        const years = [...new Set(months.map(m => Number(m.slice(0, 4))))]
        // A line between years, and each year's label centred on a second row under the months.
        const shapes: Partial<Shape>[] = [
            ...years.slice(1).map(y => ({
                type: "line" as const, xref: "x" as const, yref: "paper" as const, x0: `${y}-01-01`, x1: `${y}-01-01`, y0: 0, y1: 1,
                line: { color: colors.textColor, width: 1 }, opacity: 0.3, layer: "below" as const,
            })),
            {
                type: "line", xref: "paper", yref: "y2", x0: 0, x1: 1, y0: 1, y1: 1,
                line: { color: TEAL, width: 1 }, opacity: 0.5, layer: "below",
            },
        ]
        const annotations: Partial<Annotations>[] = years.map(y => ({
            x: `${y}-07-01`, xref: "x", y: 0, yref: "paper", yanchor: "top", yshift: -42,
            text: String(y), showarrow: false, font: { size: 13 },
        }))
        const [first, last] = [new Date(months[0]), new Date(months[months.length - 1])]
        const maxShare = Math.max(1.2, ...share.filter((v): v is number => v !== null))
        const layout: Partial<Layout> = {
            height: 380, margin: { t: 10, r: 55, b: 70, l: 55 },
            paper_bgcolor: "transparent", plot_bgcolor: "transparent",
            font: { color: colors.textColor },
            hovermode: "x unified",
            hoverlabel: { bgcolor: "#1a1a2e", bordercolor: colors.gridColor, font: { color: "#ffffff" } },
            xaxis: {
                type: "date", tickformat: "%b", dtick: "M3", tickangle: -45, hoverformat: "%b %Y",
                gridcolor: colors.gridColor,
                range: [new Date(first.getTime() - 20 * DAY).toISOString(), new Date(last.getTime() + 20 * DAY).toISOString()],
            },
            yaxis: { title: { text: "Deaths per month" }, gridcolor: colors.gridColor, rangemode: "tozero" },
            yaxis2: {
                overlaying: "y", side: "right", tickformat: ".0%", range: [0, maxShare], showgrid: false,
                tickfont: { color: TEAL }, zeroline: false,
            },
            shapes, annotations,
            showlegend: false,
        }
        return { traces, layout }
    }, [model, njsp.data, colors, portalLines, deathsLegend.activeItem])

    const p = { fontSize: "0.95em", lineHeight: 1.55, margin: "0 0 0.8em" }
    const h2 = { fontSize: "1.15em", margin: "1.8em 0 0.4em" }
    const th = { textAlign: "right" as const, padding: "3px 10px", borderBottom: `1px solid ${colors.gridColor}` }
    const td = { textAlign: "right" as const, padding: "3px 10px", fontVariantNumeric: "tabular-nums" as const }
    const cur = model?.cur
    const completeThrough = model?.completeThrough
    const firstShort = completeThrough !== null && completeThrough !== undefined && cur && completeThrough < model!.lastWeek
        ? weekStart(cur.year, completeThrough + 1) : null

    return (
        <div style={{ maxWidth: 980, margin: "0 auto", padding: "1em 1.5em 4em", fontFamily: "system-ui, -apple-system, sans-serif" }}>
            <Head
                title="How complete is NJDOT's crash portal? — NJ Car Crash Data"
                description="Each NJDOT Crash Data Portal export, compared with the year before and with NJ State Police counts, to show how long crashes take to appear." />
            <h1 style={{ fontSize: "1.5em", margin: "0 0 0.4em" }}>How complete is NJDOT's crash portal?</h1>
            <p style={p}>
                NJDOT's <a href="https://njdot.aashtowaresafety.net/njdot-crash-data-portal" target="_blank" rel="noreferrer">Crash Data Portal</a> has every police-reported crash from 2019 on, but recent weeks are always incomplete: reports arrive and get corrected for months. We keep each export the portal gives us, and compare them here with the year before and with NJ State Police fatal-crash counts. A crash counts once, in its latest version: the portal lists each amended report as another row.
            </p>
            {snaps.loading && <p style={{ opacity: 0.7 }}>Loading…</p>}
            {snaps.error && <p style={{ color: "salmon" }}>Error: {snaps.error}</p>}
            {model && (
                <table style={{ borderCollapse: "collapse", fontSize: "0.9em", margin: "0.4em 0 1em" }}>
                    <thead><tr>
                        <th style={{ ...th, textAlign: "left" }}>Year</th>
                        <th style={th}>Exported</th>
                        <th style={th}>Crashes</th>
                        <th style={th}>Fatal crashes</th>
                        <th style={th}>Latest crash</th>
                    </tr></thead>
                    <tbody>{[...model.years.values()].sort((a, b) => b.year - a.year).map(y => (
                        <tr key={y.year} style={{ fontWeight: y.year === year ? 600 : undefined }}>
                            <td style={{ ...td, textAlign: "left" }}>{y.year}</td>
                            <td style={td}>{y.asOf ? <i>as of {fmtLong(fetchedDay(y.fetched))}</i> : fmtLong(fetchedDay(y.fetched))}</td>
                            <td style={td}>{y.crashes.toLocaleString()}</td>
                            <td style={td}>{y.fatal.toLocaleString()}</td>
                            <td style={td}>{fmtLong(y.last)}</td>
                        </tr>
                    ))}</tbody>
                </table>
            )}

            {exports && year !== null && frames.length > 0 && <>
                <p style={{ ...p, marginBottom: "0.3em" }}>
                    <b>Time travel</b>: each export keeps every amended report as another row, with the date it was verified, so it shows what NJDOT had at any earlier date. Pick a year and drag, or press Play to watch it fill in.
                </p>
                <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.6em", margin: "0 0 1em", fontSize: "0.92em" }}>
                    <label>Year{" "}
                        <select value={year} aria-label="Year" onChange={e => {
                            const y = Number(e.target.value)
                            setPlaying(false)
                            setYearParam(y === latestYear ? null : y)
                            setAtParam(undefined)
                        }}>
                            {[...exports.keys()].filter(y => y >= FIRST_HISTORY_YEAR).sort((a, b) => b - a).map(y => <option key={y} value={y}>{y}</option>)}
                        </select>
                    </label>
                    <button style={{ minWidth: "5.5em" }} onClick={() => {
                        if (!playing && frame >= frames.length - 1) setFrame(0)
                        setPlaying(!playing)
                    }}>{playing ? "❚❚ Pause" : "▶ Play"}</button>
                    <input type="range" min={0} max={frames.length - 1} value={frame} aria-label="As of"
                        onChange={e => { setPlaying(false); setFrame(Number(e.target.value)) }}
                        style={{ flex: "1 1 180px" }} />
                    <span style={{ minWidth: "12em" }}>
                        {at ? <>as of <b>{fmtLong(fetchedDay(at))}</b></> : <>as exported, <b>{fmtLong(fetchedDay(exports.get(year)!.fetched))}</b></>}
                    </span>
                </div>
            </>}

            {weeklyPlot && cur && model?.prev && <>
                <h2 id="portal-weekly" style={h2}>Crashes per week, {cur.year} vs. {cur.year - 1}</h2>
                <p style={p}>
                    {completeThrough === -1
                        ? <>{cur.asOf ? "As of" : "As exported on"} {fmtLong(fetchedDay(cur.fetched))}, no week has {pct(COMPLETE)} as many crashes as the same week of {cur.year - 1} yet.</>
                        : firstShort
                        ? <>{cur.asOf ? "As of" : "As exported on"} {fmtLong(fetchedDay(cur.fetched))}, weeks through {fmtDay(new Date(firstShort.getTime() - DAY))} have at least {pct(COMPLETE)} as many crashes as the same weeks of {cur.year - 1}; later weeks have fewer, mostly because their reports haven't arrived yet.</>
                        : <>Every week has at least {pct(COMPLETE)} as many crashes as the same week of {cur.year - 1}.</>}
                </p>
                <div ref={weeklyWidth.ref}>
                    <PlotWrapper data={weeklyPlot.traces as PlotData[]} layout={weeklyPlot.layout} onResetSolo={weeklyLegend.clear} />
                    <LegendRow
                        width={weeklyWidth.width}
                        center={<>
                            <LegendItem color={BLUE} label={String(cur.year)} {...weeklyLegend.getItemProps("cur")} />
                            {weeklyPlot.hasShort && <LegendItem color={AMBER} label={`${cur.year}, under ${pct(COMPLETE)} of ${cur.year - 1}`} {...weeklyLegend.getItemProps("short")} />}
                            <LegendItem type="line" color={colors.textColor} label={String(cur.year - 1)} {...weeklyLegend.getItemProps("prev")} />
                        </>}
                    />
                </div>
            </>}

            {countyTable && <>
                <h2 id="portal-counties" style={h2}>By county: share of {countyTable.prevYear}'s crashes, last {COUNTY_WEEKS} weeks</h2>
                <p style={p}>Each cell is a week's crashes as a share of the same week of {countyTable.prevYear}. Counties whose police departments report slowly fall behind first; slowest at the top.</p>
                <div style={{ overflowX: "auto" }}>
                    <table style={{ borderCollapse: "collapse", fontSize: "0.82em" }}>
                        <thead><tr>
                            <th style={{ ...th, textAlign: "left" }}>Week of</th>
                            {countyTable.weeks.map(w => <th key={w} style={{ ...th, whiteSpace: "nowrap" }}>{w}</th>)}
                        </tr></thead>
                        <tbody>{countyTable.rows.map(({ cc, r }) => (
                            <tr key={cc}>
                                <td style={{ ...td, textAlign: "left", whiteSpace: "nowrap" }}>{Counties[cc]}</td>
                                {r.map((v, i) => <td key={i} style={{ ...td, background: shade(v) }}>{v === null ? "" : pct(v)}</td>)}
                            </tr>
                        ))}</tbody>
                    </table>
                </div>
            </>}

            {deathsPlot && <>
                <h2 id="portal-deaths" style={h2}>Deaths per month: portal vs. NJ State Police</h2>
                <p style={p}>
                    Fatal crashes lag much further behind: a crash is marked fatal only once the death is confirmed, and some departments take months to update their reports. NJSP's counts, updated daily, are the reference. See also <Link to="/harmonization">fatal-crash harmonization</Link>.
                </p>
                <div ref={deathsWidth.ref}>
                    <PlotWrapper data={deathsPlot.traces as PlotData[]} layout={deathsPlot.layout} onResetSolo={deathsLegend.clear} />
                    <LegendRow
                        width={deathsWidth.width}
                        breakpoint={760}
                        center={<>
                            <LegendItem color={RED} label="NJDOT portal" {...deathsLegend.getItemProps("portal")} />
                            <LegendItem type="line" color={colors.textColor} label="NJ State Police" {...deathsLegend.getItemProps("njsp")} />
                            <LegendItem type="line" color={TEAL} label="Portal as % of NJSP (right axis)" {...deathsLegend.getItemProps("share")} />
                        </>}
                        right={
                            <div style={{ display: "flex", alignItems: "center", gap: "0.5em", fontSize: "0.9em" }}>
                                <span style={{ opacity: 0.8 }}>Portal as</span>
                                <div className={css.buttonBar}>
                                    {([[false, "Bars"], [true, "Line"]] as const).map(([val, label]) => (
                                        <button key={label} className={portalLines === val ? css.active : ""} onClick={() => setPortalLines(val)}>{label}</button>
                                    ))}
                                </div>
                            </div>
                        }
                    />
                </div>
            </>}
        </div>
    )
}
