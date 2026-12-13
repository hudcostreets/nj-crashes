import { type ComponentProps, useEffect, useMemo, useState, useCallback, useRef } from "react"
import { useResetSolo } from "@/src/lib/ResetSoloContext"
import { EndYear, StartYear } from "@/src/constants"
import type { Layout, PlotData } from "plotly.js"
import { lightenColor, useTheme } from "pltly"
import PlotWrapper from "@/src/lib/plot-wrapper"
import { useParquet } from "@/src/lib/useParquet"
import { useGeoFilter } from "@/src/GeoFilterContext"
import { useSessionStorage } from "@/src/lib/useSessionStorage"
import {
    YmsRow, YmccsRow, YmccmcsRow, CubeRow,
    MakeOther, MakeUnknown, MakeDefs,
    Severity, Severities, SeverityLabels, SeverityDefs, SeverityColorsLight, SeverityColorsDark,
    Condition, Conditions, ConditionLabels, ConditionDefs, ConditionColors,
    VictimType, VictimTypes, VictimTypeLabels, VictimTypeDefs, VictimTypeColors,
    Damage, Damages, DamageLabels, DamageDefs, DamageColors,
    Departure, Departures, DepartureLabels, DepartureDefs, DepartureColors,
    MeasureKind, MeasureKinds, MeasureKindLabels,
    vtcCol,
    Counties,
    StackBy,
    toYM,
} from "./data"
import { Checklist } from "./Checklist"
import { Radios } from "./Radios"
import { CountyDropdown } from "./CountyDropdown"
import { MunicipalityDropdown } from "./MunicipalityDropdown"
import { MakeDropdown } from "./MakeDropdown"
import { usePlotColors } from "@/src/hooks/usePlotColors"
import { Tooltip as MuiTooltip } from "@/src/tooltip"
import { ControlsGear } from "@/src/components/ControlsGear"
import css from "./controls.module.css"
import { useAnnotations } from "@/src/annotations/useAnnotations"
import { toPlotLayers, yearInAnyRange } from "@/src/annotations/plot"
import { AnnotationTrigger, AnnotationBody, useAnnotationOpenState } from "@/src/annotations/AnnotationDetails"
import { usePageFilters } from "@/src/PageFiltersContext"

// Local alias: place facet tooltips ABOVE the control so the popup
// doesn't occlude radios/checklist options below it. The controls live
// at the bottom of the chart so there's open space above.
const Tooltip = (props: ComponentProps<typeof MuiTooltip>) =>
    <MuiTooltip placement="top" {...props} />

type CrashPlotProps = {
    /** Stack by dimension */
    stackBy?: StackBy
    /** Filter to specific severities */
    severities?: Severity[]
    /** Filter to specific county codes */
    counties?: number[]
    /** Filter to specific municipality code (within county) */
    mc?: number | null
    /** Time granularity */
    timeGranularity?: 'year' | 'month'
    /** Chart height */
    height?: number
    /** Show controls drawer */
    showControls?: boolean
    /** Start with controls open */
    controlsOpen?: boolean
}

const DEFAULT_HEIGHT = 550
const ALL_COUNTIES = Object.keys(Counties).map(Number)

// Plotly's default qualitative palette. Used explicitly for county /
// municipality stack-by traces; combined with per-trace `uid` (see
// `buildTrace`) so Plotly.react doesn't reuse old SVG fills when the
// trace set changes shape.
const PLOTLY_COLORWAY = [
    '#636EFA', '#EF553B', '#00CC96', '#AB63FA', '#FFA15A',
    '#19D3F3', '#FF6692', '#B6E880', '#FF97FF', '#FECB52',
]
// Stack By = Make: the top makes in view get a trace each; the rest share one.
const TOP_MAKES = 10
const MAKES_REST = 'Other makes'
const MakeGreys: Record<string, string> = { [MAKES_REST]: '#8C8C8C', [MakeUnknown]: '#C8C8C8' }

export default function CrashPlot({
    stackBy: initialStackBy = 'severity',
    severities: initialSeverities = [...Severities],
    counties: initialCounties = ALL_COUNTIES,
    mc = null,
    timeGranularity: initialTimeGranularity = 'year',
    height = DEFAULT_HEIGHT,
    showControls = true,
    controlsOpen: initialControlsOpen = true,
}: CrashPlotProps) {
    // Measure radio: Crashes / People / Vehicles. `crashes` and `vehicles` map
    // to the `n` / `tv` columns; `people` sums the 25-cell VTC matrix filtered
    // by the active Condition + Victim Type selections.
    const [measure, setMeasure] = useSessionStorage<MeasureKind>('crashplot-measure-v2', 'crashes')
    const [stackBy, setStackBy] = useSessionStorage<StackBy>('crashplot-stackBy', initialStackBy)
    const [severities, setSeverities] = useSessionStorage<Severity[]>('crashplot-severities', initialSeverities)
    // Default: all conditions except "No Apparent Injury" (the long tail dwarfs
    // the meaningful injury tiers).
    const [conditions, setConditions] = useSessionStorage<Condition[]>('crashplot-conditions-v2', Conditions.filter(c => c !== 'n'))
    const [victimTypes, setVictimTypes] = useSessionStorage<VictimType[]>('crashplot-victimTypes', [...VictimTypes])
    const [damages, setDamages] = useSessionStorage<Damage[]>('crashplot-damages', [...Damages])
    const [departures, setDepartures] = useSessionStorage<Departure[]>('crashplot-departures', [...Departures])
    // `null`: every make (no filter).
    const [makes, setMakes] = useSessionStorage<string[] | null>('crashplot-makes', null)
    const makeSet = useMemo(() => makes && new Set(makes), [makes])
    const [counties, setCounties] = useSessionStorage<number[]>('crashplot-counties', initialCounties)
    // Sync with external counties prop (geo filter)
    useEffect(() => { setCounties(initialCounties) }, [initialCounties.join(',')])
    const [timeGranularity, setTimeGranularity] = useSessionStorage<'year' | 'month'>('crashplot-timeGranularity', initialTimeGranularity)
    const [stackPercent, setStackPercent] = useSessionStorage('crashplot-stackPercent', false)
    const [show12moAvg, setShow12moAvg] = useSessionStorage('crashplot-show12moAvg', false)
    const [controlsOpen, setControlsOpen] = useSessionStorage('crashplot-controls-open', initialControlsOpen)

    const [activeTrace, setActiveTrace] = useState<string | null>(null)
    useResetSolo(useCallback(() => setActiveTrace(null), []))
    const { isDark } = useTheme()
    const SeverityColors = isDark ? SeverityColorsDark : SeverityColorsLight
    const plotColors = usePlotColors()

    const { cc2mc2mn } = useGeoFilter()
    // Page-level filters (`PageFiltersContext`). Year range: when at its
    // default we take the whole `[StartYear, EndYear]` window (same as
    // pre-filter behavior). When narrowed we clamp both the row filter
    // and the x-axis range to `[lo, hi]`; the upper bound is additionally
    // clamped to `EndYear` so setting the shared range to
    // e.g. `2020..curYear` doesn't leave an empty column for years past
    // NJDOT's last-published year. Types: when the NJSP victim-type
    // filter narrows below all four we override the CrashPlot session-
    // storage `victimTypes` state with the NJSP→DOT-mapped subset
    // (d→d, p→o, e→p, c→b; drop 'u' Unknown since it has no NJSP analog).
    // Applied to Measure=People via the VTC cells; Measure=Crashes uses
    // per-flag `n_{d,o,p,b}` aggregate counts (union with proposal-B
    // overcount when >1 type). Measure=Vehicles isn't type-filterable
    // yet — needs `nv_*` counts. See specs/dot-crash-victim-type-flags.md.
    const filters = usePageFilters()
    const yearRange = filters?.yearRangeActive ? filters.yearRange : null
    const yearLo = Math.max(yearRange?.[0] ?? StartYear, StartYear)
    const yearHi = Math.min(yearRange?.[1] ?? EndYear, EndYear)
    // NJSP victim-type name → NJDOT VictimType code. NJSP `passenger`
    // maps to NJDOT `o` (which is labeled "Passenger" in our UI even
    // though the underlying persons table is "occupants").
    const NJSP_TO_DOT_VT: Record<'driver' | 'passenger' | 'pedestrian' | 'cyclist', VictimType> = {
        driver: 'd', passenger: 'o', pedestrian: 'p', cyclist: 'b',
    }
    const effectiveVictimTypes: VictimType[] = filters?.typesActive
        ? filters.selectedTypes.map(t => NJSP_TO_DOT_VT[t])
        : victimTypes
    const hasMuniFilter = mc !== null
    const isSingleCounty = counties.length === 1
    const annotationCc = isSingleCounty ? counties[0] : null
    const plotAnnotations = useAnnotations({ page: 'njdot-crash-plot', cc: annotationCc, mc })
    const [barHovered, setBarHovered] = useState(false)
    const annOpen = useAnnotationOpenState(barHovered)
    // Debounce unhover — when the cursor crosses between stacked bar segments,
    // Plotly fires unhover then hover back-to-back, which would otherwise cause
    // the annotation body to flicker closed-then-open.
    const unhoverTimerRef = useRef<number | null>(null)

    const handleHover = useCallback((ev: { points?: Array<{ x: number | string }> }) => {
        if (unhoverTimerRef.current !== null) {
            clearTimeout(unhoverTimerRef.current)
            unhoverTimerRef.current = null
        }
        if (!plotAnnotations.length) return
        const x = ev.points?.[0]?.x
        const year = typeof x === 'number' ? x : typeof x === 'string' ? parseInt(x) : NaN
        if (isFinite(year)) setBarHovered(yearInAnyRange(plotAnnotations, year))
    }, [plotAnnotations])

    const handleUnhover = useCallback(() => {
        if (unhoverTimerRef.current !== null) clearTimeout(unhoverTimerRef.current)
        unhoverTimerRef.current = window.setTimeout(() => {
            setBarHovered(false)
            unhoverTimerRef.current = null
        }, 150)
    }, [])

    // Municipality multi-select for county-level pages
    const mc2mn = isSingleCounty && cc2mc2mn?.[counties[0]]?.mc2mn || null
    const allMunis = useMemo(() => mc2mn ? Object.keys(mc2mn).map(Number) : [], [mc2mn])
    const [selectedMunis, setSelectedMunis] = useSessionStorage<number[]>('crashplot-selectedMunis', [])
    // Sync: reset to all munis when county changes or mc2mn loads
    useEffect(() => {
        if (allMunis.length > 0 && (selectedMunis.length === 0 || !allMunis.includes(selectedMunis[0]))) {
            setSelectedMunis(allMunis)
        }
    }, [allMunis.join(',')])
    // Stack-by validity by measure:
    //   - 'severity' (crash-level f/i/p) is ambiguous for measure='people'
    //     (it'd count people in fatal-severity *crashes*, including survivors,
    //     not people killed) and for measure='vehicles' (we'd rather stack by
    //     vehicle disposition/damage — see specs/vehicle-facets.md).
    //   - 'condition' (person-level KABCO) + 'victim_type' apply only to People.
    //   - 'damage' (per-vehicle Extent of Damage) + 'departure' (Driven/Left/
    //     Towed) apply only to Vehicles.
    //   - 'county' / 'municipality' work for any measure (subject to the geo-
    //     scope guards above).
    const peopleOnlyStack = stackBy === 'condition' || stackBy === 'victim_type'
    const vehicleOnlyStack = stackBy === 'damage' || stackBy === 'departure'
    const severityStackInvalid = stackBy === 'severity' && measure !== 'crashes'
    // Make counts vehicles (and the crashes they're in), not people.
    const makeStackInvalid = stackBy === 'make' && measure === 'people'
    // Make rows come from the long-format cube (`/data/njdot/cube/make/`), which has no make × damage / departure /
    // victim-type cross yet, so while a make filter is on, those can't stack.
    const makeFilterOn = makes !== null && measure !== 'people'
    const effectiveStackBy = hasMuniFilter && (stackBy === 'county' || stackBy === 'municipality') ? 'none'
        : !isSingleCounty && stackBy === 'municipality' ? 'none'
        : peopleOnlyStack && measure !== 'people' ? 'none'
        : vehicleOnlyStack && measure !== 'vehicles' ? 'none'
        : vehicleOnlyStack && makeFilterOn ? 'none'
        : severityStackInvalid ? 'none'
        : makeStackInvalid ? 'none'
        : stackBy
    const makeMode = measure !== 'people' && (effectiveStackBy === 'make' || makeFilterOn)

    // Reset active trace when stacking mode changes
    useEffect(() => { setActiveTrace(null) }, [stackBy])

    // Auto-switch stackBy when measure changes and current stackBy is invalid
    // for the new measure: pick a sensible default per measure so the plot
    // doesn't drop to an undifferentiated "Total" bar.
    useEffect(() => {
        const isInvalid =
            (peopleOnlyStack && measure !== 'people') ||
            (vehicleOnlyStack && measure !== 'vehicles') ||
            (stackBy === 'severity' && measure !== 'crashes') ||
            makeStackInvalid
        if (!isInvalid) return
        if (measure === 'crashes') setStackBy('severity')
        else if (measure === 'people') setStackBy('condition')
        else if (measure === 'vehicles') setStackBy('damage')
    }, [measure])

    // Municipality-level or muni stacking: use ymccmcs (per-county, has mc + severity)
    // County-level: use ymccs when filtering/stacking by county
    // State-level: use yms
    // Use muni-level data when: muni page, muni stacking, or county page with muni picker active
    const hasMuniPicker = !hasMuniFilter && isSingleCounty
    const needsMuniData = hasMuniFilter || (isSingleCounty && (effectiveStackBy === 'municipality' || (hasMuniPicker && selectedMunis.length < allMunis.length)))
    const needsCountyData = !needsMuniData && (stackBy === 'county' || counties.length < ALL_COUNTIES.length)
    const source = needsMuniData ? 'ymccmcs' : needsCountyData ? 'ymccs' : 'yms'

    type AnyRow = YmsRow | YmccsRow | YmccmcsRow | CubeRow
    // Municipality-level or muni stacking: load per-county split file. Make: the cube's file for the same level.
    const url = makeMode
        ? `/data/njdot/cube/make/${needsMuniData ? `mc/${counties[0]}.parquet` : needsCountyData ? 'cc.parquet' : 's.parquet'}`
        : needsMuniData
        ? `/data/njdot/ymccmcs/${counties[0]}.parquet`
        : `/data/njdot/${source}.parquet`
    const { data, loading, error, timing } = useParquet<AnyRow>(url)

    // Helpers to get numeric values from rows (handles BigInt from parquet)
    const getCol = (row: AnyRow, key: string): number => {
        const val = (row as Record<string, unknown>)[key]
        if (val == null) return 0
        return typeof val === 'bigint' ? Number(val) : (val as number)
    }
    // Which vehicle facet drives the per-bar value for measure=Vehicles. We
    // sum either the Damage or Departure 4-5 cells depending on which facet's
    // filter / stack is currently active; both partitions sum to `tv`.
    // Damage-stack ⇒ use damage cells. Departure-stack ⇒ use departure
    // cells. With Stack=None/County/Muni we default to Damage (Departure if
    // the Damage filter is empty); the totals match either way.
    const activeVehicleFacet: 'damage' | 'departure' =
        stackBy === 'departure' ? 'departure'
        : stackBy === 'damage' ? 'damage'
        : damages.length === 0 && departures.length > 0 ? 'departure'
        : 'damage'

    // `crashes` → `n` (or sum of `n_{d,o,p,b}` when top-nav type filter is
    // active); `vehicles` → sum of damage-tier (or departure-bucket) cells
    // filtered by the active selection; `people` → sum of VTC cells
    // filtered by current Condition/VictimType selections. Severity (crash-
    // level) is applied at the row-filter stage (above), not here.
    const getVal = (row: AnyRow): number => {
        if (makeMode) {
            // Cube rows: `n` crashes involving the make, `k` its vehicles.
            if (makeSet && !makeSet.has((row as CubeRow).val)) return 0
            return getCol(row, measure === 'crashes' ? 'n' : 'k')
        }
        if (measure === 'crashes') {
            // When all 4 victim types are selected (whether via the local
            // checklist or the top-nav filter), use the total `n` — no
            // sense summing 4 per-flag counts that each triple-count
            // multi-type crashes. Otherwise sum `n_X` over the selected
            // types (proposal B: unions overcount, single-type is exact).
            if (effectiveVictimTypes.length === VictimTypes.length) return getCol(row, 'n')
            let total = 0
            for (const vt of effectiveVictimTypes) total += getCol(row, `n_${vt}`)
            return total
        }
        if (measure === 'vehicles') {
            let total = 0
            if (activeVehicleFacet === 'damage') {
                for (const d of damages) total += getCol(row, d)
            } else {
                for (const d of departures) total += getCol(row, d)
            }
            return total
        }
        // people: sum vtcCol(vt, c) cells for selected types × conditions
        let total = 0
        for (const vt of effectiveVictimTypes) {
            for (const c of conditions) {
                total += getCol(row, vtcCol(vt, c))
            }
        }
        return total
    }
    // For Stack By = Condition: pick only one Condition's cells per trace.
    const getValByCondition = (row: AnyRow, c: Condition): number => {
        let total = 0
        for (const vt of effectiveVictimTypes) {
            total += getCol(row, vtcCol(vt, c))
        }
        return total
    }
    // For Stack By = Victim Type: pick only one VictimType's cells per trace.
    const getValByVictimType = (row: AnyRow, vt: VictimType): number => {
        let total = 0
        for (const c of conditions) {
            total += getCol(row, vtcCol(vt, c))
        }
        return total
    }
    const getYear = (row: AnyRow): number => {
        const val = row.y
        return typeof val === 'bigint' ? Number(val) : val
    }
    const getMonth = (row: AnyRow): number => {
        const val = row.m
        return typeof val === 'bigint' ? Number(val) : val
    }
    const getCc = (row: YmccsRow | YmccmcsRow): number => {
        const val = row.cc
        return typeof val === 'bigint' ? Number(val) : val
    }
    const getMc = (row: YmccmcsRow): number => {
        const val = row.mc
        return typeof val === 'bigint' ? Number(val) : Math.round(val)
    }

    // Build traces from data
    const { traces, layout, computeMs } = useMemo(() => {
        const t0 = performance.now()
        if (!data || data.length === 0) return { traces: [], layout: {}, computeMs: 0 }

        // Filter data by valid years, severity, county, and municipality
        let filtered: typeof data
        const inYearRange = (row: AnyRow): boolean => {
            const y = getYear(row)
            return y >= yearLo && y <= yearHi
        }
        if (hasMuniFilter) {
            // Per-county ymccmcs data: already filtered to one county, just filter mc + severity
            filtered = data.filter(row => {
                if (!inYearRange(row)) return false
                const r = row as YmccmcsRow
                return getMc(r) === mc && severities.includes(r.s)
            })
        } else if (effectiveStackBy === 'municipality') {
            // Muni stacking at county level: ymccmcs data, filter severity + selected munis
            filtered = data.filter(row => {
                if (!inYearRange(row)) return false
                if (!('s' in row) || !severities.includes((row as YmccmcsRow).s)) return false
                return selectedMunis.length === 0 || selectedMunis.includes(getMc(row as YmccmcsRow))
            })
        } else {
            filtered = data.filter(row => 's' in row && severities.includes((row as YmsRow).s) && inYearRange(row))
            // Only filter by county when NOT stacking by county
            const filterByCounty = counties.length < ALL_COUNTIES.length && effectiveStackBy !== 'county'
            if (filterByCounty && data.length > 0 && 'cc' in data[0]) {
                filtered = filtered.filter(row => counties.includes(getCc(row as YmccsRow)))
            }
            // Filter by selected munis when on county page with muni picker and ymccmcs data
            if (hasMuniPicker && needsMuniData && selectedMunis.length > 0 && data.length > 0 && 'mc' in data[0]) {
                filtered = filtered.filter(row => selectedMunis.includes(getMc(row as YmccmcsRow)))
            }
        }

        const traces: Partial<PlotData>[] = []
        // Make: the last year with any recorded make. Later years (AASHTO's 2023+ data has none) are all `Unknown`.
        let lastMakeYear = 0
        if (makeMode) {
            for (const row of data as CubeRow[]) {
                if (row.val !== MakeUnknown && row.n > 0) lastMakeYear = Math.max(lastMakeYear, getYear(row))
            }
        }

        // Format number with adaptive precision (2 significant figures)
        const formatK = (n: number): string => {
            if (n >= 10000) return `${Math.round(n / 1000)}k`
            if (n >= 1000) return `${(n / 1000).toFixed(1)}k`
            return String(Math.round(n))
        }

        // Contrast-aware text color for inside-bar labels: pick black or white
        // based on the bar fill's perceptual luminance (WCAG-style).
        const contrastTextFor = (fill: string | undefined): string => {
            if (!fill) return plotColors.textColor
            const m = /^#?([0-9a-f]{6})$/i.exec(fill.replace('#', ''))
            if (!m) return plotColors.textColor
            const hex = m[1]
            const r = parseInt(hex.slice(0, 2), 16) / 255
            const g = parseInt(hex.slice(2, 4), 16) / 255
            const b = parseInt(hex.slice(4, 6), 16) / 255
            // Relative luminance (sRGB)
            const lin = (c: number) => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
            const L = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
            return L > 0.5 ? '#111' : '#fff'
        }

        // Helper to build a trace from grouped data
        const isPercentMode = stackPercent && effectiveStackBy !== 'none'
        const buildTrace = (
            grouped: Map<string, number>,
            name: string,
            color?: string,
            originalGrouped?: Map<string, number>,  // Raw counts when in percent mode
        ): Partial<PlotData> => {
            const sorted = [...grouped.entries()].sort((a, b) => a[0].localeCompare(b[0]))
            const ys = sorted.map(([, v]) => v)
            // Format text labels: percentages (rounded) or counts
            const textLabels = isPercentMode
                ? ys.map(v => `${Math.round(v)}%`)
                : ys.map(formatK)
            // Get original counts for hover display when in percent mode
            const originalCounts = originalGrouped
                ? sorted.map(([k]) => originalGrouped.get(k) || 0)
                : undefined
            const isStacking = effectiveStackBy !== 'none'
            // Inside-bar labels need contrast vs the bar fill; outside labels
            // sit on the plot bg so they use the theme font color.
            const labelColor = isStacking ? contrastTextFor(color) : plotColors.textColor
            return {
                // `uid` includes `effectiveStackBy` so Plotly.react treats
                // traces across a Stack-By change as entirely new — otherwise
                // it diffs the old severity SVG paths into the new county
                // ones, leaving inline `style="fill: <old-color>"` on some
                // paths even though `_fullData[i].marker.color` has the new
                // colorway value. CIC confirms: without this, 2 of 21 county
                // traces render with stale severity colors.
                uid: `${effectiveStackBy}-${measure}-${name}`,
                x: sorted.map(([k]) => timeGranularity === 'month' ? k : parseInt(k)),
                y: ys,
                type: 'bar',
                name,
                // Inside-segment labels when stacking; outside-bar labels when single-series
                // (Plotly auto-extends y-axis to fit outside text, avoiding the dark-on-red
                // legibility problem when annotations get clipped onto the bar top.)
                text: timeGranularity === 'year' ? textLabels : undefined,
                textposition: isStacking ? 'inside' : 'outside',
                textangle: 0,
                textfont: { size: 9, color: labelColor },
                // Store original counts in customdata for hover display
                ...(originalCounts ? { customdata: originalCounts } : {}),
                hovertemplate: isPercentMode
                    ? `${name}: %{y:.1f}% (%{customdata:,})<extra></extra>`
                    : `${name}: %{y:,}<extra></extra>`,
                ...(color ? { marker: { color } } : {}),
            }
        }

        // Calculate totals per time period for percentage mode
        const totalsPerPeriod = new Map<string, number>()
        if (stackPercent && effectiveStackBy !== 'none') {
            for (const row of filtered) {
                const key = timeGranularity === 'month'
                    ? toYM(getYear(row), getMonth(row))
                    : String(getYear(row))
                const val = getVal(row)
                totalsPerPeriod.set(key, (totalsPerPeriod.get(key) || 0) + val)
            }
        }

        if (effectiveStackBy === 'none') {
            // Single trace, aggregate across all
            const grouped = new Map<string, number>()
            for (const row of filtered) {
                const key = timeGranularity === 'month'
                    ? toYM(getYear(row), getMonth(row))
                    : String(getYear(row))
                grouped.set(key, (grouped.get(key) || 0) + getVal(row))
            }
            traces.push(buildTrace(grouped, 'Total', '#636EFA'))
        } else if (effectiveStackBy === 'severity') {
            // Stack by severity (only show selected severities)
            const sevFiltered = filtered as (YmsRow | YmccsRow | YmccmcsRow)[]
            for (const sev of Severities) {
                if (!severities.includes(sev)) continue
                const sevData = sevFiltered.filter(row => row.s === sev)
                const grouped = new Map<string, number>()
                for (const row of sevData) {
                    const key = timeGranularity === 'month'
                        ? toYM(getYear(row), getMonth(row))
                        : String(getYear(row))
                    grouped.set(key, (grouped.get(key) || 0) + getVal(row))
                }
                // Save original counts for hover display before converting to percentages
                const originalGrouped = stackPercent ? new Map(grouped) : undefined
                if (stackPercent) {
                    for (const [key, val] of grouped) {
                        const total = totalsPerPeriod.get(key) || 1
                        grouped.set(key, (val / total) * 100)
                    }
                }
                traces.push(buildTrace(grouped, SeverityLabels[sev], SeverityColors[sev], originalGrouped))
            }
        } else if (effectiveStackBy === 'county') {
            // Stack by county (selected counties, sorted by total)
            // ymccs data always has cc column
            const countyTotals = new Map<number, number>()
            for (const row of filtered) {
                const cc = (row as any).cc
                if (cc !== undefined) {
                    const ccNum = typeof cc === 'bigint' ? Number(cc) : cc
                    // Only include selected counties
                    if (counties.includes(ccNum)) {
                        countyTotals.set(ccNum, (countyTotals.get(ccNum) || 0) + getVal(row))
                    }
                }
            }
            const sortedCounties = [...countyTotals.entries()]
                .sort((a, b) => b[1] - a[1])
                .map(([cc]) => cc)

            for (const cc of sortedCounties) {
                const ccData = filtered.filter(row => {
                    const rowCc = (row as any).cc
                    if (rowCc === undefined) return false
                    const rowCcNum = typeof rowCc === 'bigint' ? Number(rowCc) : rowCc
                    return rowCcNum === cc
                })
                const grouped = new Map<string, number>()
                for (const row of ccData) {
                    const key = timeGranularity === 'month'
                        ? toYM(getYear(row), getMonth(row))
                        : String(getYear(row))
                    grouped.set(key, (grouped.get(key) || 0) + getVal(row))
                }
                // Save original counts for hover display before converting to percentages
                const originalGrouped = stackPercent ? new Map(grouped) : undefined
                if (stackPercent) {
                    for (const [key, val] of grouped) {
                        const total = totalsPerPeriod.get(key) || 1
                        grouped.set(key, (val / total) * 100)
                    }
                }
                const color = PLOTLY_COLORWAY[sortedCounties.indexOf(cc) % PLOTLY_COLORWAY.length]
                traces.push(buildTrace(grouped, Counties[cc] || `County ${cc}`, color, originalGrouped))
            }
        } else if (effectiveStackBy === 'municipality') {
            // Stack by municipality (single county, sorted by total)
            const mc2mn = cc2mc2mn?.[counties[0]]?.mc2mn || {}
            const muniTotals = new Map<number, number>()
            for (const row of filtered) {
                const mcVal = getMc(row as YmccmcsRow)
                muniTotals.set(mcVal, (muniTotals.get(mcVal) || 0) + getVal(row))
            }
            const sortedMunis = [...muniTotals.entries()]
                .sort((a, b) => b[1] - a[1])
                .map(([mcVal]) => mcVal)

            for (const mcVal of sortedMunis) {
                const mcData = filtered.filter(row => getMc(row as YmccmcsRow) === mcVal)
                const grouped = new Map<string, number>()
                for (const row of mcData) {
                    const key = timeGranularity === 'month'
                        ? toYM(getYear(row), getMonth(row))
                        : String(getYear(row))
                    grouped.set(key, (grouped.get(key) || 0) + getVal(row))
                }
                const originalGrouped = stackPercent ? new Map(grouped) : undefined
                if (stackPercent) {
                    for (const [key, val] of grouped) {
                        const total = totalsPerPeriod.get(key) || 1
                        grouped.set(key, (val / total) * 100)
                    }
                }
                const muniName = mc2mn[mcVal] || `Muni ${mcVal}`
                const color = PLOTLY_COLORWAY[sortedMunis.indexOf(mcVal) % PLOTLY_COLORWAY.length]
                traces.push(buildTrace(grouped, muniName, color, originalGrouped))
            }
        } else if (effectiveStackBy === 'condition') {
            // Stack by person-level injury condition (5 levels). Only valid
            // for measure='people'; the trace value sums VTC cells across
            // selected Victim Types for one Condition at a time.
            for (const c of Conditions) {
                if (!conditions.includes(c)) continue
                const grouped = new Map<string, number>()
                for (const row of filtered) {
                    const key = timeGranularity === 'month'
                        ? toYM(getYear(row), getMonth(row))
                        : String(getYear(row))
                    grouped.set(key, (grouped.get(key) || 0) + getValByCondition(row, c))
                }
                const originalGrouped = stackPercent ? new Map(grouped) : undefined
                if (stackPercent) {
                    for (const [key, val] of grouped) {
                        const total = totalsPerPeriod.get(key) || 1
                        grouped.set(key, (val / total) * 100)
                    }
                }
                traces.push(buildTrace(grouped, ConditionLabels[c], ConditionColors[c], originalGrouped))
            }
        } else if (effectiveStackBy === 'victim_type') {
            // Stack by Victim Type (5 categories). Only valid for
            // measure='people'; the trace value sums VTC cells across
            // selected Conditions for one Victim Type at a time.
            for (const vt of VictimTypes) {
                if (!effectiveVictimTypes.includes(vt)) continue
                const grouped = new Map<string, number>()
                for (const row of filtered) {
                    const key = timeGranularity === 'month'
                        ? toYM(getYear(row), getMonth(row))
                        : String(getYear(row))
                    grouped.set(key, (grouped.get(key) || 0) + getValByVictimType(row, vt))
                }
                const originalGrouped = stackPercent ? new Map(grouped) : undefined
                if (stackPercent) {
                    for (const [key, val] of grouped) {
                        const total = totalsPerPeriod.get(key) || 1
                        grouped.set(key, (val / total) * 100)
                    }
                }
                traces.push(buildTrace(grouped, VictimTypeLabels[vt], VictimTypeColors[vt], originalGrouped))
            }
        } else if (effectiveStackBy === 'damage') {
            // Stack by per-vehicle Damage tier (5 levels, code 1-4 + Unknown).
            // Only valid for measure='vehicles'. Pre-2017 vehicles all land in
            // `vdu` since NJDOT didn't capture this field; 2023+ AASHTO years
            // have no vehicles table at all (see specs/vehicle-facets.md).
            for (const d of Damages) {
                if (!damages.includes(d)) continue
                const grouped = new Map<string, number>()
                for (const row of filtered) {
                    const key = timeGranularity === 'month'
                        ? toYM(getYear(row), getMonth(row))
                        : String(getYear(row))
                    grouped.set(key, (grouped.get(key) || 0) + getCol(row, d))
                }
                const originalGrouped = stackPercent ? new Map(grouped) : undefined
                if (stackPercent) {
                    for (const [key, val] of grouped) {
                        const total = totalsPerPeriod.get(key) || 1
                        grouped.set(key, (val / total) * 100)
                    }
                }
                traces.push(buildTrace(grouped, DamageLabels[d], DamageColors[d], originalGrouped))
            }
        } else if (effectiveStackBy === 'make') {
            // The top makes in view (by the current measure) each get a trace, bottom-up; the rest share
            // `MAKES_REST`, and `Unknown` (no make recorded, which includes every vehicle from 2023 on) stays apart.
            const periodOf = (row: AnyRow) => timeGranularity === 'month' ? toYM(getYear(row), getMonth(row)) : String(getYear(row))
            const makeTotals = new Map<string, number>()
            for (const row of filtered) {
                const v = getVal(row)
                if (v) makeTotals.set((row as CubeRow).val, (makeTotals.get((row as CubeRow).val) || 0) + v)
            }
            const ranked = [...makeTotals.entries()]
                .filter(([m]) => m !== MakeUnknown && m !== MakeOther)
                .sort((a, b) => b[1] - a[1])
                .map(([m]) => m)
            const top = ranked.slice(0, TOP_MAKES)
            const hasRest = ranked.length > TOP_MAKES || makeTotals.has(MakeOther)
            const groups = [...top, ...(hasRest ? [MAKES_REST] : []), ...(makeTotals.has(MakeUnknown) ? [MakeUnknown] : [])]
            const groupOf = (m: string) => top.includes(m) ? m : m === MakeUnknown ? MakeUnknown : MAKES_REST
            const byGroup = new Map(groups.map(g => [g, new Map<string, number>()]))
            for (const row of filtered) {
                const v = getVal(row)
                if (!v) continue
                const grouped = byGroup.get(groupOf((row as CubeRow).val))!
                const key = periodOf(row)
                grouped.set(key, (grouped.get(key) || 0) + v)
            }
            groups.forEach((g, i) => {
                const grouped = byGroup.get(g)!
                const originalGrouped = stackPercent ? new Map(grouped) : undefined
                if (stackPercent) {
                    for (const [key, val] of grouped) {
                        const total = totalsPerPeriod.get(key) || 1
                        grouped.set(key, (val / total) * 100)
                    }
                }
                traces.push(buildTrace(grouped, g, MakeGreys[g] ?? PLOTLY_COLORWAY[i % PLOTLY_COLORWAY.length], originalGrouped))
            })
        } else if (effectiveStackBy === 'departure') {
            // Stack by per-vehicle Departure bucket (Driven / Left / Towed /
            // Unknown). Only valid for measure='vehicles'. Well-coded across
            // all years 2001-2022 (~87-95% coverage); 2023+ AASHTO years
            // have no vehicles table yet.
            for (const dep of Departures) {
                if (!departures.includes(dep)) continue
                const grouped = new Map<string, number>()
                for (const row of filtered) {
                    const key = timeGranularity === 'month'
                        ? toYM(getYear(row), getMonth(row))
                        : String(getYear(row))
                    grouped.set(key, (grouped.get(key) || 0) + getCol(row, dep))
                }
                const originalGrouped = stackPercent ? new Map(grouped) : undefined
                if (stackPercent) {
                    for (const [key, val] of grouped) {
                        const total = totalsPerPeriod.get(key) || 1
                        grouped.set(key, (val / total) * 100)
                    }
                }
                traces.push(buildTrace(grouped, DepartureLabels[dep], DepartureColors[dep], originalGrouped))
            }
        }

        // Apply solo (hide non-active) BEFORE single-trace promo + the
        // annotation pass below — otherwise visibility-aware checks
        // (visibleBarTraces, periodTotals filter) see the un-soloed
        // state and produce labels for the stacked total instead of the
        // active trace.
        if (activeTrace) {
            for (const trace of traces) {
                const isActive = trace.name === activeTrace || trace.legendgroup === activeTrace
                trace.visible = isActive ? true : 'legendonly'
            }
        }

        // Single-trace promotion: when filters OR hover-solo collapse the
        // stack to one visible bar trace, drop the inside-segment labels
        // and let the annotation pass below render above-bar totals.
        // Plotly's `textposition: 'outside'` for bars is broken under
        // `barmode: 'stack'` (anchors at bar top with no offset → text
        // sits visually inside near the top edge); annotations give us
        // reliable above-bar placement at a readable size.
        const barTraces = traces.filter(t => t.type === 'bar' && t.visible !== 'legendonly')
        if (barTraces.length === 1) {
            barTraces[0].text = undefined
        }

        // Add 12month moving average lines for monthly view (when stack is none or severity)
        if (show12moAvg && timeGranularity === 'month' && (effectiveStackBy === 'none' || effectiveStackBy === 'severity')) {
            const firstTrace = traces[0]
            if (firstTrace && firstTrace.x) {
                const x = firstTrace.x as string[]

                // Compute 12mo avg helper
                const compute12moAvg = (ys: number[]): (number | null)[] => {
                    const avgY: (number | null)[] = []
                    for (let i = 0; i < ys.length; i++) {
                        if (i < 11) {
                            avgY.push(null)
                        } else {
                            const window = ys.slice(i - 11, i + 1)
                            avgY.push(window.reduce((a, b) => a + b, 0) / 12)
                        }
                    }
                    return avgY
                }

                // Add 12mo avg line for each bar trace
                const barTraces = traces.filter(t => t.type === 'bar' && t.y)
                for (const trace of barTraces) {
                    const ys = trace.y as number[]
                    const baseColor = trace.marker?.color as string || '#888'
                    const lineColor = lightenColor(baseColor)
                    traces.push({
                        x,
                        y: compute12moAvg(ys),
                        type: 'scatter',
                        mode: 'lines',
                        name: `${trace.name} (12mo)`,
                        legendgroup: trace.name,
                        showlegend: false,
                        line: { color: lineColor, width: 3.5 },
                        hovertemplate: `${trace.name} (12mo): %{y:,.0f}<extra></extra>`,
                    })
                }

                // Add total 12mo avg line if multiple traces
                if (barTraces.length > 1) {
                    const totals: number[] = new Array(x.length).fill(0)
                    for (const trace of barTraces) {
                        const ys = trace.y as number[]
                        for (let i = 0; i < ys.length; i++) {
                            totals[i] += ys[i] || 0
                        }
                    }
                    traces.push({
                        x,
                        y: compute12moAvg(totals),
                        type: 'scatter',
                        mode: 'lines',
                        name: 'Total (12mo)',
                        showlegend: false,
                        line: { color: plotColors.textColor, width: 2.5 },
                        hovertemplate: 'Total (12mo): %{y:,.0f}<extra></extra>',
                    })
                }
            }
        }

        // Inject page-annotation shapes/icons (e.g. shade years with known data gaps)
        const { shapes: annShapes, annotations: annTextEls } = toPlotLayers(plotAnnotations)
        // Make: years after the last one with any recorded make (AASHTO's 2023+ data has none) are all `Unknown`;
        // shade them, so a make filter's empty bars there don't read as zero.
        if (makeMode && lastMakeYear && lastMakeYear < yearHi) {
            const [x0, x1] = timeGranularity === 'year'
                ? [lastMakeYear + 0.5, yearHi + 0.5]
                : [`${lastMakeYear}-12-16`, `${yearHi}-12-31`]
            annShapes.push({
                type: 'rect', xref: 'x', yref: 'paper', x0, x1, y0: 0, y1: 1,
                fillcolor: plotColors.gridColor, opacity: 0.35, line: { width: 0 }, layer: 'below',
            })
            annTextEls.push({
                xref: 'x', yref: 'paper', y: 1, yanchor: 'top', showarrow: false,
                ...(timeGranularity === 'year'
                    ? { x: (lastMakeYear + yearHi + 1) / 2, xanchor: 'center' as const }
                    : { x: x0, xanchor: 'left' as const, xshift: 4 }),
                text: 'No make<br>data', font: { color: plotColors.textColor, size: 11 },
            })
        }

        // Compute totals for annotations (only when few enough bars to label, not in percentage mode)
        const annotations: Layout['annotations'] = [...annTextEls]
        // Count unique x values to determine if we should annotate
        const uniqueXValues = new Set(traces.flatMap(t => t.x as (string | number)[] || []))
        // Outer annotations show stacked-bar TOTALS or single-trace bar
        // values. The "single trace" case includes both filter-collapsed
        // (only one stack-by value checked) AND hover-solo'd (one trace
        // visible, others `visible: 'legendonly'`) — `barTraces` is the
        // visible set, so the same path covers both.
        const shouldAnnotate = !stackPercent && uniqueXValues.size <= 30 && (effectiveStackBy !== 'none' || barTraces.length === 1)
        if (shouldAnnotate) {
            // Sum across VISIBLE traces only (hidden / solo'd-out traces
            // shouldn't contribute to the displayed total).
            const periodTotals = new Map<string | number, number>()
            for (const trace of traces) {
                if (!trace.x || !trace.y || trace.visible === 'legendonly') continue
                const xs = trace.x as (string | number)[]
                const ys = trace.y as number[]
                for (let i = 0; i < xs.length; i++) {
                    const x = xs[i]
                    const y = ys[i] || 0
                    periodTotals.set(x, (periodTotals.get(x) || 0) + y)
                }
            }
            // Single-trace labels: `yanchor: 'bottom'` puts the annotation's
            // bottom edge at the bar top, then `yshift` adds breathing room
            // above. Stacked totals use auto anchor (defaults to middle) +
            // smaller font + smaller shift to keep busy plots readable.
            const isSingleTrace = barTraces.length === 1
            const yshift = isSingleTrace ? 6 : 10
            const fontSize = isSingleTrace ? 13 : 10
            for (const [x, total] of periodTotals) {
                // No totals over the shaded make-less years: they'd read as real zeros.
                if (makeMode && lastMakeYear && parseInt(String(x)) > lastMakeYear) continue
                annotations.push({
                    x,
                    y: total,
                    text: formatK(total),
                    showarrow: false,
                    yshift,
                    ...(isSingleTrace ? { yanchor: 'bottom' as const } : {}),
                    font: { color: plotColors.textColor, size: fontSize },
                })
            }
        }

        // When filters collapse to one bar trace, drop `barmode: 'stack'`
        // so Plotly honors `textposition: 'outside'` (stacked-bar mode
        // forces inside placement, regardless of the trace-level setting).
        const isSingleBarTrace = traces.filter(t => t.type === 'bar').length === 1
        const layout: Partial<Layout> = {
            barmode: effectiveStackBy !== 'none' && !isSingleBarTrace ? 'stack' : undefined,
            barnorm: stackPercent && effectiveStackBy !== 'none' ? 'percent' : undefined,
            height,
            margin: { t: 20, b: 40, l: 60, r: 20 },
            xaxis: {
                showspikes: false,
                dtick: timeGranularity === 'year' ? 1 : undefined,
                tickfont: { color: plotColors.textColor },
                gridcolor: plotColors.gridColor,
                fixedrange: true,
                tickangle: -45,
                // Format years as 'yy when in year granularity; show all years in range
                // (including empty ones) so tick density is consistent across geos.
                ...(timeGranularity === 'year' ? (() => {
                    const years = Array.from(
                        { length: yearHi - yearLo + 1 },
                        (_, i) => yearLo + i,
                    )
                    return {
                        range: [yearLo - 0.5, yearHi + 0.5],
                        tickvals: years,
                        ticktext: years.map(y => `'${String(y).slice(2)}`),
                    }
                })() : {}),
            },
            yaxis: {
                gridcolor: plotColors.gridColor,
                tickfont: { color: plotColors.textColor },
                fixedrange: true,
            },
            dragmode: false,
            showlegend: true,
            legend: {
                orientation: 'h' as const,
                // L→R legend order matches bottom→top stack order: the first
                // trace is at the bottom of the stack and shows leftmost in the
                // legend. Plotly's default for a horizontal legend would be
                // 'reversed' (top-of-stack first); we override to 'normal'.
                traceorder: 'normal' as const,
                y: -0.08,
                x: 0.5,
                xanchor: 'center' as const,
                yanchor: 'top' as const,
                font: { color: plotColors.textColor },
            },
            hovermode: 'x unified',
            hoverlabel: {
                bgcolor: isDark ? 'rgba(20, 22, 34, 0.98)' : 'rgba(252, 252, 255, 0.98)',
                bordercolor: plotColors.gridColor,
                font: { color: plotColors.textColor, size: 13, family: 'system-ui, sans-serif' },
                align: 'left',
            },
            paper_bgcolor: plotColors.paperBg,
            plot_bgcolor: plotColors.plotBg,
            annotations,
            shapes: annShapes,
        }

        return { traces, layout, computeMs: performance.now() - t0 }
    }, [data, effectiveStackBy, severities, conditions, effectiveVictimTypes, damages, departures, activeVehicleFacet, makeMode, makeSet, measure, counties, mc, selectedMunis, timeGranularity, stackPercent, show12moAvg, height, needsCountyData, activeTrace, plotColors, isDark, cc2mc2mn, plotAnnotations, yearLo, yearHi])

    // Check if we're waiting for county data (need ymccs but have yms)
    const waitingForCountyData = needsCountyData && data && data.length > 0 && !('cc' in data[0])

    // Keep the most recent {traces, layout} so transitions that trigger a
    // parquet re-fetch (e.g. Stack By → County switches the source from yms
    // to yccs) don't blank the chart out for ~500ms. We render the stale
    // chart underneath with a small "loading" badge overlay, instead of
    // replacing the whole plot area with text. Only kicks in while loading
    // — if filters collapse to an empty trace set without a fetch in flight,
    // we render empty (correct behavior, not a stale carry-over).
    const lastChartRef = useRef<{ traces: Partial<PlotData>[], layout: Partial<Layout> }>({ traces: [], layout: {} })
    if (traces.length > 0) lastChartRef.current = { traces, layout }
    const isLoading = loading || waitingForCountyData
    const useStale = isLoading && traces.length === 0 && lastChartRef.current.traces.length > 0
    const renderTraces = useStale ? lastChartRef.current.traces : traces
    const renderLayout = useStale ? lastChartRef.current.layout : layout
    // No initial-loading interstitial: the area below is preserved (same
    // `minHeight`) and the small "loading…" badge in the corner signals
    // activity without a centered black-text block flashing in/out.

    if (error) {
        return <div style={{ height, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'red' }}>
            Error: {error}
        </div>
    }

    // Check for empty selections - enumerate all empty facets
    const emptyFacets: string[] = []
    if (counties.length === 0) emptyFacets.push("counties")
    if (hasMuniPicker && selectedMunis.length === 0) emptyFacets.push("municipalities")
    if (severities.length === 0) emptyFacets.push("severity levels")
    if (makeMode && makes?.length === 0) emptyFacets.push("makes")
    const emptySelection = emptyFacets.length > 0
        ? `Select one or more ${emptyFacets.join(" and ")} to view data.`
        : null

    // Belt-and-suspenders alongside per-trace `uid` (see `buildTrace`):
    // `layout.datarevision` forces Plotly to do a full data refresh on
    // the next `Plotly.react` call instead of the attribute-level diff.
    // `layout.revision` forces the layout-side redraw — needed so the
    // above-bar total annotations re-render when the periodTotals
    // change (e.g. after toggling the page-level victim-type filter
    // from Peds → All: the trace y-values update but Plotly's layout
    // diff leaves the annotation `<text>` children empty).
    // The per-trace `uid` is what actually keeps stale SVG fills from
    // carrying over (Plotly's diff would otherwise reuse old `<path>`
    // elements with `style="fill: <old-color>"` even though
    // `_fullData[i].marker.color` has the new value — CIC-confirmed).
    // We avoid `key={plotKey}` (React remount) because the fallback
    // flash would be visible on every Stack-By / Measure change.
    // `effectiveVictimTypes` is included so toggling `t` from the top
    // nav bumps the revision and forces the layout redraw.
    const plotKey = `${measure}-${effectiveStackBy}-${effectiveVictimTypes.join('') || 'x'}-${makeMode ? makes?.join(',') ?? 'all' : ''}`

    return (
        <div>
            <div style={{ minHeight: height, position: 'relative' }}>
                {emptySelection ? (
                    <div style={{
                        height,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        color: plotColors.textColor,
                        fontSize: '1.1em',
                        opacity: 0.7,
                    }}>
                        {emptySelection}
                    </div>
                ) : (
                    <PlotWrapper
                        data={renderTraces as PlotData[]}
                        layout={{ ...renderLayout, datarevision: plotKey, revision: plotKey } as Partial<Layout>}
                        onActiveTrace={setActiveTrace}
                        onHover={handleHover}
                        onUnhover={handleUnhover}
                        onClickAnnotation={() => annOpen.setPinned(!annOpen.pinned)}
                        onHoverAnnotation={() => annOpen.setHovered(true)}
                        onUnhoverAnnotation={() => annOpen.setHovered(false)}
                        // Both `disableFade` AND `disableSolo` are needed —
                        // pltly's `applyFadeSolo` only short-circuits when
                        // BOTH `disableLegendHover` and `disableSoloTrace`
                        // are true (see pltly Plot.tsx:435). With just
                        // `disableFade`, pltly still fires a
                        // `Plotly.restyle` on hover BEFORE our React render
                        // lands, producing the two-frame transition where
                        // axes recalibrate for the soloed view while the
                        // old stacked bars are still rendered. We own
                        // visibility entirely from the useMemo above.
                        disableFade
                        disableSolo
                        boldWeight="normal"
                        // Empty (vs pltly's default centered "Loading…") so
                        // any brief fallback window is invisible — just
                        // reserves the chart's vertical space so the
                        // surrounding layout doesn't jump.
                        fallback={<div style={{ height }} />}
                    />
                )}
            </div>
            {showControls && (
                <ControlsGear
                    open={controlsOpen}
                    onToggle={setControlsOpen}
                    contentClassName={css.controlsContent}
                    inlineWithLegend
                    extra={<AnnotationTrigger annotations={plotAnnotations} state={annOpen} />}
                >
                    <Radios
                        label="Measure"
                        name="measure"
                        options={MeasureKinds.map(m => ({
                            label: MeasureKindLabels[m],
                            data: m,
                        }))}
                        choice={measure}
                        cb={setMeasure}
                    />
                    <Radios
                        label="Stack By"
                        name="stackBy"
                        options={[
                            { label: 'None', data: 'none' as StackBy },
                            // Hide stack options that don't match the current measure rather
                            // than greying them out — fewer dead rows in the panel. Severity
                            // (crash-level) is Crashes-only; Condition / Victim Type only make
                            // sense for People (would conflate "people in fatal crashes"
                            // including survivors); Damage / Departure are per-vehicle.
                            ...(measure === 'crashes' ? [{ label: 'Severity', data: 'severity' as StackBy }] : []),
                            ...(measure !== 'people' ? [{ label: 'Make', data: 'make' as StackBy }] : []),
                            ...(measure === 'people' ? [
                                { label: 'Condition', data: 'condition' as StackBy },
                                { label: 'Victim Type', data: 'victim_type' as StackBy },
                            ] : []),
                            ...(measure === 'vehicles' ? [
                                { label: 'Damage', data: 'damage' as StackBy },
                                { label: 'Departure', data: 'departure' as StackBy },
                            ] : []),
                            ...(!hasMuniFilter ? [{ label: 'County', data: 'county' as StackBy }] : []),
                            ...(isSingleCounty && !hasMuniFilter ? [{ label: 'Municipality', data: 'municipality' as StackBy }] : []),
                        ]}
                        choice={stackBy}
                        cb={setStackBy}
                    />
                    <Radios
                        label="Time"
                        name="time"
                        options={[
                            { label: 'By Year', data: 'year' as const },
                            { label: 'By Month', data: 'month' as const },
                        ]}
                        choice={timeGranularity}
                        cb={setTimeGranularity}
                    />
                    <Checklist
                        label={<Tooltip title="Crash-level severity (NJTR-1 / AASHTO). Filters which crash rows are included for every measure."><span>Severity</span></Tooltip>}
                        data={Severities.map(s => ({
                            name: s,
                            label: <Tooltip title={SeverityDefs[s]}><span>{SeverityLabels[s]}</span></Tooltip>,
                            data: s,
                            checked: severities.includes(s),
                            // Only show color swatches when stacking by severity
                            ...(stackBy === 'severity' && { color: SeverityColors[s] }),
                        }))}
                        cb={setSeverities}
                    />
                    {measure !== 'people' && (
                        <MakeDropdown
                            selected={makes}
                            onChange={setMakes}
                            label={<Tooltip title={`${MakeDefs.filter}${measure === 'crashes' ? ` ${MakeDefs.crashes}` : ''}`}><span>Make</span></Tooltip>}
                        />
                    )}
                    {measure === 'people' && (
                        <Checklist
                            label={<Tooltip title="Person-level injury severity (KABCO scale, per NJTR-1). Filters which cells of the victim-type × condition matrix are summed."><span>Condition</span></Tooltip>}
                            data={Conditions.map(c => ({
                                name: c,
                                label: <Tooltip title={ConditionDefs[c]}><span>{ConditionLabels[c]}</span></Tooltip>,
                                data: c,
                                checked: conditions.includes(c),
                                ...(stackBy === 'condition' && { color: ConditionColors[c] }),
                            }))}
                            cb={setConditions}
                        />
                    )}
                    {(measure === 'people' || measure === 'crashes') && (() => {
                        const locked = !!filters?.typesActive || makeMode
                        const lockedText = makeMode
                            ? "Can't be combined with a Make filter or stack yet: the make counts aren't broken down by this."
                            : "Locked by the page-level victim-type filter (top nav). Clear it there to edit these checkboxes directly."
                        const helpText = measure === 'crashes'
                            ? "Include only crashes involving a person of the selected type(s). Multi-type selections union; a crash matching both driver + pedestrian counts once toward each."
                            : "Who was involved. Filters the victim-type × condition matrix."
                        const checklist = (<Checklist
                            label={
                                <Tooltip title={locked ? lockedText : helpText}>
                                    <span>Victim Type{locked ? ' 🔒' : ''}</span>
                                </Tooltip>
                            }
                            data={VictimTypes.map(vt => ({
                                name: vt,
                                label: <Tooltip title={VictimTypeDefs[vt]}><span>{VictimTypeLabels[vt]}</span></Tooltip>,
                                data: vt,
                                checked: effectiveVictimTypes.includes(vt),
                                disabled: locked,
                                ...(stackBy === 'victim_type' && { color: VictimTypeColors[vt] }),
                            }))}
                            cb={setVictimTypes}
                        />)
                        return locked ? (
                            <Tooltip title={lockedText}>
                                <div style={{ opacity: 0.55, cursor: 'not-allowed' }}>{checklist}</div>
                            </Tooltip>
                        ) : checklist
                    })()}
                    {measure === 'vehicles' && (
                        <Checklist
                            label={<Tooltip title={makeMode ? "Can't be combined with a Make filter or stack yet: the make counts aren't broken down by this." : "Per-vehicle Extent of Damage (NJTR-1). Only captured 2017+; pre-2017 (and AASHTO 2023+) vehicles all land in Unknown."}><span style={makeMode ? { opacity: 0.55 } : undefined}>Damage</span></Tooltip>}
                            data={Damages.map(d => ({
                                name: d,
                                label: <Tooltip title={DamageDefs[d]}><span>{DamageLabels[d]}</span></Tooltip>,
                                data: d,
                                checked: damages.includes(d),
                                disabled: makeMode,
                                ...(stackBy === 'damage' && { color: DamageColors[d] }),
                            }))}
                            cb={setDamages}
                        />
                    )}
                    {measure === 'vehicles' && (
                        <Checklist
                            label={<Tooltip title={makeMode ? "Can't be combined with a Make filter or stack yet: the make counts aren't broken down by this." : "Per-vehicle post-crash disposition (Driven / Left / Towed). Well-coded across all years 2001-2022; AASHTO 2023+ has no vehicles table yet."}><span style={makeMode ? { opacity: 0.55 } : undefined}>Departure</span></Tooltip>}
                            data={Departures.map(dep => ({
                                name: dep,
                                label: <Tooltip title={DepartureDefs[dep]}><span>{DepartureLabels[dep]}</span></Tooltip>,
                                data: dep,
                                checked: departures.includes(dep),
                                disabled: makeMode,
                                ...(stackBy === 'departure' && { color: DepartureColors[dep] }),
                            }))}
                            cb={setDepartures}
                        />
                    )}
                    {!hasMuniFilter && !isSingleCounty && (
                        <CountyDropdown
                            selected={counties}
                            onChange={setCounties}
                        />
                    )}
                    {!hasMuniFilter && isSingleCounty && mc2mn && (
                        <MunicipalityDropdown
                            mc2mn={mc2mn}
                            selected={selectedMunis}
                            onChange={setSelectedMunis}
                        />
                    )}
                    <div className={css.control}>
                        <div className={css.controlHeader}>Options</div>
                        <label className={css.nowrap}>
                            <input
                                type="checkbox"
                                checked={stackPercent}
                                onChange={(e) => setStackPercent(e.target.checked)}
                                disabled={stackBy === 'none'}
                            />
                            Stack %
                        </label>
                        <Tooltip title={timeGranularity !== 'month' ? "Only available in monthly view" : stackBy === 'county' ? "Not available when stacking by county" : undefined}>
                            <label className={css.nowrap}>
                                <input
                                    type="checkbox"
                                    checked={show12moAvg}
                                    onChange={(e) => setShow12moAvg(e.target.checked)}
                                    disabled={timeGranularity !== 'month' || (stackBy !== 'none' && stackBy !== 'severity')}
                                />
                                12mo avg
                            </label>
                        </Tooltip>
                    </div>
                </ControlsGear>
            )}
            <AnnotationBody annotations={plotAnnotations} state={annOpen} />
            <div className={css.plotInfo}>
                {traces.length > 0 && timing && (
                    <>{traces.length} trace{traces.length === 1 ? '' : 's'} computed in {computeMs.toFixed(0)}ms (from {data?.length.toLocaleString()} rows, fetched in {timing.totalMs.toFixed(0)}ms / {(timing.bytes / 1024).toFixed(1)} KB)</>
                )}
            </div>
        </div>
    )
}
