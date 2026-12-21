#!/usr/bin/env python
"""Generate Parquet data files for frontend plots."""
import json
from os.path import join

import click
import pandas as pd
from utz import err

from njsp.cli.base import command
from njsp.paths import CRASHES_PQT, WWW_NJSP

# `projected.csv` stays CSV — it's tiny (~500B), the FE consumes it via the
# CSV register hook, and parquet's header overhead would dwarf the payload.
# Everything else (monthly: 836KB, ytd: 1.1MB, etc.) flips to parquet.

CC2CN = {
    1: 'Atlantic', 2: 'Bergen', 3: 'Burlington', 4: 'Camden', 5: 'Cape May',
    6: 'Cumberland', 7: 'Essex', 8: 'Gloucester', 9: 'Hudson', 10: 'Hunterdon',
    11: 'Mercer', 12: 'Middlesex', 13: 'Monmouth', 14: 'Morris', 15: 'Ocean',
    16: 'Passaic', 17: 'Salem', 18: 'Somerset', 19: 'Sussex', 20: 'Union', 21: 'Warren',
}

CC2MC2MN_PATH = join('www', 'public', 'njdot', 'cc2mc2mn.json')
CN2CC = {v: k for k, v in CC2CN.items()}


def load_cc2mc2mn():
    """Load municipality name mapping: { cc: { mc: muni_name } }."""
    with open(CC2MC2MN_PATH) as f:
        raw = json.load(f)
    # raw structure: { cc_str: { cn: "County Name", mc2mn: { mc_str: "Muni Name" } } }
    result = {}
    for cc_str, info in raw.items():
        mc2mn = info.get('mc2mn', {})
        result[int(cc_str)] = {int(mc): name for mc, name in mc2mn.items()}
    return result


def muni_label(cc, mc, cc2mc2mn):
    """Return 'MuniName (CountyName)' for a given cc/mc pair."""
    cn = CC2CN.get(cc, f'County {cc}')
    mn = cc2mc2mn.get(cc, {}).get(mc, f'Muni {mc}')
    return cn, mn


@command
@click.option('-f', '--force', is_flag=True, help="Force regeneration even if files exist")
def update_www_data(force):
    """Generate Parquet data files for frontend plots."""
    err(f"Loading {CRASHES_PQT}...")
    crashes = pd.read_parquet(CRASHES_PQT)

    # Load municipality names
    cc2mc2mn = load_cc2mc2mn()

    # Add derived columns
    crashes['year'] = crashes['dt'].dt.year
    crashes['month'] = crashes['dt'].dt.month
    crashes['day_of_year'] = crashes['dt'].dt.dayofyear
    crashes['fatalities'] = crashes['tk'].fillna(0).astype(int)
    crashes['driver'] = crashes['dk'].fillna(0).astype(int)
    crashes['passenger'] = crashes['ok'].fillna(0).astype(int)
    crashes['pedestrian'] = crashes['pk'].fillna(0).astype(int)
    crashes['cyclist'] = crashes['bk'].fillna(0).astype(int)
    crashes['county'] = crashes['cc'].map(CC2CN).fillna('')

    # Build list of (cc, mc) pairs present in data
    muni_pairs = (
        crashes[['cc', 'mc']].drop_duplicates()
        .sort_values(['cc', 'mc'])
        .values.tolist()
    )

    # 1. YTD data: cumulative deaths by day of year for each year
    ytd_path = join(WWW_NJSP, 'ytd.parquet')
    err(f"Generating {ytd_path}...")

    type_cols = ['driver', 'passenger', 'pedestrian', 'cyclist']
    ytd_cum_cols = [f'{c}_cumulative' for c in type_cols] + ['cumulative']
    ytd_out_cols = [
        'county', 'cc', 'mc', 'year', 'day_of_year', 'date_label',
        'fatalities', *type_cols, 'cumulative', *(f'{c}_cumulative' for c in type_cols),
    ]

    def compute_ytd(df, county=None, cc=None, mc=None):
        agg_cols = {'fatalities': 'sum', **{c: 'sum' for c in type_cols}}
        ytd = (
            df
            .groupby(['year', 'day_of_year'])
            .agg(agg_cols)
            .reset_index()
        )
        ytd['cumulative'] = ytd.groupby('year')['fatalities'].cumsum()
        for c in type_cols:
            ytd[f'{c}_cumulative'] = ytd.groupby('year')[c].cumsum()
        ytd['date_label'] = pd.to_datetime(ytd['day_of_year'], format='%j').dt.strftime('%b %d')
        ytd['county'] = county
        ytd['cc'] = cc
        ytd['mc'] = mc
        return ytd[ytd_out_cols]

    ytd_parts = [compute_ytd(crashes)]
    for cn in sorted(CC2CN.values()):
        ytd_parts.append(compute_ytd(crashes[crashes['county'] == cn], cn, cc=CN2CC[cn]))
    for cc_val, mc_val in muni_pairs:
        cn = CC2CN.get(cc_val, None)
        mn = cc2mc2mn.get(cc_val, {}).get(mc_val, f'Muni {mc_val}')
        muni_data = crashes[(crashes['cc'] == cc_val) & (crashes['mc'] == mc_val)]
        if muni_data['fatalities'].sum() > 0:
            ytd_parts.append(compute_ytd(muni_data, cn, cc_val, mc_val))
    ytd = pd.concat(ytd_parts, ignore_index=True)
    ytd['cc'] = ytd['cc'].astype('Int64')
    ytd['mc'] = ytd['mc'].astype('Int64')
    ytd.to_parquet(ytd_path, compression='snappy', index=False)
    err(f"  Wrote {len(ytd)} rows")

    # 2. Monthly timeseries: deaths per month with 12-mo rolling average
    monthly_path = join(WWW_NJSP, 'monthly.parquet')
    err(f"Generating {monthly_path}...")

    def compute_monthly(df, county=None, cc=None, mc=None):
        agg_cols = {'fatalities': 'sum', 'driver': 'sum', 'passenger': 'sum', 'pedestrian': 'sum', 'cyclist': 'sum'}
        monthly = (
            df
            .groupby(['year', 'month'])
            .agg(agg_cols)
            .reset_index()
        )
        monthly['date'] = pd.to_datetime(monthly['year'].astype(str) + '-' + monthly['month'].astype(str).str.zfill(2) + '-01')
        monthly = monthly.sort_values('date')
        monthly['avg_12mo'] = monthly['fatalities'].rolling(window=12, min_periods=1).mean().round(1)
        monthly['county'] = county
        monthly['cc'] = cc
        monthly['mc'] = mc
        return monthly[['county', 'cc', 'mc', 'date', 'year', 'month', 'fatalities', 'driver', 'passenger', 'pedestrian', 'cyclist', 'avg_12mo']]

    monthly_parts = [compute_monthly(crashes)]
    for cn in sorted(CC2CN.values()):
        monthly_parts.append(compute_monthly(crashes[crashes['county'] == cn], cn, cc=CN2CC[cn]))
    for cc_val, mc_val in muni_pairs:
        cn = CC2CN.get(cc_val, None)
        muni_data = crashes[(crashes['cc'] == cc_val) & (crashes['mc'] == mc_val)]
        if muni_data['fatalities'].sum() > 0:
            monthly_parts.append(compute_monthly(muni_data, cn, cc_val, mc_val))
    monthly = pd.concat(monthly_parts, ignore_index=True)
    monthly['cc'] = monthly['cc'].astype('Int64')
    monthly['mc'] = monthly['mc'].astype('Int64')

    monthly.to_parquet(monthly_path, compression='snappy', index=False)
    err(f"  Wrote {len(monthly)} rows")

    # 3. Month-year data: deaths by year and month
    month_year_path = join(WWW_NJSP, 'month-year.parquet')
    err(f"Generating {month_year_path}...")

    def compute_month_year(df, county=None, cc=None, mc=None):
        my = (
            df
            .groupby(['year', 'month'])['fatalities']
            .sum()
            .reset_index()
        )
        my['county'] = county
        my['cc'] = cc
        my['mc'] = mc
        return my[['county', 'cc', 'mc', 'year', 'month', 'fatalities']]

    my_parts = [compute_month_year(crashes)]
    for cn in sorted(CC2CN.values()):
        my_parts.append(compute_month_year(crashes[crashes['county'] == cn], cn, cc=CN2CC[cn]))
    for cc_val, mc_val in muni_pairs:
        cn = CC2CN.get(cc_val, None)
        muni_data = crashes[(crashes['cc'] == cc_val) & (crashes['mc'] == mc_val)]
        if muni_data['fatalities'].sum() > 0:
            my_parts.append(compute_month_year(muni_data, cn, cc_val, mc_val))
    month_year = pd.concat(my_parts, ignore_index=True)
    month_year['cc'] = month_year['cc'].astype('Int64')
    month_year['mc'] = month_year['mc'].astype('Int64')
    month_year.to_parquet(month_year_path, compression='snappy', index=False)
    err(f"  Wrote {len(month_year)} rows")

    # 4. year-type-county: per-year, per-county fatality breakdown by victim type
    ytc_path = join(WWW_NJSP, 'year-type-county.parquet')
    err(f"Generating {ytc_path}...")
    ytc = (
        crashes[crashes['county'] != '']
        .groupby(['year', 'county'])
        .agg(driver=('driver', 'sum'),
             passenger=('passenger', 'sum'),
             cyclist=('cyclist', 'sum'),
             pedestrian=('pedestrian', 'sum'),
             crashes=('year', 'size'))
        .reset_index()
    )
    ytc.to_parquet(ytc_path, compression='snappy', index=False)
    err(f"  Wrote {len(ytc)} rows")

    # 5. Crash-homicide comparison: traffic deaths (NJSP; statewide also NJDOT) vs the homicide model's estimates
    crash_homicide_path = join(WWW_NJSP, 'crash-homicide.parquet')
    err(f"Generating {crash_homicide_path}...")
    from nj_crashes.paths import HOMICIDE_ESTIMATES_PQT
    est = pd.read_parquet(HOMICIDE_ESTIMATES_PQT)
    est = est.assign(homicides_filled=est.imputed + est.allocated)
    # Towns the State Police patrol, in years it reports per county: its count for the county's patrolled towns (the
    # sum of their shares), and each town's share of it (by population, the same every year). The rounded town counts
    # can't give these back: 0.15 of 1.24 is 12%, 0.2 of 1.3 is 15%.
    patrolled = est[(est.level == 'town') & est.njsp_patrolled.astype('boolean').fillna(False)]
    share_from = patrolled[patrolled.allocated > 0].year.min()
    njsp_county = (
        patrolled[patrolled.year >= share_from]
        .groupby(['cc', 'year']).allocated.sum().rename('njsp_county_homicides')
    )
    shares = (
        patrolled.join(njsp_county, on=['cc', 'year'])
        .query('njsp_county_homicides > 0')
        .assign(njsp_share=lambda d: d.allocated / d.njsp_county_homicides)
        .groupby(['cc', 'mc']).njsp_share.first()
    )
    years = sorted(est.year.unique())
    # Years resting on NJSP's annual reports; later ones (not yet published) on the FBI's monthly counts
    sp_years = set(est[(est.level == 'agency') & (est.source == 'sp')].year)

    njsp_years = range(crashes.year.min(), crashes.year.max() + 1)
    cm = pd.read_parquet(join('njdot', 'data', 'cm.pqt'))
    dot_td = cm.groupby(cm['Date'].dt.year)['Total Killed'].sum()

    def make_cmp(td: pd.Series, hom: pd.DataFrame, source: str, county: str = '', mc=None) -> pd.DataFrame:
        """One row per year with a homicide estimate that `source` covers; `td` (traffic deaths by year) is 0 where
        it has no row."""
        covered = njsp_years if source == 'njsp' else dot_td.index
        hom = hom[hom.year.isin(covered)]
        cmp = hom.set_index('year')[['homicides', 'homicides_filled']].round(1)
        cmp['traffic_deaths'] = td.reindex(cmp.index, fill_value=0).astype(int)
        # No ratio against a fraction of a homicide (a town's share of an estimate): 2 deaths / 0.1 isn't "20x"
        cmp['ratio'] = (cmp.traffic_deaths / cmp.homicides).where(cmp.homicides >= 1).round(2)
        cmp['homicides_source'] = ['njsp' if y in sp_years else 'fbi' for y in cmp.index]
        cmp['njsp_patrolled'] = bool(hom.njsp_patrolled.iloc[0]) if mc is not None else None
        # Towns: the months of the year their police reports cover (12 unless a department, or the State Police for
        # the towns it patrols, reported part of it)
        cmp['homicides_months'] = hom.set_index('year').months.astype(float) if mc is not None else float('nan')
        key = (int(hom.cc.iloc[0]), mc) if mc is not None else None
        if key is not None and key in shares.index:
            cmp['njsp_county_homicides'] = njsp_county.xs(key[0]).reindex(cmp.index).round(2)
            cmp['njsp_share'] = round(float(shares[key]), 4)
        else:
            cmp['njsp_county_homicides'] = cmp['njsp_share'] = float('nan')
        return cmp.reset_index().assign(source=source, county=county, mc=mc)

    parts = []
    state = est[est.level == 'state']
    parts.append(make_cmp(crashes.groupby('year')['fatalities'].sum(), state, 'njsp'))
    parts.append(make_cmp(dot_td, state, 'njdot'))
    county_td = crashes.groupby(['cc', 'year'])['fatalities'].sum()
    for cc, hom in est[est.level == 'county'].groupby('cc'):
        td = county_td.xs(cc) if cc in county_td.index.get_level_values(0) else pd.Series(dtype=int)
        parts.append(make_cmp(td, hom, 'njsp', county=CC2CN[cc]))
    town_td = crashes.groupby(['cc', 'mc', 'year'])['fatalities'].sum()
    for (cc, mc), hom in est[est.level == 'town'].groupby(['cc', 'mc']):
        td = town_td.xs((cc, mc)) if (cc, mc) in town_td.index.droplevel(2) else pd.Series(dtype=int)
        parts.append(make_cmp(td, hom, 'njsp', county=CC2CN[cc], mc=mc))
    result = pd.concat(parts, ignore_index=True)
    result['mc'] = result['mc'].astype('Int16')
    result['njsp_patrolled'] = result['njsp_patrolled'].astype('boolean')
    result['njsp_county_homicides'] = result['njsp_county_homicides'].astype('Float64')
    result['njsp_share'] = result['njsp_share'].astype('Float64')
    result['homicides_months'] = result['homicides_months'].astype('Int8')
    result = result[['source', 'county', 'mc', 'year', 'traffic_deaths', 'homicides', 'homicides_filled', 'homicides_months', 'homicides_source', 'njsp_patrolled', 'njsp_county_homicides', 'njsp_share', 'ratio']]
    result.to_parquet(crash_homicide_path, compression='snappy', index=False)
    err(f"  Wrote {len(result)} rows, {years[0]}–{years[-1]}")

    return "Update www data Parquets"
