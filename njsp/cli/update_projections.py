#!/usr/bin/env python
"""Project year-end NJSP fatalities and write `projected.csv`.

Model M3 (`njsp/projection.py`, `specs/done/projection-model.md`): deaths reported so far, scaled up for late reports, plus
the deaths expected after today, from a 3-year baseline shrunk toward the parent geo's. Each count gets an 80% range
(`<col>_lo`, `<col>_hi`).

Rows: the state (blank `cc`, `mc`, `county`, `municipality`), each county (keyed by `county` name; blank `cc`, `mc`),
and each municipality with deaths in the last 10 years or this year (keyed by canonical NJGIN `(cc, mc)`). Columns:
`crashes` (fatal crashes), each victim type and `deaths` (all types): projected year-end counts, rounded; then their
ranges; then the deaths (and fatal crashes, unsuffixed) in the last 365 days (`trailing_365*`) and in the 365 before
those as reported a year ago (`prior_365*`).
"""
from os import chdir
from os.path import exists

import numpy as np
import pandas as pd
from utz import err

from nj_crashes.paths import ROOT_DIR
from njsp import Ytd
from njsp.cli.base import command
from njsp.paths import CRASH_LOG_PQT, PROJECTED_CSV, fauqstats_relpath
from njsp.projection import COUNTS, History, projection
from njsp.ytc import TYPES, to_tc, to_tmc

#: `projection`'s types → `projected.csv` columns.
COLS = {'crashes': 'crashes', **{t: t for t in TYPES}, 'total': 'deaths'}
TRAILING_COLS = [f'{w}_365{s}' for w in ['trailing', 'prior'] for s in ['', *(f'_{t}' for t in TYPES)]]
PROJECTED_COLS = [
    'cc', 'mc', 'county', 'municipality',
    *COLS.values(),
    *(f'{c}_{b}' for c in COLS.values() for b in ['lo', 'hi']),
    *TRAILING_COLS,
]


def apportion(points: pd.DataFrame) -> pd.DataFrame:
    """Round each row's victim-type points so they sum to the row's rounded total (largest remainders first), so the
    per-type bars and the all-types figure agree."""
    floor = np.floor(points)
    short = (points.sum(axis=1).round() - floor.sum(axis=1)).astype(int)
    order = (points - floor).rank(axis=1, method='first', ascending=False)
    return (floor + order.le(short, axis=0)).astype(int)


def wide(proj: pd.DataFrame) -> pd.DataFrame:
    """`projection`'s rows (one per key) → one row per geo `(level, cc, mc)`, with each count's rounded point and range.
    Points are first moved into their ranges (a point can sit below its deaths reported so far, when last year's late
    reports were net removals; the range can't). Victim types are then apportioned (`apportion`), `deaths` is their
    sum, and its range is widened to hold it if rounding put it outside."""
    point = proj.point.clip(proj.lo, proj.hi).unstack('type')
    lo, hi = proj.lo.unstack('type'), proj.hi.unstack('type')
    point[TYPES] = apportion(point[TYPES])
    point['total'] = point[TYPES].sum(axis=1)
    point['crashes'] = point['crashes'].round()
    lo['total'] = np.minimum(lo['total'], point['total'])
    hi['total'] = np.maximum(hi['total'], point['total'])
    return pd.concat({
        **{c: point[t] for t, c in COLS.items()},
        **{f'{c}_{b}': df[t] for t, c in COLS.items() for b, df in [('lo', lo), ('hi', hi)]},
    }, axis=1).astype(int)


def names(history: History, years: range) -> tuple[pd.Series, pd.DataFrame]:
    """County names by `cc`, and `(county, municipality)` names by NJGIN `(cc, mc)`, from the feed's crashes in
    `years` (latest spelling wins)."""
    crashes = pd.concat([history.final(y) for y in years]).sort_values('dt')
    df = pd.DataFrame({
        'cc': crashes.CCODE.astype(int).values,
        'mc_sp': crashes.MCODE.str[2:].astype('Int64').values,
        'county': crashes.CNAME.values,
        'municipality': crashes.MNAME.values,
    }).merge(history.sp2gin, on=['cc', 'mc_sp'], how='left', validate='many_to_one')
    counties = df.groupby('cc').county.last()
    munis = df.dropna(subset=['mc_gin']).astype({'mc_gin': int}).groupby(['cc', 'mc_gin'])[['county', 'municipality']].last()
    munis.index = munis.index.set_names(['cc', 'mc'])
    return counties, munis


@command
def update_projections():
    """Update projected year-end fatalities based on latest NJSP data."""
    chdir(ROOT_DIR)  # `Ytd` walks git history; run from the repo root
    ytd = Ytd()
    # `cur_year` is data-derived (crash-log's latest event), not the wall clock,
    # so the guard skips only when the current year's feed genuinely has no file.
    current_year = ytd.cur_year
    fauqstats_path = fauqstats_relpath(current_year)
    if not exists(fauqstats_path):
        err(f"Skipping projections: {fauqstats_path} not found (current year data not yet available)")
        return f"Skip NJSP projections ({current_year} data not yet available)"

    history = History(pd.read_parquet(CRASH_LOG_PQT), types=COUNTS)
    x = history.inputs(history.latest, truth=False)
    proj = projection(x)
    err(f"As of {x.rundate} ({x.f * 100:.1f}% of {x.year} elapsed):")
    for t in ['total', 'crashes']:
        r = proj.loc[('state', 0, 0, t)]
        err(f"  {COLS[t]}: {r.c:.0f} reported, ~{r.point:.0f} projected (80%: {r.lo:.0f}–{r.hi:.0f})")

    geos = wide(proj)
    levels = geos.index.get_level_values('level')
    years = range(x.year - history.years_back, x.year + 1)
    counties, munis = names(history, years)

    # Trailing-365d totals (lag-corrected via `crash-log.parquet` replay), so the frontend can show "Last 365
    # days: N" beside the projection.
    def windows(agg, key):
        dfs = []
        for w, crashes in [('trailing', ytd.trailing_365_crashes), ('prior', ytd.prior_365_crashes)]:
            df = agg(crashes)
            if key:
                df = df.groupby(level=key).sum()
            dfs.append(df.rename(columns={'crashes': f'{w}_365', **{t: f'{w}_365_{t}' for t in TYPES}}))
        return pd.concat(dfs, axis=1)

    trailing_county = windows(to_tc, None)
    trailing_muni = windows(to_tmc, ['cc', 'mc'])
    trailing_muni.index = trailing_muni.index.set_levels([lv.astype(int) for lv in trailing_muni.index.levels])

    state = geos[levels == 'state'].reset_index(drop=True)
    state[TRAILING_COLS] = trailing_county[TRAILING_COLS].fillna(0).sum().values
    state['cc'] = state['mc'] = state['county'] = state['municipality'] = ''

    county = geos[levels == 'county'].droplevel(['level', 'mc'])
    county['county'] = counties.reindex(county.index).values
    county = county.set_index('county').join(trailing_county[TRAILING_COLS], how='left').reset_index()
    county['cc'] = county['mc'] = county['municipality'] = ''

    muni = geos[levels == 'muni'].droplevel('level')
    muni = muni[muni.index.isin(munis.index)].join(munis).join(trailing_muni[TRAILING_COLS], how='left').reset_index()

    projected = pd.concat([state, county, muni], ignore_index=True)
    projected[TRAILING_COLS] = projected[TRAILING_COLS].fillna(0).astype(int)
    projected[PROJECTED_COLS].to_csv(PROJECTED_CSV, index=False)
    err(f"Wrote {PROJECTED_CSV}: 1 state + {len(county)} county + {len(muni)} muni rows")
    return "Update NJSP projections"
