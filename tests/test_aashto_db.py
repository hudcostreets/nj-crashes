"""AASHTO (2024+) rows for the crash-level DBs (`njdot/aashto/to_njdot_db.py`):
the id scheme, the column mapping on a tiny fixture, and appending them to the
legacy rows without changing those (`sql.write(appends=…)`, `check_appendable`).
"""
import sqlite3

import numpy as np
import pandas as pd
import pytest

from nj_crashes.utils import sql
from njdot.aashto import to_njdot_db as m
from njdot.aashto.to_njdot_db import (
    ID_BASE,
    SCHEMAS,
    assign_ids,
    build,
    check_appendable,
    code,
    key_id,
    resolve_crashes,
)
from njdot.load import CRASH_IDXS

LOOKUP = {('Hudson', 'Hoboken'): (9, 5), ('Mercer', 'Princeton'): (11, 14)}

# Base AASHTO crash (all strings, like `normalize.py`'s output)
CRASH = {
    'crash_id': '500', 'Case Number': '24-001', 'County': 'Hudson', 'Municipality': 'Hoboken City',
    'Date & Time of Crash': '2024-03-01T08:30:00.000',
    'Department ORI': 'NJ0090500', 'State Police Station': None,
    'Fatal Crash Indicator': 'Y', 'Crash Fatality Count': '1', 'Total Killed': '1', 'Total Injured': '1',
    'Total Pedestrians Killed': '1', 'Total Injured Pedestrians': '0', 'Total Vehicles': '1',
    'Latitude': '40.74', 'Longitude': '-74.03', 'Geopoint (Calculated)': '{"lon":-74.031,"lat":40.741}',
    'Unable to Geocode Crash': 'No', 'SRI': '00000009__', 'Milepost': '1.5', 'Route Number': '9',
    'Route Suffix': 'None', 'Street Name': 'Washington St', 'Intersect Street Name': 'Newark St',
    'Distance From Intersection (Ft)': '50', 'Direction From Intersection': 'North', 'Ramp': None,
    'Ramp Route Number': None, 'Speed Limit': '25', 'Intersection Speed Limit': '25',
    'Light Condition': 'Dark (street lights on, continuous)', 'Surface Condition': 'Wet',
    'Weather Condition': 'Rain', 'Crash Type': 'Pedestrian', 'Road System': 'Municipal',
    'Road Surface Type': 'Blacktop', 'Road Character - Grade': 'Level', 'Road Horizontal Alignment': 'Straight',
    'Road Median': 'None', 'At Intersection': 'Yes', 'Roadway Direction': 'North', 'Traffic Control Zone': 'None',
    'Alcohol Involved': 'No', 'Hazmat Involved': 'No', 'First Harmful Event': 'Pedestrian',
}
CRASHES = [
    # A: fatal pedestrian crash; shares B's natural key, with the higher Crash ID → "|1"
    CRASH,
    # B: State Police, property damage, couldn't be geocoded
    {
        **CRASH, 'crash_id': '100', 'Date & Time of Crash': '2024-03-01T23:05:00.000',
        'Department ORI': 'NJNSP0000', 'State Police Station': 'Newark',
        'Fatal Crash Indicator': 'N', 'Crash Fatality Count': '0', 'Total Killed': '0', 'Total Injured': '0',
        'Total Pedestrians Killed': '0', 'Unable to Geocode Crash': 'Yes', 'Route Number': None,
        'Route Suffix': 'A', 'Distance From Intersection (Ft)': '153150', 'Ramp': 'Yes', 'Ramp Route Number': '440',
        'Speed Limit': '0', 'Intersection Speed Limit': '0',
        'Crash Type': 'Non-Collision', 'Road Median': 'Barrier Median', 'Traffic Control Zone': 'Construction Zone',
        'At Intersection': 'No', 'Alcohol Involved': 'Yes', 'First Harmful Event': 'Pedacyclist',
    },
    # C: town in the wrong county (`AASHTO_NAME_ALIASES` → None): dropped, with its vehicle and person
    {**CRASH, 'crash_id': '700', 'County': 'Bergen', 'Municipality': 'Bayonne City'},
]
VEHICLE = {
    'crash_id': '500', 'vehicle_index': 0, 'Unit Type': 'Vehicle', 'Vehicle Make': 'TOYOTA',
    'Vehicle Type': 'Sport Utility Vehicle', 'Vehicle Use': 'Personal', 'Direction of Travel': 'North',
    'Initial Impact': 'Front End', 'Most Harmful Event of Unit': 'Pedestrian',
    'Pre-Crash Action': 'Going Straight Ahead', 'Extent of Damage': 'Minor', 'Hit and Run': 'No',
    'Removed To': 'None', 'Alcohol Test Given': 'No;No', 'Alcohol Test Type': None,
}
VEHICLES = [
    VEHICLE,
    {**VEHICLE, 'vehicle_index': 1, 'Unit Type': 'Pedestrian'},  # not a DB vehicle
    {
        **VEHICLE, 'crash_id': '100', 'Vehicle Make': 'None', 'Vehicle Type': 'Unknown',
        'Vehicle Use': 'Business/Commerce', 'Direction of Travel': 'Not Applicable', 'Initial Impact': 'None Visible',
        'Most Harmful Event of Unit': 'Parked MV', 'Pre-Crash Action': 'Parked', 'Extent of Damage': 'Unknown',
        'Hit and Run': 'Yes', 'Removed To': 'ACME TOWING', 'Alcohol Test Given': 'Yes', 'Alcohol Test Type': 'Breath',
    },
    {**VEHICLE, 'crash_id': '700'},
]
PERSON = {
    'crash_id': '500', 'person_index': 0, 'vehicle_index': 0, 'Person Type': 'Driver',
    'Position in Vehicle': 'Driver', 'Ejection': 'Not Ejected', 'Severity Rating (Person)': 'Possible Injury (C)',
    'Age': '34', 'Sex': 'Female', 'Safety Equipment Used': 'Lap Belt & Harness',
    'Safety Equipment Available': 'Lap Belt & Harness',
}
PERSONS = [
    PERSON,
    {
        **PERSON, 'person_index': 1, 'Person Type': 'Passenger', 'Position in Vehicle': 'Bus Seating',
        'Ejection': 'Unknown', 'Severity Rating (Person)': None, 'Age': '0', 'Sex': 'Unknown',
        'Safety Equipment Used': 'Unknown', 'Safety Equipment Available': None,
    },
    {
        **PERSON, 'person_index': 2, 'vehicle_index': 1, 'Person Type': 'Pedestrian', 'Position in Vehicle': None,
        'Ejection': None, 'Severity Rating (Person)': 'Fatal Injury (K)', 'Age': '70', 'Sex': 'Male',
        'Safety Equipment Used': 'None', 'Safety Equipment Available': None,
    },
    # B's driver has no position (a "ghost" Driver → pos 0)
    {
        **PERSON, 'crash_id': '100', 'Position in Vehicle': None, 'Severity Rating (Person)': 'No Apparent Injury (O)',
        'Age': '45', 'Sex': 'Male',
    },
    {**PERSON, 'crash_id': '700'},
]

KEY_B = '9|5|24-001|2024-03-01'
KEY_A = '9|5|24-001|2024-03-01|1'
ID_A = 6668428721203933
ID_B = 6587105216185776


def frames(year=2024):
    crashes = resolve_crashes(pd.DataFrame(CRASHES), year, LOOKUP)
    crashes['id'] = assign_ids(crashes['ck'])
    vehicles = pd.DataFrame(VEHICLES).assign(year=year)
    persons = pd.DataFrame(PERSONS).assign(year=year)
    return crashes, vehicles, persons


def tbl(name):
    crashes, vehicles, persons = frames()
    return build(name, crashes, vehicles=vehicles, persons=persons)


def test_key_id_golden():
    # The hash is the id: changing it would renumber every AASHTO row.
    assert [key_id(k) for k in [KEY_B, KEY_A, '11|14|X1|2025-07-04']] == [ID_B, ID_A, 8213351112294583]
    assert ID_BASE == 2 ** 52


def test_assign_ids_range_and_order_independence():
    keys = pd.Series([f'k{i}' for i in range(1000)], index=range(5000, 6000))
    ids = assign_ids(keys)
    assert ids.index.tolist() == keys.index.tolist()
    assert ids.dtype == np.dtype('int64')
    assert ids.is_unique
    assert ((ids >= 2 ** 52) & (ids < 2 ** 53)).all()
    shuffled = keys.sample(frac=1, random_state=0)
    assert assign_ids(shuffled).sort_index().tolist() == ids.tolist()


def test_assign_ids_collisions_probe_in_key_order(monkeypatch):
    # Force collisions: every key hashes to the top of the range, so the
    # sorted-first key keeps it and the rest wrap around to the bottom.
    top = 2 ** 53 - 1
    monkeypatch.setattr(m, 'key_id', lambda key: top)
    ids = assign_ids(pd.Series(['b', 'c', 'a']))
    assert ids.tolist() == [2 ** 52, 2 ** 52 + 1, top]


def test_assign_ids_rejects_duplicates():
    with pytest.raises(ValueError, match=r"2 duplicate keys, e.g. \['a'\]"):
        assign_ids(pd.Series(['a', 'a', 'b']))


def test_resolve_crashes_keys_and_drops():
    crashes, _, _ = frames()
    assert crashes[['crash_id', 'cc', 'mc', 'case', 'ck']].values.tolist() == [
        ['500', 9, 5, '24-001', KEY_A],
        ['100', 9, 5, '24-001', KEY_B],
    ]
    assert crashes['id'].tolist() == [ID_A, ID_B]


def test_crash_ids_dont_depend_on_crash_id_values():
    # Re-downloads renumber `Crash ID`; ids only move between rows sharing a natural key.
    renumbered = [{**c, 'crash_id': str(int(c['crash_id']) + 7_000_000)} for c in CRASHES]
    crashes = resolve_crashes(pd.DataFrame(renumbered), 2024, LOOKUP)
    assert assign_ids(crashes['ck']).tolist() == [ID_A, ID_B]


def test_crashes_columns():
    c = tbl('crashes')
    assert c.index.tolist() == [ID_A, ID_B]
    assert c.index.name == 'id'
    assert {col: str(dt) for col, dt in c.dtypes.items()} == SCHEMAS['crashes']
    na = pd.NA
    cols = {
        'year': ([2024, 2024], 'int32'),
        'cc': ([9, 9], 'int8'),
        'mc': ([5.0, 5.0], 'float64'),
        'case': (['24-001', '24-001'], 'object'),
        'dt': (pd.to_datetime(['2024-03-01 08:30', '2024-03-01 23:05']), 'datetime64[us]'),
        'mc_dot': ([5, 5], 'int8'),
        'pdc': ([None, '02'], 'object'),
        'pdn': ([None, 'New Jersey State Police'], 'object'),
        'station': ([None, 'Newark'], 'object'),
        'tk0': ([1, 0], 'int8'),
        'severity': (['f', 'p'], 'object'),
        'Intersection': (['I', 'B'], 'object'),
        'alcohol': ([False, True], 'bool'),
        'crash_type': ([13, 99], 'Int8'),
        'road_direction': (['N', 'N'], 'object'),
        'route': ([9, na], 'Int16'),
        'Route Suffix': (['', 'A'], 'object'),
        'mp': ([1.5, 1.5], 'float32'),
        'road_system': ([7, 7], 'Int8'),
        'surface_condition': ([2, 2], 'Int8'),
        'light_condition': ([6, 6], 'Int8'),
        'env_condition': ([2, 2], 'Int8'),
        'road_divided': ([5, 1], 'Int8'),
        'ttcz': (['01', '02'], 'object'),
        'cross_street_distance': ([50, na], 'Int16'),
        'Unit Of Measurement': (['FT', None], 'object'),
        'Direction From Cross Street': (['N', 'N'], 'object'),
        'Is Ramp': ([None, 'T'], 'object'),
        'speed_limit': ([25, na], 'Int8'),
        'ramp_route': ([None, '440'], 'object'),
        'speed_limit_cross': ([25, na], 'Int8'),
        'olat': ([40.74, 40.74], 'float64'),
        'olon': ([-74.03, -74.03], 'float64'),
        'ilat': ([40.741, np.nan], 'float64'),
        'ilon': ([-74.031, np.nan], 'float64'),
        'cc0': ([9, 9], 'Int8'),
        'mc0': ([5, 5], 'Int8'),
        'horizontal_alignment': ([1, 1], 'Int8'),
        'road_grade': ([4, 4], 'Int8'),
        'first_harmful_event': ([22, 21], 'Int8'),
        'dp': ([1, 0], 'int64'),
        'on': ([1, 0], 'int64'),
        'pf': ([1, 0], 'int64'),
        'un': ([0, 1], 'int64'),
        'tk': ([1, 0], 'int8'),
        'ti': ([1, 0], 'int8'),
        'pk': ([1, 0], 'int8'),
        'pi': ([0, 0], 'int8'),
    }
    expected = pd.DataFrame(
        {col: pd.Series(vals, index=c.index).astype(dtype) for col, (vals, dtype) in cols.items()},
        index=c.index,
    )
    pd.testing.assert_frame_equal(c[list(cols)], expected)
    vtc = [col for col in m.VTC_COLS if col not in ('dp', 'on', 'pf', 'un')]
    assert c[vtc].sum().sum() == 0
    # No AASHTO counterpart
    assert [col for col in c.columns if c[col].isna().all()] == [
        'road_character', 'Ramp To/From Route Direction', 'cell_phone', 'Other Property Damage',
        'Reporting Badge No.', 'occ', 'omc', 'reason', 'icc', 'imc',
    ]


def test_vehicles_columns():
    v = tbl('vehicles')
    vid_a = key_id(f'{KEY_A}|v|1')
    vid_b = key_id(f'{KEY_B}|v|1')
    assert v.index.tolist() == [vid_a, vid_b]
    assert {col: str(dt) for col, dt in v.dtypes.items()} == SCHEMAS['vehicles']
    assert v[['crash_id', 'vn', 'make', 'impact_loc', 'type', 'use', 'dir', 'act', 'ev', 'damage', 'departure', 'hit_run']].astype(object).where(v.notna(), None).values.tolist() == [
        [ID_A, 1, 'TOYOTA', 12, 4, '01', 1, 1, 22, 2, 1, False],
        [ID_B, 1, None, None, 0, '02', 98, 10, 28, 0, 3, True],
    ]
    assert [col for col in v.columns if v[col].isna().all()] == [
        'ins_co', 'owner_state', 'model', 'color', 'vy', 'state', 'rm_by', 'damage_loc', 'cargo_type',
        'cir1', 'cir2', 'ev1', 'ev2', 'ev3', 'ev4', 'oversize',
    ]


def test_occupants_columns():
    o = tbl('occupants')
    assert {col: str(dt) for col, dt in o.dtypes.items()} == SCHEMAS['occupants']
    rows = o.astype(object).where(o.notna(), None)
    assert sorted(rows[['crash_id', 'vehicle_id', 'on', 'condition', 'pos', 'eject', 'age', 'sex', 'safety_used', 'safety_avail']].values.tolist()) == sorted([
        [ID_A, key_id(f'{KEY_A}|v|1'), 1, 4, 1, 1, 34, 'F', 4, 4],
        [ID_A, key_id(f'{KEY_A}|v|1'), 2, None, 12, 0, None, '', 0, None],
        [ID_B, key_id(f'{KEY_B}|v|1'), 1, 5, 0, 1, 45, 'M', 4, 4],
    ])
    assert sorted(o.index.tolist()) == sorted([key_id(f'{KEY_A}|o|1|1'), key_id(f'{KEY_A}|o|1|2'), key_id(f'{KEY_B}|o|1|1')])


def test_pedestrians_columns():
    p = tbl('pedestrians')
    assert {col: str(dt) for col, dt in p.dtypes.items()} == SCHEMAS['pedestrians']
    assert p.index.tolist() == [key_id(f'{KEY_A}|p|1')]
    assert p[['crash_id', 'pn', 'condition', 'age', 'sex', 'safety_used', 'cyclist', 'other']].values.tolist() == [
        [ID_A, 1, 1, 70, 'M', 1, False, False],
    ]


def test_drivers_columns():
    d = tbl('drivers')
    assert {col: str(dt) for col, dt in d.dtypes.items()} == SCHEMAS['drivers']
    assert d.index.tolist() == [key_id(f'{KEY_A}|d|1'), key_id(f'{KEY_B}|d|1')]
    assert d[['crash_id', 'vn', 'sex', 'alc_test_given', 'alc_test_type']].values.tolist() == [
        [ID_A, 1, 'F', 'N', ''],
        [ID_B, 1, 'M', 'Y', 'BR'],
    ]
    assert [col for col in d.columns if d[col].isna().all()] == [
        'city', 'state', 'zip', 'license_state', 'dob', 'alc_test_results', 'charge1', 'summons1',
        'status1', 'pn', 'charge2', 'summons2', 'charge3', 'summons3', 'charge4', 'summons4', 'status2',
    ]


def test_unmapped_label_raises():
    with pytest.raises(ValueError, match=r"'Light Condition': unmapped labels \{'Twilight': 1\}"):
        code(pd.Series(['Daylight', 'Twilight', None], name='Light Condition'), m.LIGHT)


def legacy(df: pd.DataFrame, ids: list[int]) -> pd.DataFrame:
    """`df` re-typed as the legacy parquet is (32-bit ids/FKs, `cell_phone`
    bool), under small ids."""
    out = df.copy()
    for col in out.columns:
        if str(out[col].dtype) == 'Int64':
            out[col] = pd.Series(range(7, 7 + len(out)), index=out.index, dtype='Int32')
        elif str(out[col].dtype) == 'boolean':
            out[col] = pd.Series([i % 2 == 1 for i in range(len(out))], index=out.index, dtype='bool')
    dtype = 'int64' if 'cc' in out else 'int32'
    out.index = pd.Index(ids, name='id', dtype=dtype)
    return out


def dump(db, table):
    con = sqlite3.connect(db)
    try:
        ddl = sorted(r[0] for r in con.execute("SELECT sql FROM sqlite_master WHERE sql IS NOT NULL"))
        cols = [r[1] for r in con.execute(f'PRAGMA table_info("{table}")')]
        typeofs = ', '.join(f'typeof("{c}")' for c in cols)
        rows = con.execute(f'SELECT *, {typeofs} FROM "{table}" ORDER BY id').fetchall()
        return ddl, cols, rows
    finally:
        con.close()


@pytest.mark.parametrize('name', ['crashes', 'vehicles', 'occupants'])
def test_append_leaves_legacy_rows_unchanged(tmp_path, name):
    extra = tbl(name)
    old = legacy(extra, [1, 2] if len(extra) == 2 else [1, 2, 3])
    check_appendable(old, extra, name)
    idxs = CRASH_IDXS if name == 'crashes' else [('crash_id',)]
    alone, both = str(tmp_path / 'alone.db'), str(tmp_path / 'both.db')
    sql.write(df=old, tbl=name, db_path=alone, idxs=idxs, pk='id', rm=True, page_size=2 ** 12)
    sql.write(df=old, tbl=name, db_path=both, idxs=idxs, pk='id', rm=True, page_size=2 ** 12, appends=[extra])
    ddl0, cols0, rows0 = dump(alone, name)
    ddl1, cols1, rows1 = dump(both, name)
    assert ddl1 == ddl0
    assert cols1 == cols0
    assert rows1[:len(old)] == rows0
    assert [r[0] for r in rows1[len(old):]] == sorted(extra.index.tolist())
    # Appended values are stored with the same SQLite types as the legacy values in their column
    legacy_classes = storage_classes(rows0, cols0)
    new_classes = storage_classes(rows1[len(old):], cols0)
    assert {c: t for c, t in new_classes.items() if legacy_classes[c] and t - legacy_classes[c]} == {}


def storage_classes(rows, cols):
    """Non-null `typeof`s per column (`dump` rows end with them)."""
    n = len(cols)
    out = {c: set() for c in cols}
    for r in rows:
        for c, t in zip(cols, r[n:]):
            if t != 'null':
                out[c].add(t)
    return out


def test_appended_crash_values(tmp_path):
    extra = tbl('crashes')
    db = str(tmp_path / 'crashes.db')
    sql.write(df=legacy(extra, [1, 2]), tbl='crashes', db_path=db, idxs=CRASH_IDXS, pk='id', rm=True, appends=[extra])
    con = sqlite3.connect(db)
    rows = con.execute('SELECT id, dt, cc, mc, "case", severity, cell_phone, typeof(id) FROM crashes WHERE id >= ? ORDER BY id', (ID_BASE,)).fetchall()
    # The API's `before=` filter compares `dt` as text, like legacy rows' `dt`
    n_before = con.execute("SELECT count(*) FROM crashes WHERE id >= ? AND dt <= '2024-03-01 12:00'", (ID_BASE,)).fetchone()[0]
    con.close()
    assert rows == [
        (ID_B, '2024-03-01 23:05:00.000000', 9, 5.0, '24-001', 'p', None, 'integer'),
        (ID_A, '2024-03-01 08:30:00.000000', 9, 5.0, '24-001', 'f', None, 'integer'),
    ]
    assert n_before == 1


def test_check_appendable_rejects():
    extra = tbl('vehicles')
    old = legacy(extra, [1, 2])
    with pytest.raises(ValueError, match=r"vehicles: dtypes differ: \{'make': \('object', 'float64'\)\}"):
        check_appendable(old, extra.assign(make=np.nan), 'vehicles')
    with pytest.raises(ValueError, match=r'vehicles: ids overlap \(2 <= 2\)'):
        check_appendable(old, extra.set_axis(pd.Index([2, 3], name='id')), 'vehicles')
    with pytest.raises(ValueError, match=r"vehicles: columns differ \(missing \['make'\], extra \[\], or order\)"):
        check_appendable(old, extra.drop(columns='make'), 'vehicles')


def njsp_residuals_frame() -> pd.DataFrame:
    return pd.DataFrame([
        # Crash B, which NJ DOT has as property damage only
        dict(njsp_id=50, year=2024, cc=9, mc=5, dt='2024-03-01 23:05', tk=1, dk=1, ok=0, pk=0, bk=0, hint='Newark St', mp=None),
        # A crash NJ DOT doesn't have
        dict(njsp_id=51, year=2024, cc=9, mc=5, dt='2024-05-05 10:00', tk=2, dk=0, ok=0, pk=1, bk=1, hint='Washington St', mp=1.2),
    ]).astype({'dt': 'datetime64[us]', **{k: 'Int8' for k in ['dk', 'ok', 'pk', 'bk']}})


def test_crashes_njsp_fatals():
    crashes, vehicles, persons = frames()
    c = build('crashes', crashes, vehicles=vehicles, persons=persons, sp=njsp_residuals_frame())
    id_njsp = key_id('9|5|NJSP-51|2024-05-05')
    assert c.index.tolist() == [ID_A, ID_B, id_njsp]
    assert {col: str(dt) for col, dt in c.dtypes.items()} == SCHEMAS['crashes']
    cols = ['case', 'dt', 'severity', 'tk', 'tk0', 'pk', 'road', 'mp', 'df', 'pf', 'bf', 'uf', 'un']
    rows = c[cols].astype(object).where(c[cols].notna(), None).values.tolist()
    assert rows == [
        ['24-001', pd.Timestamp('2024-03-01 08:30'), 'f', 1, 1, 1, 'Washington St', 1.5, 0, 1, 0, 0, 0],
        # upgraded: NJSP's 1 killed; the person rows show none, so `uf` = 1
        ['24-001', pd.Timestamp('2024-03-01 23:05'), 'f', 1, 0, 0, 'Washington St', 1.5, 0, 0, 0, 1, 1],
        # added: NJSP's time, location and killed by type; no NJ DOT totals
        ['NJSP-51', pd.Timestamp('2024-05-05 10:00'), 'f', 2, 0, 1, 'Washington St', np.float32(1.2), 0, 1, 1, 0, 0],
    ]


def test_vehicles_legacy_details():
    crash = {**CRASH, 'crash_id': '900', 'Case Number': '24-009'}
    crashes = resolve_crashes(pd.DataFrame([crash]), 2024, LOOKUP)
    crashes['id'] = assign_ids(crashes['ck'])
    vehicles = pd.DataFrame([
        {**VEHICLE, 'crash_id': '900', 'vehicle_index': 0, 'Vehicle Make': 'TOYOTA'},
        {**VEHICLE, 'crash_id': '900', 'vehicle_index': 1, 'Vehicle Make': 'HONDA'},
        {**VEHICLE, 'crash_id': '900', 'vehicle_index': 2, 'Vehicle Make': 'None'},
    ]).assign(year=2024)
    blank = {col: None for col in m.LEGACY_VEHICLE_COLS}
    ckb = '9|5|24-009|2024-03-01'
    legacy = pd.DataFrame([
        # numbered the other way round
        {**blank, 'ckb': ckb, 'make_key': 'HONDA', 'vy': 2019, 'model': 'CIVIC', 'color': 'BK'},
        {**blank, 'ckb': ckb, 'make_key': 'TOYOTA', 'vy': 2015, 'model': 'CAMRY', 'color': 'WH'},
        {**blank, 'ckb': ckb, 'make_key': None, 'vy': 2001, 'model': 'X', 'color': 'RD'},
    ])
    v = build('vehicles', crashes, vehicles=vehicles, legacy=legacy)
    assert {col: str(dt) for col, dt in v.dtypes.items()} == SCHEMAS['vehicles']
    cols = ['vn', 'make', 'vy', 'model', 'color']
    assert v.sort_values('vn')[cols].astype(object).where(v[cols].notna(), None).values.tolist() == [
        [1, 'TOYOTA', 2015, 'CAMRY', 'WH'],
        [2, 'HONDA', 2019, 'CIVIC', 'BK'],
        [3, None, None, None, None],
    ]


@pytest.mark.parametrize('name', ['crashes', 'vehicles'])
def test_write_db_replaces_legacy_rows_of_aashto_years(tmp_path, name):
    """`write_db` drops legacy rows of `DB_YEARS` crashes (AASHTO has them) before appending AASHTO's."""
    from njdot.cli.base import write_db
    crashes = legacy(tbl('crashes'), [1, 2]).assign(year=[2022, 2023]).astype({'year': 'int32'})
    crashes.to_parquet(tmp_path / 'crashes.parquet')
    extra = tbl(name)
    if name == 'vehicles':
        old = legacy(extra, [10, 11])
        old['crash_id'] = pd.array([1, 2], dtype='Int32')
        old.to_parquet(tmp_path / 'vehicles.parquet')
    extra.to_parquet(tmp_path / f'aashto_db_{name}.parquet')
    db = str(tmp_path / f'{name}.db')
    write_db(name, db_path=db, pqt_dir=str(tmp_path), no_s3=True, page_size=2 ** 12)
    con = sqlite3.connect(db)
    ids = [r[0] for r in con.execute(f'SELECT id FROM "{name}" ORDER BY id')]
    con.close()
    assert ids == ([1] if name == 'crashes' else [10]) + sorted(extra.index.tolist())
