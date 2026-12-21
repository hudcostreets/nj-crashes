"""Best-guess homicides per agency, town, county and state, from NJSP and FBI counts (`njsp/crime/model.py`).

Writes `crime/data/agency_units.parquet` (each ORI's town / county / state) and `crime/data/homicide_estimates.parquet`
(long: `year`, `level`, `cc`, `mc`, `ori`, `homicides`, `observed`, `imputed`, `allocated`, plus per-agency sources).
Logs the estimates against the county totals NJSP's reports print (and their sums) and the FBI's statewide series, and a backtest:
the same model with NJSP's reports dropped, which is all there is for years NJSP hasn't published.
"""
from os.path import exists

import pandas as pd
from utz import err

from nj_crashes.paths import (
    CDE_HOMICIDES_PQT, COUNTY_CITY_CODES_PQT, CRIME_DATA_DIR, FBI_AGENCIES_PQT, FBI_AGENCY_MONTHS_PQT,
    HOMICIDE_ESTIMATES_PQT, PUBLIC_DIR, SP_AGENCIES_PQT, SP_TOWNS_PQT,
)
from njsp.cli.base import command
from njsp.crime.agencies import agency_units
from njsp.crime.model import Inputs, agency_estimates, aggregate, town_estimates

FIRST_YEAR = 2001
AGENCY_UNITS_PQT = f'{CRIME_DATA_DIR}/agency_units.parquet'
POPULATION_PQT = f'{PUBLIC_DIR}/census/population.parquet'
NJSP_MUNI_CODES_PQT = 'njsp/data/muni_codes.parquet'


def last_full_year(fbi_months: pd.DataFrame) -> int:
    """The year before the FBI's latest reported month: agencies report the current month as it goes (137 had
    December 2026 on the 20th), so that year is never complete."""
    return int(fbi_months[fbi_months.homicides.notna()].month.max()[:4]) - 1


def town_populations(years: range) -> pd.DataFrame:
    """Latest census population per town (`cc`, `mc`, `population`), for splitting NJSP's county counts."""
    pop = pd.read_parquet(POPULATION_PQT)
    pop = pop[(pop.level == 'muni') & pop.year.le(years[-1])]
    pop = pop.sort_values('year').drop_duplicates(['cc', 'mc'], keep='last')
    return pop[['cc', 'mc', 'population']].astype(dict(cc='Int8', mc='Int16'))


def report_county_totals(sp_towns: pd.DataFrame | None, sp_agencies: pd.DataFrame, cn2cc: pd.Series) -> pd.Series:
    """NJSP's printed county totals, by `county` (name; the 2018–2021 workbooks' "State Police" sheet is one) and
    `year`: the latest printing of each year in the PDFs, then the workbooks' "County Totals"."""
    totals = [sp_agencies[sp_agencies.row_type == 'county_total'][['county', 'year', 'murders']]]
    if sp_towns is not None:
        ct = sp_towns[sp_towns.row_type == 'county_total']
        ct = ct[ct.report_year == ct.year.map(ct.groupby('year').report_year.max())]
        totals.insert(0, ct[['county', 'year', 'murders']])
    return pd.concat(totals, ignore_index=True).set_index(['county', 'year']).murders


def compare(name: str, est: pd.Series, ref: pd.Series):
    d = pd.concat([est.rename('model'), ref.rename(name)], axis=1).dropna()
    d['diff'] = d.model - d[name]
    err(f'model vs {name}:')
    for idx, r in d.iterrows():
        err(f'  {idx}: {r.model:6.1f} vs {r[name]:4.0f}  ({r["diff"]:+.1f})')


@command
def homicide_model():
    """Best-guess homicides per agency, town, county and state, from NJSP and FBI counts."""
    fbi = pd.read_parquet(FBI_AGENCIES_PQT)
    fbi_months = pd.read_parquet(FBI_AGENCY_MONTHS_PQT)
    sp_agencies = pd.read_parquet(SP_AGENCIES_PQT)
    sp_towns = pd.read_parquet(SP_TOWNS_PQT) if exists(SP_TOWNS_PQT) else None
    if sp_towns is None:
        err(f'{SP_TOWNS_PQT} missing: modelling 2001–2017 from FBI counts only')
    munis = pd.read_parquet(COUNTY_CITY_CODES_PQT)
    units = agency_units(fbi, sp_agencies, munis, pd.read_parquet(NJSP_MUNI_CODES_PQT))
    years = range(FIRST_YEAR, last_full_year(fbi_months) + 1)
    inputs = Inputs(units=units, fbi_months=fbi_months, sp_agencies=sp_agencies, sp_towns=sp_towns, populations=town_populations(years))

    agencies = agency_estimates(inputs, years)
    towns = town_estimates(agencies, inputs)
    counties, state = aggregate(agencies)

    err(f'Agency sources by year (ORIs):')
    err(agencies.pivot_table(index='year', columns='source', values='ori', aggfunc='count', fill_value=0).to_string())
    cn2cc = munis[['cc', 'cn']].drop_duplicates().set_index('cn').cc
    report = report_county_totals(sp_towns, sp_agencies, cn2cc)
    compare('NJSP reports, statewide', state.set_index('year').homicides, report.groupby('year').sum())
    cde = pd.read_parquet(CDE_HOMICIDES_PQT)
    compare('FBI statewide', state.set_index('year').homicides, cde.groupby(cde.month.str[:4].astype(int)).homicides.sum())
    rc = report.reset_index()
    rc = rc.assign(cc=rc.county.map(cn2cc)).dropna(subset='cc').astype(dict(cc=int)).set_index(['cc', 'year']).murders
    d = (counties.set_index(['cc', 'year']).homicides - rc).dropna()
    err(f'model vs NJSP reports, counties: {(d.abs() < .5).sum()} of {len(d)} county-years within 0.5; largest gaps:')
    err(d[d.abs() >= .5].sort_values(key=abs, ascending=False).head(15).round(1).to_string())

    backtest = agency_estimates(
        Inputs(units=units, fbi_months=fbi_months, sp_agencies=sp_agencies.iloc[:0], sp_towns=None, populations=inputs.populations),
        years,
    )
    _, bt_state = aggregate(backtest)
    compare('model without NJSP', state.set_index('year').homicides, bt_state.set_index('year').homicides)

    cols = ['observed', 'imputed', 'allocated', 'homicides']
    out = pd.concat([
        agencies[['year', 'cc', 'mc', 'ori', *cols, 'months', 'source', 'sp', 'sp_months', 'fbi', 'fbi_months']].assign(level='agency'),
        towns.assign(level='town'),
        counties.assign(level='county'),
        state.assign(level='state'),
    ], ignore_index=True)
    out = out[['year', 'level', 'cc', 'mc', 'ori', *cols, 'months', 'source', 'sp', 'sp_months', 'fbi', 'fbi_months', 'njsp_patrolled']]
    out = out.astype(dict(year='int16', cc='Int8', mc='Int16', months='Int8'))
    units.to_parquet(AGENCY_UNITS_PQT, index=False)
    out.to_parquet(HOMICIDE_ESTIMATES_PQT, index=False)
    err(f'Wrote {AGENCY_UNITS_PQT} ({len(units)} agencies), {HOMICIDE_ESTIMATES_PQT} ({len(out)} rows)')
