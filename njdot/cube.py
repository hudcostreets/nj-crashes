"""NJDOT crash counts in long format: one row per (place, year, month, severity, dimension, value).

The wide aggregates (`njdot agg`: `yms` / `ymccs` / `ymccmcs`) give each breakdown its own columns, so a new attribute
multiplies columns and two attributes can't be combined. Here a breakdown is a `dim`, and each of its values a row
(`specs/data-cube.md`):

| `dim`       | `val`                                     | unit    |
|-------------|-------------------------------------------|---------|
| `all`       | `''`                                      | crash   |
| `total`     | `tk` `ti` `pk` `pi` `tv` (the crash record's totals: killed, injured, pedestrians killed / injured, vehicles) | person / vehicle |
| `victim`    | role × condition, as the wide files' columns: `df` … `un` (role `d`river, `o`ccupant, `p`edestrian, `b`icyclist, `u`nknown; condition `f`atal, `s`erious, `m`inor, `p`ossible, `n`one) | person |
| `role`      | `d` `o` `p` `b` `u`                       | person  |
| `damage`    | `n`one `m`inor m`o`derate disabling (`x`) `u`nknown | vehicle |
| `departure` | `d`riven `l`eft at scene `t`owed `u`nknown | vehicle |
| `make`      | `Toyota`, …, `Other`, `Unknown` (`njdot/makes.py`; legacy vehicle rows through 2022, AASHTO's from 2023) | vehicle |

Measures: `n`, crashes with at least one unit of that value (for crash-level dims, the crashes); `k`, the units.
Both sum across places and months. Rows with `n = 0` are omitted.

Files (`www/public/data/njdot/cube/<dim>/`, so a page loads only the dims it shows): `s.parquet` (statewide),
`cc.parquet` (counties), `mc/<cc>.parquet` (a county's municipalities). Columns `val, [cc,] [mc,] y, m, s, n, k`
(the `dim` is the directory), sorted in that order.

Day-level (`specs/day-of-year-views.md`), for the crash and victim dims (`DAY_DIMS`): `d.parquet` (statewide) and
`d/<cc>.parquet` (a county), columns `val, y, m, d, h, s, n, k`, with `d` the day of the month and `h` the hour the crash
happened (0–23). Summed over `d` and `h`, they equal `s.parquet` and `cc.parquet` (`njdot cube check`).
"""
from pathlib import Path
from shutil import rmtree

import click
import numpy as np
import pandas as pd
import pyarrow.parquet as pq

from njdot.agg import (
    AASHTO_KEYS, CONDITIONS, VD_COLS, VEP_COLS, VICTIM_TYPES, VTC_COLS, load_combined, with_aashto_keys,
)
from njdot.makes import UNKNOWN, normalize_make
from njdot.paths import (
    AASHTO_SUPPLEMENTED_CRASHES, AASHTO_SUPPLEMENTED_VEHICLES, CRASHES_PQT, VEHICLES_PQT, WWW_DATA_DOT,
)

KEYS = ['year', 'month', 'cc', 'mc', 'severity']
DAY_TIME = ['year', 'month', 'day', 'hour']
DAY_KEYS = DAY_TIME + ['cc', 'severity']
SHORT = {'year': 'y', 'month': 'm', 'day': 'd', 'hour': 'h', 'cc': 'cc', 'mc': 'mc', 'severity': 's'}

# dim → val → the per-crash count column it sums.
DIMS: dict[str, dict[str, str]] = {
    'all': {'': 'n'},
    'total': {c: c for c in ['tk', 'ti', 'pk', 'pi', 'tv']},
    'victim': {c: c for c in VTC_COLS},
    'role': {vt: f'role_{vt}' for vt in VICTIM_TYPES},
    'damage': {c.removeprefix('vd'): c for c in VD_COLS},
    'departure': {c.removeprefix('vep'): c for c in VEP_COLS},
}
# Dims with day-level files (`d.parquet`): the crash and victim counts, not the vehicle facets.
DAY_DIMS = ['all', 'total', 'victim', 'role']
COLS = ['dim', 'val', 'cc', 'mc', 'y', 'm', 'd', 'h', 's', 'n', 'k']


def count_rows(df: pd.DataFrame, dims: dict[str, dict[str, str]] = DIMS, keys: list[str] = KEYS) -> pd.DataFrame:
    """Long rows at the finest level (`keys`), from one row per crash with the count columns `dims` name: for each
    value, `n` crashes with any (`> 0`) and `k` their sum. Only the crashes with any are grouped, value by value, so a
    sparse one (most victim conditions, at day and county level) costs little, and no all-zero rows are built."""
    frames = []
    for dim, vals in dims.items():
        for val, col in vals.items():
            x = df.loc[df[col] > 0, keys + [col]]
            g = x.groupby(keys, observed=True, dropna=False)[col].agg(n='size', k='sum').reset_index()
            g.insert(0, 'dim', dim)
            g.insert(len(keys) + 1, 'val', val)
            frames.append(g)
    return pd.concat(frames, ignore_index=True)


def make_names(make: pd.Series) -> pd.Categorical:
    """Raw `make` values → names (`normalize_make`), normalizing each distinct value once. Null → `UNKNOWN`."""
    make = make.astype('category')
    names = [normalize_make(raw) for raw in make.cat.categories]
    vals = sorted(set(names) | {UNKNOWN})
    idx = {v: i for i, v in enumerate(vals)}
    to_val = np.array([idx[n] for n in names] + [idx[UNKNOWN]], dtype='int16')  # last: null `make` (code -1)
    return pd.Categorical.from_codes(to_val[make.cat.codes.to_numpy()], categories=vals)


def make_rows(df: pd.DataFrame, vehicles_path: Path, aashto_vehicles_path: Path | None = None) -> pd.DataFrame:
    """Long `make` rows at the finest level. A legacy crash's vehicles are its legacy vehicle rows (by `crash_id`); an
    AASHTO crash's (no `crash_id`) are its rows in the AASHTO vehicles supplement (by `AASHTO_KEYS`, as `load_combined`
    joins their damage tiers). Each counts under its normalized make. A crash with vehicles but no vehicle rows puts its
    vehicle count (the damage total) under `Unknown`. So the makes sum to the same vehicles as `damage`."""
    # 12M rows, 215k distinct strings: read `make` as a dictionary.
    v = pq.read_table(vehicles_path, columns=['crash_id', 'make'], read_dictionary=['make']).to_pandas()
    v['val'] = make_names(v['make'])
    per_id = v.groupby(['crash_id', 'val'], observed=True).size().rename('k').reset_index()

    # `i`: each crash's position in `df`. `listed`: `(i, val, k)`, the vehicles of crashes with vehicle rows.
    i = pd.RangeIndex(len(df), name='i')
    ids = df[['crash_id']].set_axis(i).dropna().astype('int64').reset_index()
    listed = [ids.merge(per_id, on='crash_id')[['i', 'val', 'k']]]
    if aashto_vehicles_path is not None and aashto_vehicles_path.exists():
        a = pd.read_parquet(aashto_vehicles_path, columns=AASHTO_KEYS + ['make'])
        a['val'] = make_names(a['make'])
        # Vehicles missing a key drop out here, as in `compute_aashto_vehicle_facets` (`groupby`'s `dropna`).
        per_key = with_aashto_keys(a).groupby(AASHTO_KEYS + ['val'], observed=True).size().rename('k').reset_index()
        aashto = df['crash_id'].isna().to_numpy()
        keys = with_aashto_keys(df.loc[aashto, AASHTO_KEYS].set_axis(i[aashto])).reset_index()
        listed.append(keys.merge(per_key, on=AASHTO_KEYS)[['i', 'val', 'k']])
    listed = pd.concat(listed, ignore_index=True)
    listed['val'] = listed['val'].astype(str)

    vehicles = df[VD_COLS].sum(axis=1).set_axis(i)
    unlisted = vehicles[~i.isin(listed['i']) & (vehicles > 0)]
    unlisted = pd.DataFrame({'i': unlisted.index, 'val': UNKNOWN, 'k': unlisted.to_numpy()})
    rows = pd.concat([listed, unlisted], ignore_index=True).join(df[KEYS].set_axis(i), on='i')
    out = rows.groupby(KEYS + ['val'], observed=True, dropna=False).agg(n=('k', 'size'), k=('k', 'sum')).reset_index()
    out.insert(0, 'dim', 'make')
    return out


def with_roles(df: pd.DataFrame) -> pd.DataFrame:
    """Add each crash's people per role (`role_d` …), summed over conditions."""
    df = df.copy()
    for vt in VICTIM_TYPES:
        df[f'role_{vt}'] = df[[f'{vt}{c}' for c in CONDITIONS]].sum(axis=1)
    return df


def finish(long: pd.DataFrame, place: list[str], time: list[str] = ['year', 'month']) -> pd.DataFrame:
    """Sum `long` (finest-level rows) to `place` (`[]`, `['cc']` or `['cc', 'mc']`) and `time` (`['year', 'month']`,
    or with `'day', 'hour'`), short names, sorted, typed. Rows missing a key of this level drop out here, as in the
    wide files: a crash with no municipality counts toward its county and the state."""
    keys = ['dim', 'val'] + place + time + ['severity']
    g = long.groupby(keys, observed=True)[['n', 'k']].sum().reset_index().rename(columns=SHORT)
    g = g.sort_values([SHORT.get(c, c) for c in keys], kind='stable', ignore_index=True)
    types = {'y': 'int16', 'm': 'int8', 'd': 'int8', 'h': 'int8', 'cc': 'int8', 'mc': 'int16', 'n': 'int32', 'k': 'int32'}
    return g.astype({c: t for c, t in types.items() if c in g.columns})[[c for c in COLS if c in g.columns]]


def build_long(df: pd.DataFrame, vehicles_path: Path, aashto_vehicles_path: Path | None = None) -> pd.DataFrame:
    df = with_roles(df.reset_index(drop=True))
    long = pd.concat([count_rows(df), make_rows(df, vehicles_path, aashto_vehicles_path)], ignore_index=True)
    # Makes and damage tiers count the same vehicles.
    tot = long[long['dim'].isin(['make', 'damage'])].groupby('dim')['k'].sum()
    assert tot['make'] == tot['damage'], f'make vehicles {tot["make"]:,} != damage vehicles {tot["damage"]:,}'
    return long


def day_long(df: pd.DataFrame) -> pd.DataFrame:
    """Rows by day, hour and county (`DAY_KEYS`), for `DAY_DIMS`: `finish` them statewide or by county."""
    df = with_roles(df.reset_index(drop=True))
    dt = pd.to_datetime(df['dt'])
    df['day'], df['hour'] = dt.dt.day, dt.dt.hour
    return count_rows(df, {d: DIMS[d] for d in DAY_DIMS}, DAY_KEYS)


def day_rows(df: pd.DataFrame, place: list[str] = []) -> pd.DataFrame:
    """Rows by day and hour, statewide (`place=[]`) or by county (`['cc']`), for `DAY_DIMS`."""
    return finish(day_long(df), place, DAY_TIME)


def write(df: pd.DataFrame, path: Path):
    path.parent.mkdir(parents=True, exist_ok=True)
    df.to_parquet(path, index=False, compression='snappy', row_group_size=1 << 16)


def read(cube_dir: Path, rel: str) -> pd.DataFrame:
    """One level's rows (`rel`: `s.parquet`, `cc.parquet` or `mc/<cc>.parquet`), every dim, with a `dim` column."""
    parts = [pd.read_parquet(p).assign(dim=p.relative_to(cube_dir).parts[0]) for p in sorted(cube_dir.glob(f'*/{rel}'))]
    return pd.concat(parts, ignore_index=True)


@click.group('cube')
def cube():
    """Long-format crash counts (`specs/data-cube.md`)."""


@cube.command('build')
@click.option('-A', '--aashto-input', default=AASHTO_SUPPLEMENTED_CRASHES, help='AASHTO crashes parquet')
@click.option('-i', '--input', 'input_path', default=CRASHES_PQT, help='Legacy crashes parquet')
@click.option('-o', '--output-dir', default=f'{WWW_DATA_DOT}/cube', help='Output directory')
@click.option('-v', '--vehicles', 'vehicles_path', default=VEHICLES_PQT, help='Legacy vehicles parquet')
@click.option('-V', '--aashto-vehicles', 'aashto_vehicles_path', default=AASHTO_SUPPLEMENTED_VEHICLES, help='AASHTO vehicles supplement parquet')
def build(aashto_input: str, input_path: str, output_dir: str, vehicles_path: str, aashto_vehicles_path: str):
    """Write the long-format files."""
    df = load_combined(Path(input_path), Path(aashto_input), Path(vehicles_path), Path(aashto_vehicles_path))
    long = build_long(df, Path(vehicles_path), Path(aashto_vehicles_path))
    out = Path(output_dir)
    if out.exists():
        rmtree(out)
    day = day_long(df)
    levels = {'s.parquet': finish(long, []), 'cc.parquet': finish(long, ['cc']), 'd.parquet': finish(day, [], DAY_TIME)}
    for cc, g in finish(long, ['cc', 'mc']).groupby('cc'):
        levels[f'mc/{cc}.parquet'] = g.drop(columns='cc')
    for cc, g in finish(day, ['cc'], DAY_TIME).groupby('cc'):
        levels[f'd/{cc}.parquet'] = g.drop(columns='cc')
    for rel, rows in levels.items():
        for dim, g in rows.groupby('dim', sort=True):
            write(g.drop(columns='dim').reset_index(drop=True), out / dim / rel)
    for d in sorted(out.iterdir()):
        files = list(d.rglob('*.parquet'))
        rows = sum(pq.read_metadata(f).num_rows for f in files)
        print(f'  {d}: {len(files)} files, {rows:,} rows, {sum(f.stat().st_size for f in files) / 1024:,.0f} KB')


# Wide column → (dim, val, measure).
WIDE = {
    'n': ('all', '', 'k'),
    **{c: ('total', c, 'k') for c in ['tk', 'ti', 'pk', 'pi', 'tv']},
    **{c: ('victim', c, 'k') for c in VTC_COLS},
    **{c: ('damage', c.removeprefix('vd'), 'k') for c in VD_COLS},
    **{c: ('departure', c.removeprefix('vep'), 'k') for c in VEP_COLS},
    **{f'n_{vt}': ('role', vt, 'n') for vt in ['d', 'o', 'p', 'b']},
}


def to_wide(long: pd.DataFrame, keys: list[str]) -> pd.DataFrame:
    """The wide columns `WIDE` names, from long rows."""
    parts = []
    for col, (dim, val, measure) in WIDE.items():
        x = long[(long['dim'] == dim) & (long['val'] == val)]
        parts.append(x.set_index(keys)[measure].rename(col))
    return pd.concat(parts, axis=1).fillna(0).astype('int64')


def diff(long: pd.DataFrame, wide: pd.DataFrame, keys: list[str]) -> list[str]:
    """Mismatches between long rows and a wide file, as `col: n rows` lines (none: they agree)."""
    a = to_wide(long, keys)
    b = wide.set_index(keys)
    idx = a.index.union(b.index)
    out = []
    for col in WIDE:
        x = a[col].reindex(idx, fill_value=0)
        y = b[col].reindex(idx, fill_value=0).astype('int64') if col in b.columns else pd.Series(0, index=idx)
        bad = (x != y).sum()
        if bad:
            out.append(f'{col}: {bad} rows (long {x.sum():,}, wide {y.sum():,})')
    return out


@cube.command('check')
@click.option('-c', '--cube-dir', default=f'{WWW_DATA_DOT}/cube', help='Long-format files')
@click.option('-w', '--wide-dir', default=WWW_DATA_DOT, help='Wide files (`yms`, `ymccs`, `ymccmcs/`)')
def check(cube_dir: str, wide_dir: str):
    """Check the long files against the wide ones: every wide column, every row."""
    c, w = Path(cube_dir), Path(wide_dir)
    ccs = sorted({p.name for p in c.glob('*/mc/*.parquet')}, key=lambda n: int(n.removesuffix('.parquet')))
    pairs = [('s.parquet', w / 'yms.parquet', ['y', 'm', 's']), ('cc.parquet', w / 'ymccs.parquet', ['y', 'm', 'cc', 's'])]
    pairs += [(f'mc/{n}', w / 'ymccmcs' / n, ['y', 'm', 'mc', 's']) for n in ccs]
    failed = 0
    for rel, wp, keys in pairs:
        bad = diff(read(c, rel), pd.read_parquet(wp), keys)
        print(f'{c}/*/{rel} vs {wp}: ' + ('ok' if not bad else '; '.join(bad)))
        failed += bool(bad)
    bad = day_diff(read(c, 'd.parquet'), read(c, 's.parquet'))
    print(f'{c}/*/d.parquet vs s.parquet: ' + ('ok' if not bad else '; '.join(bad)))
    failed += bool(bad)
    dccs = sorted({p.name for p in c.glob('*/d/*.parquet')}, key=lambda n: int(n.removesuffix('.parquet')))
    county_days = pd.concat([read(c, f'd/{n}').assign(cc=int(n.removesuffix('.parquet'))) for n in dccs], ignore_index=True)
    bad = day_diff(county_days, read(c, 'cc.parquet'), ['cc'])
    print(f'{c}/*/d/<cc>.parquet ({len(dccs)} counties) vs cc.parquet: ' + ('ok' if not bad else '; '.join(bad)))
    failed += bool(bad)
    if failed:
        raise click.ClickException(f'{failed} of {len(pairs) + 2} checks disagree')


def day_diff(day: pd.DataFrame, month: pd.DataFrame, place: list[str] = []) -> list[str]:
    """Mismatches between the day-level rows, summed to months, and the month rows of the same dims and place
    (statewide, or `['cc']`), as `dim: n rows` lines (none: they agree)."""
    keys = ['dim', 'val'] + place + ['y', 'm', 's']
    a = day.groupby(keys)[['n', 'k']].sum()
    b = month[month['dim'].isin(DAY_DIMS)].set_index(keys)[['n', 'k']]
    idx = a.index.union(b.index)
    a, b = a.reindex(idx, fill_value=0), b.reindex(idx, fill_value=0)
    bad = (a != b).any(axis=1)
    return [f'{dim}: {n} rows' for dim, n in bad[bad].groupby(level='dim').size().items()]
