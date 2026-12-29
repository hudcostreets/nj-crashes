/** `/days`: NJDOT crashes by day of the year: a days × years heatmap, the weeks around the DST switches, and the days
 *  around Halloween (`specs/day-of-year-views.md`). Statewide, from the cube's day files (`njdot cube build`). */
import { useEffect, useMemo, useState } from "react"
import { Link } from "react-router-dom"
import { useTheme } from "pltly/react/svg"
import { defStringParam, enumParam, useUrlState } from "use-prms"
import { Head } from "@/src/lib/head"
import { useParquet } from "@/src/lib/useParquet"
import { usePlotColors } from "@/src/hooks/usePlotColors"
import { Radios } from "@/src/njdot/Radios"
import { ConditionDropdown, Field, SeverityDropdown, VictimTypeDropdown } from "@/src/njdot/MeasureDropdowns"
import { MeasureKindDefs, MeasureKindLabels, MeasureKinds } from "@/src/njdot/data"
import { Toggle } from "@/src/lib/Toggle"
import { MoreSettings } from "@/src/days/MoreSettings"
import ctl from "@/src/njdot/controls.module.css"
import { alignedOn, type Bin, dailySeries, type DayRow, dayFile, HALF_WEEKS, type HolidayCol, HOLIDAY_COLS, type Norm, NORMS } from "@/src/days/data"
import { MOVING_DAYS } from "@/src/days/dates"
import DaysHeatmap, { DAYS_AXES, type DaysAxis, type Palette, PALETTE_LABELS, PALETTES, type Pick, PICK_LABELS, PICKS } from "@/src/days/DaysHeatmap"
import DstPlot, { DST_UNIT_LABELS, type DstUnit, type Era, ERA_LABELS, type Switch } from "@/src/days/DstPlot"
import HalloweenPlot, {
    type HalloweenAlign, HALLOWEEN_ALIGN_LABELS, type HalloweenMeasure, HALLOWEEN_MEASURE_LABELS,
} from "@/src/days/HalloweenPlot"
import { DEFAULT_CONDS, HOURS, hoursLabel, marksParam, unitLabel, useDayQuery } from "@/src/days/query"
import css from "./DaysPage.module.scss"

const cap = (s: string) => s[0].toUpperCase() + s.slice(1)

const NORM_LABELS: Record<Norm, string> = {
    count: "Count",
    year: "vs. its year",
    local: "vs. nearby weeks",
}

export default function DaysPage() {
    const { q, hoursKey, setMeasure, setSev, setTypes, setConds, setHours } = useDayQuery()
    const [norm, setNorm] = useUrlState("n", enumParam<Norm>("count", NORMS))
    const [bin, setBin] = useUrlState("b", enumParam<Bin>("day", ["day", "week"]))
    // `date`, `weekday`, or a moving day's key (rows lined up on it)
    const [align, setAlign] = useUrlState("a", defStringParam("date"))
    const anchor = alignedOn(align)
    // The holiday the "Columns" picker shows: the one the rows line up on, else the last picked
    const [picked, setHoliday] = useState("thanksgiving")
    const holiday = anchor?.key ?? picked
    useEffect(() => { if (anchor) setHoliday(anchor.key) }, [anchor])
    // Lined up on a holiday: its column where it usually falls (rows about Jan–Dec), or in the middle
    const [hc, setHc] = useUrlState("hc", enumParam<HolidayCol>("usual", HOLIDAY_COLS))
    const [marks, setMarks] = useUrlState("mk", marksParam)
    // Lined up on a holiday: months or weeks from it on the x-axis
    const [axis, setAxis] = useUrlState("xa", enumParam<DaysAxis>("months", DAYS_AXES))
    const [palette, setPalette] = useUrlState("pal", enumParam<Palette>("heat", PALETTES))
    // What hovering the colorbar picks out
    const [pick, setPick] = useUrlState("cbp", enumParam<Pick>("near", PICKS))
    // Where rows don't line up by date, a line on each row where its months start
    const [monthLines, setMonthLines] = useUrlState("ml", enumParam<"off" | "rows">("off", ["off", "rows"]))
    const jagged = align !== "date" && !(anchor && axis === "weeks")
    const [hoverMark, setHoverMark] = useState<string | null>(null)
    const [dst, setDst] = useUrlState("dst", enumParam<Switch>("end", ["end", "start"]))
    const [era, setEra] = useUrlState("era", enumParam<Era>("2007", ["2007", "2001", "all"]))
    const [dstUnit, setDstUnit] = useUrlState("du", enumParam<DstUnit>("week", ["week", "day"]))
    const [hAlign, setHAlign] = useUrlState("ha", enumParam<HalloweenAlign>("date", ["date", "sat"]))
    const [hMeasure, setHMeasure] = useUrlState("hm", enumParam<HalloweenMeasure>("ratio", ["ratio", "count"]))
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

            {/* Every control is always there (disabled where it doesn't apply) and keeps its size, so the chart below
                doesn't move as they change; the rarely-needed ones open over the page ("More") */}
            <div className={css.controls}>
                <Field label="Count">
                    <Toggle aria-label="Count" value={q.measure} onChange={setMeasure} options={MeasureKinds.map(m => ({ value: m, label: MeasureKindLabels[m], tip: MeasureKindDefs[m] }))} />
                </Field>
                <SeverityDropdown selected={q.sev} onChange={setSev} />
                <ConditionDropdown defaults={DEFAULT_CONDS} selected={q.conds} onChange={setConds} disabled={q.measure === "people" ? undefined : "For counting people: how badly they were hurt."} />
                <VictimTypeDropdown measure={q.measure} selected={q.types} onChange={setTypes} disabled={q.measure === "vehicles" ? "Not for counting vehicles." : undefined} />
                <Field label="Time of day">
                    <select className={css.select} aria-label="Time of day" value={hoursKey} onChange={e => setHours(e.target.value)}>
                        {HOURS.map(h => <option key={h.key} value={h.key}>{hoursLabel(h)}</option>)}
                    </select>
                </Field>
                <Field label="Cells">
                    <Toggle aria-label="Cells" value={bin} onChange={setBin} options={[{ value: "day", label: "Days" }, { value: "week", label: "Weeks" }]} />
                </Field>
                <Field label="Columns">
                    {/* The holiday picker beside the buttons (picking one lines the rows up on it), always there */}
                    <div className={css.columns}>
                        <Toggle aria-label="Columns" value={anchor ? "holiday" : align} onChange={a => setAlign(a === "holiday" ? holiday : a)} options={[
                            { value: "date", label: "Dates", tip: "Each column a date: a weekday moves a column right each year" },
                            { value: "weekday", label: "Weekdays", tip: "Weekdays lined up: each column one day of the week, so weekends run straight down" },
                            { value: "holiday", label: "Holiday", tip: "Rows lined up on a holiday (pick it beside)" },
                        ]} />
                        <select className={css.select} value={holiday} aria-label="Which holiday" onChange={e => { setHoliday(e.target.value); setAlign(e.target.value) }}>
                            {MOVING_DAYS.map(md => <option key={md.key} value={md.key}>{md.label}</option>)}
                        </select>
                    </div>
                </Field>
                <Field label="Color">
                    <Toggle aria-label="Color" value={norm} onChange={setNorm} options={NORMS.map(n => ({ value: n, label: NORM_LABELS[n] }))} />
                </Field>
                <MoreSettings>
                    <Field label="Palette">
                        <Toggle aria-label="Palette" value={palette} onChange={setPalette} disabled={norm !== "count"} options={PALETTES.map(p => ({ value: p, label: PALETTE_LABELS[p] }))} />
                    </Field>
                    <Field label="Color bar picks">
                        <Toggle aria-label="Color bar picks" value={pick} onChange={setPick} options={PICKS.map(p => ({ value: p, label: PICK_LABELS[p] }))} />
                    </Field>
                    <Field label="Holiday column">
                        <Toggle aria-label="Holiday column" value={hc} onChange={setHc} disabled={!anchor} options={[
                            { value: "usual", label: "Where it usually falls", tip: "Rows still run about Jan–Dec, each starting a few days before or after Jan 1" },
                            { value: "middle", label: "In the middle", tip: `${HALF_WEEKS} weeks either side of it, into the years before and after` },
                        ]} />
                    </Field>
                    <Field label="x-axis">
                        <Toggle aria-label="x-axis" value={axis} onChange={setAxis} disabled={!anchor} options={[
                            { value: "months", label: "Months" },
                            { value: "weeks", label: "Weeks from the holiday" },
                        ]} />
                    </Field>
                    <Field label="Month lines">
                        <Toggle aria-label="Month lines" value={monthLines} onChange={setMonthLines} disabled={!jagged} options={[
                            { value: "off", label: "Off" },
                            { value: "rows", label: "On each row" },
                        ]} />
                    </Field>
                </MoreSettings>
            </div>

            <h2>{cap(label)} per day{bin === "week" ? ", by week" : ""}</h2>
            {error && <p className={css.error}>{error}</p>}
            {loading && <p className={css.note}>Loading…</p>}
            {series && <DaysHeatmap
                series={series} unitLabel={label} align={align} bin={bin} norm={norm} hc={hc} axis={axis} palette={palette} pick={pick} monthLines={monthLines === "rows"} isDark={isDark} colors={colors}
                marks={marks} setMarks={setMarks} hoverMark={hoverMark} setHoverMark={setHoverMark} setAlign={setAlign}
            />}
            <p className={css.note}>
                {norm === "local" && <>Colored by each {bin}'s ratio to the same weekdays in the 4 weeks before and after it: that takes out the weekly cycle and most of the seasonal one, so a day that stands out from its neighbors shows. </>}
                {norm === "year" && <>Colored by each {bin}'s ratio to its year's average per day. </>}
                {norm === "count" && <>The color scale stops at the busiest 0.5% of {bin}s. </>}
                {anchor ? <>
                    Each row is lined up on that year's {anchor.label}
                    {hc === "usual" ? <>, in the column where it usually falls, so rows still run about Jan–Dec, each starting a few days before or after Jan 1.</> : <>, and spans {HALF_WEEKS} weeks either side of it, into the years before and after.</>}
                    {anchor.key === "halloween" ? " Halloween is a date, so its weekday moves and weekdays don't line up (the Halloween chart below compares it with the same weekday)." : " It's always the same weekday, so weekdays line up too."}
                    {axis === "months" ? " Month names sit where their middles fall in a typical year; under the grid, a bracket spans the columns where each month starts (a different one on each row). " : " A line every 4 weeks. "}
                </> :
                    align === "weekday" ? <>Weekdays are lined up: each column is one day of the week (the first a Sunday), so weekends run straight down; under the grid, a bracket spans the week of columns where each month starts. </> :
                    <>Columns are dates, so a weekday moves one column right each year (two after Feb 29), and weekend patterns run diagonally. </>}
                Above the grid, each holiday stands over its usual column: its swatch marks it on each row (a line either side of its day); its name lines the rows up on it.
                DST switched on the last Sunday of October and first of April until 2006, and on the first Sunday of November and second of March since 2007.
            </p>

            <h2 id="dst">Around the DST switch</h2>
            <p>
                {cap(label)} in the 4 weeks before and after the switch, by time of day, each year aligned on its own switch.
                Each line is a share of its own 4 weeks before, so a step at the switch shows the change{dstUnit === "day" && <>; by day, each day is compared with the same weekday in those 4 weeks (so weekends don't zigzag), and the lines average each day with the 6 before it</>}.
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
                <Radios label="Unit" name="du" choice={dstUnit} cb={setDstUnit} options={(["week", "day"] as DstUnit[]).map(u => ({ label: DST_UNIT_LABELS[u], data: u }))} />
            </div>
            {rows && <DstPlot rows={rows} q={q} which={dst} era={era} unit={dstUnit} isDark={isDark} colors={colors} />}

            <h2 id="halloween">Around Halloween</h2>
            <p>
                {cap(label)}, two weeks either side of Halloween, averaged over the years
                {hoursKey && <>, {HOURS.find(h => h.key === hoursKey)?.span} only</>}.
                Each day is compared with the same weekday in the 4 weeks before and after it, so a busy weekday (Fridays are, every week) doesn't look like a spike.
                Trick-or-treating is on Oct 31 itself, whatever the weekday; parties are often the weekend before, so the chart can also line the years up on the last Saturday of October.
            </p>
            <div className={ctl.controlsContent}>
                <Radios label="Line up on" name="ha" choice={hAlign} cb={setHAlign} options={(["date", "sat"] as HalloweenAlign[]).map(a => ({ label: HALLOWEEN_ALIGN_LABELS[a], data: a }))} />
                <Radios label="Show" name="hm" choice={hMeasure} cb={setHMeasure} options={(["ratio", "count"] as HalloweenMeasure[]).map(m => ({ label: HALLOWEEN_MEASURE_LABELS[m], data: m }))} />
            </div>
            {series && <HalloweenPlot series={series} align={hAlign} measure={hMeasure} unitLabel={label} isDark={isDark} colors={colors} />}
        </div>
    )
}
