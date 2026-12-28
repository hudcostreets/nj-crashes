"""Convert AASHTO-schema `persons.parquet` (output of `normalize.py`) to
final NJDOT-shape `occupants` + `pedestrians` frames for 2024+.

Output schema matches `njdot/data/{occupants,pedestrians}.parquet`
post-pipeline columns (typed Int8 codes, normalized sex/age), with
`(year, cc, mc, case)` denormalized in place of the legacy
`crash_id` row-index pointer. Downstream consumers (`cmymc.py`, `agg.py`)
merge supplements + legacy masters on the PK tuple.

Mapping decisions:
  - cc/mc derived from County + Municipality via `cc2mc2mn.json`,
    reusing `to_njdot_schema.lookup_cc_mc` (handles known AASHTO
    typos + cross-county misclassifications).
  - vehicle_index + 1 → `vn`; per-vehicle row order → `on`.
  - per-crash pedestrian row order → `pn`.
  - Severity Rating (Person) → condition 1-5 (DOTr Physical Condition
    code; 1=Fatal, 5=No Apparent Injury). Pre-existing NJDOT cmymc
    filters `1 <= condition <= 5`, so we leave Unknown rows nullable.
  - Position in Vehicle → pos 1-12 (DOTr Position In/On Vehicle).
  - Person Type 'Pedalcyclist' → cyclist=True.
  - Age: '0' / None → <NA> (AASHTO uses 0 for unknown; DOTr uses
    blank). Other invalid ages (e.g. >110) also → <NA>.

Known AASHTO data-quality issue (2023+):
  - "Ghost-Driver" rows: `Person Type='Driver'` + `Position in
    Vehicle` blank. ~17K–49K/yr; ~150–240/yr carry `Fatal Injury (K)`.
    These are placeholder rows: in a fatal pedestrian or cyclist crash,
    the actual victim is on a separate `Pedestrian`/`Pedalcyclist` row,
    usually rated `No Apparent Injury (O)`.
    `reassign_ghost_driver_deaths` moves the death onto the victim's row
    when that's unambiguous: the crash has exactly one ghost-Driver K row
    and exactly one pedestrian or cyclist, who isn't already rated K, and
    the crash is a pedestrian or cyclist crash (`Crash Type`), or its
    `Total Pedestrians Killed` (which leaves out cyclists) is ≥ 1. The
    ghost row's rating becomes unknown (null). That covers ~91% of these
    crashes (543 of 597 in 2023–25); afterwards the pedestrian rows' deaths
    match `Total Pedestrians Killed` in ~90% of crashes with a pedestrian
    death (6% before). The rest (several non-motorists, none, one already
    K, or a crash of another type, e.g. a right-angle crash whose
    pedestrian was injured) keep the death on the ghost row, which gets
    `pos=0` so VTC aggregation routes it to the 'u' (unknown) bucket: the
    death count is preserved without inflating driver totals.
"""
import sys
from functools import partial

import click
import pandas as pd

from njdot.aashto.to_njdot_schema import load_cc2mc2mn, lookup_cc_mc
from njdot.paths import (
    AASHTO_SUPPLEMENTED_OCCUPANTS,
    AASHTO_SUPPLEMENTED_PEDESTRIANS,
    aashto_year_path,
)

err = partial(print, file=sys.stderr)

# AASHTO Severity Rating (Person) → DOTr Physical Condition code
SEVERITY_MAP = {
    'Fatal Injury (K)': 1,
    'Suspected Serious Injury (A)': 2,
    'Suspected Minor Injury (B)': 3,
    'Possible Injury (C)': 4,
    'No Apparent Injury (O)': 5,
}

# AASHTO Position in Vehicle → DOTr Position In/On Vehicle code
POSITION_MAP = {
    'Driver': 1,
    'Front Seat - Middle': 2,
    'Front Seat - Right Side': 3,
    'Middle Seat - Left Side': 4,
    'Middle Seat - Middle': 5,
    'Middle Seat - Right Side': 6,
    'Rear Seat - Left Side': 7,
    'Rear Seat - Middle': 8,
    'Rear Seat - Right Side': 9,
    'Bus Seating': 11,
    'Cargo Area': 12,
    'Riding/Hanging on Outside': 12,
    'Unknown': 0,
    'Not Applicable': 0,
}

# AASHTO Ejection → DOTr Ejection Code
EJECTION_MAP = {
    'Not Ejected': 1,
    'Partial Ejection': 2,
    'Ejected': 3,
    'Trapped': 4,
    'Not Applicable': 0,
    'Unknown': 0,
}

# AASHTO Sex → DOTr Sex
SEX_MAP = {
    'Male': 'M',
    'Female': 'F',
    'Non-Binary': 'X',
    'Unknown': '',
}


def build_crash_pk_lookup(aashto_crashes: pd.DataFrame, lookup: dict) -> pd.DataFrame:
    """Build crash_id → (cc, mc, case) lookup from AASHTO crashes.parquet."""
    cc_mc = aashto_crashes.apply(lambda r: lookup_cc_mc(lookup, r['County'], r['Municipality']), axis=1)
    out = pd.DataFrame({
        'crash_id': aashto_crashes['crash_id'],
        'cc': cc_mc.apply(lambda x: x[0]),
        'mc': cc_mc.apply(lambda x: x[1]),
        'case': aashto_crashes['Case Number'].astype(str),
    })
    return out.set_index('crash_id')


def normalize_age(age_series: pd.Series) -> pd.Series:
    """AASHTO uses 0 for unknown; DOTr uses blank/NaN. Map 0 → NaN."""
    age = pd.to_numeric(age_series, errors='coerce')
    age = age.where((age > 0) & (age <= 110))
    return age.astype('Int8')


K = 'Fatal Injury (K)'
NON_MOTORISTS = ['Pedestrian', 'Pedalcyclist']
# AASHTO `Crash Type`s whose ghost-Driver death can move to the crash's lone pedestrian or cyclist
NON_MOTORIST_CRASH_TYPES = ['Pedestrian', 'Pedalcyclist']


def ghost_driver_mask(df: pd.DataFrame) -> pd.Series:
    """Placeholder "driver" rows: `Person Type='Driver'` with a blank `Position in Vehicle` (see module docstring)."""
    pos_blank = df['Position in Vehicle'].isna() | (df['Position in Vehicle'] == 'None')
    return (df['Person Type'] == 'Driver') & pos_blank


def reassign_ghost_driver_deaths(joined: pd.DataFrame, crashes: pd.DataFrame) -> pd.DataFrame:
    """Move a ghost-Driver row's death (`Fatal Injury (K)`) onto the crash's pedestrian or cyclist, where that's
    unambiguous: the crash (`crash_id`) has exactly one ghost-Driver K row, and exactly one pedestrian or cyclist,
    who isn't rated K already; and per `crashes` (AASHTO crash rows: `crash_id`, `Crash Type`, `Total Pedestrians
    Killed`) it's a pedestrian or cyclist crash, or a pedestrian died. The victim's row becomes K and the ghost
    row's rating null (unknown). Other crashes are left as they are. Returns a copy."""
    df = joined.copy()
    severity = df['Severity Rating (Person)']
    ghost_k = ghost_driver_mask(df) & (severity == K)
    non_motorist = df['Person Type'].isin(NON_MOTORISTS)
    by_crash = pd.DataFrame({
        'crash_id': df['crash_id'],
        'ghost_k': ghost_k,
        'nm': non_motorist,
        'nm_k': non_motorist & (severity == K),
    }).groupby('crash_id')[['ghost_k', 'nm', 'nm_k']].sum()
    crash = crashes.set_index('crash_id')
    non_motorist_crash = (
        crash['Crash Type'].isin(NON_MOTORIST_CRASH_TYPES)
        | (pd.to_numeric(crash['Total Pedestrians Killed'], errors='coerce').fillna(0) >= 1)
    )
    non_motorist_crash = non_motorist_crash.reindex(by_crash.index, fill_value=False)
    eligible = by_crash.index[
        (by_crash['ghost_k'] == 1) & (by_crash['nm'] == 1) & (by_crash['nm_k'] == 0) & non_motorist_crash
    ]
    in_eligible = df['crash_id'].isin(eligible)
    df.loc[in_eligible & non_motorist, 'Severity Rating (Person)'] = K
    df.loc[in_eligible & ghost_k, 'Severity Rating (Person)'] = None
    n_crashes = (by_crash['ghost_k'] > 0).sum()
    err(f'        ghost-Driver deaths: {len(eligible):,} of {n_crashes:,} crashes moved to their pedestrian or cyclist')
    return df


def to_occupants(joined: pd.DataFrame, year: int) -> pd.DataFrame:
    """Convert AASHTO Driver/Passenger rows to DOTr-style occupants frame.

    "Ghost-Driver" rows (Driver Person Type + blank Position in Vehicle)
    get `pos=0` so they aggregate to the 'u' (unknown-VT) bucket — see
    module docstring."""
    occ_mask = joined['Person Type'].isin(['Driver', 'Passenger'])
    o = joined[occ_mask].copy()
    ghost_drivers = ghost_driver_mask(o)
    n_ghost = ghost_drivers.sum()
    if n_ghost:
        err(f'        flagging {n_ghost:,} ghost-Driver rows as pos=0 (unknown VT)')

    o['year'] = pd.Series(year, index=o.index, dtype='int32')
    # vehicle_index is 0-based in AASHTO; vn is 1-based in DOTr
    o['vn'] = (o['vehicle_index'].astype(int) + 1).astype('Int8')
    # Number occupants within (crash_id, vehicle_index) by AASHTO row order
    o = o.sort_values(['crash_id', 'vehicle_index', 'person_index'])
    o['on'] = (o.groupby(['crash_id', 'vehicle_index']).cumcount() + 1).astype('Int8')

    o['condition'] = o['Severity Rating (Person)'].map(SEVERITY_MAP).astype('Int8')
    o['pos'] = o['Position in Vehicle'].map(POSITION_MAP).astype('Int8')
    # Driver Person Type with a *real* Position field gets pos=1 (handles
    # cases where AASHTO Position='Driver' string vs Person Type field
    # disagree). Ghost-Drivers (blank Position) stay at pos=0 → 'u' bucket.
    real_driver = (o['Person Type'] == 'Driver') & ~ghost_drivers
    o.loc[real_driver, 'pos'] = 1
    o.loc[ghost_drivers, 'pos'] = 0
    o['eject'] = o['Ejection'].map(EJECTION_MAP).astype('Int8')
    o['age'] = normalize_age(o['Age'])
    o['sex'] = o['Sex'].map(SEX_MAP).fillna('')

    cols = ['year', 'cc', 'mc', 'case', 'vn', 'on', 'condition', 'pos', 'eject', 'age', 'sex']
    return o[cols].reset_index(drop=True)


def to_pedestrians(joined: pd.DataFrame, year: int) -> pd.DataFrame:
    """Convert AASHTO Pedestrian/Pedalcyclist rows to DOTr-style pedestrians frame."""
    ped_mask = joined['Person Type'].isin(['Pedestrian', 'Pedalcyclist'])
    p = joined[ped_mask].copy()

    p['year'] = pd.Series(year, index=p.index, dtype='int32')
    p = p.sort_values(['crash_id', 'person_index'])
    p['pn'] = (p.groupby('crash_id').cumcount() + 1).astype('Int8')

    p['condition'] = p['Severity Rating (Person)'].map(SEVERITY_MAP).astype('Int8')
    p['cyclist'] = (p['Person Type'] == 'Pedalcyclist')
    p['age'] = normalize_age(p['Age'])
    p['sex'] = p['Sex'].map(SEX_MAP).fillna('')

    cols = ['year', 'cc', 'mc', 'case', 'pn', 'condition', 'cyclist', 'age', 'sex']
    return p[cols].reset_index(drop=True)


def process_year(year: int, lookup: dict) -> tuple[pd.DataFrame, pd.DataFrame]:
    from os.path import exists
    crashes_path = aashto_year_path(year, 'crashes.parquet')
    persons_path = aashto_year_path(year, 'persons.parquet')
    if not exists(crashes_path) or not exists(persons_path):
        err(f'  skip {year}: missing {crashes_path} or {persons_path}')
        return None, None

    aashto_crashes = pd.read_parquet(
        crashes_path,
        columns=['crash_id', 'Case Number', 'County', 'Municipality', 'Crash Type', 'Total Pedestrians Killed'],
    )
    aashto_persons = pd.read_parquet(persons_path)
    err(f'  {year}: {len(aashto_persons):,} persons across {len(aashto_crashes):,} crashes')

    pk_lookup = build_crash_pk_lookup(aashto_crashes, lookup)
    joined = aashto_persons.join(pk_lookup, on='crash_id', how='left')

    n_unmatched_pk = joined['cc'].isna().sum()
    if n_unmatched_pk:
        err(f'        {n_unmatched_pk:,} persons in crashes with no (cc, mc) lookup')

    joined = reassign_ghost_driver_deaths(joined, aashto_crashes)
    occupants = to_occupants(joined, year)
    pedestrians = to_pedestrians(joined, year)
    err(f'        occupants: {len(occupants):,}, pedestrians: {len(pedestrians):,}')
    return occupants, pedestrians


@click.command('persons')
@click.option('-y', '--years', default='2023,2024,2025', help='Comma-separated years to process')
@click.option('-o', '--occupants-out', default=AASHTO_SUPPLEMENTED_OCCUPANTS, help='Output path for occupants supplement')
@click.option('-p', '--pedestrians-out', default=AASHTO_SUPPLEMENTED_PEDESTRIANS, help='Output path for pedestrians supplement')
def persons(years: str, occupants_out: str, pedestrians_out: str):
    """AASHTO persons → DOTr-style occupants + pedestrians supplements."""
    from pathlib import Path
    lookup = load_cc2mc2mn()
    err(f'Loaded cc2mc2mn lookup: {len(lookup):,} (cn, mn) pairs')

    year_list = [int(y) for y in years.split(',')]
    occ_parts = []
    ped_parts = []
    for y in year_list:
        o, p = process_year(y, lookup)
        if o is not None:
            occ_parts.append(o)
            ped_parts.append(p)

    if not occ_parts:
        err('No years to process.')
        return

    occupants = pd.concat(occ_parts, ignore_index=True)
    pedestrians = pd.concat(ped_parts, ignore_index=True)
    err(f'\nCombined: {len(occupants):,} occupants, {len(pedestrians):,} pedestrians')

    Path(occupants_out).parent.mkdir(parents=True, exist_ok=True)
    occupants.to_parquet(occupants_out, index=False)
    err(f'Wrote {occupants_out}')

    Path(pedestrians_out).parent.mkdir(parents=True, exist_ok=True)
    pedestrians.to_parquet(pedestrians_out, index=False)
    err(f'Wrote {pedestrians_out}')
