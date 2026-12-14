"""Add NJDOT portal downloads to the private snapshot archive, logging what changed.

`njdot aashto portal-ingest YEAR CSV...` takes "Raw Tables" downloads for one year. For each, it:

1. Works out the table from the file name (`Crash.csv`, `Property Damage (1).csv`, …).
2. Compares it with the archived copy at `njdot/data/portal/raw/<year>/<Table>.csv`, if any: rows added, removed and
   changed, keyed on the table's ID column (and, for `Crash`, also per crash month). The counts are appended to
   `njdot/data/portal/changes.csv`, which holds counts only, so it can be public.
3. Moves it into place, `dvx add`s it, and rewrites the `.dvc` to pin `remote: private` and record `meta.source`
   (`fetched` is the download's mtime).

A download identical to the archived copy is logged as unchanged, and its `.dvc` is left alone. Push afterwards with
`dvx push njdot/data/portal/raw/<year>`.
"""
import hashlib
import json
import os
import re
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from shutil import move
from subprocess import check_call

import duckdb
import pandas as pd
import yaml
from click import argument, command, option

from nj_crashes.utils.log import err
from njdot.paths import DOT_DATA

PORTAL_DIR = Path(f'{DOT_DATA}/portal')
SCHEMA = json.loads((Path(__file__).parent / 'portal_schema.json').read_text())
URL = 'https://njdot.aashtowaresafety.net/njdot-crash-data-portal'
CHANGES = PORTAL_DIR / 'changes.csv'
CHANGE_COLS = ['year', 'table', 'month', 'fetched_prev', 'fetched', 'rows_prev', 'rows', 'added', 'removed', 'changed']


def table_name(path: Path) -> str:
    """The schema table a download holds, from its file name: letters only, case-insensitive, minus the
    " - Public Portal" suffix the Citation table's export carries."""
    stem = re.sub(r'[^a-z]', '', path.stem.lower()).removesuffix('publicportal')
    for t in SCHEMA:
        if stem == t.lower():
            return t
    raise ValueError(f'{path}: no portal table named like this (expected one of {", ".join(SCHEMA)})')


def md5(path: Path) -> str:
    h = hashlib.md5()
    with open(path, 'rb') as f:
        while chunk := f.read(1 << 22):
            h.update(chunk)
    return h.hexdigest()


def mtime_iso(path: Path) -> str:
    return datetime.fromtimestamp(os.path.getmtime(path)).astimezone().isoformat(timespec='seconds')


def rows_sql(table: str, path: Path) -> str:
    """Each row's ID and content hash (plus crash month, for `Crash`). Columns are read by position: the header
    repeats names (`sex` / `Sex`)."""
    cols = {f'c{i}': 'VARCHAR' for i in range(len(SCHEMA[table]))}
    month = f", left(c{list(SCHEMA[table]).index('dateofcrash')}, 7) AS month" if table == 'Crash' else ", NULL AS month"
    return f"""
        SELECT c0 AS id, md5(t::VARCHAR) AS h{month}
        FROM read_csv('{path}', header=false, skip=1, columns={cols}, delim=',', quote='"', escape='"') t
    """


@dataclass
class Change:
    month: str | None
    rows_prev: int
    rows: int
    added: int
    removed: int
    changed: int


def compare(table: str, old: Path, new: Path) -> list[Change]:
    """Rows added, removed and changed from `old` to `new`: the whole table, then (for `Crash`) each crash month.
    A crash whose date moved counts as changed, under its new month."""
    db = duckdb.connect()
    db.execute(f'CREATE TABLE a AS {rows_sql(table, old)}')
    db.execute(f'CREATE TABLE b AS {rows_sql(table, new)}')
    for t in 'ab':
        n, ids = db.sql(f'SELECT count(*), count(DISTINCT id) FROM {t}').fetchone()
        if n != ids:
            raise ValueError(f'{table}: {n - ids} duplicate IDs in {old if t == "a" else new}')
    df = db.sql("""
        SELECT coalesce(b.month, a.month) AS month,
               count(a.id) AS rows_prev, count(b.id) AS rows,
               count(*) FILTER (a.id IS NULL) AS added,
               count(*) FILTER (b.id IS NULL) AS removed,
               count(*) FILTER (a.h <> b.h) AS changed
        FROM a FULL JOIN b USING (id)
        GROUP BY GROUPING SETS ((), (coalesce(b.month, a.month)))
        ORDER BY month NULLS FIRST
    """).df()
    if table != 'Crash':
        df = df[df.month.isna()]
    return [Change(None if pd.isna(r.month) else r.month, *(int(getattr(r, c)) for c in CHANGE_COLS[5:])) for r in df.itertuples()]


def write_dvc(dvc: Path, table: str, year: int, fetched: str):
    """Pin `dvx add`'s output to the `private` remote, and record where and when it came from."""
    out = yaml.safe_load(dvc.read_text())['outs'][0]
    d = {
        'outs': [{'md5': out['md5'], 'size': out['size'], 'hash': out['hash'], 'path': out['path'], 'remote': 'private'}],
        'meta': {'source': {'url': URL, 'tab': 'Raw Tables', 'table': table, 'year': year, 'fetched': fetched}},
    }
    dvc.write_text(yaml.safe_dump(d, sort_keys=False))


def log_changes(rows: list[dict]):
    df = pd.DataFrame(rows, columns=CHANGE_COLS)
    if CHANGES.exists():
        df = pd.concat([pd.read_csv(CHANGES, dtype={'month': 'string'}), df], ignore_index=True)
    df.to_csv(CHANGES, index=False)


@command('portal-ingest')
@option('-n', '--dry-run', is_flag=True, help='Compare and report only: move nothing, log nothing')
@argument('year', type=int)
@argument('csvs', nargs=-1, required=True)
def portal_ingest(dry_run: bool, year: int, csvs: tuple[str, ...]):
    """Archive YEAR's portal downloads CSVS, logging rows added, removed and changed since the archived copies."""
    raw = PORTAL_DIR / 'raw' / str(year)
    raw.mkdir(parents=True, exist_ok=True)
    tables = {table_name(Path(p)): Path(p) for p in csvs}
    if len(tables) != len(csvs):
        raise ValueError(f'{len(csvs)} files for {len(tables)} tables: one download per table')
    log = []
    for table, src in tables.items():
        dst, dvc = raw / f'{table}.csv', raw / f'{table}.csv.dvc'
        fetched = mtime_iso(src)
        prev = yaml.safe_load(dvc.read_text()) if dvc.exists() else None
        row = dict(year=year, table=table, fetched=fetched)
        if prev:
            row['fetched_prev'] = prev['meta']['source']['fetched']
            if md5(src) == prev['outs'][0]['md5']:
                err(f'{year} {table}: unchanged since {row["fetched_prev"]}')
                n = duckdb.sql(f'SELECT count(*) FROM ({rows_sql(table, src)})').fetchone()[0]
                log.append(dict(row, rows_prev=n, rows=n, added=0, removed=0, changed=0))
                if not dry_run:
                    src.unlink()
                continue
            if not dst.exists():
                raise FileNotFoundError(f'{dst}: archived copy not local; `dvx pull {dvc}` first, to compare')
            for c in compare(table, dst, src):
                log.append(dict(row, month=c.month, **{k: getattr(c, k) for k in CHANGE_COLS[5:]}))
            total = next(r for r in log if r['table'] == table and r.get('month') is None)
            err(f"{year} {table}: {total['rows_prev']:,} → {total['rows']:,} rows; "
                f"{total['added']:,} added, {total['removed']:,} removed, {total['changed']:,} changed")
        else:
            n = duckdb.sql(f'SELECT count(*) FROM ({rows_sql(table, src)})').fetchone()[0]
            log.append(dict(row, rows=n))
            err(f'{year} {table}: first snapshot, {n:,} rows')
        if dry_run:
            continue
        move(src, dst)
        check_call(['dvx', 'add', str(dst)])
        write_dvc(dvc, table, year, fetched)
    if not dry_run:
        log_changes(log)
        err(f'logged {len(log)} rows to {CHANGES}; push with `dvx push {raw}`')
