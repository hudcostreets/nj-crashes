"""Parse NJSP's 2018+ Uniform Crime Report workbooks (`crime/*.xlsx`) into `crime/data/sp_agencies.parquet`.

Each workbook has one sheet per county (plus, some years, a "State Police" sheet for the statewide NJSP agency), and
in it one block per police agency: a header row (`ORINumber`, `Agency`, `Population`), then "Number of Offenses",
"Rate Per 100,000", "Number of Clearances", … rows, and finally a "County Totals - <County>" block. ORIs are the
FBI's (`NJ0ccmm00` for most local agencies, `NJ0ccSP00` for NJSP in a county, `NJNSP2200` for NJSP statewide,
`NJNPD0000` for Newark), so these rows join to `fetch_cde_agencies`'s directly.

Columns: `year`, `county` (sheet name), `ori` (null on county totals), `agency`, `population`, `murders`,
`clearances` (murders cleared), `months` (months the agency reported; null on county totals), `row_type`
(`agency` / `county_total`), `report_date` (the workbook's "CURRENT DATE").
"""
import re
from datetime import datetime
from os import makedirs
from os.path import join

import pandas as pd
from utz import err

from nj_crashes.paths import CRIME_DATA_DIR, CRIME_DIR, SP_AGENCIES_PQT
from njsp.cli.base import command
from njsp.crime.agencies import normalize_ori
from njsp.xlsx import read_sheets

WORKBOOKS = {
    2018: '2018_Uniform_Crime_Report.xlsx',
    2019: '2019_Uniform_Crime_Report.xlsx',
    2020: '2020_Uniform_Crime_Report.xlsx',
    2021: '2021_Uniform_Crime_Report.xlsx',
    2022: '2022_Uniform_Crime_Report.xlsx',
    2023: '2023_Uniform_Crime_Report.xlsx',
    2024: '2024-AGENCY-GROUPS-OFFENSE-SUMMARY-REPORT.xlsx',
}
ORI_RGX = re.compile(r'NJ[0-9A-Z]{5,7}')
TOTAL_PREFIX = 'County Totals - '


def cell(row: list, i: int):
    return row[i] if i < len(row) else None


def parse_sheet(rows: list[list], year: int, county: str) -> list[dict]:
    """Agency and county-total rows from one county sheet."""
    title = cell(rows[0], 1) or ''
    if not re.search(rf'JAN - {year} TO DEC - {year}', title):
        raise ValueError(f'{year} {county}: unexpected title {title!r}')
    report_date = datetime.strptime(rows[0][0].removeprefix('CURRENT DATE: '), '%m/%d/%Y').date()
    [header_idx] = [i for i, r in enumerate(rows) if cell(r, 0) == 'ORINumber']
    header = rows[header_idx]
    murder_col = header.index('Murder')
    months_col = header.index('Months')
    out = []
    cur = None
    for r in rows[header_idx + 1:]:
        c0, c1 = cell(r, 0), cell(r, 1)
        if c0 is not None and ORI_RGX.fullmatch(str(c0)):
            c0 = normalize_ori(c0)
            if cur and cur['ori'] == c0 and 'murders' not in cur:
                continue  # Some sheets repeat each row (2018 Monmouth)
            cur = dict(year=year, county=county, ori=c0, agency=c1, population=cell(r, 2), row_type='agency')
            out.append(cur)
        elif isinstance(c1, str) and c1.startswith(TOTAL_PREFIX):
            cur = dict(year=year, county=county, ori=None, agency=c1.removeprefix(TOTAL_PREFIX), population=None, row_type='county_total')
            out.append(cur)
        elif c1 == 'Number of Offenses':
            murders, months = cell(r, murder_col), cell(r, months_col)
            if (cur.get('murders'), cur.get('months')) not in [(None, None), (murders, months)]:
                raise ValueError(f'{year} {county}: conflicting "Number of Offenses" rows for {cur["agency"]!r}')
            cur['murders'], cur['months'] = murders, months
        elif c1 == 'Number of Clearances':
            cur['clearances'] = cell(r, murder_col)
    for o in out:
        o['report_date'] = report_date
        if o.get('murders') is None:
            raise ValueError(f'{year} {county}: no "Number of Offenses" row for {o["agency"]!r}')
    return out


def parse_workbook(path: str, year: int) -> pd.DataFrame:
    rows = []
    for name, sheet in read_sheets(path).items():
        if name == 'DocumentMap':
            continue
        rows += parse_sheet(sheet, year, name)
    df = pd.DataFrame(rows)
    return df.astype(dict(year='int16', population='Int64', murders='int32', clearances='Int32', months='Int8'))


def check_totals(df: pd.DataFrame):
    """Each sheet's agency murders should sum to its "County Totals" row."""
    agencies = df[df.row_type == 'agency'].groupby(['year', 'county']).murders.sum()
    totals = df[df.row_type == 'county_total'].set_index(['year', 'county']).murders
    diff = (agencies - totals).dropna()
    bad = diff[diff != 0]
    if len(bad):
        raise ValueError(f'agency sums ≠ county totals:\n{bad}')


@command
def ucr_agencies():
    """Parse NJSP's 2018+ Uniform Crime Report workbooks: murders per police agency."""
    dfs = [parse_workbook(join(CRIME_DIR, name), year) for year, name in WORKBOOKS.items()]
    df = pd.concat(dfs, ignore_index=True)
    check_totals(df)
    cols = ['year', 'county', 'ori', 'agency', 'population', 'murders', 'clearances', 'months', 'row_type', 'report_date']
    df = df[cols]
    for year, g in df[df.row_type == 'agency'].groupby('year'):
        partial = g[g.months < 12]
        err(f'{year}: {len(g)} agencies, {g.murders.sum()} murders; {len(partial)} reported <12 months ({partial.murders.sum()} murders)')
    makedirs(CRIME_DATA_DIR, exist_ok=True)
    df.to_parquet(SP_AGENCIES_PQT, index=False)
    err(f'Wrote {SP_AGENCIES_PQT}: {len(df)} rows')
