"""What each NJDOT portal export held "as of" earlier dates, for the freshness page's time travel.

The portal doesn't overwrite a report: an amendment is another `crash` row, with a new `id_cr` and a later
`verifieddate` (`specs/njdot-portal-snapshots.md`, "Time travel"). So one export, cut to the rows verified by a date D,
with each crash in its latest version as of D, approximates what NJDOT held on D.

One row per `(date, cc, verified)`: crash date, county code, and the Sunday ending the week a version was verified (the
page steps a week at a time), with the change the versions verified that week make to that day's and county's counts:
`crashes` (+1 for a crash's first version), `fatal` (fatal crashes, `fatalcrashind = 'Y'`), `deaths` (in fatal
crashes) and `injury` (injury crashes), as `portal-stats` counts them. Summing the rows verified by D gives the counts as of D; summing all of them gives the
export's own (checked against `portal_stats.counts`).

Only years whose rows carry a `verifieddate` are included: 2023 on (2019–22 were loaded without one). One file per
year, `<OUT_DIR>/<year>.parquet`, so the page loads only the years it shows.
"""
from pathlib import Path

import duckdb
import pandas as pd
import pyarrow as pa
import pyarrow.parquet as pq
from click import command, option

from nj_crashes.utils.log import err
from njdot.aashto.portal_stats import COLUMNS, PORTAL_DIR, counts

OUT_DIR = Path('www/public/data/njdot/portal-history')
SCHEMA = pa.schema([
    ('date', pa.date32()), ('cc', pa.int8()), ('verified', pa.date32()),
    ('crashes', pa.int16()), ('fatal', pa.int16()), ('deaths', pa.int16()), ('injury', pa.int16()),
])
VALUES = ['crashes', 'fatal', 'deaths', 'injury']
#: Least share of a year's rows with a `verifieddate`, for the year to be included.
MIN_VERIFIED = 0.99


def history(year: int) -> pd.DataFrame | None:
    """`year`'s per-version count changes; None if its rows mostly lack a `verifieddate`."""
    crashes = pd.read_parquet(PORTAL_DIR / str(year) / 'crash.parquet', columns=COLUMNS)  # noqa: F841 (read in SQL)
    verified = crashes.verifieddate.notna().mean()
    if verified < MIN_VERIFIED:
        err(f'{year}: {verified:.1%} of rows have a verifieddate; skipping')
        return None
    if verified < 1:
        raise ValueError(f'{year}: {(~crashes.verifieddate.notna()).sum()} rows without a verifieddate')
    # Versions share county, muni, case number and date (`latest_portal_versions`); rows without a case number are
    # each their own crash.
    return duckdb.sql("""
        WITH r AS (
            SELECT
                CASE WHEN casenumber IS NULL THEN 'id ' || id_cr
                     ELSE concat_ws('|', countycode, municipalitycode, casenumber, dateofcrash) END AS k,
                id_cr, verifieddate, dateofcrash, countycode,
                (fatalcrashind = 'Y')::INT AS f,
                CASE WHEN fatalcrashind = 'Y' THEN coalesce(fatalitycount, 0) ELSE 0 END AS d,
                (severitycode = 'I')::INT AS i,
            FROM crashes
        ), v AS (
            SELECT *,
                row_number() OVER w AS n,
                lag(f, 1, 0) OVER w AS f0, lag(d, 1, 0) OVER w AS d0, lag(i, 1, 0) OVER w AS i0,
            FROM r
            WINDOW w AS (PARTITION BY k ORDER BY verifieddate, id_cr)
        )
        SELECT
            dateofcrash::DATE AS date,
            countycode::TINYINT AS cc,
            (date_trunc('week', verifieddate) + INTERVAL 6 DAY)::DATE AS verified,
            count(*) FILTER (n = 1)::INT AS crashes,
            sum(f - f0)::SMALLINT AS fatal,
            sum(d - d0)::SMALLINT AS deaths,
            sum(i - i0)::INT AS injury,
        FROM v
        GROUP BY ALL
        HAVING count(*) FILTER (n = 1) <> 0 OR sum(f - f0) <> 0 OR sum(d - d0) <> 0 OR sum(i - i0) <> 0
        ORDER BY ALL
    """).df()


@command('portal-history')
@option('-o', '--out-dir', default=str(OUT_DIR), help=f'Output directory, one `<year>.parquet` per year (default: {OUT_DIR})')
def portal_history(out_dir: str):
    """Per-version count changes in each portal year's latest export, for "as of" views."""
    years = sorted(int(p.name) for p in PORTAL_DIR.iterdir() if p.name.isdigit() and (p / 'crash.parquet').exists())
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    for year in years:
        h = history(year)
        if h is None:
            continue
        # All versions summed must give the export's own counts.
        final = h.groupby(['date', 'cc'], dropna=False)[VALUES].sum().reset_index()
        final = final[(final[VALUES] != 0).any(axis=1)].sort_values(['date', 'cc']).reset_index(drop=True)
        expected = counts(year)[['date', 'cc', *VALUES]].sort_values(['date', 'cc']).reset_index(drop=True)
        if not final.astype('int64', errors='ignore').equals(expected.astype('int64', errors='ignore')):
            raise ValueError(f'{year}: summed history differs from `portal-stats` counts')
        path = out / f'{year}.parquet'
        pq.write_table(pa.Table.from_pandas(h, preserve_index=False).cast(SCHEMA), path, compression='snappy')
        err(f'{path}: {len(h):,} rows ({path.stat().st_size / 1e3:,.0f} KB), verified {h.verified.min():%Y-%m-%d} to {h.verified.max():%Y-%m-%d}, {h.crashes.sum():,} crashes')
