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

/** The button's text: its name, then "All", the defaults' name, one item's (short) name, or "2 of 5"; cut short
 *  ("…") to the button's fixed width, so it doesn't change size */
const summary = <T extends string>(name: string, all: readonly T[], labels: Record<T, string>, defaults?: { values: readonly T[], name: string }) =>
    (selected: readonly T[]) => {
        const same = (vs: readonly T[]) => vs.length === selected.length && vs.every(v => selected.includes(v))
        const text = selected.length === all.length ? "All"
            : defaults && same(defaults.values) ? defaults.name
            : selected.length === 1 ? labels[selected[0]]
            : `${selected.length} of ${all.length}`
        return <span className={css.summary}><span className={css.summaryName}>{name}</span> {text}</span>
    }

/** Conditions' short names, for the button */
const CONDITION_SHORT: Record<Condition, string> = { f: "Killed", s: "Serious", m: "Minor", p: "Possible", n: "Uninjured" }

type DropdownProps<T> = {
    selected: readonly T[]
    onChange: (v: T[]) => void
    /** Why it doesn't apply, if it doesn't: shown disabled, with this as its tip. */
    disabled?: string
}

export function SeverityDropdown({ selected, onChange }: DropdownProps<Severity>) {
    return <MultiSelect<Severity>
        label="Severities" Tip={Tip} empty="lock" className={`${css.dropdown} ${css.severity}`}
        items={Severities.map(s => ({ value: s, label: SeverityLabels[s], tip: SeverityDefs[s] }))}
        selected={selected} onChange={onChange} summary={summary("Severity", Severities, SeverityLabels)}
        header={<p className={css.dropdownHelp}>Crash-level severity (NJTR-1 / AASHTO): which crashes are counted, for every measure.</p>}
    />
}

/** `defaults`: the conditions counted unless picked otherwise (shown as such, not as a filter) */
export function ConditionDropdown({ selected, onChange, disabled, defaults }: DropdownProps<Condition> & { defaults?: readonly Condition[] }) {
    return <MultiSelect<Condition>
        label="Conditions" Tip={Tip} empty="lock" disabled={disabled} className={`${css.dropdown} ${css.condition}`}
        items={Conditions.map(c => ({ value: c, label: ConditionLabels[c], tip: ConditionDefs[c] }))}
        defaults={defaults} selected={selected} onChange={onChange}
        summary={summary("Injury", Conditions, CONDITION_SHORT, defaults && { values: defaults, name: "Killed/injured" })}
        header={<p className={css.dropdownHelp}>How badly each person was hurt (KABCO, per NJTR-1).</p>}
    />
}

/** People: who's counted ("Victims"). Crashes: those involving someone of a selected type ("Involving"; each crash
 *  once per type it involves). Not for vehicles (`disabled`). */
export function VictimTypeDropdown({ measure, selected, onChange, disabled }: DropdownProps<VictimType> & { measure: MeasureKind }) {
    const crashes = measure === "crashes"
    return <MultiSelect<VictimType>
        label="Victim types" Tip={Tip} empty="lock" disabled={disabled} className={`${css.dropdown} ${css.victims}`}
        items={VictimTypes.map(t => ({ value: t, label: VictimTypeLabels[t], tip: VictimTypeDefs[t] }))}
        selected={selected} onChange={onChange} summary={summary(crashes ? "Involving" : "Victims", VictimTypes, VictimTypeLabels)}
        header={<p className={css.dropdownHelp}>{crashes
            ? "Crashes involving someone of these types: a pedestrian, say. A crash involving two of them counts once for each."
            : "Who's counted."}</p>}
    />
}
