"""`scripts/publish_processed.py`: published copies have ages instead of birth dates, and are otherwise identical."""
from datetime import datetime
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path

import pyarrow as pa
import pytest
from pyarrow.parquet import ParquetFile, read_table, write_table

SCRIPT = Path(__file__).resolve().parent.parent / 'scripts/publish_processed.py'
spec = spec_from_file_location('publish_processed', SCRIPT)
publish_processed = module_from_spec(spec)
spec.loader.exec_module(publish_processed)

int8 = pa.int8()


@pytest.fixture
def srcs(tmp_path) -> dict[str, str]:
    tables = {
        'crashes': {'id': [0, 1], 'dt': [datetime(2010, 6, 15, 8), datetime(2022, 1, 1, 8)]},
        'vehicles': {'id': [10, 11, 12, 13, 14], 'crash_id': [0, 0, 0, 1, 1], 'vn': [1, 2, 3, 1, 2]},
        'occupants': {
            'vehicle_id': [10, 10, 11, 12, 13, 14, 14],
            'pos': [1, 3, 1, 1, 1, 1, 1],
            'age': pa.array([99, 5, 41, None, 33, 50, 60], int8),
        },
        'drivers': {
            'crash_id': [0, 0, 0, 1, 1],
            'vn': [1, 2, 3, 1, 2],
            # Birthday the day after the crash; blank; impossible; not published (2021+)
            'dob': ['06/16/1990', '', '01/01/1850', None, None],
            'sex': ['M', 'F', 'M', 'F', 'M'],
            'id': [20, 21, 22, 23, 24],
        },
        'pedestrians': {
            'crash_id': [0, 0, 1],
            'dob': ['06/15/1990', '06/15/1990', None],
            'age': pa.array([7, None, 12], int8),
            'id': [30, 31, 32],
        },
    }
    paths = {}
    for name, cols in tables.items():
        paths[name] = str(tmp_path / f'{name}.parquet')
        write_table(pa.table(cols), paths[name])
    return paths


def test_drivers(srcs, tmp_path):
    dst = tmp_path / 'out.parquet'
    assert publish_processed.transform('drivers', srcs, dst) == 5
    assert read_table(dst).to_pydict() == {
        'crash_id': [0, 0, 0, 1, 1],
        'vn': [1, 2, 3, 1, 2],
        # From birth date (over the occupant record's 99); from occupants; neither; from occupants; two "drivers" listed
        'age': [19, 41, None, 33, None],
        'sex': ['M', 'F', 'M', 'F', 'M'],
        'id': [20, 21, 22, 23, 24],
    }


def test_pedestrians(srcs, tmp_path):
    dst = tmp_path / 'out.parquet'
    assert publish_processed.transform('pedestrians', srcs, dst) == 3
    row_group = ParquetFile(dst).metadata.row_group(0)
    assert {row_group.column(i).compression for i in range(row_group.num_columns)} == {'SNAPPY'}
    assert read_table(dst).to_pydict() == {
        'crash_id': [0, 0, 1],
        'age': [7, 20, 12],
        'id': [30, 31, 32],
    }


def test_row_count_change_raises(srcs, tmp_path, monkeypatch):
    monkeypatch.setitem(publish_processed.TRANSFORMS, 'drivers', "SELECT * FROM read_parquet('{drivers}') WHERE vn = 1")
    with pytest.raises(RuntimeError) as e:
        publish_processed.transform('drivers', srcs, tmp_path / 'out.parquet')
    assert str(e.value) == 'drivers: 5 rows became 2'
