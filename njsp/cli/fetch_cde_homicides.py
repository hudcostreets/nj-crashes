"""Fetch the FBI Crime Data Explorer's monthly NJ homicide counts into `data/cde_homicides.parquet`.

One API call (`summarized/state/NJ/HOM`; key in `$CDE_API_KEY`, from api.data.gov) covering every month from January
2019 to the latest the FBI has. Columns: `month` (`YYYY-MM`), `homicides`, `population` (NJ's), `covered` (population
of the agencies that reported that month). Recent months are incomplete (fewer agencies have reported), so
`update_www_data` uses only full years with high coverage, and only years NJSP's own reports (`data/homicides.parquet`)
don't have yet.
"""
import json
from datetime import date
from os import environ
from urllib.parse import urlencode
from urllib.request import Request, urlopen

import pandas as pd
from utz import err

from nj_crashes.paths import CDE_HOMICIDES_PQT
from njsp.cli.base import command

URL = 'https://api.usa.gov/crime/fbi/cde/summarized/state/NJ/HOM'
FIRST_YEAR = 2019
STATE = 'New Jersey'


def parse(body: dict) -> pd.DataFrame:
    """One row per month, from the API's `MM-YYYY`-keyed maps."""
    homicides = body['offenses']['actuals'][f'{STATE} Offenses']
    population = body['populations']['population'][STATE]
    covered = body['populations']['participated_population'][STATE]
    df = pd.DataFrame([
        dict(month=f'{k[3:]}-{k[:2]}', homicides=v, population=population[k], covered=covered[k])
        for k, v in homicides.items()
    ])
    return df.astype(dict(homicides='int32', population='int64', covered='int64')).sort_values('month').reset_index(drop=True)


@command
def fetch_cde_homicides():
    """Fetch monthly NJ homicides from the FBI Crime Data Explorer."""
    key = environ.get('CDE_API_KEY')
    if not key:
        raise RuntimeError('$CDE_API_KEY not set (an api.data.gov key)')
    today = date.today()
    query = urlencode({'from': f'01-{FIRST_YEAR}', 'to': f'{today.month:02d}-{today.year}', 'API_KEY': key})
    with urlopen(Request(f'{URL}?{query}', headers={'User-Agent': 'nj-crashes'}), timeout=60) as r:
        body = json.load(r)
    df = parse(body)
    refreshed = body['cde_properties']['last_refresh_date']['UCR']
    err(f'FBI CDE (refreshed {refreshed}): {len(df)} months, {df.month.iloc[0]} to {df.month.iloc[-1]}')
    by_year = df.groupby(df.month.str[:4]).agg(
        homicides=('homicides', 'sum'), months=('month', 'size'), covered=('covered', 'sum'), population=('population', 'sum'),
    )
    for year, r in by_year.iterrows():
        err(f'  {year}: {r.homicides} homicides, {r.months} months, {r.covered / r.population:.1%} of population covered')
    df.to_parquet(CDE_HOMICIDES_PQT, index=False)
    err(f'Wrote {CDE_HOMICIDES_PQT}')
