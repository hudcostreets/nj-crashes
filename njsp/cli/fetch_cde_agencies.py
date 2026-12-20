"""Fetch each NJ police agency's monthly homicides from the FBI Crime Data Explorer, into `crime/data/`.

`fbi_agencies.parquet`: the FBI's NJ agency list (`agency/byStateAbbr/NJ`): `ori`, `agency`, `agency_type`, `county`
(the FBI's, upper-case; "NOT SPECIFIED" for statewide agencies), `latitude`, `longitude`, `is_nibrs`,
`nibrs_start_date`. Only agencies that exist now are listed, and only those have series: towns NJSP patrols are
inside NJSP's per-county agencies (`NJ0ccSP00`) in every year, and pre-merger Princeton's ORIs return nothing.

`fbi_agency_months.parquet`: one row per agency and month from January `FIRST_YEAR`: `ori`, `month` (`YYYY-MM`),
`homicides` (murder and nonnegligent manslaughter victims; null when the agency didn't report that month, which the
API distinguishes from 0), `clearances`, `population` (the agency's, as the FBI has it).

One API call per agency (~580; api.data.gov allows 1,000 an hour per key, in `$CDE_API_KEY`).
"""
import json
from datetime import date
from os import environ, makedirs
from time import sleep
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

import pandas as pd
from utz import err

from nj_crashes.paths import CRIME_DATA_DIR, FBI_AGENCIES_PQT, FBI_AGENCY_MONTHS_PQT
from njsp.cli.base import command

BASE = 'https://api.usa.gov/crime/fbi/cde'
FIRST_YEAR = 2000
SKIP_SERIES = {'New Jersey', 'United States'}


def get(path: str, key: str, retries: int = 5, **query) -> dict:
    url = f'{BASE}/{path}?{urlencode({**query, "API_KEY": key})}'
    for attempt in range(retries):
        try:
            with urlopen(Request(url, headers={'User-Agent': 'nj-crashes'}), timeout=60) as r:
                return json.load(r)
        except HTTPError as e:
            if e.code not in (429, 500, 502, 503, 504) or attempt == retries - 1:
                raise
            wait = 60 if e.code == 429 else 2 ** attempt
            err(f'{path}: HTTP {e.code}, retrying in {wait}s')
            sleep(wait)


def parse_agencies(body: dict) -> pd.DataFrame:
    rows = [
        dict(
            ori=a['ori'], agency=a['agency_name'], agency_type=a['agency_type_name'], county=a['counties'],
            latitude=a['latitude'], longitude=a['longitude'], is_nibrs=a['is_nibrs'], nibrs_start_date=a['nibrs_start_date'],
        )
        for county_agencies in body.values()
        for a in county_agencies
    ]
    return pd.DataFrame(rows).sort_values('ori').reset_index(drop=True)


def parse_agency_months(ori: str, body: dict) -> pd.DataFrame | None:
    """Monthly rows for one agency; `None` if the API has no series for it."""
    actuals = body['offenses']['actuals'] or {}
    names = {k.removesuffix(' Offenses') for k in actuals if k.endswith(' Offenses')} - SKIP_SERIES
    if not names:
        return None
    [name] = names
    offenses = actuals[f'{name} Offenses']
    clearances = actuals.get(f'{name} Clearances') or {}
    population = (body['populations']['population'] or {}).get(name) or {}
    df = pd.DataFrame([
        dict(ori=ori, month=f'{k[3:]}-{k[:2]}', homicides=v, clearances=clearances.get(k), population=population.get(k))
        for k, v in offenses.items()
    ])
    return df.astype(dict(homicides='Int32', clearances='Int32', population='Int64'))


@command
def fetch_cde_agencies():
    """Fetch each NJ police agency's monthly homicides from the FBI Crime Data Explorer."""
    key = environ.get('CDE_API_KEY')
    if not key:
        raise RuntimeError('$CDE_API_KEY not set (an api.data.gov key)')
    agencies = parse_agencies(get('agency/byStateAbbr/NJ', key))
    err(f'{len(agencies)} NJ agencies')
    today = date.today()
    query = {'from': f'01-{FIRST_YEAR}', 'to': f'{today.month:02d}-{today.year}'}
    dfs = []
    missing = []
    for i, ori in enumerate(agencies.ori):
        df = parse_agency_months(ori, get(f'summarized/agency/{ori}/HOM', key, **query))
        if df is None:
            missing.append(ori)
        else:
            dfs.append(df)
        if (i + 1) % 50 == 0:
            err(f'  {i + 1}/{len(agencies)}')
    if missing:
        err(f'{len(missing)} agencies without a series: {" ".join(missing)}')
    months = pd.concat(dfs, ignore_index=True).sort_values(['ori', 'month']).reset_index(drop=True)
    by_year = months.groupby(months.month.str[:4]).agg(homicides=('homicides', 'sum'), reported=('homicides', 'count'), months=('homicides', 'size'))
    for year, r in by_year.iterrows():
        err(f'  {year}: {r.homicides} homicides, {r.reported}/{r.months} agency-months reported')
    makedirs(CRIME_DATA_DIR, exist_ok=True)
    agencies.to_parquet(FBI_AGENCIES_PQT, index=False)
    months.to_parquet(FBI_AGENCY_MONTHS_PQT, index=False)
    err(f'Wrote {FBI_AGENCIES_PQT} ({len(agencies)} rows), {FBI_AGENCY_MONTHS_PQT} ({len(months)} rows)')
