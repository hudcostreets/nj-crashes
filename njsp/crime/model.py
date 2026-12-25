"""Best-guess homicides per agency, town, county and state, every year, from NJSP's and the FBI's counts
(`specs/done/homicide-harmonization.md`).

The model works per agency (ORI) and year, the same way in every year:

1. Observations. NJSP: the 2018+ workbooks give each agency's annual count and months reported; the 2001–2017 PDFs
   count by town of occurrence, so each town row goes to that town's police department, the rows of towns NJSP patrols
   go to NJSP's agency in that county, and other agencies get 0 (their cases are already in the town rows). The FBI:
   each agency's monthly counts, a month it didn't report being null.
2. The source covering more months wins; on a tie, NJSP's (its annual compilation is later than what the FBI got).
3. Months the winner lacks are filled at the agency's own monthly rate over the winning observations within
   `WINDOW` years (both sources), kept apart as `imputed`. NJSP's statewide agency in the years it reported for all
   of NJSP (step 4) is a series of its own.
4. In 2022–2023 NJSP reported its own cases statewide (`NJNSP2200`), with no per-county rows; that count is split
   among its county agencies in proportion to their expected counts (`allocated`).

Towns are sums of their police departments; towns NJSP patrols get their 2001–2016 counts from the PDFs (the 2017
report is per agency), and later a population share of NJSP's count in their county (`allocated`). Counties and the state are sums of agencies.
"""
from dataclasses import dataclass

import numpy as np
import pandas as pd

from nj_crashes.muni_changes import CHANGES

#: Years either side whose observations set an agency's monthly rate, for filling unreported months.
WINDOW = 2
NJSP_STATEWIDE = 'NJNSP2200'


@dataclass
class Inputs:
    units: pd.DataFrame
    """`agency_units`: `ori`, `level` (town / njsp / county / state), `cc`, `mc`."""
    fbi_months: pd.DataFrame
    """`fetch_cde_agencies`: `ori`, `month` (`YYYY-MM`), `homicides` (null = not reported)."""
    sp_agencies: pd.DataFrame
    """`ucr_agencies`: `year`, `ori`, `murders`, `months`, `row_type`."""
    sp_towns: pd.DataFrame | None
    """`ucr_towns`: `year`, `report_year`, `cc`, `mc`, `murders`, `row_type`; `None` to model without it."""
    populations: pd.DataFrame
    """Town populations for splitting NJSP's county counts: `cc`, `mc`, `population`."""


def fbi_years(fbi_months: pd.DataFrame, years: range) -> pd.DataFrame:
    """Per ORI and year: `fbi` (sum of reported months), `fbi_months` (how many were reported)."""
    df = fbi_months.assign(year=fbi_months.month.str[:4].astype(int))
    df = df[df.year.isin(years)]
    return (
        df.groupby(['ori', 'year'])
        .agg(fbi=('homicides', 'sum'), fbi_months=('homicides', 'count'))
        .astype(dict(fbi='int32', fbi_months='int8'))
        .reset_index()
    )


def sp_town_years(sp_towns: pd.DataFrame, units: pd.DataFrame) -> pd.DataFrame:
    """NJSP's 2001–2017 PDF counts as per-ORI observations, one report per year: the latest that counts by town, else
    the latest that counts by agency (the 2017 PDF, which also covers 2016, lists agencies).

    By town: each town row → the town's police department; towns without one → NJSP's agency in the county; every
    other agency → 0, its cases being in the town rows. By agency: each row → its ORI."""
    towns = sp_towns[(sp_towns.row_type == 'town') & sp_towns.mc.notna()]
    towns = towns[towns.report_year == towns.year.map(towns.groupby('year').report_year.max())]
    agencies = sp_towns[(sp_towns.row_type == 'agency') & ~sp_towns.year.isin(towns.year) & sp_towns.ori.isin(units.ori)]
    agencies = agencies[agencies.report_year == agencies.year.map(agencies.groupby('year').report_year.max())]
    pds = units[units.level == 'town'].sort_values('ori').drop_duplicates(['cc', 'mc'])[['ori', 'cc', 'mc']]
    njsp = units[units.level == 'njsp'][['ori', 'cc']]
    t = towns.drop(columns='ori', errors='ignore').merge(pds, on=['cc', 'mc'], how='left')
    t = t.merge(njsp.rename(columns=dict(ori='njsp_ori')), on='cc', how='left')
    t['ori'] = t.ori.fillna(t.njsp_ori)
    per_ori = t.groupby(['ori', 'year']).murders.sum()
    full = pd.MultiIndex.from_product([sorted(units.ori), sorted(towns.year.unique())], names=['ori', 'year'])
    by_town = per_ori.reindex(full, fill_value=0).rename('sp').reset_index()
    by_agency = agencies.groupby(['ori', 'year']).murders.sum().rename('sp').reset_index()
    df = pd.concat([by_town, by_agency], ignore_index=True)
    df['sp_months'] = 12
    return df


def sp_agency_years(sp_agencies: pd.DataFrame) -> pd.DataFrame:
    a = sp_agencies[sp_agencies.row_type == 'agency']
    return a[['ori', 'year', 'murders', 'months']].rename(columns=dict(murders='sp', months='sp_months'))


def observations(inputs: Inputs, years: range) -> pd.DataFrame:
    """Per ORI and year: `sp`, `sp_months`, `fbi`, `fbi_months` (null where a source has nothing)."""
    sp = [sp_agency_years(inputs.sp_agencies)]
    if inputs.sp_towns is not None:
        sp.append(sp_town_years(inputs.sp_towns, inputs.units))
    sp = pd.concat(sp, ignore_index=True)
    if sp.duplicated(['ori', 'year']).any():
        raise ValueError('NJSP observations overlap (workbook and PDF years)')
    fbi = fbi_years(inputs.fbi_months, years)
    full = pd.MultiIndex.from_product([sorted(inputs.units.ori), list(years)], names=['ori', 'year']).to_frame(index=False)
    df = full.merge(sp, on=['ori', 'year'], how='left').merge(fbi, on=['ori', 'year'], how='left')
    return df.astype(dict(sp='Int32', sp_months='Int8', fbi='Int32', fbi_months='Int8'))


def merged_away(units: pd.DataFrame) -> pd.Series:
    """Per ORI of a town that merged into another (`muni_changes`), the first year its police department no longer
    exists (Pine Valley's, 2022, folded into Pine Hill with its town). A department is its town's by name."""
    gone = {}
    for c in CHANGES:
        if c.kind != 'merger' or c.old_stem == c.new_stem:
            continue
        town = units[(units.level == 'town') & (units.cc == c.cc) & units.agency.str.startswith(f'{c.old_stem} ')]
        gone.update({ori: c.year for ori in town.ori})
    return pd.Series(gone, dtype='Int16')


def choose(obs: pd.DataFrame) -> pd.DataFrame:
    """Add `source` (sp / fbi / none), `observed` and `months` from the source covering more months (NJSP on ties)."""
    sp_m = obs.sp_months.fillna(0).astype(int)
    fbi_m = obs.fbi_months.fillna(0).astype(int)
    use_sp = (sp_m >= fbi_m) & (sp_m > 0)
    use_fbi = ~use_sp & (fbi_m > 0)
    df = obs.copy()
    df['source'] = np.select([use_sp, use_fbi], ['sp', 'fbi'], 'none')
    df['observed'] = np.select([use_sp, use_fbi], [obs.sp.fillna(0), obs.fbi.fillna(0)], 0).astype(float)
    df['months'] = np.select([use_sp, use_fbi], [sp_m, fbi_m], 0)
    return df


def impute(df: pd.DataFrame, window: int = WINDOW) -> pd.DataFrame:
    """Add `rate` (monthly, from the chosen observations within `window` years) and `imputed` (`rate` × months
    missing). Rows sharing a `rate_key` (default: `ori`) are one series."""
    df = df.sort_values(['ori', 'year']).copy()
    keys = df.rate_key if 'rate_key' in df else df.ori
    rates = pd.Series(0., index=df.index)
    for _, g in df.groupby(keys, sort=False):
        years = g.year.to_numpy()
        counts = g.observed.to_numpy()
        months = g.months.to_numpy()
        for idx, y in zip(g.index, years):
            near = np.abs(years - y) <= window
            m = months[near].sum()
            if m == 0:
                m, c = months.sum(), counts.sum()
            else:
                c = counts[near].sum()
            rates[idx] = c / m if m else 0.
    df['rate'] = rates
    df['imputed'] = df.rate * (12 - df.months)
    return df


def njsp_statewide_years(df: pd.DataFrame, units: pd.DataFrame) -> list[int]:
    """Years NJSP reported its cases statewide only: its statewide agency has an NJSP row, its county agencies none."""
    county_oris = set(units[units.level == 'njsp'].ori)
    state = set(df[(df.ori == NJSP_STATEWIDE) & df.sp.notna()].year)
    counties = set(df[df.ori.isin(county_oris) & df.sp.notna()].year)
    return sorted(state - counties)


def rate_keys(df: pd.DataFrame, units: pd.DataFrame) -> pd.Series:
    """Per row, the series whose observations set its monthly rate: its agency's, except NJSP's statewide agency in
    the years it reported all of NJSP's cases (`njsp_statewide_years`), a series of its own. In other years it reports
    only its own cases (none, so far), and filling its unreported months at the statewide rate double-counted the
    county agencies' cases (2021: 1.9)."""
    statewide = (df.ori == NJSP_STATEWIDE) & df.year.isin(njsp_statewide_years(df, units))
    return df.ori.where(~statewide, f'{NJSP_STATEWIDE}:statewide')


def allocate_njsp_statewide(df: pd.DataFrame, units: pd.DataFrame) -> pd.DataFrame:
    """Years NJSP reported its cases statewide only (its county agencies have no NJSP rows): split the statewide
    agency's count among the county agencies by their expected counts (`12 × rate`)."""
    df = df.copy()
    df['allocated'] = 0.
    county_oris = set(units[units.level == 'njsp'].ori)
    for year in njsp_statewide_years(df, units):
        g = df[df.year == year]
        state = g[g.ori == NJSP_STATEWIDE]
        counties = g[g.ori.isin(county_oris)]
        total = float(state.observed.iloc[0] + state.imputed.iloc[0])
        expected = 12 * counties.rate
        shares = expected / expected.sum() if expected.sum() else pd.Series(1 / len(counties), index=counties.index)
        df.loc[counties.index, ['observed', 'imputed']] = 0.
        df.loc[counties.index, 'allocated'] = total * shares
        df.loc[counties.index, 'source'] = 'sp_statewide'
        df.loc[counties.index, 'months'] = state.months.iloc[0]
        df.loc[state.index, ['observed', 'imputed']] = 0.
        df.loc[state.index, 'source'] = 'allocated_to_counties'
    return df


def agency_estimates(inputs: Inputs, years: range) -> pd.DataFrame:
    """Per ORI and year: the observations, `source`, `observed`, `months`, `rate`, `imputed`, `allocated`,
    `homicides` (their sum)."""
    obs = observations(inputs, years)
    gone = obs.ori.map(merged_away(inputs.units))
    obs = obs[~(gone <= obs.year).fillna(False)]
    df = choose(obs)
    df = impute(df.assign(rate_key=lambda d: rate_keys(d, inputs.units))).drop(columns='rate_key')
    df = allocate_njsp_statewide(df, inputs.units)
    df['homicides'] = df.observed + df.imputed + df.allocated
    return df.merge(inputs.units[['ori', 'level', 'cc', 'mc']], on='ori', how='left')


def town_estimates(agencies: pd.DataFrame, inputs: Inputs) -> pd.DataFrame:
    """Per town and year. Towns with a police department: its estimate. Towns NJSP patrols: their own NJSP count in
    years the PDFs cover, else a population share of NJSP's estimate for the county (`allocated`). `months`: the
    months of the year the reports cover (the fewest, where a town has two departments)."""
    cols = ['observed', 'imputed', 'allocated', 'homicides']
    pd_towns = (
        agencies[agencies.level == 'town']
        .groupby(['cc', 'mc', 'year'])
        .agg(**{c: (c, 'sum') for c in cols}, months=('months', 'min'))
        .reset_index()
    )
    has_pd = pd_towns[['cc', 'mc']].drop_duplicates()
    pops = inputs.populations.merge(has_pd, on=['cc', 'mc'], how='left', indicator=True)
    patrolled = pops[pops._merge == 'left_only'].drop(columns='_merge')
    patrolled['share'] = patrolled.population / patrolled.groupby('cc').population.transform('sum')
    njsp = agencies[agencies.level == 'njsp'][['cc', 'year', 'homicides', 'months']]
    split = patrolled.merge(njsp, on='cc')
    split['allocated'] = split.homicides * split.share
    split = split.assign(observed=0., imputed=0.)
    if inputs.sp_towns is not None:
        towns = inputs.sp_towns[(inputs.sp_towns.row_type == 'town') & inputs.sp_towns.mc.notna()]
        towns = towns.sort_values('report_year').drop_duplicates(['year', 'cc', 'mc'], keep='last')
        own = split.merge(towns[['cc', 'mc', 'year', 'murders']], on=['cc', 'mc', 'year'], how='left')
        has = own.murders.notna()
        own.loc[has, 'observed'] = own.loc[has, 'murders'].astype(float)
        own.loc[has, 'allocated'] = 0.
        own.loc[has, 'months'] = 12
        split = own.drop(columns='murders')
    split['homicides'] = split.observed + split.imputed + split.allocated
    split = split[['cc', 'mc', 'year', *cols, 'months']]
    df = pd.concat([pd_towns.assign(njsp_patrolled=False), split.assign(njsp_patrolled=True)], ignore_index=True)
    return df.sort_values(['cc', 'mc', 'year']).reset_index(drop=True)


def aggregate(agencies: pd.DataFrame) -> tuple[pd.DataFrame, pd.DataFrame]:
    """County (by `cc`; statewide agencies excluded) and state sums of the agency estimates. Agency-level allocation
    only places NJSP's statewide count in counties, so statewide it's observed."""
    cols = ['observed', 'imputed', 'allocated', 'homicides']
    counties = agencies[agencies.cc.notna()].groupby(['cc', 'year'])[cols].sum().reset_index()
    state = agencies.groupby('year')[cols].sum().reset_index()
    state['observed'] += state.allocated
    state['allocated'] = 0.
    return counties, state
