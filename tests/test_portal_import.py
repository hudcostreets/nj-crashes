"""`njdot aashto portal`: the outputs are public, so what's left out matters as much as what's kept."""
import csv

import duckdb
import pytest

from njdot.aashto.portal import SCHEMA as PORTAL_SCHEMA, import_table

SCHEMA = {
    'id_p': 'BIGINT',
    'sex': 'VARCHAR',
    'Sex': 'VARCHAR',
    'zip': 'zip5',
    'dateofdeath': 'DATE',
    'plate': 'drop',
    'desc': 'text',
    'usdot': 'digits',
}


def write(path, rows, header=tuple(SCHEMA)):
    with open(path, 'w', encoding='utf-8-sig', newline='') as f:
        csv.writer(f).writerows([header, *rows])
    return path


@pytest.fixture
def run(tmp_path, monkeypatch):
    monkeypatch.setitem(PORTAL_SCHEMA, 'Person', SCHEMA)

    def run(rows, **kwargs):
        out = tmp_path / 'person.parquet'
        n = import_table({'Person': write(tmp_path / 'Person.csv', rows, **kwargs)}, 'Person', out)
        rel = duckdb.sql(f"SELECT * REPLACE (dateofdeath::VARCHAR AS dateofdeath) FROM '{out}'")
        return n, rel.columns, rel.fetchall()

    return run


def test_import(run):
    assert run([
        ['3', 'F', 'Female', '07302-1234', '2026-01-31', 'Z12ABC', 'Swerved, then "braked"\nhard', ''],
        ['1', 'M', 'Male', '073021234', '', 'Z12ABC', 'call 201-555-0100', ''],
        ['2', '', '', '07302', '', '', 'other vehicle Z12-ABC fled', ''],
        ['4', 'M', 'Male', 'None', '', '', 'Route 440', ''],
    ]) == (
        4,
        ['id_p', 'sexcode', 'Sex', 'zip', 'dateofdeath', 'desc', 'usdot'],
        [
            (1, 'M', 'Male', '07302', None, None, None),
            (2, None, None, '07302', None, None, None),
            (3, 'F', 'Female', '07302', '2026-01-31', 'Swerved, then "braked"\nhard', None),
            (4, 'M', 'Male', None, None, 'Route 440', None),
        ],
    )


def test_dropped_value_in_another_field(run):
    """A plate that isn't NJ-shaped is still recognized, from the plate column of any row."""
    _, _, rows = run([
        ['1', '', '', '', '', '8ABC-123', 'Camry', ''],
        ['2', '', '', '', '', '', '8abc123', ''],
        ['3', '', '', '', '', 'NONE', 'None', ''],
    ])
    assert [(r[0], r[-2]) for r in rows] == [(1, 'Camry'), (2, None), (3, 'None')]


def test_digits(run):
    _, _, rows = run([
        [str(i), '', '', '', '', '', '', v]
        for i, v in enumerate(['1000819', '1000819.0', 'None', '', 'NJ12345', '007'])
    ])
    assert [r[-1] for r in rows] == ['1000819', '1000819', None, None, None, '007']


def test_unlisted_column_is_an_error(run):
    with pytest.raises(ValueError, match=r"new: \['phone'\], missing: \[\]"):
        run([['1', '', '', '', '', '', '', '', '201-555-0100']], header=(*SCHEMA, 'phone'))


def test_none_in_typed_column_is_null(run):
    """2019–22 exports write a missing date as the text "None"."""
    _, _, rows = run([['1', '', '', '', 'None', '', '', ''], ['2', '', '', '', '2021-03-04', '', '', '']])
    assert [(r[0], r[4]) for r in rows] == [(1, None), (2, '2021-03-04')]


def test_value_of_wrong_type_is_an_error(run):
    with pytest.raises(duckdb.ConversionException):
        run([['1', '', '', '', 'yesterday', '', '', '']])


def test_duplicate_ids_are_an_error(run):
    with pytest.raises(ValueError, match='2 rows, but 1 distinct'):
        run([['1', '', '', '', '', '', '', '']] * 2)


def test_personal_details_are_dropped():
    """The columns agreed on 2026-12-11, spelled out so removing one is a visible change."""
    dropped = {
        (table, col): kind
        for table, cols in PORTAL_SCHEMA.items()
        for col, kind in cols.items()
        if kind in ('drop', 'zip5')
    }
    assert dropped == {
        ('Crash', 'badgenumber'): 'drop',
        ('Crash', 'badgenumber_r'): 'drop',
        ('Crash', 'badgenumber_v'): 'drop',
        ('Person', 'dlexpiredate'): 'drop',
        ('Person', 'zip'): 'zip5',
        ('Vehicle', 'platenumber'): 'drop',
        ('Vehicle', 'registrationexpiredate'): 'drop',
        ('Vehicle', 'removedto'): 'drop',
        ('Vehicle', 'Removed To*'): 'drop',
        ('PropertyDamage', 'damagetopropertydesc'): 'drop',
        ('Citation', 'summonsnumber'): 'drop',
    }
