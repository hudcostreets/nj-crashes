"""`njdot cube`: long-format counts from per-crash rows, and the check against the wide files."""
import pandas as pd

import pytest

from njdot.agg import VD_COLS, VEP_COLS, VTC_COLS, load_crashes
from njdot.cube import build_long, day_diff, day_rows, diff, finish, make_rows
from njdot.makes import normalize_make

ZERO = {c: 0 for c in ['n', 'tk', 'ti', 'pk', 'pi', 'tv'] + VTC_COLS + VD_COLS + VEP_COLS}


def crash(crash_id, case, year, month, cc, mc, severity, **counts):
    return {
        'crash_id': crash_id, 'case': case, 'year': year, 'month': month, 'cc': cc, 'mc': mc, 'severity': severity,
        **ZERO, 'n': 1, **counts,
    }


# A: legacy fatal crash, a pedestrian killed by one of two cars. B: legacy property-damage crash. C: AASHTO injury crash
# (no `crash_id`) with no AASHTO vehicle rows, so its two vehicles' make is unknown. D: legacy, no municipality: counts
# toward its county and the state only. E: AASHTO property-damage crash with three vehicle rows.
CRASHES = pd.DataFrame([
    crash(0, 'A1', 2020, 1, 19, 1, 'f', tk=1, pk=1, tv=2, pf=1, dn=2, vdm=1, vdx=1, vept=2),
    crash(1, 'B1', 2020, 1, 19, 1, 'p', tv=1, dn=1, vdn=1, vepd=1),
    crash(None, 'C1', 2024, 3, 19, 2, 'i', ti=2, tv=2, dm=1, om=1, vdu=2, vepu=2),
    crash(3, 'D1', 2020, 1, 19, None, 'p', tv=1, dn=1, vdu=1, vepd=1),
    crash(None, 'E1', 2024, 4, 19, 2, 'p', tv=3, dn=3, vdn=1, vdm=1, vdu=1, vepd=3),
]).assign(dt=pd.to_datetime(['2020-01-05 17:30', '2020-01-05 08:10', '2024-03-10 23:59', '2020-01-20 17:05', '2024-04-01 00:15']))
VEHICLES = pd.DataFrame({'crash_id': [0, 0, 1], 'make': ['TOY CAM', 'HONDA', 'XYZ']})
# `njdot aashto vehicles`: keyed by `(year, cc, mc, case)`, `cc` / `mc` as floats. E's three (one with AASHTO's "None"
# placeholder, one cut to 7 letters); a 2023 "C1" (not C: another year); "X9" (no such crash).
AASHTO_VEHICLES = pd.DataFrame({
    'year': pd.Series([2024, 2024, 2024, 2023, 2024], dtype='int32'),
    'cc': [19.0, 19.0, 19.0, 19.0, 19.0],
    'mc': [2.0, 2.0, 2.0, 2.0, 2.0],
    'case': ['E1', 'E1', 'E1', 'C1', 'X9'],
    'make': ['HONDA', 'None', 'CHEVROL', 'TOYOTA', 'FORD'],
})


def write_vehicles(tmp_path) -> tuple:
    VEHICLES.to_parquet(tmp_path / 'v.parquet')
    AASHTO_VEHICLES.to_parquet(tmp_path / 'av.parquet')
    return tmp_path / 'v.parquet', tmp_path / 'av.parquet'


def rows(df: pd.DataFrame, dim: str) -> list[tuple]:
    return [tuple(r) for r in df[df['dim'] == dim].drop(columns='dim').itertuples(index=False)]


def test_makes():
    raw = ['HONDA ACCORD', 'MER BENZ', 'MERC SABLE', 'M B', 'TOY CAM', 'B.M.W.', 'land rover', 'STR SL2', 'ZZZ', '0', '', None]
    assert [normalize_make(m) for m in raw] == [
        'Honda', 'Mercedes-Benz', 'Mercury', 'Mercedes-Benz', 'Toyota', 'BMW', 'Land Rover', 'Saturn', 'Other',
        'Unknown', 'Unknown', 'Unknown',
    ]


def test_aashto_makes():
    """AASHTO's `Vehicle Make`: its "None" placeholder, misspelled "UNKNOWN"s, NCIC-style codes, 7-letter cuts."""
    raw = [
        'None', 'UNKOWN', 'Uknown', 'LEXS', 'SUBU', 'CHEVROL', 'MITSUBI', 'INTERNA', 'RANGE ROVER', 'RIVIAN',
        'MOTOR COACH INDUSTRIES', 'AMF (HARLEY DAVIDSON)', 'GENERAL MOTORS',
    ]
    assert [normalize_make(m) for m in raw] == [
        'Unknown', 'Unknown', 'Unknown', 'Lexus', 'Subaru', 'Chevrolet', 'Mitsubishi', 'International', 'Land Rover',
        'Rivian', 'MCI', 'Harley-Davidson', 'Other',
    ]


def records(df: pd.DataFrame) -> list[tuple]:
    """Rows as tuples, nulls as `None` (so they compare equal)."""
    return [tuple(r) for r in df.astype(object).where(df.notna(), None).itertuples(index=False)]


def test_make_rows(tmp_path):
    """Legacy crashes' makes come from legacy vehicle rows (by `crash_id`), AASHTO crashes' from AASHTO vehicle rows (by
    `(year, cc, mc, case)`); a crash with vehicles but no rows puts them all under `Unknown`."""
    v, av = write_vehicles(tmp_path)
    # (dim, year, month, cc, mc, severity, val, n, k)
    assert records(make_rows(CRASHES, v, av)) == [
        ('make', 2020, 1, 19, 1, 'f', 'Honda', 1, 1),
        ('make', 2020, 1, 19, 1, 'f', 'Toyota', 1, 1),
        ('make', 2020, 1, 19, 1, 'p', 'Other', 1, 1),
        ('make', 2020, 1, 19, None, 'p', 'Unknown', 1, 1),
        ('make', 2024, 3, 19, 2, 'i', 'Unknown', 1, 2),
        ('make', 2024, 4, 19, 2, 'p', 'Chevrolet', 1, 1),
        ('make', 2024, 4, 19, 2, 'p', 'Honda', 1, 1),
        ('make', 2024, 4, 19, 2, 'p', 'Unknown', 1, 1),
    ]
    # Without the AASHTO vehicles, E's three are `Unknown` too.
    assert records(make_rows(CRASHES, v)) == [
        ('make', 2020, 1, 19, 1, 'f', 'Honda', 1, 1),
        ('make', 2020, 1, 19, 1, 'f', 'Toyota', 1, 1),
        ('make', 2020, 1, 19, 1, 'p', 'Other', 1, 1),
        ('make', 2020, 1, 19, None, 'p', 'Unknown', 1, 1),
        ('make', 2024, 3, 19, 2, 'i', 'Unknown', 1, 2),
        ('make', 2024, 4, 19, 2, 'p', 'Unknown', 1, 3),
    ]


def test_long(tmp_path):
    long = build_long(CRASHES, *write_vehicles(tmp_path))

    state = finish(long, [])
    # (val, y, m, s, n, k)
    assert rows(state, 'all') == [
        ('', 2020, 1, 'f', 1, 1), ('', 2020, 1, 'p', 2, 2), ('', 2024, 3, 'i', 1, 1), ('', 2024, 4, 'p', 1, 1),
    ]
    assert rows(state, 'role') == [
        ('d', 2020, 1, 'f', 1, 2), ('d', 2020, 1, 'p', 2, 2), ('d', 2024, 3, 'i', 1, 1), ('d', 2024, 4, 'p', 1, 3),
        ('o', 2024, 3, 'i', 1, 1),
        ('p', 2020, 1, 'f', 1, 1),
    ]
    assert rows(state, 'damage') == [
        ('m', 2020, 1, 'f', 1, 1), ('m', 2024, 4, 'p', 1, 1),
        ('n', 2020, 1, 'p', 1, 1), ('n', 2024, 4, 'p', 1, 1),
        ('u', 2020, 1, 'p', 1, 1), ('u', 2024, 3, 'i', 1, 2), ('u', 2024, 4, 'p', 1, 1),
        ('x', 2020, 1, 'f', 1, 1),
    ]
    # D has no vehicle rows: its one vehicle (as damage counts it) is `Unknown`, as are C's two. E's "None" is too.
    assert rows(state, 'make') == [
        ('Chevrolet', 2024, 4, 'p', 1, 1),
        ('Honda', 2020, 1, 'f', 1, 1), ('Honda', 2024, 4, 'p', 1, 1),
        ('Other', 2020, 1, 'p', 1, 1),
        ('Toyota', 2020, 1, 'f', 1, 1),
        ('Unknown', 2020, 1, 'p', 1, 1), ('Unknown', 2024, 3, 'i', 1, 2), ('Unknown', 2024, 4, 'p', 1, 1),
    ]
    assert rows(state, 'total') == [
        ('pk', 2020, 1, 'f', 1, 1),
        ('ti', 2024, 3, 'i', 1, 2),
        ('tk', 2020, 1, 'f', 1, 1),
        ('tv', 2020, 1, 'f', 1, 2), ('tv', 2020, 1, 'p', 2, 2), ('tv', 2024, 3, 'i', 1, 2), ('tv', 2024, 4, 'p', 1, 3),
    ]

    # Municipalities: D (no `mc`) drops out.
    muni = finish(long, ['cc', 'mc'])
    # (val, cc, mc, y, m, s, n, k)
    assert rows(muni, 'all') == [
        ('', 19, 1, 2020, 1, 'f', 1, 1), ('', 19, 1, 2020, 1, 'p', 1, 1),
        ('', 19, 2, 2024, 3, 'i', 1, 1), ('', 19, 2, 2024, 4, 'p', 1, 1),
    ]


def test_check(tmp_path):
    state = finish(build_long(CRASHES, *write_vehicles(tmp_path)), [])
    keys = ['y', 'm', 's']
    wide = pd.DataFrame([
        {'y': 2020, 'm': 1, 's': 'f', 'n': 1, 'tk': 1, 'pk': 1, 'tv': 2, 'pf': 1, 'dn': 2, 'vdm': 1, 'vdx': 1, 'vept': 2, 'n_d': 1, 'n_p': 1},
        {'y': 2020, 'm': 1, 's': 'p', 'n': 2, 'tv': 2, 'dn': 2, 'vdn': 1, 'vdu': 1, 'vepd': 2, 'n_d': 2},
        {'y': 2024, 'm': 3, 's': 'i', 'n': 1, 'ti': 2, 'tv': 2, 'dm': 1, 'om': 1, 'vdu': 2, 'vepu': 2, 'n_d': 1, 'n_o': 1},
        {'y': 2024, 'm': 4, 's': 'p', 'n': 1, 'tv': 3, 'dn': 3, 'vdn': 1, 'vdm': 1, 'vdu': 1, 'vepd': 3, 'n_d': 1},
    ]).fillna(0)
    assert diff(state, wide, keys) == []
    wide.loc[0, 'n_p'] = 0
    wide.loc[2, 'vdu'] = 3
    assert diff(state, wide, keys) == ['vdu: 1 rows (long 4, wide 5)', 'n_p: 1 rows (long 1, wide 0)']


def test_day_rows(tmp_path):
    day = day_rows(CRASHES)
    assert sorted(day['dim'].unique()) == ['all', 'role', 'total', 'victim']
    # (val, y, m, d, h, s, n, k): D (no municipality) still counts statewide.
    assert rows(day, 'all') == [
        ('', 2020, 1, 5, 8, 'p', 1, 1), ('', 2020, 1, 5, 17, 'f', 1, 1), ('', 2020, 1, 20, 17, 'p', 1, 1),
        ('', 2024, 3, 10, 23, 'i', 1, 1), ('', 2024, 4, 1, 0, 'p', 1, 1),
    ]
    assert rows(day, 'role') == [
        ('d', 2020, 1, 5, 8, 'p', 1, 1), ('d', 2020, 1, 5, 17, 'f', 1, 2), ('d', 2020, 1, 20, 17, 'p', 1, 1),
        ('d', 2024, 3, 10, 23, 'i', 1, 1), ('d', 2024, 4, 1, 0, 'p', 1, 3),
        ('o', 2024, 3, 10, 23, 'i', 1, 1),
        ('p', 2020, 1, 5, 17, 'f', 1, 1),
    ]
    assert rows(day, 'victim') == [
        ('dm', 2024, 3, 10, 23, 'i', 1, 1),
        ('dn', 2020, 1, 5, 8, 'p', 1, 1), ('dn', 2020, 1, 5, 17, 'f', 1, 2), ('dn', 2020, 1, 20, 17, 'p', 1, 1),
        ('dn', 2024, 4, 1, 0, 'p', 1, 3),
        ('om', 2024, 3, 10, 23, 'i', 1, 1),
        ('pf', 2020, 1, 5, 17, 'f', 1, 1),
    ]

    state = finish(build_long(CRASHES, *write_vehicles(tmp_path)), [])
    assert day_diff(day, state) == []
    day.loc[(day['dim'] == 'all') & (day['h'] == 8), 'n'] = 2
    day.loc[(day['dim'] == 'victim') & (day['val'] == 'pf'), 'k'] = 0
    assert day_diff(day, state) == ['all: 1 rows', 'victim: 1 rows']


def test_county_day_rows(tmp_path):
    # B in another county (20)
    crashes = CRASHES.assign(cc=[19, 20, 19, 19, 19])
    day = day_rows(crashes, ['cc'])
    # (val, cc, y, m, d, h, s, n, k)
    assert rows(day, 'all') == [
        ('', 19, 2020, 1, 5, 17, 'f', 1, 1), ('', 19, 2020, 1, 20, 17, 'p', 1, 1),
        ('', 19, 2024, 3, 10, 23, 'i', 1, 1), ('', 19, 2024, 4, 1, 0, 'p', 1, 1),
        ('', 20, 2020, 1, 5, 8, 'p', 1, 1),
    ]
    county = finish(build_long(crashes, *write_vehicles(tmp_path)), ['cc'])
    assert day_diff(day, county, ['cc']) == []
    day.loc[(day['dim'] == 'total') & (day['cc'] == 20), 'cc'] = 19
    assert day_diff(day, county, ['cc']) == ['total: 2 rows']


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
