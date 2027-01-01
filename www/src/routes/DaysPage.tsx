/** `/days`: NJDOT crashes by day of the year: a days × years heatmap, the weeks around the DST switches, and the days
 *  around Halloween (`specs/day-of-year-views.md`). Statewide, or a county's (`/days/<county>`), from the cube's day
 *  files (`njdot cube build`). */
import { useDeferredValue, useMemo, useState } from "react"
import { Link, useLocation, useNavigate, useParams } from "react-router-dom"
import { useTheme } from "pltly/react/svg"
import { boolParam, defStringParam, enumParam, intParam, useUrlState } from "use-prms"
import { Head } from "@/src/lib/head"
import { useParquet } from "@/src/lib/useParquet"
import { usePlotColors } from "@/src/hooks/usePlotColors"
import { ConditionDropdown, Field, SeverityDropdown, VictimTypeDropdown } from "@/src/njdot/MeasureDropdowns"
import { Counties, MeasureKindDefs } from "@/src/njdot/data"
import { normalize } from "@/src/county"
import { Toggle, ToggleButton } from "@/src/lib/Toggle"
import { CROSS_SHOWS, CROSS_STYLES, type CrossShow, crossShow as showOf, type CrossStrengths, hovercross } from "@/src/days/cross"
import { MiddleButton, PicksButton, WeeksAxisButton } from "@/src/days/HeadButtons"
import { Slider } from "@/src/days/Slider"
import { MoreSettings } from "@/src/days/MoreSettings"
import { MarksToggle } from "@/src/days/MarksToggle"
import { CrashIcon, PeopleIcon, VehicleIcon } from "@/src/days/controlIcons"
import { alignedOn, type Bin, dailySeries, type DayRow, dayFile, HALF_WEEKS, type HolidayCol, HOLIDAY_COLS, type Norm, NORMS } from "@/src/days/data"
import { MOVING_DAYS } from "@/src/days/dates"
import DaysHeatmap, { DAYS_AXES, type DaysAxis, MARK_STYLES, type MarkStyle, type Palette, PALETTE_LABELS, PALETTES, type Pick, PICKS } from "@/src/days/DaysHeatmap"
import DstPlot, { DST_UNIT_LABELS, type DstUnit, type Era, ERA_LABELS, type Switch } from "@/src/days/DstPlot"
import HalloweenPlot, {
    type HalloweenAlign, HALLOWEEN_ALIGN_LABELS, type HalloweenMeasure, HALLOWEEN_MEASURE_LABELS,
} from "@/src/days/HalloweenPlot"
import { DEFAULT_CONDS, HOURS, unitLabel, useDayQuery } from "@/src/days/query"
import { HoursDropdown } from "@/src/days/HoursDropdown"
import { Tipped } from "@/src/days/Tipped"
import css from "./DaysPage.module.scss"

const cap = (s: string) => s[0].toUpperCase() + s.slice(1)

/** `/days/<county>`'s slugs ("cape-may") → county codes */
const COUNTY_CODES: Record<string, number> = Object.fromEntries(Object.entries(Counties).map(([cc, cn]) => [normalize(cn), +cc]))

const NORM_LABELS: Record<Norm, string> = {
    count: "Count",
    year: "vs. year",
    local: "vs. ±wks",
}
const NORM_TIPS: Record<Norm, string> = {
    count: "The count itself",
    year: "Its ratio to its year's average day",
    local: "Its ratio to the same weekdays in the 4 weeks before and after it",
}

export default function DaysPage() {
    // Where: statewide, or a county (`/days/<county>`; the rest of the URL kept as it changes)
    const { county } = useParams()
    const cc = county ? COUNTY_CODES[county.toLowerCase()] : undefined
    const cn = cc ? Counties[cc] : undefined
    const navigate = useNavigate()
    const { search } = useLocation()
    const { q, hours, setMeasure, setSev, setTypes, setConds, setHours } = useDayQuery()
    const [norm, setNorm] = useUrlState("n", enumParam<Norm>("year", NORMS))
    // The heatmap redraws (~0.3s) after its control shows the change, not before
    const heatNorm = useDeferredValue(norm)
    const [bin, setBin] = useUrlState("b", enumParam<Bin>("day", ["day", "week"]))
    // `date`, `weekday`, or a moving day's key (rows lined up on it)
    const [align, setAlign] = useUrlState("a", defStringParam("date"))
    const anchor = alignedOn(align)
    // Lined up on a holiday: its column where it usually falls (rows about Jan–Dec), or in the middle
    const [hc, setHc] = useUrlState("hc", enumParam<HolidayCol>("usual", HOLIDAY_COLS))
    const [marks, setMarks] = useUrlState("mk", boolParam)
    // How: a line either side of each one's day, or one over it; their width
    const [markStyle, setMarkStyle] = useUrlState("ms", enumParam<MarkStyle>("edges", MARK_STYLES))
    const [markWidth, setMarkWidth] = useUrlState("mw", intParam(2))
    // Lined up on a holiday: months or weeks from it on the x-axis
    const [axis, setAxis] = useUrlState("xa", enumParam<DaysAxis>("months", DAYS_AXES))
    const [palette, setPalette] = useUrlState("pal", enumParam<Palette>("heat", PALETTES))
    // What hovering the colorbar picks out
    const [pick, setPick] = useUrlState("cbp", enumParam<Pick>("near", PICKS))
    // Where rows don't line up by date, a line on each row where its months start
    const [monthLines, setMonthLines] = useUrlState("ml", enumParam<"off" | "rows">("off", ["off", "rows"]))
    // The tapped (or hovered) day's row and column: which stand out, and how much (the rest faded, them brightened,
    // widened, outlined)
    const [crossShow, setCrossShow] = useUrlState("xs", enumParam<CrossShow>("rc", CROSS_SHOWS))
    const [fade, setFade] = useUrlState(CROSS_STYLES[0].param, intParam(CROSS_STYLES[0].def))
    const [brighten, setBrighten] = useUrlState(CROSS_STYLES[1].param, intParam(CROSS_STYLES[1].def))
    const [widen, setWiden] = useUrlState(CROSS_STYLES[2].param, intParam(CROSS_STYLES[2].def))
    const [outline, setOutline] = useUrlState(CROSS_STYLES[3].param, intParam(CROSS_STYLES[3].def))
    const strengths: CrossStrengths = { fade, brighten, widen, outline }
    const setStrength: Record<keyof CrossStrengths, (v: number) => void> = { fade: setFade, brighten: setBrighten, widen: setWiden, outline: setOutline }
    const cross = useMemo(() => hovercross(crossShow, { fade, brighten, widen, outline }), [crossShow, fade, brighten, widen, outline])
    const crossRow = crossShow === "rc" || crossShow === "r", crossCol = crossShow === "rc" || crossShow === "c"
    const jagged = align !== "date" && !(anchor && axis === "weeks")
    const [hoverMark, setHoverMark] = useState<string | null>(null)
    const [dst, setDst] = useUrlState("dst", enumParam<Switch>("end", ["end", "start"]))
    const [era, setEra] = useUrlState("era", enumParam<Era>("2007", ["2007", "2001", "all"]))
    const [dstUnit, setDstUnit] = useUrlState("du", enumParam<DstUnit>("week", ["week", "day"]))
    const [hAlign, setHAlign] = useUrlState("ha", enumParam<HalloweenAlign>("date", ["date", "sat"]))
    const [hMeasure, setHMeasure] = useUrlState("hm", enumParam<HalloweenMeasure>("ratio", ["ratio", "count"]))
    const { isDark } = useTheme()
    const colors = usePlotColors()

    // While another file loads (a new count, say), the charts keep the last one's, with the query it was loaded for
    const file = county && !cc ? null : dayFile(q, cc)
    const { data: rows, dataUrl, loading, error } = useParquet<DayRow>(file, undefined, { keepPrevious: true })
    const [shownQ, setShownQ] = useState(q)
    if (rows && dataUrl === file && shownQ !== q) setShownQ(q)
    const series = useMemo(() => rows ? dailySeries(rows, shownQ) : null, [rows, shownQ])
    const label = unitLabel(shownQ)

    return (
        <div className={css.page}>
            <Head
                title={`Crashes by day of the year${cn ? `, ${cn} County` : ""} — NJ Car Crash Data`}
                description={`${cn ? `${cn} County, NJ` : "NJ"} crashes by day of the year since 2001: a days × years heatmap, the weeks around the DST switches, and Halloween.`}
            />
            <p className={css.back}><Link to="/">← NJ Car Crash Data</Link></p>
            <h1>Crashes by day of the year{cn && <>, {cn} County</>}</h1>
            {county && !cc && <p className={css.note}>No county “{county}”: <Link to={`/days${search}`}>statewide</Link>, or pick one below.</p>}
            <p>
                Every day since 2001, from NJDOT's crash reports ({cn ? `${cn} County` : "statewide"}).
                Each row is a year, each column a day of the year; Feb 29 has its own column, empty 3 years in 4.
                {series && <> {series.y0}–{series.y1}.</>}
            </p>

            {/* The controls keep their size, so the chart below doesn't move as they change (Injury and Involving show
                only where they apply); the rarely-needed ones open over the page ("More"). Toggles show icons or text,
                site-wide (Shift+I, or the SpeedDial's "Aa"). A tap on them keeps a tapped day (`data-pltly-keep-pin`);
                one elsewhere off the chart lets go of it. */}
            <div className={css.controls} data-pltly-keep-pin="">
                <label className={css.inline}>
                    <span className={css.name}>Where</span>
                    <select className={css.select} aria-label="Where" value={cc ?? ""} onChange={e => navigate(`/days${e.target.value ? `/${normalize(Counties[+e.target.value])}` : ""}${search}`)}>
                        <option value="">New Jersey</option>
                        <optgroup label="A county">
                            {Object.entries(Counties).map(([c, name]) => <option key={c} value={c}>{name}</option>)}
                        </optgroup>
                    </select>
                </label>
                <Toggle legend="Count" value={q.measure} onChange={setMeasure} options={[
                    { value: "crashes", label: "Crashes", icon: <CrashIcon />, tip: <>Crashes: {MeasureKindDefs.crashes}</> },
                    { value: "people", label: "People", icon: <PeopleIcon />, tip: <>People: {MeasureKindDefs.people}</> },
                    { value: "vehicles", label: "Vehicles", icon: <VehicleIcon />, tip: <>Vehicles: {MeasureKindDefs.vehicles}</> },
                ]} />
                {/* A long press (or hover) on each dropdown says what it filters */}
                <Tipped tip="Which crashes are counted, by severity: fatal, injury, property damage only">
                    <SeverityDropdown selected={q.sev} onChange={setSev} />
                </Tipped>
                {/* Only where they apply: how badly people were hurt (counting people), who was involved (not vehicles) */}
                {q.measure === "people" && <Tipped tip="Which people are counted, by how badly they were hurt">
                    <ConditionDropdown defaults={DEFAULT_CONDS} selected={q.conds} onChange={setConds} />
                </Tipped>}
                {q.measure !== "vehicles" && <Tipped tip={q.measure === "crashes" ? "Crashes involving a driver, passenger, pedestrian or cyclist" : "Who's counted: drivers, passengers, pedestrians, cyclists"}>
                    <VictimTypeDropdown measure={q.measure} selected={q.types} onChange={setTypes} />
                </Tipped>}
                <Tipped tip="The times of day counted">
                    <HoursDropdown selected={hours} onChange={setHours} />
                </Tipped>
                {/* What each row's columns line up on: dates, weekdays, or a holiday */}
                <label className={css.inline}>
                    <span className={css.name}>Align</span>
                    <select className={css.select} aria-label="Align" value={anchor ? anchor.key : align} onChange={e => setAlign(e.target.value)}>
                        <option value="date">Dates</option>
                        <option value="weekday">Weekdays</option>
                        <optgroup label="A holiday">
                            {MOVING_DAYS.map(md => <option key={md.key} value={md.key}>{md.label}</option>)}
                        </optgroup>
                    </select>
                </label>
                <Toggle legend="Cols" value={bin} onChange={setBin} options={[
                    { value: "day", label: "1d", tip: "A column a day" },
                    { value: "week", label: "7d", tip: "A column a week (its daily average)" },
                ]} />
                <Toggle legend="Color" value={norm} onChange={setNorm} options={NORMS.map(n => ({ value: n, label: NORM_LABELS[n], tip: NORM_TIPS[n] }))} />
            </div>

            {/* The chart's title, and at its right the holidays' marks (on or off) and its own settings ("More") */}
            <div className={css.chartHead}>
                {/* One title whatever the cells (a longer one would wrap beside the buttons, moving the chart) */}
                <h2>{cap(label)} per day</h2>
                <div className={css.chartButtons} data-pltly-keep-pin="">
                    <PicksButton pick={pick} setPick={setPick} />
                    {/* Lined up on a holiday: it in the middle, or where it usually falls; weeks from it on the x-axis */}
                    {anchor && <MiddleButton middle={hc === "middle"} setMiddle={m => setHc(m ? "middle" : "usual")} holiday={anchor.label} halfWeeks={HALF_WEEKS} />}
                    {anchor && <WeeksAxisButton weeks={axis === "weeks"} setWeeks={w => setAxis(w ? "weeks" : "months")} holiday={anchor.label} />}
                    <MarksToggle on={marks} set={setMarks} />
                    <MoreSettings>
                        {/* Counts' color scale (ratios have their own: blue under 1×, red over) */}
                        {norm === "count" && <Field label="Palette">
                            <Toggle aria-label="Palette" value={palette} onChange={setPalette} options={PALETTES.map(p => ({ value: p, label: PALETTE_LABELS[p] }))} />
                        </Field>}
                        {/* Where rows don't line up by date */}
                        {jagged && <Field label="Month lines">
                            <Toggle aria-label="Month lines" value={monthLines} onChange={setMonthLines} options={[
                                { value: "off", label: "Off" },
                                { value: "rows", label: "On each row" },
                            ]} />
                        </Field>}
                        {marks && <Field label="Holiday marks">
                            <Toggle aria-label="Holiday marks" value={markStyle} onChange={setMarkStyle} options={[
                                { value: "edges", label: "Either side", tip: "A line either side of the day, so its color shows between them" },
                                { value: "cover", label: "Over it", tip: "One line over the day" },
                            ]} />
                            <Slider label="Width" value={markWidth} onChange={setMarkWidth} min={1} max={8} def={2} unit="px" />
                        </Field>}
                        <Field label="A tapped day's">
                            <div className={css.crossStyles} role="group" aria-label="Which of a tapped day's row and column stand out">
                                <ToggleButton label="Row" tip="Its row (its year) stands out" pressed={crossRow} onChange={on => setCrossShow(showOf(on, crossCol))} />
                                <ToggleButton label="Column" tip="Its column (the same day in every year) stands out" pressed={crossCol} onChange={on => setCrossShow(showOf(crossRow, on))} />
                            </div>
                        </Field>
                        <Field label="… stand out by">
                            <div className={css.crossSliders}>
                                {CROSS_STYLES.map(({ key, label, tip, def, max, unit }) =>
                                    <Slider
                                        key={key} label={label} tip={tip} value={strengths[key]} onChange={setStrength[key]}
                                        def={def} max={max} unit={unit} disabled={crossShow === "none"}
                                    />
                                )}
                            </div>
                        </Field>
                    </MoreSettings>
                </div>
            </div>
            {error && <p className={css.error}>{error}</p>}
            {loading && !rows && <p className={css.note}>Loading…</p>}
            {series && <DaysHeatmap
                series={series} unitLabel={label} align={align} bin={bin} norm={heatNorm} hc={hc} axis={axis} palette={palette} pick={pick} monthLines={monthLines === "rows"} cross={cross} isDark={isDark} colors={colors}
                marks={marks} markStyle={markStyle} markWidth={markWidth} hoverMark={hoverMark} setHoverMark={setHoverMark} setAlign={setAlign}
            />}
            <p className={css.note}>
                {bin === "week" && <>Each cell is a week (Sunday to Saturday): its average per day. </>}
                {norm === "local" && <>Colored by each {bin}'s ratio to the same weekdays in the 4 weeks before and after it: that takes out the weekly cycle and most of the seasonal one, so a day that stands out from its neighbors shows. </>}
                {norm === "year" && <>Colored by each {bin}'s ratio to its year's average per day. </>}
                {norm === "count" && <>The color scale stops at the busiest 0.5% of {bin}s. </>}
                {anchor ? <>
                    Each row is lined up on that year's {anchor.label}
                    {hc === "usual" ? <>, in the column where it usually falls, so rows still run about Jan–Dec, each starting a few days before or after Jan 1.</> : <>, and spans {HALF_WEEKS} weeks either side of it, into the years before and after.</>}
                    {anchor.fixed ? ` ${anchor.label} is a date, so its weekday moves and weekdays don't line up${anchor.key === "halloween" ? " (the Halloween chart below compares it with the same weekday)" : ""}.` : " It's always the same weekday, so weekdays line up too."}
                    {axis === "months" ? " Month names sit where their middles fall in a typical year; under the grid, a bracket spans the columns where each month starts (a different one on each row). " : " A line every 4 weeks. "}
                </> :
                    align === "weekday" ? <>Weekdays are lined up: each column is one day of the week (the first a Sunday), so weekends run straight down; under the grid, a bracket spans the week of columns where each month starts. </> :
                    <>Columns are dates, so a weekday moves one column right each year (two after Feb 29), and weekend patterns run diagonally. </>}
                Under the grid, a line averages each column over the years, and its band is how far chance alone would move that average (95%). Counting all crashes statewide, a day varies about ±19% from the same weekdays around it (a county more), so an effect of a few percent (the Monday after DST ends: about +6%) is lost in one row, but shows in the average of {series ? series.y1 - series.y0 + 1 : 25}.
                Click a year (or drag along them) to pick out its row: the line then averages just the years picked, with all years' dotted. Dragging along the line picks out its columns. On a phone, tap years, or hold one and drag. Escape, or a click or tap beside the chart, lets them go.
                Above the grid, each holiday stands over its usual column; a click lines the rows up on it (again: back to dates). The eye marks them all on each row: a line either side of each one's day.
                DST switched on the last Sunday of October and first of April until 2006, and on the first Sunday of November and second of March since 2007.
                {anchor?.key === "dst-end" && <>
                    {" "}Falling back moves crashes from the morning to the evening: in the 4 weeks after, 4–8pm has about 10% more crashes than in the 4 weeks before, and 6–10am about 7% fewer (pedestrians killed or injured: 29% more, 24% fewer), while the whole day stays about even
                    {hours.length === HOURS.length ? <>; so with every hour counted, the grid barely changes at the switch (pick Evening in Hours, or see the chart below).</> : "."}
                    {" "}Since 2007, Halloween falls in the week before it (until 2006, in the week after), lifting that week's evenings.
                </>}
                {anchor?.key === "dst-start" && <>
                    {" "}Springing forward lightens the evening: pedestrians killed or injured 4–8pm fall about a fifth in the 4 weeks after (all crashes, less than March's swings from week to week), while the whole day stays about even
                    {hours.length === HOURS.length ? <>; so with every hour counted, the grid barely changes at the switch (pick Evening in Hours, or see the chart below).</> : "."}
                </>}
                {anchor?.key.startsWith("dst-") && norm === "local" && <>
                    {" "}Coloring "vs. ±wks" blurs a change that lasts, too: each day is compared with the 4 weeks either side, so a step shows as blue before and red after, fading out over those weeks; Count and "vs. year" show it as a step.
                </>}
            </p>

            <h2 id="dst">Around the DST switch</h2>
            <p>
                {cap(label)} in the 4 weeks before and after the switch (weeks run Sunday to Saturday), by time of day, each year aligned on its own switch.
                Each line is a share of its own 4 weeks before, so a step at the switch shows the change{dstUnit === "day" && <>; by day, each day is compared with the same weekday in those 4 weeks (so weekends don't zigzag), and the lines average each day with the 6 before it</>}.
                Falling back puts the evening commute in the dark, and the morning one in daylight; springing forward does the reverse.
                Some change happens anyway: evenings darken all through the fall.
                This chart splits the day itself, so it ignores the time-of-day filter above.
            </p>
            <div className={css.controls} data-pltly-keep-pin="">
                <Toggle aria-label="Switch" value={dst} onChange={setDst} options={[
                    { value: "end", label: "Fall back", tip: "DST ends (November; October until 2006)" },
                    { value: "start", label: "Spring forward", tip: "DST begins (March; April until 2006)" },
                ]} />
                <Toggle legend="Years" value={era} onChange={setEra} options={(["2007", "2001", "all"] as Era[]).map(e => ({ value: e, label: ERA_LABELS[e] }))} />
                <Toggle legend="By" value={dstUnit} onChange={setDstUnit} options={(["week", "day"] as DstUnit[]).map(u => ({ value: u, label: DST_UNIT_LABELS[u] }))} />
            </div>
            {rows && <DstPlot rows={rows} q={shownQ} which={dst} era={era} unit={dstUnit} isDark={isDark} colors={colors} />}

            <h2 id="halloween">Around Halloween</h2>
            <p>
                {cap(label)}, two weeks either side of Halloween, averaged over the years
                {hours.length < HOURS.length && <>, {HOURS.filter(h => hours.includes(h.key)).map(h => h.span).join(" and ")} only</>}.
                Each day is compared with the same weekday in the 4 weeks before and after it, so a busy weekday (Fridays are, every week) doesn't look like a spike.
                Trick-or-treating is on Oct 31 itself, whatever the weekday; parties are often the weekend before, so the chart can also line the years up on the last Saturday of October.
            </p>
            <div className={css.controls} data-pltly-keep-pin="">
                <Toggle legend="Align" value={hAlign} onChange={setHAlign} options={(["date", "sat"] as HalloweenAlign[]).map(a => ({ value: a, label: HALLOWEEN_ALIGN_LABELS[a] }))} />
                <Toggle legend="Show" value={hMeasure} onChange={setHMeasure} options={(["ratio", "count"] as HalloweenMeasure[]).map(m => ({ value: m, label: HALLOWEEN_MEASURE_LABELS[m] }))} />
            </div>
            {series && <HalloweenPlot series={series} align={hAlign} measure={hMeasure} unitLabel={label} isDark={isDark} colors={colors} />}
        </div>
    )
}
