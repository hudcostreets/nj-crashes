/** What a chart of NJDOT crash data counts (crashes, people or vehicles) and the filters on it, as used by `CrashPlot`
 *  and the day views: one set of controls, so a chart's "Count" and filters mean the same thing everywhere. */
import { type ComponentProps, type ReactNode } from "react"
import { Tooltip as MuiTooltip } from "@/src/tooltip"
import {
    type Condition, ConditionDefs, ConditionLabels, Conditions,
    type MeasureKind, MeasureKindLabels, MeasureKinds,
    type Severity, SeverityDefs, SeverityLabels, Severities,
    type VictimType, VictimTypeDefs, VictimTypeLabels, VictimTypes,
} from "./data"
import { Checklist } from "./Checklist"
import { Radios } from "./Radios"

/** Tooltips above the control, so they don't cover the options below it */
const Tooltip = (props: ComponentProps<typeof MuiTooltip>) => <MuiTooltip placement="top" {...props} />

export function MeasureRadios({ measure, onChange, measures = MeasureKinds }: {
    measure: MeasureKind
    onChange: (m: MeasureKind) => void
    measures?: readonly MeasureKind[]
}) {
    return (
        <Radios
            label="Count"
            name="measure"
            options={measures.map(m => ({ label: MeasureKindLabels[m], data: m }))}
            choice={measure}
            cb={onChange}
        />
    )
}

type ChecklistProps<T> = {
    selected: readonly T[]
    onChange: (v: T[]) => void
    /** Swatches, where the chart stacks by this */
    colors?: Record<string, string>
}

export function SeverityChecklist({ selected, onChange, colors }: ChecklistProps<Severity>) {
    return (
        <Checklist
            label={<Tooltip describeChild title="Crash-level severity (NJTR-1 / AASHTO). Filters which crash rows are included for every measure."><span>Severity</span></Tooltip>}
            data={Severities.map(s => ({
                name: s,
                label: <Tooltip describeChild title={SeverityDefs[s]}><span>{SeverityLabels[s]}</span></Tooltip>,
                text: SeverityLabels[s],
                data: s,
                checked: selected.includes(s),
                ...(colors && { color: colors[s] }),
            }))}
            cb={onChange}
        />
    )
}

/** `locked`: why it doesn't apply, if it doesn't (shown disabled, so other controls don't move as it comes and goes). */
export function ConditionChecklist({ selected, onChange, colors, locked }: ChecklistProps<Condition> & { locked?: ReactNode }) {
    const checklist = (
        <Checklist
            label={<Tooltip describeChild title={locked ?? "Person-level injury severity (KABCO scale, per NJTR-1). Filters which cells of the victim-type × condition matrix are summed."}><span>Condition</span></Tooltip>}
            data={Conditions.map(c => ({
                name: c,
                label: <Tooltip describeChild title={ConditionDefs[c]}><span>{ConditionLabels[c]}</span></Tooltip>,
                text: ConditionLabels[c],
                data: c,
                checked: selected.includes(c),
                disabled: !!locked,
                ...(colors && { color: colors[c] }),
            }))}
            cb={onChange}
        />
    )
    return locked
        ? <Tooltip title={locked}><div style={{ opacity: 0.55, cursor: 'not-allowed' }}>{checklist}</div></Tooltip>
        : checklist
}

/** People: who's counted. Crashes: those involving someone of a selected type (each crash once per type it
 *  involves). Not for vehicles. `locked`: why it can't be changed here, if it can't. */
export function VictimTypeChecklist({ measure, selected, onChange, colors, locked }: ChecklistProps<VictimType> & {
    measure: Exclude<MeasureKind, 'vehicles'>
    locked?: ReactNode
}) {
    const help = measure === 'crashes'
        ? "Include only crashes involving a person of the selected type(s). Multi-type selections union; a crash matching both driver + pedestrian counts once toward each."
        : "Who was involved. Filters the victim-type × condition matrix."
    const checklist = (
        <Checklist
            label={<Tooltip describeChild title={locked ?? help}><span>Victim Type{locked && <span style={{ lineHeight: 0 }}> 🔒</span>}</span></Tooltip>}
            data={VictimTypes.map(vt => ({
                name: vt,
                label: <Tooltip describeChild title={VictimTypeDefs[vt]}><span>{VictimTypeLabels[vt]}</span></Tooltip>,
                text: VictimTypeLabels[vt],
                data: vt,
                checked: selected.includes(vt),
                disabled: !!locked,
                ...(colors && { color: colors[vt] }),
            }))}
            cb={onChange}
        />
    )
    return locked
        ? <Tooltip title={locked}><div style={{ opacity: 0.55, cursor: 'not-allowed' }}>{checklist}</div></Tooltip>
        : checklist
}
