"""`njdot cube`: long-format counts from per-crash rows, and the check against the wide files."""
import pandas as pd

import pytest

from njdot.agg import VD_COLS, VEP_COLS, VTC_COLS, load_crashes
from njdot.cube import build_long, diff, finish
from njdot.makes import normalize_make

ZERO = {c: 0 for c in ['n', 'tk', 'ti', 'pk', 'pi', 'tv'] + VTC_COLS + VD_COLS + VEP_COLS}


def crash(crash_id, year, month, cc, mc, severity, **counts):
    return {'crash_id': crash_id, 'year': year, 'month': month, 'cc': cc, 'mc': mc, 'severity': severity, **ZERO, 'n': 1, **counts}


# A: legacy fatal crash, a pedestrian killed by one of two cars. B: legacy property-damage crash. C: AASHTO injury crash
# (no `crash_id`, so no make). D: legacy, no municipality: counts toward its county and the state only.
CRASHES = pd.DataFrame([
    crash(0, 2020, 1, 19, 1, 'f', tk=1, pk=1, tv=2, pf=1, dn=2, vdm=1, vdx=1, vept=2),
    crash(1, 2020, 1, 19, 1, 'p', tv=1, dn=1, vdn=1, vepd=1),
    crash(None, 2024, 3, 19, 2, 'i', ti=2, tv=2, dm=1, om=1, vdu=2, vepu=2),
    crash(3, 2020, 1, 19, None, 'p', tv=1, dn=1, vdu=1, vepd=1),
])
VEHICLES = pd.DataFrame({'crash_id': [0, 0, 1], 'make': ['TOY CAM', 'HONDA', 'XYZ']})


def rows(df: pd.DataFrame, dim: str) -> list[tuple]:
    return [tuple(r) for r in df[df['dim'] == dim].drop(columns='dim').itertuples(index=False)]


def test_makes():
    raw = ['HONDA ACCORD', 'MER BENZ', 'MERC SABLE', 'M B', 'TOY CAM', 'B.M.W.', 'land rover', 'STR SL2', 'ZZZ', '0', '', None]
    assert [normalize_make(m) for m in raw] == [
        'Honda', 'Mercedes-Benz', 'Mercury', 'Mercedes-Benz', 'Toyota', 'BMW', 'Land Rover', 'Saturn', 'Other',
        'Unknown', 'Unknown', 'Unknown',
    ]


def test_long(tmp_path):
    VEHICLES.to_parquet(tmp_path / 'v.parquet')
    long = build_long(CRASHES, tmp_path / 'v.parquet')

    state = finish(long, [])
    # (val, y, m, s, n, k)
    assert rows(state, 'all') == [('', 2020, 1, 'f', 1, 1), ('', 2020, 1, 'p', 2, 2), ('', 2024, 3, 'i', 1, 1)]
    assert rows(state, 'role') == [
        ('d', 2020, 1, 'f', 1, 2), ('d', 2020, 1, 'p', 2, 2), ('d', 2024, 3, 'i', 1, 1),
        ('o', 2024, 3, 'i', 1, 1),
        ('p', 2020, 1, 'f', 1, 1),
    ]
    assert rows(state, 'damage') == [
        ('m', 2020, 1, 'f', 1, 1),
        ('n', 2020, 1, 'p', 1, 1),
        ('u', 2020, 1, 'p', 1, 1), ('u', 2024, 3, 'i', 1, 2),
        ('x', 2020, 1, 'f', 1, 1),
    ]
    # D has no vehicle rows: its one vehicle (as damage counts it) is `Unknown`, as are C's two.
    assert rows(state, 'make') == [
        ('Honda', 2020, 1, 'f', 1, 1),
        ('Other', 2020, 1, 'p', 1, 1),
        ('Toyota', 2020, 1, 'f', 1, 1),
        ('Unknown', 2020, 1, 'p', 1, 1), ('Unknown', 2024, 3, 'i', 1, 2),
    ]
    assert rows(state, 'total') == [
        ('pk', 2020, 1, 'f', 1, 1),
        ('ti', 2024, 3, 'i', 1, 2),
        ('tk', 2020, 1, 'f', 1, 1),
        ('tv', 2020, 1, 'f', 1, 2), ('tv', 2020, 1, 'p', 2, 2), ('tv', 2024, 3, 'i', 1, 2),
    ]

    # Municipalities: D (no `mc`) drops out.
    muni = finish(long, ['cc', 'mc'])
    # (val, cc, mc, y, m, s, n, k)
    assert rows(muni, 'all') == [('', 19, 1, 2020, 1, 'f', 1, 1), ('', 19, 1, 2020, 1, 'p', 1, 1), ('', 19, 2, 2024, 3, 'i', 1, 1)]


def test_check(tmp_path):
    VEHICLES.to_parquet(tmp_path / 'v.parquet')
    state = finish(build_long(CRASHES, tmp_path / 'v.parquet'), [])
    keys = ['y', 'm', 's']
    wide = pd.DataFrame([
        {'y': 2020, 'm': 1, 's': 'f', 'n': 1, 'tk': 1, 'pk': 1, 'tv': 2, 'pf': 1, 'dn': 2, 'vdm': 1, 'vdx': 1, 'vept': 2, 'n_d': 1, 'n_p': 1},
        {'y': 2020, 'm': 1, 's': 'p', 'n': 2, 'tv': 2, 'dn': 2, 'vdn': 1, 'vdu': 1, 'vepd': 2, 'n_d': 2},
        {'y': 2024, 'm': 3, 's': 'i', 'n': 1, 'ti': 2, 'tv': 2, 'dm': 1, 'om': 1, 'vdu': 2, 'vepu': 2, 'n_d': 1, 'n_o': 1},
    ]).fillna(0)
    assert diff(state, wide, keys) == []
    wide.loc[0, 'n_p'] = 0
    wide.loc[2, 'vdu'] = 3
    assert diff(state, wide, keys) == ['vdu: 1 rows (long 3, wide 4)', 'n_p: 1 rows (long 1, wide 0)']


@pytest.mark.parametrize('id_as_index', [True, False])
def test_load_crashes_id(tmp_path, id_as_index):
    """The pipeline's `crashes.parquet` stores `id` as the pandas index; a DuckDB extract stores it as a column. Both
    load indexed by `id`, with `crash_id` == `id`."""
    df = pd.DataFrame({
        'id': [5, 7], 'year': [2020, 2021], 'cc': [19, 19], 'mc': [1, 2], 'case': ['a', 'b'],
        'dt': pd.to_datetime(['2020-01-02', '2021-03-04']), 'severity': ['p', 'i'],
        'tk': [0, 0], 'ti': [0, 1], 'pk': [0, 0], 'pi': [0, 0], 'tv': [1, 2],
    })
    path = tmp_path / 'crashes.parquet'
    (df.set_index('id') if id_as_index else df).to_parquet(path)
    loaded = load_crashes(path)
    assert loaded.index.tolist() == [5, 7]
    assert loaded['crash_id'].tolist() == [5, 7]
    assert loaded['month'].tolist() == [1, 3]
