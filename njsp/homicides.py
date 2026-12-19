"""Statewide homicide counts: NJSP's annual reports, extended by the FBI's preliminary counts for later full years."""
import pandas as pd

#: Least share of NJ's population, in any month, whose police agencies reported to the FBI, for a year's FBI count to
#: be shown. 2022–25: 91.5–99.7%; 2021 (the FBI's switch to incident-based reporting) dips to 50%, and an unfinished
#: year falls toward 50% in its last months.
MIN_COVERAGE = 0.9


def fbi_years(cde: pd.DataFrame) -> pd.DataFrame:
    """Full years in `cde` (`fetch_cde_homicides` output): all 12 months, each with at least `MIN_COVERAGE` of the
    population covered, and before the year of its latest month (which may still be filling in). Indexed by `year`:
    `homicides`, `coverage` (population-weighted).
    """
    before = int(cde.month.max()[:4])
    df = cde.assign(year=cde.month.str[:4].astype(int), share=cde.covered / cde.population)
    years = df.groupby('year').agg(
        homicides=('homicides', 'sum'),
        months=('month', 'size'),
        min_share=('share', 'min'),
        covered=('covered', 'sum'),
        population=('population', 'sum'),
    )
    years['coverage'] = years.covered / years.population
    ok = (years.index < before) & (years.months == 12) & (years.min_share >= MIN_COVERAGE)
    return years.loc[ok, ['homicides', 'coverage']]


def statewide_homicides(njsp: pd.Series, cde: pd.DataFrame) -> pd.DataFrame:
    """NJSP's yearly counts, plus FBI counts for full years after NJSP's latest. Indexed by `year`: `homicides`,
    `homicide_source` (`njsp` or `fbi`), `homicide_coverage` (FBI rows only).
    """
    out = pd.DataFrame({'homicides': njsp, 'homicide_source': 'njsp', 'homicide_coverage': float('nan')})
    fbi = fbi_years(cde)
    fbi = fbi[fbi.index > njsp.index.max()]
    fbi = pd.DataFrame({'homicides': fbi.homicides, 'homicide_source': 'fbi', 'homicide_coverage': fbi.coverage.round(4)})
    out = pd.concat([out, fbi])
    out.index.name = 'year'
    return out
