import csv
from pathlib import Path

import pytest

from njdot.aashto.portal_ingest import SCHEMA, Change, compare, table_name

COLS = list(SCHEMA['Crash'])
DATE = COLS.index('dateofcrash')


def crash_csv(path: Path, rows: list[tuple[str, str, str]]) -> Path:
    """A `Crash.csv` with the portal's columns: (id, date, county) per row, other columns blank."""
    with open(path, 'w', newline='') as f:
        w = csv.writer(f)
        w.writerow(COLS)
        for id_, date, county in rows:
            r = [''] * len(COLS)
            r[0], r[DATE], r[COLS.index('County')] = id_, date, county
            w.writerow(r)
    return path


@pytest.mark.parametrize('name,table', [
    ('Crash.csv', 'Crash'),
    ('Property Damage.csv', 'PropertyDamage'),
    ('Person (1).csv', 'Person'),
    ('Citation - Public Portal.csv', 'Citation'),
])
def test_table_name(name, table):
    assert table_name(Path(name)) == table


def test_table_name_unknown():
    with pytest.raises(ValueError, match='^Crashes.csv: no portal table named like this'):
        table_name(Path('Crashes.csv'))


def test_compare(tmp_path):
    old = crash_csv(tmp_path / 'old.csv', [
        ('1', '2025-01-05', 'Essex'),
        ('2', '2025-01-20', 'Essex'),
        ('3', '2025-02-01', 'Union'),
        ('4', '2025-02-10', 'Union'),
    ])
    new = crash_csv(tmp_path / 'new.csv', [
        ('1', '2025-01-05', 'Essex'),   # same
        ('2', '2025-01-20', 'Hudson'),  # changed
        ('4', '2025-03-01', 'Union'),   # date moved: changed, counted in its new month
        ('5', '2025-02-15', 'Union'),   # added
        ('6', '2025-03-02', 'Union'),   # added
    ])                                  # 3 removed
    assert compare('Crash', old, new) == [
        Change(None, rows_prev=4, rows=5, added=2, removed=1, changed=2),
        Change('2025-01', rows_prev=2, rows=2, added=0, removed=0, changed=1),
        Change('2025-02', rows_prev=1, rows=1, added=1, removed=1, changed=0),
        Change('2025-03', rows_prev=1, rows=2, added=1, removed=0, changed=1),
    ]
