/** `MeasureControls`' filters as dropdowns (tk-multi-select, as path's): each a button that opens its list, so a
 *  control takes one line, not one per option. Same items, tips and meanings as the checklists. */
import { type ReactNode } from "react"
import { MultiSelect } from "tk-multi-select"
import "tk-multi-select/style.css"
import { Tip } from "@/src/lib/Toggle"
import { Tooltip } from "@/src/tooltip"
import {
    type Condition, ConditionDefs, ConditionLabels, Conditions, type MeasureKind,
    type Severity, SeverityDefs, SeverityLabels, Severities,
    type VictimType, VictimTypeDefs, VictimTypeLabels, VictimTypes,
} from "./data"
import css from "./controls.module.css"

/** A control: its name over it, the name's tip saying what it does */
export function Field({ label, help, className, children }: { label: string, help?: ReactNode, className?: string, children: ReactNode }) {
    return <div className={`${css.field} ${className ?? ""}`}>
        <div className={css.fieldName}>{help ? <Tooltip describeChild title={help}><span>{label}</span></Tooltip> : label}</div>
        {children}
    </div>
}

/** The button's text: "All", the defaults' name, one item's name, or "2 of 5"; cut short ("…") to the button's fixed
 *  width, so it doesn't change size */
const summary = <T extends string>(all: readonly T[], labels: Record<T, string>, defaults?: { values: readonly T[], name: string }) =>
    (selected: readonly T[]) => {
        const same = (vs: readonly T[]) => vs.length === selected.length && vs.every(v => selected.includes(v))
        const text = selected.length === all.length ? "All"
            : defaults && same(defaults.values) ? defaults.name
            : selected.length === 1 ? labels[selected[0]]
            : `${selected.length} of ${all.length}`
        return <span className={css.summary}>{text}</span>
    }

type DropdownProps<T> = {
    selected: readonly T[]
    onChange: (v: T[]) => void
    /** Why it doesn't apply, if it doesn't: shown disabled, with this as its tip. */
    disabled?: string
}

export function SeverityDropdown({ selected, onChange }: DropdownProps<Severity>) {
    return <Field label="Severity" help="Crash-level severity (NJTR-1 / AASHTO). Filters which crash rows are included for every measure.">
        <MultiSelect<Severity>
            label="Severities" Tip={Tip} empty="lock" className={css.dropdown}
            items={Severities.map(s => ({ value: s, label: SeverityLabels[s], tip: SeverityDefs[s] }))}
            selected={selected} onChange={onChange} summary={summary(Severities, SeverityLabels)}
        />
    </Field>
}

/** `defaults`: the conditions counted unless picked otherwise (shown as such, not as a filter) */
export function ConditionDropdown({ selected, onChange, disabled, defaults }: DropdownProps<Condition> & { defaults?: readonly Condition[] }) {
    return <Field label="Condition" help={disabled ?? "Person-level injury severity (KABCO scale, per NJTR-1). Filters which cells of the victim-type × condition matrix are summed."}>
        <MultiSelect<Condition>
            label="Conditions" Tip={Tip} empty="lock" disabled={disabled} className={css.dropdown}
            items={Conditions.map(c => ({ value: c, label: ConditionLabels[c], tip: ConditionDefs[c] }))}
            defaults={defaults} selected={selected} onChange={onChange}
            summary={summary(Conditions, ConditionLabels, defaults && { values: defaults, name: "Killed or injured" })}
        />
    </Field>
}

/** People: who's counted. Crashes: those involving someone of a selected type (each crash once per type it involves).
 *  Not for vehicles (`disabled`). */
export function VictimTypeDropdown({ measure, selected, onChange, disabled }: DropdownProps<VictimType> & { measure: MeasureKind }) {
    const help = measure === "crashes"
        ? "Include only crashes involving a person of the selected type(s). Multi-type selections union; a crash matching both driver + pedestrian counts once toward each."
        : "Who was involved. Filters the victim-type × condition matrix."
    return <Field label="Victim type" help={disabled ?? help}>
        <MultiSelect<VictimType>
            label="Victim types" Tip={Tip} empty="lock" disabled={disabled} className={css.dropdown}
            items={VictimTypes.map(t => ({ value: t, label: VictimTypeLabels[t], tip: VictimTypeDefs[t] }))}
            selected={selected} onChange={onChange} summary={summary(VictimTypes, VictimTypeLabels)}
        />
    </Field>
}
