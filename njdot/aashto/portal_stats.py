"""Per-snapshot crash counts from the NJDOT portal exports, for the freshness page.

Each portal export is a snapshot: recent crashes are missing, and get added over the
following weeks (fatal ones over months). Counting each snapshot's crashes by crash
date and county, and keeping every snapshot's counts, shows how complete a snapshot
is and, as snapshots accumulate, how long crashes take to appear.

One row per `(fetched, date, cc)`: the snapshot's fetch time (from the raw `Crash.csv`
`.dvc`), crash date, county code, and counts of crashes, fatal crashes
(`fatalcrashind = 'Y'`), deaths in those, and injury crashes. A crash counts once, in
its latest report version (the portal keeps amended reports as extra rows; see
`latest_portal_versions`). Rerunning replaces the rows of the snapshots it reads, and
keeps the others.
"""
from pathlib import Path

import duckdb
import pandas as pd
import yaml
from click import command, option

from nj_crashes.utils.log import err
from njdot.aashto.to_njdot_schema import latest_portal_versions
from njdot.paths import DOT_DATA

PORTAL_DIR = Path(f'{DOT_DATA}/portal')
OUT = Path('www/public/data/njdot/portal-snapshots.parquet')
KEY = ['fetched', 'date', 'cc']
COLUMNS = [
    'id_cr', 'verifieddate', 'countycode', 'municipalitycode', 'casenumber', 'dateofcrash',
    'fatalcrashind', 'fatalitycount', 'severitycode',
]


def fetched(year: int) -> str:
    """The fetch time recorded in `raw/<year>/Crash.csv.dvc`."""
    dvc = yaml.safe_load((PORTAL_DIR / 'raw' / str(year) / 'Crash.csv.dvc').read_text())
    return str(dvc['meta']['source']['fetched'])


def counts(year: int) -> pd.DataFrame:
    """Daily crash counts per county in `portal/<year>/crash.parquet`."""
    # Read by name in the SQL below (DuckDB's replacement scan).
    crashes = latest_portal_versions(pd.read_parquet(PORTAL_DIR / str(year) / 'crash.parquet', columns=COLUMNS))  # noqa: F841
    df = duckdb.sql("""
        SELECT
            dateofcrash::DATE AS date,
            countycode::TINYINT AS cc,
            count(*)::INT AS crashes,
            count(*) FILTER (fatalcrashind = 'Y')::SMALLINT AS fatal,
            coalesce(sum(fatalitycount) FILTER (fatalcrashind = 'Y'), 0)::SMALLINT AS deaths,
            count(*) FILTER (severitycode = 'I')::INT AS injury,
        FROM crashes
        GROUP BY ALL
        ORDER BY ALL
    """).df()
    bad = df[pd.to_datetime(df.date).dt.year != year]
    if not bad.empty:
        raise ValueError(f'portal/{year}: {len(bad)} day-county rows outside {year}')
    df.insert(0, 'fetched', fetched(year))
    return df


@command('portal-stats')
@option('-o', '--out', default=str(OUT), help=f'Snapshot counts to update (default: {OUT})')
def portal_stats(out: str):
    """Add the current portal snapshots' daily crash counts to `--out`."""
    years = sorted(int(p.name) for p in PORTAL_DIR.iterdir() if p.name.isdigit() and (p / 'crash.parquet').exists())
    new = pd.concat([counts(y) for y in years], ignore_index=True)
    path = Path(out)
    if path.exists():
        old = pd.read_parquet(path)
        old = old[~old.fetched.isin(new.fetched.unique())]
        new = pd.concat([old, new], ignore_index=True)
    new = new.sort_values(KEY).reset_index(drop=True)
    if new.duplicated(KEY).any():
        raise ValueError(f'duplicate {KEY} rows')
    new.to_parquet(path, index=False)
    for f, g in new.groupby('fetched'):
        err(f'{f}: {g.crashes.sum():,} crashes, {g.fatal.sum():,} fatal, {g.date.min()}–{g.date.max()}')
    err(f'Wrote {path}: {len(new):,} rows, {new.fetched.nunique()} snapshot(s)')
