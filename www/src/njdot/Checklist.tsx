import { ReactNode, useId } from "react"
import css from "./controls.module.css"

type CheckboxData<T> = {
    name: string
    label?: ReactNode
    /** The item's name in words, for its "only" button ("Only Fatal"). Default: `name`. */
    text?: string
    data: T
    checked?: boolean
    disabled?: boolean
    color?: string
}

export function Checklist<T>({
    label,
    data,
    cb,
    nowrap = true,
}: {
    label: string | ReactNode
    data: CheckboxData<T>[]
    cb: (ts: T[]) => void
    nowrap?: boolean
}) {
    const state: { [name: string]: { data: T; checked: boolean } } = Object.fromEntries(
        data.map(({ name, data, checked }) => [
            name,
            { data, checked: checked ?? false },
        ])
    )

    function onChange(e: React.ChangeEvent<HTMLInputElement>) {
        const name = e.target.value
        const checked = e.target.checked
        const { data: datum } = state[name]
        const newState = { ...state }
        newState[name] = { data: datum, checked }
        const checkeds = Object.keys(newState)
            .filter((name) => newState[name].checked)
            .map((name) => newState[name].data)
        cb(checkeds)
    }

    // Each row: its checkbox, and "only", which checks just it (as in the tk pickers)
    const headerId = useId()
    const labels = data.map((d) => {
        const { name, label: itemLabel, text, disabled, color } = d
        const checked = state[name].checked
        return (
            <div key={name} className={css.checkRow}>
                <label className={nowrap ? css.nowrap : ""}>
                    <input
                        type="checkbox"
                        name={name}
                        value={name}
                        checked={checked}
                        disabled={disabled}
                        onChange={onChange}
                    />
                    {color && <span style={{ color, fontWeight: 'bold' }}>■ </span>}
                    {itemLabel ?? name}
                </label>
                {/* Disabled: still there (hidden), so the control keeps its width */}
                <button
                    type="button" className={css.only} aria-label={`Only ${text ?? name}`} onClick={() => cb([d.data])}
                    disabled={disabled} aria-hidden={disabled || undefined} style={disabled ? { visibility: "hidden" } : undefined}
                >only</button>
            </div>
        )
    })

    return (
        <div className={css.control} role="group" aria-labelledby={headerId}>
            <div id={headerId} className={css.controlHeader}>{label}</div>
            <div className={css.subControl}>{labels}</div>
        </div>
    )
}
