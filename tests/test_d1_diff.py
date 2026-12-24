"""`api/scripts/d1-diff.py` INSERT batching: at most `INSERT_BATCH` rows, and
under D1's 100 KB statement limit for wide tables (the NJ DOT `crashes`)."""
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path

spec = spec_from_file_location('d1_diff', Path(__file__).parent.parent / 'api' / 'scripts' / 'd1-diff.py')
d1_diff = module_from_spec(spec)
spec.loader.exec_module(d1_diff)


def test_narrow_rows_batch_by_count():
    rows = [(i, 'x') for i in range(450)]
    batches = list(d1_diff.insert_batches(rows, prefix_len=30))
    assert [len(b) for b in batches] == [200, 200, 50]
    assert batches[0][:2] == ["(0,'x')", "(1,'x')"]


def test_wide_rows_batch_by_bytes():
    # 1,000-byte rows: 89 fit under 90,000 bytes with a 1,000-byte prefix
    rows = [('a' * 996,)] * 200
    batches = list(d1_diff.insert_batches(rows, prefix_len=1_000))
    assert [len(b) for b in batches] == [88, 88, 24]
    assert max(1_000 + sum(len(t) + 1 for t in b) for b in batches) == 89_088


def test_oversized_row_gets_its_own_batch():
    rows = [('a',), ('b' * 100_000,), ('c',)]
    assert [len(b) for b in d1_diff.insert_batches(rows, prefix_len=10)] == [1, 1, 1]
