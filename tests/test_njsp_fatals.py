"""NJSP fatals with no NJ DOT fatal match (`supplement_with_sp`): upgrade the
NJ DOT crash when NJ DOT has it as non-fatal, else add an `NJSP-<id>` row."""
import pandas as pd
from click.testing import CliRunner

from njdot.aashto.supplement_with_sp import njsp_fatals, supplement

# NJ DOT crashes (AASHTO, schema-mapped), indexed 0…6
CRASHES = pd.DataFrame([
    # (cc, mc, dt, severity)
    (7, 14, '2025-02-21 21:00', 'i'),  # 0: NJSP 1's crash
    (7, 14, '2025-02-21 21:20', 'p'),  # 1: same town, 20 minutes later
    (7, 14, '2025-03-01 10:00', 'p'),  # 2: NJSP 2 has two crashes within a minute
    (7, 14, '2025-03-01 10:01', 'p'),  # 3
    (9, 5, '2025-04-01 12:00', 'f'),   # 4: fatal already (the matcher would have paired it)
    (1, 1, '2025-05-01 08:00', 'p'),   # 5: NJSP 4 and 5 both claim it
    (2, 2, '2025-06-01 15:02', 'i'),   # 6: two minutes off NJSP 6
], columns=['cc', 'mc', 'dt', 'severity']).assign(year=2025, dt=lambda d: pd.to_datetime(d['dt']))

# NJSP residuals: (njsp_id, cc, mc, dt, tk)
SP = pd.DataFrame([
    (1, 7, 14, '2025-02-21 21:00', 2),
    (2, 7, 14, '2025-03-01 10:00', 1),
    (3, 9, 5, '2025-04-01 12:00', 1),
    (4, 1, 1, '2025-05-01 08:00', 1),
    (5, 1, 1, '2025-05-01 08:00', 1),
    (6, 2, 2, '2025-06-01 15:00', 1),
], columns=['njsp_id', 'cc', 'mc', 'dt', 'tk']).assign(year=2025, dt=lambda d: pd.to_datetime(d['dt']))


def test_njsp_fatals():
    upgrades, additions = njsp_fatals(CRASHES, SP)
    assert list(upgrades.itertuples(index=False, name=None)) == [(0, 1, 2)]
    assert list(additions['njsp_id']) == [2, 3, 4, 5, 6]


def test_supplement(tmp_path):
    crash = dict(year=2025, tk=0, tk_broad=0, ti=1, pk=0, pi=0, tv=2)
    a = pd.DataFrame([
        {**crash, 'cc': 7, 'mc': 14, 'case': 'A', 'dt': '2025-02-21 21:00', 'severity': 'i'},
        {**crash, 'cc': 7, 'mc': 14, 'case': 'B', 'dt': '2025-02-21 23:00', 'severity': 'i'},
    ]).astype({'cc': 'Int8', 'mc': 'Int16', 'case': 'string', 'severity': 'string', **{c: 'int8' for c in ['tk', 'tk_broad', 'ti', 'pk', 'pi', 'tv']}})
    a['dt'] = pd.to_datetime(a['dt'])
    a['cc0'], a['mc0'] = a['cc'], a['mc']
    res = pd.DataFrame([
        # njsp 10: crash A, which NJ DOT has as an injury crash; 2 killed
        dict(side='njsp', njsp_id=10, year=2025, cc=7, mc=14, dt='2025-02-21 21:00', tk=2, dk=1, ok=0, pk=1, bk=0),
        # njsp 11: no NJ DOT crash
        dict(side='njsp', njsp_id=11, year=2025, cc=7, mc=14, dt='2025-07-04 02:15', tk=1, dk=0, ok=0, pk=1, bk=0),
        dict(side='njdot', njsp_id=None, year=2025, cc=7, mc=14, dt=None, tk=1, dk=None, ok=None, pk=None, bk=None),
    ]).astype({'njsp_id': 'Int64', 'dt': 'datetime64[us]', **{k: 'Int8' for k in ['dk', 'ok', 'pk', 'bk']}})
    # Crash A: a driver with a serious injury (NJ DOT's view)
    occ = pd.DataFrame([dict(year=2025, cc=7, mc=14, case='A', condition=2, pos=1)]).astype({'cc': 'Int8', 'mc': 'Int16'})
    ped = pd.DataFrame([dict(year=2025, cc=7, mc=14, case='B', condition=3, cyclist=False)]).astype({'cc': 'Int8', 'mc': 'Int16'})
    paths = {name: tmp_path / f'{name}.parquet' for name in ['a', 'res', 'occ', 'ped', 'out']}
    a.to_parquet(paths['a'], index=False)
    res.to_parquet(paths['res'], index=False)
    occ.to_parquet(paths['occ'], index=False)
    ped.to_parquet(paths['ped'], index=False)
    result = CliRunner().invoke(supplement, [
        '-a', paths['a'], '-r', paths['res'], '-O', paths['occ'], '-P', paths['ped'], '-o', paths['out'],
    ])
    assert result.exit_code == 0, result.output
    out = pd.read_parquet(paths['out'])
    cols = ['case', 'dt', 'severity', 'tk', 'tk_broad', 'pk', 'njsp_id', 'ds', 'df', 'pf', 'pm', 'uf']
    rows = [[None if pd.isna(v) else v for v in r] for r in out[cols].itertuples(index=False, name=None)]
    ts = pd.Timestamp
    assert rows == [
        # upgraded: fatal, NJSP's 2 killed; person rows show none, so `uf` = 2
        ['A', ts('2025-02-21 21:00'), 'f', 2, 2, 0, 10, 1, 0, 0, 0, 2],
        ['B', ts('2025-02-21 23:00'), 'i', 0, 0, 0, None, 0, 0, 0, 1, 0],
        # added, with NJSP's time and killed-by-type counts
        ['NJSP-11', ts('2025-07-04 02:15'), 'f', 1, 1, 1, 11, 0, 0, 1, 0, 0],
    ]
