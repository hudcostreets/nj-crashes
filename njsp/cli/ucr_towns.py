"""Parse murders per town from NJSP's 2001–2017 Uniform Crime Reports (`crime/*.pdf`) into `crime/data/sp_towns.parquet`.

The 2001–2016 reports have a "Municipal-County Offense & Demographic Data" section: per county, two rows per town (the
report's year, and the year before), then the county's totals. Offenses are counted in the town where they happened,
whichever agency investigated, so towns the State Police patrol have their own rows. The 2017 report is instead one page
per reporting agency (ORI), after one per county and one for the state, each with 2016 and 2017 counts.

The 2010–2013 tables have no usable text layer (Identity-H fonts without a ToUnicode map), so their pages are OCR'd
with `tesseract`. Every year is printed twice (in its own report, and as the prior year in the next), and each county's
towns should sum to its printed total; `check` logs where either fails.

Columns: `year`, `report_year`, `county`, `cc`, `mc` (NJDOT codes, via `data/county-city-codes.parquet`; null where a
name doesn't match), `name` (as printed), `ori` (2017's agency pages), `murders`, `population` (where the row prints
it), `row_type` (`town`, `county_total`, `state_total`, `agency`), `ocr`.
"""
import re
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from itertools import product
from os import makedirs, remove
from os.path import exists, join, splitext
from subprocess import check_output

import pandas as pd
from click import option
from utz import err

from nj_crashes.paths import COUNTY_HOMICIDES_PQT, CRIME_DATA_DIR, CRIME_DIR, DATA_DIR, HOMICIDES_PQT, SP_TOWNS_PQT
from njsp.cli.base import command
from njsp.crime.agencies import normalize_ori

MUNIS_PQT = join(DATA_DIR, 'county-city-codes.parquet')

REPORTS = {
    2001: '2001_crime_report.pdf',
    2002: '2002_crime_report.pdf',
    2003: '2003_crime_report.pdf',
    2004: '2004_ucr_whole.pdf',
    2005: '2005-ucr.pdf',
    2006: '2006-Uniform-Crime-Report.pdf',
    2007: '2007-uniform-crime-report.pdf',
    2008: '2008-uniform-crime-report.pdf',
    2009: '2009_uniform_crime_report_b.pdf',
    2010: '2010_ucr_091712.pdf',
    2011: '2011_uniform_crime_report.pdf',
    2012: '2012_uniform_crime_rpt.pdf',
    2013: '2013_ucrfull.pdf',
    2014: '2014_uniform_crime_report.pdf',
    2015: '2015b_uniform_crime_report.pdf',
    2016: '2016a_uniform_crime_report.pdf',
    2017: '2017_Uniform_Crime_Report.pdf',
}
OCR_YEARS = {2010, 2011, 2012, 2013}
AGENCY_YEARS = {2017}
# Reports whose town table stops at Aggravated Assault (the other columns are on the facing page): Murder is 4th from
# the end. In the others, each row runs on through population, area, etc.
NARROW_YEARS = {2001, 2002, 2003, 2008, 2009, 2010, 2011, 2012, 2013, 2015}

# Old or folded names → the stem `county-city-codes.parquet` uses now, per county code.
RENAMES = {
    (11, 'princeton'): 'princeton',  # Borough and Township merged in 2013; both fold into today's Princeton
    (4, 'pine valley'): 'pine hill',  # dissolved into Pine Hill in 2022
    (15, 'dover'): 'toms river',  # renamed 2006
    (11, 'washington'): 'robbinsville',  # renamed 2007
    (16, 'west paterson'): 'woodland park',  # renamed 2008
    (13, 'south belmar'): 'lake como',  # renamed 2005
}

ROW_RE = re.compile(r'^(?P<name>[^\d]*?)\s*\b(?P<year>(?:19|20)\d\d)\S*\s+(?P<rest>.+)$')
COUNTY_RE = re.compile(r'^([A-Z][A-Z ]+?) COUNTY$')
TYPE_RE = re.compile(r'\s+(city|twp|township|boro|borough|town|village)$')
RATE_RE = re.compile(r'\d[\d,]*\.\d+|\+')
# OCR misreads: table rules come out as `]`, `}`, `|`, `)` (or a 1 comes out as one of those), specks as `=`, `~`, `§`,
# …, and O/o/l/I/i/S/B/\ inside a number are 0/0/1/1/1/5/8/1.
OCR_RULES = ']}|)'
OCR_LEAD = '[{|(~=—_«»“”‘’"\':;§+'
OCR_DROP = {'=', '—', '_', '~', '«', '»', '“', '”', '‘', '’', '"', "'", ':', ';', '.', ',', '§'}
OCR_DIGIT_RE = re.compile(r'[\dOolIiSB\\,.]*\d[\dOolIiSB\\,.]*')
OCR_DIGITS = str.maketrans('OolIiSB\\', '00111581')
# 2015's text layer has spans in a font whose codes sit 29 below ASCII: space → \x03, "+" → \x0e, and lowercase letters
# → uppercase ("S" + "RXWK" for "South").
SHIFTED_WORDS = {'South', 'North', 'East', 'West', 'Upper', 'Lower', 'Heights'}


def unshift(text: str) -> str:
    def word(m: re.Match) -> str:
        dec = m[0][0] + ''.join(chr(ord(c) + 29) for c in m[0][1:])
        return dec if dec in SHIFTED_WORDS else m[0]
    return re.sub(r'\b[A-Z]{4,7}\b', word, text.replace('\x03', ' ').replace('\x0e', '+'))


def ocr_options(tok: str) -> list[str]:
    """Readings of one OCR'd token: a lone `|` is a rule (dropped) or a 1; a trailing rule mark is a rule or a 1."""
    if tok == '|':
        return ['', '1']
    if tok == '+':  # a rate not computed (population under 100)
        return [tok]
    t = tok.lstrip(OCR_LEAD)
    if not t or t in OCR_DROP:
        return ['']
    core = t.rstrip(OCR_RULES)
    opts = [core, core + '1'] if core != t and core else [t]
    return [o.translate(OCR_DIGITS) if OCR_DIGIT_RE.fullmatch(o) else o for o in opts]


def clean_ocr(line: str) -> str:
    """A table line with each token at its first reading (for headers and names)."""
    return ' '.join(o for t in line.split() if (o := ocr_options(t)[0]))


@dataclass
class Row:
    """One row of a town table. `name` is '' on a prior-year row: its town is named on the row after. `checked`: the
    row's violent-crime count equals Murder + Rape + Robbery + Aggravated Assault, corroborating `murders`."""
    name: str
    year: int
    murders: int | None
    population: int | None = None
    checked: bool = False
    issue: str | None = None


def parse_count(tok: str) -> int | None:
    """'1,234' → 1234, '-' → 0; None if `tok` isn't a count."""
    if tok == '-':
        return 0
    s = tok.replace(',', '')
    return int(s) if s.isdigit() else None


def violent_cols(toks: list[str], narrow: bool) -> list[str]:
    """Murder, Rape, Robbery, Aggravated Assault."""
    return toks[-4:] if narrow else toks[6:10]


def first3(toks: list[str]) -> tuple[int | None, int | None, int | None]:
    """Index total, violent, nonviolent; one unreadable value is inferred from total = violent + nonviolent."""
    c = [parse_count(t) for t in toks[:3]] + [None] * (3 - len(toks[:3]))
    t, v, n = c
    if t is None and None not in (v, n):
        t = v + n
    elif v is None and None not in (t, n):
        v = t - n
    elif n is None and None not in (t, v):
        n = t - v
    return t, v, n


def checks(toks: list[str], narrow: bool) -> tuple[bool, bool, bool]:
    """(right number of values, index total = violent + nonviolent as read, violent = sum of its 4 offenses)."""
    c = [parse_count(t) for t in toks[:3]]
    _, violent, _ = first3(toks)
    v = [parse_count(t) for t in violent_cols(toks, narrow)]
    n_ok = len(toks) == 10 if narrow else len(toks) >= 10
    total_ok = len(c) == 3 and None not in c and c[0] == c[1] + c[2]
    violent_ok = len(toks) >= 10 and None not in v and violent is not None and violent == sum(v)
    return n_ok, total_ok, violent_ok


def best_reading(toks: list[str], narrow: bool) -> list[str]:
    """The reading of an OCR'd row's tokens that passes the most checks, with the fewest rule marks read as 1s."""
    opts = [ocr_options(t) for t in toks]
    n = 1
    for o in opts:
        n *= len(o)
    if n > 512:
        return [o[0] for o in opts if o[0]]
    best, best_score = None, None
    for combo in product(*[list(enumerate(o)) for o in opts]):
        cand = [t for _, t in combo if t]
        while cand and not re.search(r'\d', cand[0]):  # specks before the first count
            cand = cand[1:]
        score = (*checks(cand, narrow), -sum(i for i, _ in combo))
        if best_score is None or score > best_score:
            best, best_score = cand, score
    return best


def parse_row(line: str, report_year: int, narrow: bool, ocr: bool = False) -> Row | None:
    """Parse one town-table line, or return None if it isn't one (headers, the facing page's unnamed columns)."""
    m = ROW_RE.match((clean_ocr(line) if ocr else line).strip())
    if not m:
        return None
    year = int(m['year'])
    if year not in (report_year - 1, report_year):
        return None
    if ocr:
        raw = ROW_RE.match(' '.join(line.split()).lstrip(OCR_LEAD))
        rest = raw['rest'] if raw else m['rest']
        toks = best_reading(rest.split(), narrow)
    else:
        toks = m['rest'].split()
    if len(toks) < 7 or None in first3(toks):
        return None
    name = ' '.join(m['name'].split())
    n_ok, total_ok, violent_ok = checks(toks, narrow)
    if not ocr:
        # Counts aren't zero-padded: "05" is a 0 with a stray digit glued on (2014–15's text layer).
        toks = [t[0] if i in (6, 7) and re.fullmatch(r'0\d', t) else t for i, t in enumerate(toks)]
        n_ok, total_ok, violent_ok = checks(toks, narrow)
    if not ocr and not violent_ok and len(toks) >= 10:
        # 2014–15's text layer glues a stray digit onto some Murder and Rape cells ("24" for 2, "07" for 0): drop it
        # if that makes the violent count add up.
        i = len(toks) - 4 if narrow else 6
        for drop in [(0,), (1,), (0, 1)]:
            cand = list(toks)
            for d in drop:
                if len(cand[i + d]) == 2 and cand[i + d].isdigit():
                    cand[i + d] = cand[i + d][0]
            if cand != toks and checks(cand, narrow)[2]:
                toks, violent_ok = cand, True
                break
    rates_ok = all(RATE_RE.fullmatch(t) for t in toks[3:6])
    issue = None
    if narrow:
        if n_ok or ocr:
            # Murder is 4th from the end, whatever happened to the rates (OCR drops their decimal points) or to the
            # values on the left (a year glued to the total).
            murders = parse_count(toks[-4])
        else:
            # Text layer missing values on the right: count from the left, past the 3 rates.
            murders = parse_count(toks[6]) if rates_ok else None
        if not n_ok:
            issue = f'{len(toks)} values, expected 10'
    else:
        murders = parse_count(toks[6]) if rates_ok else None
        if murders is None:
            issue = 'rates or Murder column misaligned'
    if murders is not None and not violent_ok:
        issue = issue or 'violent ≠ Murder + Rape + Robbery + Aggravated Assault'
    population = None
    if not narrow and year == report_year and name:
        # Current-year rows go on: …, population, area, density, character ("Suburban", "Urban Center"), police counts.
        words = [i for i, t in enumerate(toks) if i > 6 and t[0].isalpha()]
        if words and words[0] >= 10:
            population = parse_count(toks[words[0] - 3])
    return Row(name=name, year=year, murders=murders, population=population, checked=violent_ok, issue=issue)


def pdf_pages(path: str) -> list[str]:
    return unshift(check_output(['pdftotext', '-layout', path, '-']).decode()).split('\f')


def is_town_page(text: str) -> bool:
    return 'Municipal-County Offense' in text and 'MUNICIPALITY' in text and 'Murder' in text and 'Resort Municipality' not in text


def ocr_pages(path: str, pages: list[int], cache_dir: str | None) -> dict[int, str]:
    """OCR 1-based `pages` of `path` (300dpi grayscale, `tesseract --psm 6`), ≤4 at a time; page images are deleted."""
    stem = splitext(path.split('/')[-1])[0]
    img_dir = join('tmp', 'ocr', stem)
    makedirs(img_dir, exist_ok=True)
    if cache_dir:
        makedirs(join(cache_dir, stem), exist_ok=True)

    def ocr(page: int) -> str:
        cached = join(cache_dir, stem, f'{page}.txt') if cache_dir else None
        if cached and exists(cached):
            return open(cached).read()
        img = join(img_dir, f'p{page}')
        check_output(['pdftoppm', '-f', str(page), '-l', str(page), '-r', '300', '-gray', '-png', '-singlefile', path, img])
        text = check_output(['tesseract', f'{img}.png', 'stdout', '--psm', '6'], stderr=-3).decode()
        remove(f'{img}.png')
        if cached:
            with open(cached, 'w') as f:
                f.write(text)
        return text

    with ThreadPoolExecutor(4) as ex:
        return dict(zip(pages, ex.map(ocr, pages)))


def parse_town_report(report_year: int, pages: list[str], ocr: bool = False) -> tuple[list[dict], list[str]]:
    """Rows (town, county_total) from a town-table report's page texts, plus parse issues.

    Each town is a prior-year row then a named report-year row. When OCR loses a row or a name, the orphaned rows are
    kept as unnamed towns (so county sums still hold), and logged."""
    narrow = report_year in NARROW_YEARS
    rows, issues, pending = [], [], []
    county = None
    prev_table = None
    after_prior_total = False

    def emit(r: Row, name: str, row_type: str):
        rows.append(dict(
            year=r.year, report_year=report_year, county=county, name=name, murders=r.murders,
            population=r.population, row_type=row_type, checked=r.checked,
        ))

    def orphans(where: str, rs: list[Row]):
        if rs:
            issues.append(f'{where}: {len(rs)} row(s) without a town name: {[(r.year, r.murders) for r in rs]}')
        for r in rs:
            emit(r, '', 'town')

    for text in pages:
        lines = text.split('\n')
        # Wide tables are printed across a 2-page spread, and both pages' text layers hold the whole spread.
        table = [' '.join(l.split()) for l in lines if parse_row(l, report_year, narrow, ocr)]
        if table and table == prev_table:
            continue
        prev_table = table
        for line in lines:
            s = clean_ocr(line) if ocr else ' '.join(line.split())
            if m := COUNTY_RE.fullmatch(s):
                orphans(f'{report_year} {county} (end)', pending)
                pending, county, after_prior_total = [], m[1].title(), False
                continue
            row = parse_row(line, report_year, narrow, ocr)
            if row is None:
                continue
            where = f'{report_year} {county}: {line.strip()!r}'
            if row.issue:
                issues.append(f'{where}: {row.issue}')
            upper = row.name.upper()
            if upper.endswith('COUNTY') or 'TOTAL' in upper.split() or (upper and upper == (county or '').upper()):
                orphans(where, pending)
                pending = []
                emit(row, f'{county} County', 'county_total')
                after_prior_total = row.year == report_year - 1
                continue
            if not row.name and after_prior_total and row.year == report_year:
                # "XXX COUNTY TOTAL" printed on the prior-year line, leaving the report-year line unnamed
                emit(row, f'{county} County', 'county_total')
                after_prior_total = False
                continue
            after_prior_total = False
            if not row.name:
                pending.append(row)
                continue
            if row.year != report_year:
                issues.append(f'{where}: named row for {row.year}, expected {report_year}')
            prior = pending[-1:] if pending and pending[-1].year == report_year - 1 else []
            lost = pending[:len(pending) - len(prior)]
            if not prior:
                issues.append(f'{where}: no {report_year - 1} row')
            orphans(where, lost)
            for r in [*prior, row]:
                emit(r, row.name, 'town')
            pending = []
    orphans(f'{report_year} (end)', pending)
    return rows, issues


ORI_RE = re.compile(r'NJ[0-9A-Z]{5,7}')
AGENCY_CC_RE = re.compile(r'NJ0(\d\d)')


def parse_agency_report(report_year: int, pages: list[str]) -> tuple[list[dict], list[str]]:
    """Rows from the 2017-style report: a page per agency (and per county, and the state), Murder for 2 years."""
    rows, issues = [], []
    county = None
    marker = f'December {report_year - 1} vs December {report_year}'
    for text in pages:
        lines = text.split('\n')
        heads = [i for i, l in enumerate(lines) if marker in l]
        if not heads:
            continue
        i = heads[0]
        head = lines[i + 1].strip()
        name = next(l.strip() for l in lines[i + 2:] if l.strip() and 'Change' not in l)
        name = re.split(r'\s{2,}', name)[0]
        murder = [l for l in lines if re.match(r'\s+Murder\s', l)]
        if murder:
            toks = murder[0].split()[1:]
            prior, cur = parse_count(toks[3]), parse_count(toks[4])
            if prior is None or cur is None:
                issues.append(f'{report_year} {head}: unparsed Murder line {murder[0]!r}')
        else:
            prior = cur = 0  # pages list only offenses with a count in either year
        ori = None
        if head == 'New Jersey':
            row_type, county, name = 'state_total', None, 'New Jersey'
        elif ORI_RE.fullmatch(head):
            row_type, ori = 'agency', normalize_ori(head)
            m = AGENCY_CC_RE.match(head)
            cc = int(m[1]) if m else None
            # Statewide agencies (Port Authority, NJ Transit, State Park Police, …) follow Warren's page; no county.
            agency_county = None if cc == 22 or (cc is None and head != 'NJNPD0000') else county
            rows.extend(
                dict(year=y, report_year=report_year, county=agency_county, name=name, ori=ori, murders=v, row_type=row_type)
                for y, v in [(report_year - 1, prior), (report_year, cur)]
            )
            continue
        else:
            row_type, county, name = 'county_total', head, f'{head} County'
        rows.extend(
            dict(year=y, report_year=report_year, county=county, name=name, ori=ori, murders=v, row_type=row_type)
            for y, v in [(report_year - 1, prior), (report_year, cur)]
        )
    return rows, issues


# Misprints and odd orderings in the reports, after `norm`.
NAME_FIXES = {
    'east honover twp': 'east hanover twp',
    'city of orange city': 'orange city',
    'woodbury height south boro': 'woodbury heights boro',
    'middle twsp': 'middle twp',
    'bayhead boro': 'bay head boro',
    'oceangate boro': 'ocean gate boro',
}
ABBREVS = {
    'mt': 'mount', 'hts': 'heights', 'hgts': 'heights', 's': 'south', 'n': 'north', 'e': 'east', 'w': 'west',
    'u': 'upper', 'lr': 'lower', 'hohokus': 'ho ho kus', 'tw': 'twp',
}


def norm(s: str) -> str:
    """Lowercase, drop punctuation, expand the reports' abbreviations ("S. Toms River", "Hasbrouck Hts.")."""
    s = s.lower().replace('-', ' ').replace('.', ' ').replace("'", '').replace('’', '')
    s = ' '.join(ABBREVS.get(w, w) for w in s.split())
    return NAME_FIXES.get(s, s)


AGENCY_SUFFIX_RE = re.compile(r'\s+(pd|police dept|police department|police)$')


def match_munis(df: pd.DataFrame) -> pd.DataFrame:
    """Add `cc`, `mc` (NJDOT codes) by county + town name; agencies by their name minus "PD"."""
    munis = pd.read_parquet(MUNIS_PQT)
    ccs = munis.drop_duplicates('cn').set_index('cn').cc.to_dict()
    by_stem: dict[tuple[int, str], list[tuple[int, str | None]]] = {}
    for r in munis.itertuples():
        by_stem.setdefault((r.cc, norm(r.stem)), []).append((r.mc, (r.type or '').lower() or None))
    type_alias = {'twp': 'twp', 'township': 'twp', 'boro': 'boro', 'borough': 'boro', 'city': 'city', 'town': 'town', 'village': 'village'}

    def lookup(cc: int, name: str) -> int | None:
        n = AGENCY_SUFFIX_RE.sub('', norm(name))
        n = NAME_FIXES.get(n, n)
        m = TYPE_RE.search(n)
        typ, stem = (type_alias[m[1]], n[:m.start()]) if m else (None, n)
        if (cc, RENAMES.get((cc, stem), stem)) not in by_stem and (m2 := TYPE_RE.search(stem)):
            stem = stem[:m2.start()]  # "South Orange Village Twp."
        stem = RENAMES.get((cc, stem), stem)
        cands = by_stem.get((cc, stem), [])
        if len(cands) == 1:
            return cands[0][0]
        typed = [mc for mc, t in cands if t == typ]
        if len(typed) == 1:
            return typed[0]
        # "Bordentown City" vs. "Bordentown Twp": the table leaves the city's type blank
        untyped = [mc for mc, t in cands if t is None]
        if len(untyped) == 1 and typ not in {t for _, t in cands}:
            return untyped[0]
        # "Absecon City": the table's stem is the whole name when the type is part of it
        whole = by_stem.get((cc, n), [])
        return whole[0][0] if len(whole) == 1 else None

    cc = df.county.map(ccs)
    mc = [
        lookup(int(c), name) if pd.notna(c) and t in ('town', 'agency') else None
        for c, name, t in zip(cc, df.name, df.row_type)
    ]
    return df.assign(cc=cc.astype('Int8'), mc=pd.array(mc, dtype='Int16'))


def check(df: pd.DataFrame):
    """Log where towns don't sum to their county's printed total, where a year's two printings differ, and diffs vs.
    the hand-entered statewide (`data/homicides.parquet`) and county (`data/county_homicides.parquet`) counts."""
    key = ['report_year', 'year', 'county']
    tot = df[df.row_type == 'county_total']
    dup = tot[tot.duplicated(key, keep=False)]
    if len(dup):
        err(f'Duplicate county totals: {dup[key + ["name", "murders"]].to_dict("records")}')
    tot = tot.groupby(key).murders.sum()
    sub = df[df.row_type.isin(['town', 'agency'])].groupby(key).murders.sum(min_count=1)
    j = pd.concat([sub.rename('towns'), tot.rename('total')], axis=1)
    bad = j[j.towns.fillna(-1) != j.total]
    err(f'County totals ≠ sum of towns: {len(bad)} of {len(j)}')
    for idx, r in bad.iterrows():
        err(f'  report {idx[0]}, {idx[1]} {idx[2]}: towns {r.towns}, printed total {r.total}')

    # A town's two printings (its own report, and the next one's prior-year row), by NJDOT code; Princeton Borough
    # and Township share one, so codes are summed per printing.
    units = df[df.row_type.isin(['town', 'county_total', 'state_total'])].assign(mc=lambda d: d.mc.fillna(-1))
    per = units.groupby(['report_year', 'year', 'county', 'mc', 'row_type'], dropna=False).murders.sum(min_count=1).reset_index()
    own = per[per.year == per.report_year].drop(columns='report_year').set_index(['year', 'county', 'mc', 'row_type']).murders
    nxt = per[per.year == per.report_year - 1].drop(columns='report_year').set_index(['year', 'county', 'mc', 'row_type']).murders
    both = pd.concat([own.rename('own'), nxt.rename('next')], axis=1, join='inner')
    diff = both[both.own.fillna(-1) != both.next.fillna(-1)]
    err(f"Report-year vs. next report's prior-year values: {len(diff)} of {len(both)} differ")
    names = df.drop_duplicates(['year', 'county', 'mc']).set_index(['year', 'county', 'mc']).name
    for idx, r in diff.iterrows():
        err(f'  {idx[0]} {idx[1]} {names.get(idx[:3], idx[2])} ({idx[3]}): {r.own} in its own report, {r.next} in the next')

    latest = df[df.year == df.report_year]
    state = latest[latest.row_type == 'county_total'].groupby('year').murders.sum()
    hom = pd.read_parquet(HOMICIDES_PQT).homicides
    for y, v in state.items():
        h = hom.get(y)
        err(f'  {y}: county totals sum to {v}; homicides.parquet {h}{"" if v == h else f" (diff {int(v - h):+d})"}')
    ch = pd.read_parquet(COUNTY_HOMICIDES_PQT).set_index(['year', 'county']).murders
    ct = latest[latest.row_type == 'county_total'].set_index(['year', 'county']).murders
    cj = pd.concat([ct.rename('report'), ch.rename('hand')], axis=1, join='inner')
    cd = cj[cj.report != cj.hand]
    err(f'County totals vs. county_homicides.parquet: {len(cd)} of {len(cj)} differ')
    for idx, r in cd.iterrows():
        err(f'  {idx[0]} {idx[1]}: report {r.report}, county_homicides {r.hand}')


@command
@option('-c', '--ocr-cache', help='Directory to keep (and reuse) OCR text per page')
@option('-o', '--out', default=SP_TOWNS_PQT, help='Output parquet')
def ucr_towns(ocr_cache, out):
    """Parse NJSP's 2000–2017 Uniform Crime Report PDFs: murders per town."""
    rows, issues = [], []
    for report_year, fname in REPORTS.items():
        path = join(CRIME_DIR, fname)
        pages = pdf_pages(path)
        if report_year in AGENCY_YEARS:
            rs, iss = parse_agency_report(report_year, pages)
            ocr = False
        else:
            ocr = report_year in OCR_YEARS
            if ocr:
                # Only the running page header has a text layer; OCR the whole section (the facing pages add no rows).
                nums = [i + 1 for i, p in enumerate(pages) if 'Municipal-County Offense' in p and 'Resort Municipality' not in p]
                texts = ocr_pages(path, nums, ocr_cache)
                pages = [texts[n] for n in nums]
            else:
                pages = [p for p in pages if is_town_page(p)]
            rs, iss = parse_town_report(report_year, pages, ocr)
        err(f'{report_year}: {sum(r["row_type"] in ("town", "agency") for r in rs)} town/agency rows, {len(iss)} issues')
        rows += [{**r, 'ocr': ocr} for r in rs]
        issues += iss
    for i in issues:
        err(f'  issue: {i}')
    df = pd.DataFrame(rows)
    df = match_munis(df)
    unmatched = df[df.row_type.eq('town') & df.mc.isna()].drop_duplicates(['county', 'name'])
    err(f'Unmatched town names: {len(unmatched)}')
    for r in unmatched.itertuples():
        err(f'  {r.county}: {r.name!r} ({r.report_year})')
    check(df)
    df = df[['year', 'report_year', 'county', 'cc', 'mc', 'name', 'ori', 'murders', 'population', 'row_type', 'checked', 'ocr']]
    df = df.astype(dict(year='int16', report_year='int16', murders='Int16', population='Int32', checked='boolean'))
    makedirs(CRIME_DATA_DIR, exist_ok=True)
    df.to_parquet(out, index=False)
    err(f'Wrote {out}: {len(df)} rows')
