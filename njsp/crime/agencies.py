"""Police agencies (ORIs) → the unit their homicides count toward: a town, a county, or the state.

- Municipal police departments → their town, `(cc, mc)` in the site's codes (`data/county-city-codes.parquet`).
  Matched by name within the county: an ORI's digits are NJ's old UCR town codes (also NJSP's crash-data codes), which
  differ from the site's in several counties (Burlington's `NJ0031700` is Willingboro, listed where it sat as
  Levittown), and some `NJ0ccmm00` ORIs aren't towns at all (`NJ0111400` is a state agency).
- NJSP's per-county agencies (`NJ0ccSP00`) → their county, as the towns NJSP patrols there (`level='njsp'`).
- Sheriffs, prosecutors, county and park police, colleges → their county.
- Statewide agencies (NJSP headquarters `NJNSP2200`, NJ Transit, Port Authority, DRPA, Corrections, …) → the state.
"""
import re

import pandas as pd

from nj_crashes.muni_changes import CHANGES

#: Old town names (`nj_crashes.muni_changes`), as an agency's cleaned name → the town it's now (part of).
MERGED = {(c.cc, c.old_stem.upper()): c.new_stem.upper() for c in CHANGES}
#: Name words that say which of two same-stem towns (Freehold Boro / Freehold Twp) an agency is.
TYPE_WORDS = {
    'TOWNSHIP': 'Twp', 'TWP': 'Twp',
    'BOROUGH': 'Boro', 'BORO': 'Boro',
    'CITY': 'City',
    'TOWN': 'Town',
    'VILLAGE': 'Village',
}
STATE_ORIS = {'NJNSP2200', 'NJ0227500', 'NJDRBA000'}


def normalize_ori(ori: str) -> str:
    """NJSP's 2017 PDF and 2018 workbook write its county ORIs without the FBI's trailing `00` (`NJ001SP` →
    `NJ001SP00`)."""
    return f'{ori}00' if re.fullmatch(r'NJ0\d\dSP', ori) else ori


def clean(name: str) -> str:
    """Upper-case, without county qualifiers, punctuation or "police department" words: `'Mansfield Township Police
    Department, Burlington County'` → `'MANSFIELD TOWNSHIP'`."""
    s = name.upper()
    s = re.sub(r'\(.*?\)', ' ', s)
    s = re.sub(r',.*$', ' ', s)
    s = re.sub(r"[.'’]", '', s)
    s = re.sub(r'[-/]', ' ', s)
    s = re.sub(r'\b(POLICE DEPARTMENT|POLICE DEPT|POLICE|DEPARTMENT|DEPT|PD)\b', ' ', s)
    s = re.sub(r'\bMT\b', 'MOUNT', s)
    s = re.sub(r'\bPT\b', 'POINT', s)
    return ' '.join(s.split())


def stem_key(stem: str) -> str:
    return clean(stem)


def ori_town_code(ori: str) -> int | None:
    """The old UCR / NJSP town code in an `NJ0ccmm00` ORI."""
    m = re.fullmatch(r'NJ0\d\d(\d\d)00', ori)
    return int(m[1]) if m else None


def match_town(
    cc: int,
    ori: str,
    names: list[str],
    munis: pd.DataFrame,
    sp_codes: pd.DataFrame,
) -> tuple[int | None, str]:
    """The site `mc` of the town an agency in county `cc` polices, from its names (FBI's and NJSP's), with how it
    matched; `(None, 'unmatched')` if none or several towns fit.

    When a name fits two same-stem towns and doesn't say which ("BOONTON PD": Boonton Town or Boonton Twp), the ORI's
    town code decides, via NJSP's crash-data codes (`sp_codes`: `cc`, `mc_sp`, `mc_gin`), if it picks one of them.
    """
    county = munis[munis.cc == cc]
    keys = county.assign(key=county.stem.map(stem_key))
    ambiguous = None
    for name in names:
        c = clean(name)
        stem = MERGED.get((cc, c), None)
        if stem:
            c = stem
        hits = keys[[c == k or c.startswith(f'{k} ') for k in keys.key]]
        if hits.empty:
            continue
        hits = hits[hits.key.str.len() == hits.key.str.len().max()]
        if len(hits) == 1:
            return int(hits.mc.iloc[0]), 'name'
        rest = set(c.removeprefix(hits.key.iloc[0]).split())
        types = {TYPE_WORDS[w] for w in rest if w in TYPE_WORDS}
        typed = hits[hits.type.isin(types)] if types else hits[hits.type.isna()]
        if len(typed) == 1:
            return int(typed.mc.iloc[0]), 'name+type'
        ambiguous = hits
    if ambiguous is not None:
        code = ori_town_code(ori)
        gin = sp_codes[(sp_codes.cc == cc) & (sp_codes.mc_sp == code)].mc_gin
        if len(gin) == 1 and int(gin.iloc[0]) in set(ambiguous.mc):
            return int(gin.iloc[0]), 'name+ori'
    return None, 'unmatched'


def county_codes(munis: pd.DataFrame) -> dict[str, int]:
    """Upper-case county name → `cc`."""
    return {cn.upper(): int(cc) for cc, cn in munis[['cc', 'cn']].drop_duplicates().itertuples(index=False)}


def agency_units(
    fbi: pd.DataFrame,
    sp: pd.DataFrame,
    munis: pd.DataFrame,
    sp_codes: pd.DataFrame,
) -> pd.DataFrame:
    """One row per ORI in either source: `ori`, `agency`, `agency_type`, `level` (town / njsp / county / state),
    `cc`, `mc` (towns only), `method`.

    `fbi`: `fetch_cde_agencies`'s agency list. `sp`: `ucr_agencies` rows (several years; the latest name wins).
    `munis`: `data/county-city-codes.parquet`. `sp_codes`: `njsp/data/muni_codes.parquet`.
    """
    ccs = county_codes(munis)
    sp = sp[sp.row_type == 'agency'].sort_values('year')
    sp_names = sp.groupby('ori').agency.agg(lambda s: list(dict.fromkeys(reversed(s.tolist()))))
    sp_county = sp.groupby('ori').county.last().str.upper()
    oris = sorted(set(fbi.ori) | set(sp.ori))
    fbi = fbi.set_index('ori')
    rows = []
    for ori in oris:
        f = fbi.loc[ori] if ori in fbi.index else None
        names = ([f.agency] if f is not None else []) + sp_names.get(ori, [])
        agency_type = f.agency_type if f is not None else None
        county = f.county if f is not None and f.county != 'NOT SPECIFIED' else sp_county.get(ori)
        cc = ccs.get(county) if county else None
        row = dict(ori=ori, agency=names[0], agency_type=agency_type, cc=cc, mc=None)
        if ori in STATE_ORIS or agency_type == 'Other State Agency' or cc is None:
            row.update(level='state', cc=None, method='statewide')
        elif re.fullmatch(r'NJ0\d\dSP00', ori):
            row.update(level='njsp', method='ori')
        elif agency_type == 'City':
            mc, method = match_town(cc, ori, names, munis, sp_codes)
            row.update(level='town' if mc else 'county', mc=mc, method=method)
        else:
            row.update(level='county', method='type')
        rows.append(row)
    return pd.DataFrame(rows).astype(dict(cc='Int8', mc='Int16'))
