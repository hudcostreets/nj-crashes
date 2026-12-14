"""Import the NJDOT Crash Data Portal's linked tables (2019+) as parquet.

The portal's "Raw Tables" tab exports one CSV per table, per year:
https://njdot.aashtowaresafety.net/njdot-crash-data-portal

Outputs go in a public bucket, so `portal_schema.json` lists every column, and
what to do with it. A column that isn't listed is an error, not a pass-through.
Besides DuckDB types, its values are:

- `drop`: leave out. Identifies a person or their vehicle, or is free text that
  sometimes does (names, phone numbers, addresses).
- `zip5`: keep the first 5 digits of a ZIP or ZIP+4; anything else is null.
- `digits`: an ID number, sometimes exported as `123.0`. Null if it's anything else
  (usually the word `None`).
- `text`: free text that's almost always harmless. Officers sometimes enter a value
  in the wrong field (a plate as the vehicle's model, say), so null it if it equals
  any value of any table's `drop` columns, or contains something shaped like
  a phone number or NJ plate.
"""
import json
from csv import reader
from pathlib import Path

import duckdb
from click import argument, command, option

from nj_crashes.utils.log import err
from njdot.paths import DOT_DATA

SCHEMA_PATH = Path(__file__).with_name('portal_schema.json')
SCHEMA: dict[str, dict[str, str]] = json.loads(SCHEMA_PATH.read_text())

# CSV name → output name. The portal names its downloads `Property Damage.csv` and
# `Citation - Public Portal.csv`; both spellings are accepted.
OUT_NAMES = {
    'Crash': 'crash',
    'Person': 'person',
    'Unit': 'unit',
    'Vehicle': 'vehicle',
    'PropertyDamage': 'property_damage',
    'Citation': 'citation',
}
CSV_ALIASES = {
    'PropertyDamage': 'Property Damage',
    'Citation': 'Citation - Public Portal',
}
# Code columns whose names differ from their label's only by case, which parquet
# readers with case-insensitive names (DuckDB) can't tell apart.
RENAMES = {'sex': 'sexcode', 'state': 'statecode'}

PHONE = r'\(?\b[0-9]{3}\)?[-. ]?[0-9]{3}[-. ][0-9]{4}\b'
PLATE = r'(?i)\b([A-Z][0-9]{2}[- ]?[A-Z]{3}|[A-Z]{3}[- ]?[0-9]{2}[A-Z])\b'


def quote(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def norm(src: str) -> str:
    return f"regexp_replace(upper({src}), '[- ]', '', 'g')"


def select_expr(src: str, name: str, kind: str) -> str:
    """SQL for output column `name`, from CSV column `src`."""
    out = quote(RENAMES.get(name, name))
    if kind == 'VARCHAR':
        return f'{src} AS {out}'
    if kind == 'zip5':
        return f"nullif(regexp_extract({src}, '^([0-9]{{5}})(-?[0-9]{{4}})?$', 1), '') AS {out}"
    if kind == 'digits':
        return f"nullif(regexp_extract({src}, '^([0-9]+)([.]0)?$', 1), '') AS {out}"
    if kind == 'text':
        return (
            f"CASE WHEN NOT regexp_matches({src}, '{PHONE}') AND NOT regexp_matches({src}, '{PLATE}')"
            f" AND {norm(src)} NOT IN (SELECT v FROM dropped) THEN {src} END AS {out}"
        )
    if kind in ('BIGINT', 'DOUBLE', 'DATE'):
        # Strict: a value that doesn't fit is an error. Except "None", how older exports write a missing value.
        return f"CAST(nullif({src}, 'None') AS {kind}) AS {out}"
    raise ValueError(f'{name}: unknown kind {kind!r} in {SCHEMA_PATH.name}')


def find_csv(csv_dir: Path, table: str) -> Path:
    names = [table, *([CSV_ALIASES[table]] if table in CSV_ALIASES else [])]
    paths = [p for name in names if (p := csv_dir / f'{name}.csv').exists()]
    if len(paths) != 1:
        raise FileNotFoundError(f'{csv_dir}: expected one of {names} (.csv), found {len(paths)}')
    return paths[0]


def csv_source(csv: Path, table: str) -> tuple[str, dict[str, str]]:
    """SQL for reading `csv`, and its column names there → the portal's.

    Read by position, because DuckDB renames columns that differ only by case.
    """
    schema = SCHEMA[table]
    with open(csv, encoding='utf-8-sig', newline='') as f:
        header = next(reader(f))
    if header != list(schema):
        new, missing = sorted(set(header) - set(schema)), sorted(set(schema) - set(header))
        raise ValueError(f'{csv}: columns differ from {SCHEMA_PATH.name}[{table!r}] (new: {new}, missing: {missing}, or reordered)')
    cols = {f'c{i}': name for i, name in enumerate(header)}
    types = {c: 'VARCHAR' for c in cols}
    return f"""read_csv('{csv}', header=false, skip=1, columns={types}, delim=',', quote='"', escape='"')""", cols


def import_table(csvs: dict[str, Path], table: str, out: Path) -> int:
    """Write `csvs[table]` to `out`, sorted by ID. Returns the number of rows."""
    con = duckdb.connect()
    con.execute("SET memory_limit='2GB'")
    # Long enough, and with a digit, so it's an ID and not a word or a placeholder. No
    # colon: a charge (`39:4-97`) entered as the summons number is still a charge.
    con.execute('CREATE TABLE dropped (v VARCHAR)')
    for t, csv in csvs.items():
        src, cols = csv_source(csv, t)
        for c, name in cols.items():
            if SCHEMA[t][name] == 'drop':
                con.execute(f"""
                    INSERT INTO dropped SELECT DISTINCT {norm(c)} FROM {src}
                    WHERE regexp_matches({norm(c)}, '^[A-Z0-9]{{6,}}$') AND regexp_matches({c}, '[0-9]')
                """)
    src, cols = csv_source(csvs[table], table)
    exprs = ', '.join(
        select_expr(c, name, SCHEMA[table][name])
        for c, name in cols.items()
        if SCHEMA[table][name] != 'drop'
    )
    out.parent.mkdir(parents=True, exist_ok=True)
    # Snappy: the site's `/raw` viewer can't read zstd.
    con.execute(f"COPY (SELECT {exprs} FROM {src} ORDER BY CAST(c0 AS BIGINT)) TO '{out}' (FORMAT parquet, COMPRESSION snappy)")
    pk = cols['c0']
    n, ids = con.execute(f"SELECT count(*), count(DISTINCT {quote(pk)}) FROM '{out}'").fetchone()
    if n != ids:
        raise ValueError(f'{csvs[table]}: {n} rows, but {ids} distinct `{pk}`s')
    return n


@command('portal')
@option('-o', '--out-dir', help=f'Write `<table>.parquet`s here (default: {DOT_DATA}/portal/<year>)')
@argument('year', type=int)
@argument('csv-dir')
def portal(out_dir: str | None, year: int, csv_dir: str):
    """Convert a year of portal CSVs to parquet, without personal details."""
    out = Path(out_dir or f'{DOT_DATA}/portal/{year}')
    csvs = {table: find_csv(Path(csv_dir), table) for table in OUT_NAMES}
    for table, name in OUT_NAMES.items():
        n = import_table(csvs, table, out / f'{name}.parquet')
        err(f'{out / name}.parquet: {n:,} rows')
