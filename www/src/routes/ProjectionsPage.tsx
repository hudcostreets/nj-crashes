/** `/projections`: the year-end projection behind "is on pace", for the state and each county, and how it's made.
 *  Backed by `projected.csv` (`njsp update_projections`) and `year-type-county.parquet` (deaths reported so far). See
 *  `specs/projections-and-status-pages.md`. */
import { useEffect, useMemo, useState } from "react"
import { Link, useLocation } from "react-router-dom"
import { Head } from "@/src/lib/head"
import A from "@/src/lib/a"
import { loadRundate } from "@/src/lib/data"
import { useDb, useQueryState } from "@/src/lib/DuckDbContext"
import { useRegisteredDb, useRegisteredParquetDb } from "@/src/tableData"
import { ProjectedCsv, YtcParquet } from "@/src/paths"
import { normalize } from "@/src/county"
import { repoWithOwner } from "@/src/github"
import css from "./ProjectionsPage.module.scss"

const TYPES = ["driver", "passenger", "pedestrian", "cyclist"] as const
type Type = typeof TYPES[number]
const TYPE_LABELS: Record<Type, string> = { driver: "Drivers", passenger: "Passengers", pedestrian: "Pedestrians", cyclist: "Cyclists" }

/** A `projected.csv` row, state or county. */
type Projected = { county: string | null } & Record<string, number>

/** Deaths (by type) and fatal crashes reported so far in the latest year, per county. */
type Reported = { year: number, county: string, crashes: number } & Record<Type, number>

const COUNTS = ["deaths", "crashes", ...TYPES]
const PROJECTED_QUERY = `
    SELECT county, ${COUNTS.flatMap(c => [c, `${c}_lo`, `${c}_hi`]).map(c => `CAST(${c} AS INT) AS ${c}`).join(", ")},
        ${["trailing_365", "prior_365"].flatMap(w => [w, ...TYPES.map(t => `${w}_${t}`)]).map(c => `CAST(${c} AS INT) AS ${c}`).join(", ")},
        -- Unsuffixed trailing_365 and prior_365 count fatal crashes; deaths are the victim types' sum
        ${["trailing_365", "prior_365"].map(w => `CAST(${TYPES.map(t => `${w}_${t}`).join(" + ")} AS INT) AS ${w}_deaths`).join(", ")}
    FROM read_csv_auto('projected')
    WHERE municipality IS NULL
`
const REPORTED_QUERY = `
    SELECT year, county, ${[...TYPES, "crashes"].map(c => `CAST(${c} AS INT) AS ${c}`).join(", ")}
    FROM read_parquet('ytc')
    WHERE year = (SELECT max(year) FROM read_parquet('ytc'))
`

const SPEC_HREF = `https://github.com/${repoWithOwner}/blob/main/specs/done/projection-model.md`
const CODE_HREF = `https://github.com/${repoWithOwner}/blob/main/njsp/projection.py`

type Row = {
    name: string
    slug: string | null
    reported: number
    point: number
    lo: number
    hi: number
    trailing: number
    prior: number
}
type SortKey = "name" | "reported" | "point" | "trailing" | "prior" | "change"

const change = (r: Row) => r.trailing - r.prior

function fmtChange(cur: number, prv: number) {
    const d = cur - prv
    const sign = d > 0 ? "+" : d < 0 ? "−" : "±"
    const pct = prv ? ` (${sign}${Math.round(Math.abs(d) / prv * 100)}%)` : ""
    return `${sign}${Math.abs(d)}${pct}`
}

export default function ProjectionsPage() {
    const db = useDb()
    const projectedDb = useRegisteredDb({ db, table: "projected", url: ProjectedCsv })
    const ytcDb = useRegisteredParquetDb({ db, table: "ytc", url: YtcParquet })
    const projected = useQueryState<Projected>({ db: projectedDb, query: PROJECTED_QUERY, init: [] })
    const reported = useQueryState<Reported>({ db: ytcDb, query: REPORTED_QUERY, init: [] })
    const [rundate, setRundate] = useState<string | null>(null)
    useEffect(() => { loadRundate().then(d => setRundate(d.rundate)).catch(() => {}) }, [])
    const [sort, setSort] = useState<{ key: SortKey, desc: boolean }>({ key: "name", desc: false })

    const year = reported.data[0]?.year ?? null
    const state = projected.data.find(r => r.county === null) ?? null
    const reportedTotal = (rows: Reported[], key: Type | "crashes" | "deaths") =>
        rows.reduce((sum, r) => sum + (key === "deaths" ? TYPES.reduce((s, t) => s + r[t], 0) : r[key]), 0)

    const countyRows = useMemo<Row[]>(() => projected.data.filter(r => r.county !== null).map(r => {
        const rep = reported.data.filter(x => x.county === r.county)
        return {
            name: r.county!,
            slug: normalize(r.county!),
            reported: reportedTotal(rep, "deaths"),
            point: r.deaths, lo: r.deaths_lo, hi: r.deaths_hi,
            trailing: r.trailing_365_deaths, prior: r.prior_365_deaths,
        }
    }), [projected.data, reported.data])
    const sorted = useMemo(() => {
        const value = (r: Row) => sort.key === "change" ? change(r) : r[sort.key]
        return [...countyRows].sort((a, b) => {
            const [x, y] = [value(a), value(b)]
            const cmp = typeof x === "string" ? x.localeCompare(y as string) : (x as number) - (y as number)
            return sort.desc ? -cmp : cmp
        })
    }, [countyRows, sort])
    const stateRow: Row | null = state && {
        name: "New Jersey", slug: null,
        reported: reportedTotal(reported.data, "deaths"),
        point: state.deaths, lo: state.deaths_lo, hi: state.deaths_hi,
        trailing: state.trailing_365_deaths, prior: state.prior_365_deaths,
    }

    // The county in the URL's hash (from a county page's "is on pace"): highlighted, and scrolled to once its row
    // exists (it renders after the data loads, so CSS `:target` never matches it).
    const target = decodeURIComponent(useLocation().hash.slice(1))
    useEffect(() => {
        if (target && countyRows.length) document.getElementById(target)?.scrollIntoView({ block: "center" })
    }, [target, countyRows.length])

    const asOf = rundate ? new Date(rundate).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }) : null
    const header = (key: SortKey, label: React.ReactNode, title?: string) => (
        <th aria-sort={sort.key === key ? (sort.desc ? "descending" : "ascending") : undefined} title={title}>
            <button onClick={() => setSort(s => ({ key, desc: s.key === key ? !s.desc : key !== "name" }))}>
                {label}{sort.key === key ? (sort.desc ? " ▾" : " ▴") : ""}
            </button>
        </th>
    )
    const cells = (r: Row) => <>
        <td>{r.reported}</td>
        <td className={css.point}>{r.point}</td>
        <td className={css.range}>{r.lo === r.hi ? r.lo : `${r.lo}–${r.hi}`}</td>
        <td>{r.trailing}</td>
        <td>{r.prior}</td>
        <td>{fmtChange(r.trailing, r.prior)}</td>
    </>

    return (
        <div className={css.page}>
            <Head
                title={`${year ?? ""} traffic death projections — NJ Car Crash Data`}
                description="How many people NJ's roads are on pace to kill this year, statewide and by county, with an 80% range, and how the projection is made." />
            <p className={css.back}><Link to="/">← NJ Car Crash Data</Link></p>
            <h1>Where is {year ?? "this year"} headed?</h1>
            {stateRow && year && (
                <p>
                    {asOf ? <>As of {asOf}, </> : null}NJ State Police have reported <b>{stateRow.reported}</b> traffic deaths in {year}.
                    {" "}Our projection for the full year is <b>{stateRow.point}</b>, likely between {stateRow.lo} and {stateRow.hi}.
                    {" "}In the last 365 days, {stateRow.trailing} people died, {fmtChange(stateRow.trailing, stateRow.prior)} from the 365 days before.
                </p>
            )}
            {!projected.loading && !reported.loading && !stateRow && <p className={css.error}>The projection file didn't load.</p>}

            <h2>How it works</h2>
            <p>
                The projection adds two parts. First, the deaths reported so far, scaled up for reports that haven't arrived yet: some crashes reach the State Police feed weeks or months late, so we look at how much last year's count grew after the same date. Second, the deaths still to come this year, at the rate of the same part of the last 3 years. For a county or town with few deaths, that rate is pulled toward the state's (or county's), since a handful of deaths says little about a place's true rate.
            </p>
            <p>
                The range is an 80% interval: the final count should land inside it about 4 times in 5. Testing the method on 2023–25, as if each week of those years were today, counties' final counts landed inside their ranges 80–86% of the time. Ranges are wide in January and narrow through the year, as more of it has happened.
            </p>
            <p className={css.links}>
                Details: <A href={SPEC_HREF}>the model and its backtest</A> · <A href={CODE_HREF}>code</A>
            </p>

            <h2>By county</h2>
            <div className={css.scroll}>
                <table className={css.table}>
                    <thead><tr>
                        {header("name", "Place")}
                        {header("reported", <>Reported<br />{year}</>, "Deaths reported so far this year")}
                        {header("point", <>Projected<br />{year}</>, "Projected deaths for the full year")}
                        <th>80% range</th>
                        {header("trailing", <>Last<br />365 days</>)}
                        {header("prior", <>365 days<br />before</>, "The 365 days before the last 365, as reported a year ago")}
                        {header("change", "Change", "Last 365 days vs. the 365 before")}
                    </tr></thead>
                    <tbody>
                        {stateRow && <tr className={css.state}><td>{stateRow.name}</td>{cells(stateRow)}</tr>}
                        {sorted.map(r => <tr key={r.name} id={r.slug ?? undefined} className={r.slug === target ? css.target : undefined}><td><Link to={`/c/${r.slug}`}>{r.name}</Link></td>{cells(r)}</tr>)}
                    </tbody>
                </table>
            </div>
            <p className={css.note}>Counties' projections are made separately, so they don't add up exactly to the state's.</p>

            {state && year && (<>
                <h2>Statewide, by victim</h2>
                <div className={css.scroll}>
                    <table className={css.table}>
                        <thead><tr>
                            <th></th><th>Reported<br />{year}</th><th>Projected<br />{year}</th><th>80% range</th><th>Last<br />365 days</th><th>365 days<br />before</th><th>Change</th>
                        </tr></thead>
                        <tbody>
                            {TYPES.map(t => (
                                <tr key={t}><td>{TYPE_LABELS[t]}</td>{cells({
                                    name: TYPE_LABELS[t], slug: null, reported: reportedTotal(reported.data, t),
                                    point: state[t], lo: state[`${t}_lo`], hi: state[`${t}_hi`],
                                    trailing: state[`trailing_365_${t}`], prior: state[`prior_365_${t}`],
                                })}</tr>
                            ))}
                            {stateRow && <tr className={css.state}><td>All deaths</td>{cells(stateRow)}</tr>}
                            <tr><td>Fatal crashes</td>{cells({
                                name: "Fatal crashes", slug: null, reported: reportedTotal(reported.data, "crashes"),
                                point: state.crashes, lo: state.crashes_lo, hi: state.crashes_hi,
                                trailing: state.trailing_365, prior: state.prior_365,
                            })}</tr>
                        </tbody>
                    </table>
                </div>
            </>)}
        </div>
    )
}
