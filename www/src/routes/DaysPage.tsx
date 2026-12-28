/** `/days`: NJDOT crashes by day of the year: a days × years heatmap, the weeks around the DST switches, and the days
 *  around Halloween (`specs/day-of-year-views.md`). Statewide, from the cube's day files (`njdot cube build`). */
import { useMemo } from "react"
import { Link } from "react-router-dom"
import { useTheme } from "pltly/react/svg"
import { enumParam, useUrlState } from "use-prms"
import { Head } from "@/src/lib/head"
import { useParquet } from "@/src/lib/useParquet"
import { usePlotColors } from "@/src/hooks/usePlotColors"
import { Radios } from "@/src/njdot/Radios"
import { Checklist } from "@/src/njdot/Checklist"
import {
    Conditions, ConditionLabels, Severities, SeverityLabels, type VictimType, VictimTypeLabels, VictimTypes,
} from "@/src/njdot/data"
import ctl from "@/src/njdot/controls.module.css"
import { type Align, type Bin, dailySeries, type DayRow, dayFile, type Norm, NORMS } from "@/src/days/data"
import { MOVING_DAYS } from "@/src/days/dates"
import DaysHeatmap, { MOVING_DAY_COLORS } from "@/src/days/DaysHeatmap"
import DstPlot, { type Era, ERA_LABELS, type Switch } from "@/src/days/DstPlot"
import HalloweenPlot, { type HalloweenAlign, HALLOWEEN_ALIGN_LABELS } from "@/src/days/HalloweenPlot"
import { HOURS, hoursLabel, marksParam, unitLabel, useDayQuery } from "@/src/days/query"
import css from "./DaysPage.module.scss"

const cap = (s: string) => s[0].toUpperCase() + s.slice(1)

const NORM_LABELS: Record<Norm, string> = {
    count: "Count",
    year: "vs. its year",
    local: "vs. nearby weeks",
}

export default function DaysPage() {
    const { q, hoursKey, setUnit, setSev, setRole, setRoles, setConds, setHours } = useDayQuery()
    const [norm, setNorm] = useUrlState("n", enumParam<Norm>("count", NORMS))
    const [bin, setBin] = useUrlState("b", enumParam<Bin>("day", ["day", "week"]))
    const [align, setAlign] = useUrlState("a", enumParam<Align>("date", ["date", "weekday"]))
    const [marks, setMarks] = useUrlState("mk", marksParam)
    const [dst, setDst] = useUrlState("dst", enumParam<Switch>("end", ["end", "start"]))
    const [era, setEra] = useUrlState("era", enumParam<Era>("2007", ["2007", "2001", "all"]))
    const [hAlign, setHAlign] = useUrlState("ha", enumParam<HalloweenAlign>("date", ["date", "sat"]))
    const { isDark } = useTheme()
    const colors = usePlotColors()

    const { data: rows, loading, error } = useParquet<DayRow>(dayFile(q))
    const series = useMemo(() => rows ? dailySeries(rows, q) : null, [rows, q])
    const label = unitLabel(q)

    return (
        <div className={css.page}>
            <Head title="Crashes by day of the year — NJ Car Crash Data" description="NJ crashes by day of the year since 2001: a days × years heatmap, the weeks around the DST switches, and Halloween." />
            <p className={css.back}><Link to="/">← NJ Car Crash Data</Link></p>
            <h1>Crashes by day of the year</h1>
            <p>
                Every day since 2001, from NJDOT's crash reports (statewide).
                Each row is a year, each column a day of the year; Feb 29 has its own column, empty 3 years in 4.
                {series && <> {series.y0}–{series.y1}.</>}
            </p>

            <div className={ctl.controlsContent}>
                <Radios label="Count" name="unit" choice={q.unit} cb={setUnit} options={[
                    { label: "Crashes", data: "crashes" as const },
                    { label: "People", data: "people" as const },
                ]} />
                {q.unit === "crashes" ? <>
                    <Checklist label="Severity" cb={setSev} data={Severities.map(s => ({
                        name: s, label: SeverityLabels[s], data: s, checked: q.sev.includes(s),
                    }))} />
                    <Radios label="Involving" name="role" choice={q.role ?? ""} cb={r => setRole(r ? r as VictimType : null)} options={[
                        { label: "Anyone", data: "" },
                        { label: "a pedestrian", data: "p" },
                        { label: "a cyclist", data: "b" },
                    ]} />
                </> : <>
                    <Checklist label="Role" cb={setRoles} data={VictimTypes.map(r => ({
                        name: r, label: VictimTypeLabels[r], data: r, checked: q.roles.includes(r),
                    }))} />
                    <Checklist label="Condition" cb={setConds} data={Conditions.map(c => ({
                        name: c, label: ConditionLabels[c], data: c, checked: q.conds.includes(c),
                    }))} />
                </>}
                <Radios label="Time of day" name="hours" choice={hoursKey} cb={setHours} options={HOURS.map(h => ({ label: hoursLabel(h), data: h.key }))} />
                <Radios label="Color" name="norm" choice={norm} cb={setNorm} options={NORMS.map(n => ({ label: NORM_LABELS[n], data: n }))} />
                <Radios label="Cells" name="bin" choice={bin} cb={setBin} options={[
                    { label: "Days", data: "day" as const },
                    { label: "Weeks", data: "week" as const },
                ]} />
                <Radios label="Columns" name="align" choice={align} cb={setAlign} options={[
                    { label: "By date", data: "date" as const },
                    { label: "Weekdays lined up", data: "weekday" as const },
                ]} />
                <Checklist label="Mark" cb={setMarks} data={MOVING_DAYS.map(md => ({
                    name: md.key, label: md.label, data: md.key, checked: marks.includes(md.key),
                    color: MOVING_DAY_COLORS[md.key][isDark ? "dark" : "light"],
                }))} />
            </div>

            <h2>{cap(label)} per day{bin === "week" ? ", by week" : ""}</h2>
            {error && <p className={css.error}>{error}</p>}
            {loading && <p className={css.note}>Loading…</p>}
            {series && <DaysHeatmap series={series} unitLabel={label} align={align} bin={bin} norm={norm} marks={marks} isDark={isDark} colors={colors} />}
            <p className={css.note}>
                {norm === "local" && <>Colored by each {bin}'s ratio to the same weekdays in the 4 weeks before and after it: that takes out the weekly cycle and most of the seasonal one, so a day that stands out from its neighbors shows. </>}
                {norm === "year" && <>Colored by each {bin}'s ratio to its year's average per day. </>}
                {norm === "count" && <>The color scale stops at the busiest 0.5% of {bin}s. </>}
                {align === "weekday" ? <>Weekdays are lined up: each column is one day of the week (the first a Sunday), so weekends run straight down. </> :
                    <>Columns are dates, so a weekday moves one column right each year (two after Feb 29), and weekend patterns run diagonally. </>}
                DST switched on the last Sunday of October and first of April until 2006, and on the first Sunday of November and second of March since 2007.
            </p>

            <h2 id="dst">Around the DST switch</h2>
            <p>
                {cap(label)} in the 4 weeks before and after the switch, by time of day, each year aligned on its own switch.
                Each line is a share of its own 4 weeks before, so a step at the switch shows the change.
                Falling back puts the evening commute in the dark, and the morning one in daylight; springing forward does the reverse.
                Some change happens anyway: evenings darken all through the fall.
                This chart splits the day itself, so it ignores the time-of-day filter above.
            </p>
            <div className={ctl.controlsContent}>
                <Radios label="Switch" name="dst" choice={dst} cb={setDst} options={[
                    { label: "Fall back (DST ends)", data: "end" as const },
                    { label: "Spring forward (DST begins)", data: "start" as const },
                ]} />
                <Radios label="Years" name="era" choice={era} cb={setEra} options={(["2007", "2001", "all"] as Era[]).map(e => ({ label: ERA_LABELS[e], data: e }))} />
            </div>
            {rows && <DstPlot rows={rows} q={q} which={dst} era={era} unitLabel={label} isDark={isDark} colors={colors} />}

            <h2 id="halloween">Around Halloween</h2>
            <p>
                {cap(label)} per day, two weeks either side of Halloween, averaged over the years
                {hoursKey && <>, {HOURS.find(h => h.key === hoursKey)?.span} only</>}.
                Aligned on Oct 31, each bar mixes weekdays; aligned on the Saturday nearest it (Oct 28 – Nov 3), the bars line up by weekday, so that Saturday compares with the Saturdays a week or two away.
                The dotted line is the 29 days' average.
            </p>
            <div className={ctl.controlsContent}>
                <Radios label="Align on" name="ha" choice={hAlign} cb={setHAlign} options={(["date", "sat"] as HalloweenAlign[]).map(a => ({ label: HALLOWEEN_ALIGN_LABELS[a], data: a }))} />
            </div>
            {series && <HalloweenPlot series={series} align={hAlign} unitLabel={label} isDark={isDark} colors={colors} />}
        </div>
    )
}
