/** Labels for NJTR-1 coded fields. NJDOT renumbered several of them (notably weather, in 2017),
 *  so a code's meaning depends on the crash year. */
import codes from "./codes.json"

export type CodedField = "env_condition" | "light_condition" | "surface_condition" | "vehicle_type"

type Era = Record<string, string>

/** `code`'s label in crash-year `year`; "—" if missing, `code N` if it's not in that year's key. */
export function codeLabel(field: CodedField, code: number | null | undefined, year: number): string {
    if (code == null) return "—"
    const eras = codes[field].eras as Record<string, Era>
    const start = Math.max(...Object.keys(eras).map(Number).filter(y => y <= year))
    return eras[start]?.[code] ?? `code ${code}`
}
