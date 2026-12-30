/** A setting's strength: its name and value over a range input, and ↺ back to its default once changed. */
import { Tip } from "@/src/lib/Toggle"
import css from "./MoreSettings.module.scss"

export function Slider({ label, tip, value, onChange, min = 0, max, def, unit, disabled }: {
    label: string
    tip?: string
    value: number
    onChange: (v: number) => void
    /** Default 0: "off" */
    min?: number
    max: number
    def: number
    unit: string
    disabled?: boolean
}) {
    const name = <span className={css.sliderName}>{label}: <b>{value ? `${value}${unit}` : "off"}</b></span>
    return <div className={css.slider} data-disabled={disabled || undefined}>
        {tip ? <Tip content={tip}>{name}</Tip> : name}
        {value !== def && <button type="button" className={css.reset} aria-label={`${label}: back to ${def}${unit}`} onClick={() => onChange(def)}>↺</button>}
        <input type="range" min={min} max={max} step={1} value={value} disabled={disabled} aria-label={label} onChange={e => onChange(+e.target.value)} />
    </div>
}
