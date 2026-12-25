"""Year-end projections of NJSP fatalities per (geo, victim type), and their backtest (`specs/done/projection-model.md`).

A projection, as of a date D in year Y, takes what NJSP had reported by D and estimates Y's final count. Every input
is a feed snapshot replayed from `crash-log.parquet` (`feed_snapshot`), so a backtest sees exactly what
`update_projections` would have seen on D, and "final" is the feed as of the log's latest rundate.

Keys are `(level, cc, mc, type)`: `level` is `state` (cc = mc = 0), `county` (mc = 0) or `muni` (canonical NJGIN
`mc`, as `to_ytmc`); `type` is `total` or a victim type.
"""
from dataclasses import dataclass, field
from functools import cached_property

import numpy as np
import pandas as pd
from pandas import DataFrame, Series, Timestamp
from scipy.optimize import nnls
from scipy.stats import nbinom, poisson

from njsp.crash_log import feed_snapshot
from njsp.paths import MC_PQT

TYPE_COLS = {
    'total': 'FATALITIES',
    'driver': 'FATAL_D',
    'passenger': 'FATAL_P',
    'pedestrian': 'FATAL_T',
    'cyclist': 'FATAL_B',
}
TYPES = list(TYPE_COLS)
#: `TYPES`, plus `crashes` (fatal crashes, not deaths), which `update_projections` also projects.
COUNTS = [*TYPES, 'crashes']
KEY = ['level', 'cc', 'mc', 'type']


def same_date(d: Timestamp, year: int) -> Timestamp:
    """`d`, in `year` (Feb 29 → Feb 28)."""
    return d + pd.DateOffset(years=year - d.year)


def year_frac(d: Timestamp) -> float:
    """Fraction of `d`'s year elapsed at `d`."""
    y0 = Timestamp(year=d.year, month=1, day=1, tz=d.tz)
    y1 = Timestamp(year=d.year + 1, month=1, day=1, tz=d.tz)
    return (d - y0) / (y1 - y0)


def universe(sp2gin: DataFrame, types: list[str] = TYPES) -> pd.MultiIndex:
    """Every key: the state, each county, each NJSP-coded municipality, × `types`."""
    munis = sp2gin[['cc', 'mc_gin']].dropna().drop_duplicates().astype(int).sort_values(['cc', 'mc_gin'])
    geos = [
        ('state', 0, 0),
        *(('county', cc, 0) for cc in sorted(munis.cc.unique())),
        *(('muni', cc, mc) for cc, mc in munis.itertuples(index=False)),
    ]
    return pd.MultiIndex.from_tuples([(*g, t) for g in geos for t in types], names=KEY).sort_values()


def geo_counts(crashes: DataFrame, sp2gin: DataFrame, index: pd.MultiIndex) -> Series:
    """Deaths per key in `crashes` (a feed snapshot's), reindexed to `index` (missing keys: 0). Crashes whose muni code
    has no NJGIN mapping count toward their county and the state only. Counts every type in `index`."""
    types = list(index.unique('type'))
    df = DataFrame({t: crashes[TYPE_COLS[t]].fillna(0).astype(float).values if t in TYPE_COLS else np.ones(len(crashes))
                    for t in types})
    df['cc'] = crashes.CCODE.astype(int).values
    df['mc_sp'] = crashes.MCODE.str[2:].astype('Int64').values
    df = df.merge(sp2gin, on=['cc', 'mc_sp'], how='left', validate='many_to_one')
    muni = df.dropna(subset=['mc_gin']).astype({'mc_gin': int}).groupby(['cc', 'mc_gin'])[types].sum()
    muni.index = muni.index.set_names(['cc', 'mc'])
    county = df.groupby('cc')[types].sum()
    wide = pd.concat([
        df[types].sum().to_frame().T.assign(level='state', cc=0, mc=0),
        county.reset_index().assign(level='county', mc=0),
        muni.reset_index().assign(level='muni'),
    ], ignore_index=True)
    long = wide.melt(id_vars=['level', 'cc', 'mc'], value_vars=types, var_name='type', value_name='n')
    return long.set_index(KEY).n.groupby(level=KEY).sum().reindex(index, fill_value=0.)


def parent_key(index: pd.MultiIndex) -> pd.MultiIndex:
    """Each key's parent: muni → its county, county → the state, state → itself."""
    level, cc, mc, typ = (index.get_level_values(k) for k in KEY)
    return pd.MultiIndex.from_arrays([
        np.where(level == 'muni', 'county', 'state'),
        np.where(level == 'muni', cc, 0),
        np.zeros(len(index), dtype=int),
        typ,
    ], names=KEY)


@dataclass
class Inputs:
    """What a projection as of `rundate` may use. Series are indexed by key."""
    rundate: Timestamp
    #: Deaths reported this year as of `rundate`.
    c: Series
    #: Deaths reported last year as of the same date last year.
    p: Series
    #: `a[k]` / `b[k]`: year `Y − k`'s final deaths up to / after the same date (k = 1 … N).
    a: list[Series]
    b: list[Series]
    #: This year's final deaths (the backtest's truth; None when projecting live).
    truth: Series | None = None

    @property
    def year(self) -> int:
        return self.rundate.year

    @property
    def f(self) -> float:
        return year_frac(self.rundate)

    @property
    def P(self) -> Series:
        """Last year's final deaths."""
        return self.a[0] + self.b[0]


@dataclass
class History:
    """Feed snapshots from a crash log, aggregated per key."""
    crash_log: DataFrame
    years_back: int = 10
    types: list[str] = field(default_factory=lambda: TYPES)
    _finals: dict = field(default_factory=dict)

    @cached_property
    def sp2gin(self) -> DataFrame:
        return pd.read_parquet(MC_PQT)[['cc', 'mc_sp', 'mc_gin']].drop_duplicates(['cc', 'mc_sp'])

    @cached_property
    def index(self) -> pd.MultiIndex:
        return universe(self.sp2gin, self.types)

    @cached_property
    def latest(self) -> Timestamp:
        return self.crash_log.reset_index().rundate.max()

    def counts(self, crashes: DataFrame) -> Series:
        return geo_counts(crashes, self.sp2gin, self.index)

    def final(self, year: int) -> DataFrame:
        """`year`'s crashes as the feed has them now."""
        if year not in self._finals:
            self._finals[year] = feed_snapshot(year, self.latest, self.crash_log).crashes
        return self._finals[year]

    def split(self, year: int, at: Timestamp) -> tuple[Series, Series]:
        """`year`'s final deaths up to / after `at`'s month, day and time."""
        crashes = self.final(year)
        cut = same_date(at, year)
        return self.counts(crashes[crashes.dt <= cut]), self.counts(crashes[crashes.dt > cut])

    def inputs(self, as_of: Timestamp | str, truth: bool = True) -> Inputs:
        cur = feed_snapshot(Timestamp(as_of).year, as_of, self.crash_log)
        rundate = cur.rundate
        year = rundate.year
        prv = feed_snapshot(year - 1, same_date(rundate.normalize(), year - 1), self.crash_log)
        ab = [self.split(year - k, rundate) for k in range(1, self.years_back + 1)]
        return Inputs(
            rundate=rundate,
            c=self.counts(cur.crashes),
            p=self.counts(prv.crashes),
            a=[a for a, _ in ab],
            b=[b for _, b in ab],
            truth=self.counts(self.final(year)) if truth else None,
        )


# Models: `Inputs` → projected final deaths per key.

def at_level(s: Series, level: str) -> Series:
    return s[s.index.get_level_values('level') == level]


def from_parent(child: Series, parent: Series) -> Series:
    """`parent`'s value for each of `child`'s keys."""
    return Series(parent.reindex(parent_key(child.index)).values, index=child.index)


def m0(x: Inputs) -> Series:
    """The current model (`projected_roy_deaths`), rounded per key as `update_projections`; the state is the sum of
    its counties, as the page sums `projected.csv`'s county rows."""
    c, p, P, f = x.c, x.p, x.P, x.f
    with np.errstate(divide='ignore', invalid='ignore'):
        roy = np.where(p > 0, (P - p) * (1 + f * (c / p - 1)), (P - p + c) * (1 - f))
    proj = c + np.round(roy)
    counties = at_level(proj, 'county')
    state = counties.groupby(level='type').sum()
    for t, v in state.items():
        proj.loc[('state', 0, 0, t)] = v
    return proj


def n1(x: Inputs) -> Series:
    """Additive: this year's reports plus last year's rest-of-year (later deaths and late reports)."""
    return x.c + (x.P - x.p)


def shrunk_ratio(num: Series, den: Series, k: float) -> Series:
    """`num / den` per key, shrunk toward the parent's (shrunk) ratio with `k` pseudo-counts: state, then counties,
    then munis. The state's is unshrunk (1 when `den` is 0)."""
    r = Series(np.nan, index=num.index)
    st = at_level(num, 'state') / at_level(den, 'state')
    r.loc[st.index] = st.where(at_level(den, 'state') > 0, 1.)
    for level in ['county', 'muni']:
        n, d = at_level(num, level), at_level(den, level)
        rp = from_parent(n, r)
        r.loc[n.index] = (n + k * rp) / (d + k)
    return r


def m1(x: Inputs, k: float) -> Series:
    """M0 with the YoY ratio shrunk toward the parent's."""
    r = shrunk_ratio(x.c, x.p, k)
    return x.c + (x.P - x.p) * (1 + x.f * (r - 1))


def late_factor(x: Inputs) -> Series:
    """Statewide, per type: last year's final deaths up to this date / those reported by this date last year."""
    a, p = at_level(x.a[0], 'state'), at_level(x.p, 'state')
    L = (a / p).where(p > 0, 1.).droplevel(['level', 'cc', 'mc'])
    return Series(L.reindex(x.c.index.get_level_values('type')).values, index=x.c.index)


def baseline(x: Inputs, n: int, kappa: float | tuple[float, float]) -> Series:
    """Expected deaths after this date: the mean over the last `n` years, shrunk (`kappa` years' weight; a pair:
    counties', munis') toward the parent's mean scaled by the key's share of the parent's deaths over all
    `years_back` years."""
    b = sum(x.b[:n]) / n
    if not kappa:
        return b
    kappas = dict(zip(['county', 'muni'], kappa if isinstance(kappa, tuple) else (kappa, kappa)))
    tot = sum(a + b for a, b in zip(x.a, x.b))
    out = b.copy()
    for level, kappa in kappas.items():
        bl, tl = at_level(b, level), at_level(tot, level)
        tp = from_parent(tl, tot)
        share = (tl / tp).where(tp > 0, 0.)
        prior = share * from_parent(bl, out)
        out.loc[bl.index] = (n * bl + kappa * prior) / (n + kappa)
    return out


def m2(x: Inputs, n: int, kappa: float = 0) -> Series:
    """Nowcast + baseline: this year's reports scaled up for late reports, plus the expected deaths still to come."""
    return x.c * late_factor(x) + baseline(x, n, kappa)


def m4(x: Inputs, n: int, kappa: float, k: float) -> Series:
    """M2 with the baseline scaled by this year's trend: lag-corrected YTD vs the same period's `n`-year mean,
    shrunk toward the parent's with `k` pseudo-counts."""
    ytd = x.c * late_factor(x)
    a = sum(x.a[:n]) / n
    r = shrunk_ratio(ytd, a, k)
    return ytd + baseline(x, n, kappa) * r


#: The adopted model, M3: a 3-year baseline, shrunk with κ = 10 (counties) and 30 (munis).
ADOPTED = 'M3(n=3,κ=10/30)'


def m3(x: Inputs) -> Series:
    return m2(x, 3, (10, 30))


#: Spread of the rest-of-year count per level, as `(a, l)` in `var = μ + a·b² + l·n²`: μ is the projected remainder,
#: `b` its baseline part (deaths still to come; `a` for year-to-year swings in the rate) and `n` its late-report part
#: (`c·(L − 1)`; `l` for error in the late-report factor). `fit_dispersion` on the 2026-12-13 backtest; the state's is
#: doubled, which brings its all-types 80% intervals to 85–100% coverage by quarter (its fit rests on 3 years'
#: outcomes, 2023–25, which missed by up to ~95 in mid-year).
DISPERSION = {
    'state': (0.0118, 1.3382),
    'county': (0.0167, 0.3534),
    'muni': (0.0054, 0.8919),
}


def parts(c, point, late) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """The projected remainder `μ`, and its baseline and late-report parts."""
    c, point, late = (np.asarray(v, float) for v in (c, point, late))
    n = c * (late - 1)
    return np.clip(point - c, 0, None), np.clip(point - c * late, 0, None), n


def fit_dispersion(bt: DataFrame, model: str = ADOPTED) -> dict[str, tuple[float, float]]:
    """`(a, l)` per level: non-negative least squares of `(y − μ)² − μ` on `b²` and `n²` (see `DISPERSION`), over a
    backtest's rows."""
    mu, b, n = parts(bt.c, bt[model], bt.late)
    t = (bt.truth.values - bt.c.values - mu) ** 2 - mu
    return {
        level: tuple(float(v) for v in nnls(np.c_[b[i] ** 2, n[i] ** 2], t[i])[0])
        for level, i in bt.groupby('level').indices.items()
    }


def interval(c, point, late, level, q: float = .8, dispersion: dict = DISPERSION) -> tuple[np.ndarray, np.ndarray]:
    """Central `q` interval of the final count: `c` plus a negative binomial with mean `point − c` and the variance
    above."""
    mu, b, n = parts(c, point, late)
    a, l = (np.array([dispersion[lv][j] for lv in np.asarray(level)]) for j in (0, 1))
    mu = np.clip(mu, 1e-9, None)
    over = np.clip(a * b ** 2 + l * n ** 2, 1e-9, None)
    size = mu ** 2 / over
    p = size / (size + mu)
    c = np.asarray(c, float)
    return c + nbinom.ppf((1 - q) / 2, size, p), c + nbinom.ppf((1 + q) / 2, size, p)


def projection(x: Inputs, q: float = .8) -> DataFrame:
    """The adopted model's projected final count per key (`point`, unrounded) and its central `q` interval (`lo`,
    `hi`, whole numbers)."""
    point = m3(x)
    late = late_factor(x)
    lo, hi = interval(x.c, point, late, point.index.get_level_values('level'), q)
    return DataFrame({'c': x.c, 'point': point, 'lo': lo, 'hi': hi}, index=point.index)


def coverage(bt: DataFrame, model: str = ADOPTED, q: float = .8, dispersion: dict = DISPERSION) -> Series:
    """Whether each backtest row's truth is inside `interval`."""
    lo, hi = interval(bt.c, bt[model], bt.late, bt.level, q, dispersion)
    return Series((bt.truth.values >= lo) & (bt.truth.values <= hi), index=bt.index, name='covered')


MODELS = {
    'M0': m0,
    'N1': n1,
    **{f'M1(k={k})': (lambda x, k=k: m1(x, k)) for k in [1, 3, 10, 30]},
    **{f'M2(n={n})': (lambda x, n=n: m2(x, n)) for n in [1, 3, 5, 10]},
    **{f'M3(n={n},κ={kp})': (lambda x, n=n, kp=kp: m2(x, n, kp)) for n in [3, 5] for kp in [1, 3, 10]},
    **{f'M3(n=3,κ={kc}/{km})': (lambda x, kc=kc, km=km: m2(x, 3, (kc, km))) for kc in [3, 10] for km in [10, 30, 100]},
    **{f'M4(n=5,κ=3,k={k})': (lambda x, k=k: m4(x, 5, 3, k)) for k in [3, 10, 30]},
}


def backtest(history: History, as_ofs: list[Timestamp]) -> DataFrame:
    """Every model's projection, for every key, as of each date, with the truth."""
    rows = []
    for as_of in as_ofs:
        x = history.inputs(as_of)
        df = DataFrame({'c': x.c, 'truth': x.truth, **{name: model(x) for name, model in MODELS.items()}})
        df['late'] = late_factor(x)
        rows.append(df.reset_index().assign(as_of=x.rundate, year=x.year, f=x.f))
    return pd.concat(rows, ignore_index=True)


def size_bucket(mean: Series) -> Series:
    """Municipal keys by their mean deaths per year."""
    return pd.cut(mean, [-1, 0, 0.5, 2, 5, np.inf], labels=['0', '≤0.5', '0.5–2', '2–5', '>5'])


METRICS = {
    #: Of the number the page shows ("~9 projected").
    'MAE (rounded)': lambda e: e.abs(),
    'RMSE': lambda e: e ** 2,
    'bias': lambda e: e,
}


def summarize(bt: DataFrame, by: list[str], metric: str = 'MAE (rounded)') -> DataFrame:
    """`metric` per model, grouped by `by`."""
    models = [m for m in MODELS if m in bt]
    preds = bt[models].round() if metric == 'MAE (rounded)' else bt[models]
    v = METRICS[metric](preds.sub(bt.truth, axis=0)).groupby([bt[k] for k in by], observed=True).mean()
    return v ** .5 if metric == 'RMSE' else v


def poisson_coverage(bt: DataFrame, model: str, q: float = .8) -> float:
    """Share of truths inside the central `q` interval of `c + Poisson(projected − c)`."""
    mu = (bt[model] - bt.c).clip(lower=0)
    lo = bt.c + poisson.ppf((1 - q) / 2, mu)
    hi = bt.c + poisson.ppf((1 + q) / 2, mu)
    return float(((bt.truth >= lo) & (bt.truth <= hi)).mean())
