"""Backtest year-end projection models against final NJSP counts (`specs/done/projection-model.md`)."""
from click import option
import pandas as pd
from utz import err

from njsp.cli.base import command
from njsp.paths import CRASH_LOG_PQT
from njsp.projection import ADOPTED, DISPERSION, History, MODELS, backtest, coverage, fit_dispersion, poisson_coverage, size_bucket, summarize


@command
@option('-c', '--crash-log', default=CRASH_LOG_PQT, help='`crash-log.parquet` to replay')
@option('-e', '--end', default='2025-12-31', help='Last as-of date')
@option('-o', '--out', default='tmp/proj/backtest.parquet', help='Per-key results (parquet)')
@option('-s', '--start', default='2023-07-14', help='First as-of date (needs a feed snapshot a year earlier)')
@option('-w', '--every', default=7, type=int, help='Days between as-of dates')
def backtest_projections(crash_log, end, out, start, every):
    """Backtest year-end projection models against final NJSP counts."""
    history = History(pd.read_parquet(crash_log))
    as_ofs = list(pd.date_range(start, end, freq=f'{every}D', tz='US/Eastern') + pd.Timedelta(hours=12))
    err(f"{len(as_ofs)} as-of dates, {start} → {end}; final = feed as of {history.latest}")
    bt = backtest(history, as_ofs)
    bt.to_parquet(out)
    err(f"Wrote {out}: {len(bt)} rows")

    # Municipal size: mean deaths per year over the 5 years before each as-of year.
    finals = {y: history.counts(history.final(y)) for y in range(bt.year.min() - 5, bt.year.max())}
    mean5 = {y: sum(finals[y - k] for k in range(1, 6)) / 5 for y in bt.year.unique()}
    bt['size'] = size_bucket(pd.concat([
        mean5[y].reindex(pd.MultiIndex.from_frame(g[['level', 'cc', 'mc', 'type']])).set_axis(g.index)
        for y, g in bt.groupby('year')
    ]).sort_index())

    pd.set_option('display.width', 250)
    pd.set_option('display.max_columns', 40)
    models = list(MODELS)
    for title, rows, by, metric in [
        ('by level, all types', bt, ['level'], 'MAE (rounded)'),
        ('by level, all types', bt, ['level'], 'RMSE'),
        ('state and counties, by type', bt[bt.level != 'muni'], ['level', 'type'], 'bias'),
        ('by level × type', bt, ['level', 'type'], 'RMSE'),
        ('munis, by size (mean deaths/yr)', bt[bt.level == 'muni'], ['size'], 'MAE (rounded)'),
        ('munis, by size (mean deaths/yr)', bt[bt.level == 'muni'], ['size'], 'RMSE'),
        ('counties, by as-of quarter', bt[bt.level == 'county'].assign(q=bt.as_of.dt.quarter), ['q'], 'RMSE'),
    ]:
        print(f"\n## {metric}, {title}\n")
        print(summarize(rows, by, metric).T.round(3).to_string())
    print("\n## 80% Poisson interval coverage (county + muni, total)\n")
    sub = bt[bt.level.isin(['county', 'muni']) & (bt.type == 'total')]
    for m in models:
        print(f"{m:24s} {poisson_coverage(sub, m):.1%}")
    print(f"\n## {ADOPTED}: negative-binomial spread (var = μ + a·b² + l·n²)\n")
    fit = fit_dispersion(bt)
    for level in ['state', 'county', 'muni']:
        print(f"{level:7s} fit a={fit[level][0]:.4f} l={fit[level][1]:.5f}; used a={DISPERSION[level][0]:.4f} l={DISPERSION[level][1]:.5f}")
    print(f"\n## {ADOPTED}: 80% interval coverage (DISPERSION), by level × as-of quarter\n")
    cov = coverage(bt)
    print(cov.groupby([bt.level, bt.as_of.dt.quarter]).mean().unstack().round(3).to_string())
    print("\nby level × type\n")
    print(cov.groupby([bt.level, bt.type]).mean().unstack().round(3).to_string())
