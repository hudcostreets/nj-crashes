/** `/status`: how fresh the data is, and the daily update's recent runs. The "As of" link under Car Crash Deaths
 *  goes here. Runs come from GitHub's public API, called from the browser (60 calls an hour per visitor, without
 *  a token). See `specs/projections-and-status-pages.md`. */
import { useEffect, useState } from "react"
import { Link } from "react-router-dom"
import { Head } from "@/src/lib/head"
import A from "@/src/lib/a"
import { loadRundate } from "@/src/lib/data"
import { repoWithOwner } from "@/src/github"
import { ago, duration } from "@/src/lib/durations"
import css from "./page.module.scss"

const WORKFLOW = "daily.yml"
const RUNS_URL = `https://api.github.com/repos/${repoWithOwner}/actions/workflows/${WORKFLOW}/runs?per_page=10`
const ACTIONS_HREF = `https://github.com/${repoWithOwner}/actions/workflows/${WORKFLOW}`

/** The fields of a GitHub workflow run this page uses. */
type Run = {
    id: number
    html_url: string
    event: string
    status: string
    conclusion: string | null
    run_started_at: string
    updated_at: string
}

type RunsState =
    | { state: "loading" }
    | { state: "ok", runs: Run[] }
    | { state: "limited" }
    | { state: "error", message: string }

function useRuns(): RunsState {
    const [runs, setRuns] = useState<RunsState>({ state: "loading" })
    useEffect(() => {
        const ctrl = new AbortController()
        fetch(RUNS_URL, { signal: ctrl.signal, headers: { Accept: "application/vnd.github+json" } })
            .then(async res => {
                if (res.ok) {
                    setRuns({ state: "ok", runs: (await res.json()).workflow_runs })
                } else if ((res.status === 403 || res.status === 429) && res.headers.get("x-ratelimit-remaining") === "0") {
                    setRuns({ state: "limited" })
                } else {
                    setRuns({ state: "error", message: `GitHub answered ${res.status}` })
                }
            })
            .catch(e => { if (!ctrl.signal.aborted) setRuns({ state: "error", message: String(e) }) })
        return () => ctrl.abort()
    }, [])
    return runs
}

const RESULTS: Record<string, string> = {
    success: "✅ Succeeded",
    failure: "❌ Failed",
    cancelled: "⊘ Cancelled",
    skipped: "Skipped",
    timed_out: "❌ Timed out",
}
const TRIGGERS: Record<string, string> = {
    schedule: "Daily schedule",
    workflow_dispatch: "Feed change or by hand",
    push: "Push",
}

const fmtTime = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })

export default function StatusPage() {
    const [rundate, setRundate] = useState<{ rundate: string, refresh_sha?: string } | null>(null)
    useEffect(() => { loadRundate().then(setRundate).catch(() => {}) }, [])
    const runs = useRuns()
    const now = Date.now()

    return (
        <div className={css.page}>
            <Head
                title="Data status — NJ Car Crash Data"
                description="When each data source was last updated, and the daily update's recent runs." />
            <p className={css.back}><Link to="/">← NJ Car Crash Data</Link></p>
            <h1>Data status</h1>

            <h2>NJ State Police fatal crashes</h2>
            <p>
                {rundate ? <>
                    The State Police's fatal-crash feed was last updated{" "}
                    <b>{new Date(rundate.rundate).toLocaleString("en-US", { month: "long", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })}</b>
                    {" "}({ago(now - new Date(rundate.rundate).getTime())})
                    {rundate.refresh_sha && <> · <A href={`https://github.com/${repoWithOwner}/commit/${rundate.refresh_sha}`}>what changed</A></>}.
                </> : "Loading…"}
                {" "}We check the feed every hour; when it changes, the site updates within about an hour. Some crashes reach the feed weeks or months late, so recent counts keep rising for a while.
            </p>

            <h2>Daily updates</h2>
            <p>
                Each run fetches new data, rebuilds every chart's files, and deploys the site. It runs once a day, and again whenever the State Police feed changes.
            </p>
            {runs.state === "loading" && <p>Loading…</p>}
            {runs.state === "limited" && <p>GitHub limits how often a browser can ask it for this; try again in an hour, or see <A href={ACTIONS_HREF}>the runs on GitHub</A>.</p>}
            {runs.state === "error" && <p className={css.error}>Couldn't load the runs ({runs.message}); see <A href={ACTIONS_HREF}>them on GitHub</A>.</p>}
            {runs.state === "ok" && (<>
                <div className={css.scroll}>
                    <table className={`${css.table} ${css.text}`}>
                        <thead><tr><th>Started</th><th>Started by</th><th>Result</th><th>Took</th><th></th></tr></thead>
                        <tbody>
                            {runs.runs.map(r => (
                                <tr key={r.id}>
                                    <td>{fmtTime(r.run_started_at)}</td>
                                    <td>{TRIGGERS[r.event] ?? r.event}</td>
                                    <td>{r.status === "completed" ? (RESULTS[r.conclusion ?? ""] ?? r.conclusion) : "⏳ Running"}</td>
                                    <td>{r.status === "completed" ? duration(new Date(r.updated_at).getTime() - new Date(r.run_started_at).getTime()) : ""}</td>
                                    <td><A href={r.html_url}>log</A></td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
                <p className={css.links}><A href={ACTIONS_HREF}>All runs on GitHub</A></p>
            </>)}

            <h2>NJDOT crash reports</h2>
            <p>
                NJDOT publishes every police-reported crash, a year or more after the fact in yearly files, and sooner in its Crash Data Portal, where recent weeks fill in over months. <Link to="/njdot/portal">How complete is the portal?</Link> shows how far each export has filled in. The original files are in the <Link to="/raw">raw-file browser</Link>.
            </p>
        </div>
    )
}
