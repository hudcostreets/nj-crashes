/** `/harmonization`'s source sets, DOM-free (the FE Worker's OG card draws them too): which of NJSP (SP), NJDOT's
 *  per-table archive (DOTr) and NJDOT's AASHTOWare records (DOTa) list a fatal crash. */

/** One row per fatal crash, with the sources listing it (`src`). */
export const THREE_WAY_PARQUET = "/data/harmonization/three_way_fatals.parquet"

// Source-set categories in stacking order (bottom → top).
export const SRC_ORDER = ["SRA", "SR", "SA", "RA", "S", "R", "A"] as const
export type Src = typeof SRC_ORDER[number]

export const SRC_LABEL: Record<Src, string> = {
    SRA: "All 3 (SP+DOTr+DOTa)",
    SR:  "SP + DOTr",
    SA:  "SP + DOTa",
    RA:  "DOTr + DOTa (no SP)",
    S:   "SP only",
    R:   "DOTr only",
    A:   "DOTa only",
}

// Color palette: agreement = green, partial = amber, single-source = red
export const SRC_COLOR: Record<Src, string> = {
    SRA: "#3a8c3a",  // green — all 3 agree
    SR:  "#7ab87a",
    SA:  "#9bd09b",
    RA:  "#c3e0c3",
    S:   "#d9534f",  // SP-only — fatal not yet in either DOT
    R:   "#f0ad4e",  // DOTr-only — broad-fatal medical-event etc.
    A:   "#5bc0de",  // DOTa-only
}

/** The source set a fatal is in when every source covering its year has it:
 *  DOTr ends with 2023, DOTa starts with it. */
export function fullAgreement(year: number): Src {
    return year < 2023 ? "SR" : year === 2023 ? "SRA" : "SA"
}
