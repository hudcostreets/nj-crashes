"""Supplement AASHTO crashes with NJSP-only fatals (AASHTO ingestion lag)
and per-crash VTC (victim-type × condition) counts.

AASHTO 2025 has a fatal-classification lag concentrated in specific
counties (Monmouth, Mercer, Essex etc.) — fatal status takes time to
propagate (death-cert / 30-day rule), while injury/PDO records arrive
on schedule. NJSP carries the up-to-date fatal classifications, and an
NJSP fatal is more reliable than NJ DOT's lack of one, so NJSP fatal
crashes the matcher couldn't pair with an NJ DOT fatal (`njsp_fatals`):
  - upgrade the NJ DOT crash they are, when NJ DOT has it as non-fatal
    (same town, within `UPGRADE_MINUTES`): `severity='f'`, NJSP's `tk`;
  - otherwise are added, as `case='NJSP-<njsp_id>'` rows.
Both carry `njsp_id`. `to_njdot_db` applies the same rule to the crash
DBs, so the crash list agrees with the charts.

Also computes 25-column VTC matrix (`df`/`ds`/.../`un`) from the AASHTO
person supplements so `agg.py` can emit per-VT aggregations for AASHTO
years, matching the legacy master crashes parquet. Added NJSP rows get
NJSP's killed-by-type counts (`dk`/`ok`/`pk`/`bk` → `df`/`of`/`pf`/`bf`);
for them and upgraded crashes, deaths the person rows don't show go in
`uf`, so the fatal cells sum to `tk`.

Removable: when a fresh `Crash.csv` shows AASHTO in sync with NJSP,
delete this step from the pipeline.

Reads:
  - njdot/data/aashto_combined_crashes.parquet (pure AASHTO, schema-mapped)
  - njsp/data/njsp_njdot_residuals.parquet     (NJSP-side residuals from match_njdot)
  - njdot/data/aashto_supplemented_occupants.parquet  (for VTC, optional)
  - njdot/data/aashto_supplemented_pedestrians.parquet (for VTC, optional)

Writes:
  - njdot/data/aashto_supplemented_crashes.parquet
"""
import sys
from functools import partial
from pathlib import Path

import click
import numpy as np
import pandas as pd

from njdot.paths import (
    AASHTO_COMBINED_CRASHES,
    AASHTO_SUPPLEMENTED_CRASHES,
    AASHTO_SUPPLEMENTED_OCCUPANTS,
    AASHTO_SUPPLEMENTED_PEDESTRIANS,
)
from njsp.match_njdot import VICTIM_KILLED
from njsp.paths import NJSP_NJDOT_RESIDUALS

err = partial(print, file=sys.stderr)

# VTC matrix: 5 victim types × 5 conditions = 25 columns
VICTIM_TYPES = ['d', 'o', 'p', 'b', 'u']  # driver, passenger, pedestrian, bicyclist, unknown
CONDITIONS = ['f', 's', 'm', 'p', 'n']     # fatal, serious, minor, possible, none
VTC_COLS = [f'{vt}{c}' for vt in VICTIM_TYPES for c in CONDITIONS]
CONDITION_MAP = {1: 'f', 2: 's', 3: 'm', 4: 'p', 5: 'n', 0: 'n'}
CRASH_PK = ['year', 'cc', 'mc', 'case']
FATAL_VTC = [f'{vt}f' for vt in VICTIM_TYPES]
UPGRADE_MINUTES = 1


def njsp_fatals(crashes: pd.DataFrame, sp: pd.DataFrame) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Split NJSP fatal crashes without an NJ DOT fatal match (`sp`: the
    matcher's NJSP residuals, with `njsp_id`, `year`, `cc`, `mc`, `dt`, `tk`)
    into ones NJ DOT has as a non-fatal crash and ones it lacks. A non-fatal
    crash in `crashes` (`year`, `cc`, `mc`, `dt`, `severity`) in the same
    town within `UPGRADE_MINUTES` of NJSP's time is the same crash, when it's
    the only one that close and no other NJSP crash is that close to it.

    Returns `(upgrades, additions)`: `upgrades` has the crash's `crashes`
    index (`idx`) and the NJSP row's `njsp_id` and `tk`; `additions` is the
    rest of `sp`."""
    c = crashes[(crashes['severity'] != 'f') & crashes['cc'].notna() & crashes['mc'].notna()]
    cands = pd.DataFrame({
        'idx': c.index,
        'year': c['year'].astype('int64').values,
        'cc': c['cc'].astype('int64').values,
        'mc': c['mc'].astype('int64').values,
        'dot_dt': pd.to_datetime(c['dt']).astype('datetime64[us]').values,
    })
    s = pd.DataFrame({
        'njsp_id': sp['njsp_id'].astype('int64').values,
        'year': sp['year'].astype('int64').values,
        'cc': sp['cc'].astype('int64').values,
        'mc': sp['mc'].astype('int64').values,
        'dt': pd.to_datetime(sp['dt']).astype('datetime64[us]').values,
        'tk': sp['tk'].astype('int64').values,
    })
    m = s.merge(cands, on=['year', 'cc', 'mc'])
    m = m[(m['dot_dt'] - m['dt']).abs() <= pd.Timedelta(minutes=UPGRADE_MINUTES)]
    m = m[~m['njsp_id'].duplicated(keep=False) & ~m['idx'].duplicated(keep=False)]
    upgrades = m[['idx', 'njsp_id', 'tk']].sort_values('njsp_id').reset_index(drop=True)
    additions = sp[~sp['njsp_id'].isin(upgrades['njsp_id'])]
    return upgrades, additions


def njsp_residuals(path: str, years) -> pd.DataFrame:
    """The matcher's NJSP-side residuals (NJSP fatals with no NJ DOT fatal) in `years`."""
    res = pd.read_parquet(path)
    missing = [col for col in ['njsp_id', 'dt', *VICTIM_KILLED] if col not in res]
    if missing:
        raise ValueError(f"{path} lacks {missing}; re-run `njsp match_njdot`")
    return res[(res['side'] == 'njsp') & res['year'].isin(list(years))].reset_index(drop=True)


def fill_fatal_vtc(df: pd.DataFrame, njsp_added: pd.Series, njsp_any: pd.Series, killed: pd.DataFrame) -> None:
    """In place: NJSP's killed-by-type counts (`killed`, `VICTIM_KILLED`
    columns, same index) into the fatal VTC cells of added NJSP rows; then,
    on every NJSP-touched row, deaths the cells miss into `uf`."""
    for vt, k in zip(['df', 'of', 'pf', 'bf'], VICTIM_KILLED):
        df.loc[njsp_added, vt] = killed.loc[njsp_added, k].fillna(0).astype(df[vt].dtype)
    deficit = (df['tk'].astype('int64') - df[FATAL_VTC].astype('int64').sum(axis=1)).clip(lower=0)
    df.loc[njsp_any, 'uf'] = (df.loc[njsp_any, 'uf'].astype('int64') + deficit[njsp_any]).astype(df['uf'].dtype)


def _pos_to_vt(pos):
    if pd.isna(pos) or pos == 0:
        return 'u'
    return 'd' if pos == 1 else 'o'


def compute_vtc(occupants: pd.DataFrame, pedestrians: pd.DataFrame) -> pd.DataFrame:
    """Compute 25-col VTC matrix aggregated by (year, cc, mc, case).

    Inputs are AASHTO-supplemented O/P frames with `condition` (Int 1-5),
    `pos` (occupants, 1=driver / 2-12=passenger), `cyclist` (peds).
    Returns a DataFrame indexed by CRASH_PK with VTC_COLS columns (int).
    """
    o = occupants.copy()
    o['cond'] = o['condition'].map(CONDITION_MAP).fillna('n')
    o['vt'] = o['pos'].apply(_pos_to_vt)
    o['vtc'] = o['vt'] + o['cond']

    p = pedestrians.copy()
    p['cond'] = p['condition'].map(CONDITION_MAP).fillna('n')
    p['vt'] = p['cyclist'].apply(lambda b: 'b' if b else 'p')
    p['vtc'] = p['vt'] + p['cond']

    parts = []
    for df in (o, p):
        if not len(df):
            continue
        agg = df.groupby(CRASH_PK + ['vtc']).size().unstack(fill_value=0)
        parts.append(agg)
    if not parts:
        return pd.DataFrame(columns=CRASH_PK + VTC_COLS).set_index(CRASH_PK)

    combined = parts[0]
    for extra in parts[1:]:
        combined = combined.add(extra, fill_value=0)
    for col in VTC_COLS:
        if col not in combined.columns:
            combined[col] = 0
    combined = combined[VTC_COLS].fillna(0).astype(int)
    return combined


@click.command('supplement')
@click.option("-a", "--aashto", default=AASHTO_COMBINED_CRASHES, help='AASHTO combined crashes input')
@click.option("-r", "--residuals", default=NJSP_NJDOT_RESIDUALS, help='NJSP residuals input')
@click.option("-O", "--occupants-supplement", default=AASHTO_SUPPLEMENTED_OCCUPANTS, help='Occupants supplement input')
@click.option("-P", "--pedestrians-supplement", default=AASHTO_SUPPLEMENTED_PEDESTRIANS, help='Pedestrians supplement input')
@click.option("-o", "--out", default=AASHTO_SUPPLEMENTED_CRASHES, help='Output path')
def supplement(aashto: str, residuals: str, occupants_supplement: str,
               pedestrians_supplement: str, out: str):
    """Supplement AASHTO crashes with NJSP-only fatals + compute per-crash VTC matrix."""
    a = pd.read_parquet(aashto)
    aashto_years = sorted(a["year"].dropna().astype(int).unique())
    err(f"AASHTO: {len(a):,} crashes, years {aashto_years[0]}–{aashto_years[-1]}")

    sp = njsp_residuals(residuals, aashto_years)
    upgrades, additions = njsp_fatals(a, sp)
    err(f"NJSP fatals with no NJ DOT fatal match in AASHTO years: {len(sp)} ({sp['tk'].sum()} deaths): "
        f"{len(upgrades)} upgrade a non-fatal NJ DOT crash, {len(additions)} added")

    out_df = a.copy()
    out_df["njsp_id"] = pd.array([pd.NA] * len(out_df), dtype="Int64")
    idx = upgrades["idx"].values
    sp_tk = upgrades["tk"].values
    out_df.loc[idx, "severity"] = "f"
    out_df.loc[idx, "tk"] = sp_tk.astype("int8")
    out_df.loc[idx, "tk_broad"] = np.maximum(out_df.loc[idx, "tk_broad"].astype("int64").values, sp_tk).astype("int8")
    out_df.loc[idx, "njsp_id"] = upgrades["njsp_id"].values
    if len(additions):
        # AASHTO-schema rows: the fields `agg.py` reads (year, cc, mc,
        # severity, tk, pk, …) plus NJSP's crash time.
        n = len(additions)
        supp = pd.DataFrame({
            "year": additions["year"].astype("int32").values,
            "cc": additions["cc"].astype("Int8").values,
            "mc": additions["mc"].astype("Int16").values,
            "case": [f"NJSP-{i}" for i in additions["njsp_id"]],
            "dt": pd.to_datetime(additions["dt"]).values,
            "severity": pd.array(["f"] * n, dtype="string"),
            "tk": additions["tk"].astype("int8").values,
            "tk_broad": additions["tk"].astype("int8").values,
            "ti": pd.array([0] * n, dtype="int8"),
            "pk": additions["pk"].fillna(0).astype("int8").values,
            "pi": pd.array([0] * n, dtype="int8"),
            "tv": pd.array([0] * n, dtype="int8"),
            "cc0": additions["cc"].astype("Int8").values,
            "mc0": additions["mc"].astype("Int16").values,
            "njsp_id": additions["njsp_id"].astype("Int64").values,
        })
        for col in out_df.columns:
            if col not in supp.columns:
                supp[col] = pd.NA
        out_df = pd.concat([out_df, supp[out_df.columns]], ignore_index=True)

    # VTC enrichment from person supplements
    from os.path import exists, basename
    if exists(occupants_supplement) and exists(pedestrians_supplement):
        err(f"\nComputing VTC from {basename(occupants_supplement)} + {basename(pedestrians_supplement)}…")
        occ = pd.read_parquet(occupants_supplement)
        ped = pd.read_parquet(pedestrians_supplement)
        err(f"  loaded {len(occ):,} occupants + {len(ped):,} pedestrians")
        vtc = compute_vtc(occ, ped).reset_index()
        # Align dtypes for merge (out_df has Int8/Int16 for cc/mc; vtc has Int8/Int16 too via supplements)
        out_df = out_df.merge(vtc, on=CRASH_PK, how='left')
        for col in VTC_COLS:
            out_df[col] = out_df[col].fillna(0).astype('int8')
        njsp_any = out_df["njsp_id"].notna()
        njsp_added = out_df["case"].astype(str).str.startswith("NJSP-")
        killed = out_df[["njsp_id"]].merge(
            additions[["njsp_id", *VICTIM_KILLED]].astype({"njsp_id": "Int64"}), on="njsp_id", how="left",
        ).set_index(out_df.index)
        fill_fatal_vtc(out_df, njsp_added, njsp_any, killed)
        err(f"  total VTC fatals (df+of+pf+bf+uf): {int(out_df[FATAL_VTC].sum().sum()):,}")
    else:
        err(f"  Person supplements not found; VTC columns omitted "
            f"({basename(occupants_supplement)}, {basename(pedestrians_supplement)})")
    n_supplemented = len(additions)

    Path(out).parent.mkdir(parents=True, exist_ok=True)
    out_df.to_parquet(out, index=False)
    err(f"Wrote {out} ({len(out_df):,} crashes; +{n_supplemented} from NJSP)")

    # Quick verification: post-supplement fatals per year
    fa = out_df[out_df["severity"] == "f"]
    err("\nFatal counts by year (post-supplement):")
    for y in sorted(fa["year"].dropna().astype(int).unique()):
        sub = fa[fa["year"] == y]
        err(f"  {y}: {len(sub):4d} fatal-crashes, {int(sub['tk'].sum()):4d} deaths")
