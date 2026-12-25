"""Crashes NJ DOT entered twice in AASHTO's `Crash.csv` (same town, case number
and time, different `Crash ID`s): `normalize.dedup_crashes` keeps one."""
import pandas as pd

from njdot.aashto.normalize import dedup_crashes


def crash(cid: str, **kw) -> dict:
    """One `normalize.py` crash row (strings, like its output)."""
    return {
        'crash_id': cid, 'County': 'Hudson', 'Municipality': 'Hoboken City', 'Case Number': '24-001',
        'Date & Time of Crash': '2024-03-01T08:30:00.000', 'Fatal Crash Indicator': 'N',
        'Crash Fatality Count': '0', 'Total Killed': '0', 'Total Injured': '0', 'Latitude': '40.74', **kw,
    }


def children(cids: list[str]) -> tuple[pd.DataFrame, pd.DataFrame]:
    vehicles = pd.DataFrame([{'crash_id': c, 'vehicle_index': 0} for c in cids])
    persons = pd.DataFrame([{'crash_id': c, 'person_index': i} for c in cids for i in range(2)])
    return vehicles, persons


def run(rows: list[dict]):
    crashes = pd.DataFrame(rows)
    vehicles, persons = children(list(crashes['crash_id']))
    c, v, p, dropped = dedup_crashes(crashes, vehicles, persons)
    return (
        list(c['crash_id']),
        list(v['crash_id']),
        list(p['crash_id']),
        list(dropped.itertuples(index=False, name=None)),
    )


def test_same_time_keeps_latest_crash_id():
    assert run([crash('100'), crash('6700'), crash('300', **{'Case Number': '24-002'})]) == (
        ['6700', '300'],
        ['6700', '300'],
        ['6700', '6700', '300', '300'],
        [('100', '6700')],
    )


def test_case_number_whitespace_ignored():
    assert run([crash('100', **{'Case Number': ' 24-001'}), crash('200')])[3] == [('100', '200')]


def test_fatal_version_wins_over_later_one():
    rows = [crash('100', **{'Fatal Crash Indicator': 'Y', 'Crash Fatality Count': '1', 'Total Killed': '1'}), crash('200')]
    assert run(rows)[0] == ['100']


def test_more_injured_wins_over_later_one():
    assert run([crash('100', **{'Total Injured': '2'}), crash('200', **{'Total Injured': '1'})])[0] == ['100']


def test_geocoded_version_wins_over_later_one():
    assert run([crash('100'), crash('200', Latitude=None)])[0] == ['100']


def test_three_versions():
    assert run([crash('100'), crash('300'), crash('200')]) == (
        ['300'],
        ['300'],
        ['300', '300'],
        [('100', '300'), ('200', '300')],
    )


def test_not_duplicates():
    rows = [
        crash('100'),
        crash('200', **{'Date & Time of Crash': '2024-03-01T09:30:00.000'}),  # same case and day, another time
        crash('300', Municipality='Jersey City'),  # same case and time, another town
        crash('400', **{'Case Number': None}),  # no case number
        crash('500', **{'Case Number': None}),
    ]
    assert run(rows) == (
        ['100', '200', '300', '400', '500'],
        ['100', '200', '300', '400', '500'],
        ['100', '100', '200', '200', '300', '300', '400', '400', '500', '500'],
        [],
    )


def test_no_town_kept():
    """Crashes without a County or Municipality aren't grouped (nor dropped)."""
    rows = [
        crash('100'),
        crash('200', Municipality=None),
        crash('300', Municipality=None),
        crash('400', County=None),
    ]
    assert run(rows) == (
        ['100', '200', '300', '400'],
        ['100', '200', '300', '400'],
        ['100', '100', '200', '200', '300', '300', '400', '400'],
        [],
    )
