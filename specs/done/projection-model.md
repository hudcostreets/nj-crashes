# Projection model: backtest, shrinkage, "last 12 months"

Continues [`projection-and-yoy-audit.md`] (its open Phase 2B is folded in here).

## Problem

`njsp update_projections` writes `projected.csv`: each `(geo, victim type)`'s projected year-end deaths, shown on the page and the OG cards as "3 so far in 2026, ~9 projected". The model (`projected_roy_deaths` in `njsp/ytd.py`):

```
roy = prv_roy × (1 + f × (cur_ytd / prv_ytd − 1))      # prv_ytd > 0
total = cur_ytd + roy
```

- `cur_ytd`: deaths NJSP has reported this year, as of today.
- `prv_ytd`: deaths NJSP had reported for last year, as of the same date last year (replayed from `crash-log.parquet`, so equally incomplete: the ratio cancels reporting lag).
- `prv_roy`: last year's final deaths minus `prv_ytd` (rest-of-year deaths plus late reports).
- `f`: fraction of the year elapsed.

Two problems:

1. **Small counts.** The ratio `cur_ytd / prv_ytd` comes from one geo's one year. For a town it's 0–5 deaths over 0–5, so the multiplier swings by several ×. Jersey City pedestrians on 2026-12-11: 3 so far vs 1 by this date in 2025 (3 final), so `roy = 2 × (1 + 0.94 × 2) ≈ 6`: "~9 projected" with 20 days left. The statewide projection is fine (517 → ~568; 2025 went 536 → 581 over the same span).
2. **January.** On Jan 1 the YTD resets. The projection is then ≈ last year's total (low information), and the YTD chart is a stub for weeks. There were crashes around the rollover in past years; a "this year" framing hides them.

## Measured (2026-12-11 crash log)

- **Reporting delay** (first `add` in the crash log − crash time, crashes after the log began): median 2 days; deaths reported within 7 days 73%, 30 days 87%, 90 days 96%, 180 days 99%.
- So on Dec 11 the statewide rest-of-year (~45) is roughly 20 days' new deaths (~32) plus late reports (~13). Late reports are a small, stable statewide fraction of what's already reported; the big noisy term is a single prior year's per-geo rest-of-year.
- **Coverage**: the crash log replays every year's feed from 2008 (final counts), with as-reported snapshots from 2022-07-13. A model needing last year's same-date snapshot can be backtested for as-of dates from 2023-07-13; 2025 is ~99.9% final.

## Phase 1: backtest harness + candidate models

`njsp backtest_projections` (`njsp/projection.py`, `njsp/cli/backtest_projections.py`):

- **As-of dates**: weekly, 2023-07-13 → 2025-12-31. For each, rebuild what `update_projections` would have seen (feed snapshots as of that date), project every `(geo, type)`, compare with the final count (feed as of the latest rundate).
- **Keys**: state, county, municipality (canonical `(cc, mc)`, as `to_ytmc`) × total, driver, passenger, pedestrian, cyclist.
- **Metrics**: MAE, RMSE and bias by level × type × as-of month; for munis, also by size (5-year mean deaths), since most munis are zeros. Interval coverage for models with intervals.
- **Output**: per-row parquet (`tmp/`), plus a summary table.

Candidates (all keep `cur_ytd` as reported; they differ in the rest-of-year term):

- **M0**: the current model.
- **N1**: additive, no ratio: `cur_ytd + prv_roy`.
- **M1**: M0 with the ratio shrunk toward the parent's (muni → county → state): `r = (cur_ytd + k · r_parent) / (prv_ytd + k)`, `k` in pseudo-deaths, fit by backtest.
- **M2**: nowcast + multi-year baseline: `cur_ytd × L + mean over the last N years of the geo's final deaths after this date`. `L`, the late-report factor, is pooled statewide (per type): last year's final deaths up to this date / as reported on this date.
- **M3**: M2 with the baseline shrunk toward the parent's, scaled by the geo's long-run share of it.
- **M4**: M2/M3 times a trend multiplier (this year's lag-corrected YTD vs the baseline years' same-period mean), shrunk as in M1.

Intervals: the rest-of-year count as Poisson (or negative binomial, dispersion fit from residuals) around the point estimate; report 80% coverage.

**Done (phase 1)**: `njsp backtest_projections -c <crash-log>` (`njsp/projection.py`); 129 weekly as-of dates, 2023-07-14 → 2025-12-31, ~26 s. Output of the 2026-12-11 run:

| RMSE | M0 (current) | N1 | M1 (k=30) | M2 (n=3) | **M3 (n=3, κ=10/30)** |
|---|---|---|---|---|---|
| State | 43.1 | 41.6 | 41.3 | 23.5 | **23.5** |
| County | 4.81 | 3.93 | 3.97 | 3.18 | **2.97** |
| Muni | 0.77 | 0.76 | 0.76 | 0.61 | **0.57** |
| Muni, 2–5 deaths/yr | 2.02 | 1.87 | 1.87 | 1.52 | **1.40** |
| Muni, >5 deaths/yr | 3.82 | 3.54 | 3.47 | 2.77 | **2.68** |

MAE of the rounded projection (what the page shows) ranks them the same: state 25.0 → 15.5, county 2.85 → 1.89, muni 0.267 → 0.206.

- **M3 wins everywhere**: the late-report factor `L` pooled statewide, plus a 3-year mean of the deaths after this date, shrunk toward the parent's mean × the geo's 10-year share of it (κ = 10 years' weight for counties, 30 for munis; 3–100 barely differ).
- Shrinking the YoY ratio (M1) doesn't help: the noise is in the single prior year's rest-of-year, not only the ratio. A trend multiplier (M4) hurts.
- Longer baselines help munis but hurt the state (n = 10: statewide RMSE 62), since 2021–24 ran higher than the 2010s; shrinkage gets munis the longer window's stability without that bias.
- Jersey City pedestrians on 2026-12-11: M0 9, M3 3.6 (80%: 3–5). Statewide: M0 566, M3 561 (553–569).
- **Intervals**: Poisson on the rest-of-year is too narrow early in the year for big geos (Jan 21 2025: 651 (619–683) statewide, final 581); year-to-year rates vary more than Poisson. Fit a negative binomial's dispersion from backtest residuals in phase 2.
- Caveat: only 2.5 years of as-of dates (the crash log starts 2022-07), so statewide results rest on 3 outcomes; county and muni results on many more.

## Phase 2: adopt

M3 replaces `projected_roy_deaths` in `update_projections` (also for `crashes`, the projected crash count); `projected.csv` gains `projected_lo` / `projected_hi` (80%). The page and OG cards show a range ("~6–11"), or no projection where the range is wider than the count itself (most towns).

**Done (phase 2)**, on dev 2026-12-13:

- **`njsp/projection.py`**: `m3`, `projection(x)` (point, 80% `lo`/`hi`), `interval`, `fit_dispersion`, `coverage`; `COUNTS` adds `crashes` (fatal crashes) to the projected types.
- **Intervals**: the final count is `c` plus a negative binomial on the remainder, variance `μ + a·b² + l·n²`: `b` the baseline part (deaths still to come; `a` for year-to-year swings in the rate) and `n = c·(L − 1)` the late-report part (`l` for error in `L`). Fit per level by least squares on the backtest; the state's doubled.
  - A first fit on `μ²` and `c²` gave a statewide range of 525–609 on Dec 11 with 517 reported: `c²` stood in for mid-year rate swings, and kept ranges wide in December. Splitting the remainder fixes that (Dec 11: 542–583; the backtest's December misses were under 10).
  - 80% coverage (`njsp backtest_projections`): counties 80–86% by quarter; munis 94–96% (counts are small, so ranges are whole numbers and over-cover); state: 95% for the all-types total; 87%, 88%, 82% and 64% by quarter over all its keys (per type 54–85%). The state rests on 3 years' outcomes (2023–25), which missed by up to ~95 in mid-year, hence the doubling.
- **`projected.csv`**: a statewide row (blank `cc`, `mc`, `county`, `municipality`), then counties, then every municipality with deaths in the last 10 years or this year (494, was 317). Columns: `crashes`, the four types, `deaths` (their sum), each with `_lo`/`_hi`, then `trailing_365*` and `prior_365*` (phase 3). Victim types are apportioned (largest remainder) so they sum to `deaths`, after each point is clipped into its range (a point can sit below `c` when `L < 1`, i.e. last year's late reports were net removals).
- **Page** (`FatalitiesPerYearPlot`): the statewide row instead of summing counties; "…is on pace for 562 (80% range 542–583)". The sentence is all types regardless of `?t=` (as before), so it uses `deaths`' range. No projection where the range is wider than the projection.
- **OG cards** (`projectedText`): "~562 projected (542–583)", with `deaths`' range, or the one type's when `?t=` keeps exactly one; no range for other subsets, and no projection when the range is wider than it.
- `projections.dvc` gains `njsp/projection.py` as a code dep.
- Today vs. the old model: statewide 566 → 562 (542–583); Jersey City 14 → 7 (6–8), its pedestrians 9 → 4 (3–5); Bergen 26 → 22, Hudson 30 → 24.

## Phase 3: "last 12 months" over "YTD"

Lead with the trailing 12 months wherever a year-to-date number leads now. The pieces exist: `YtdDeathsPlot`'s "Trailing" mode (Phase 3 of the audit spec) and `trailing_365*` in `projected.csv` (Phase 2A).

- Headline: "N deaths in the last 12 months (M in the 12 before)". The latest weeks are under-reported, so compare like with like: the prior window as reported a year ago (crash-log replay), or both windows nowcast with `L`.
- `YtdDeathsPlot` defaults to Trailing (title follows the mode); YTD stays a toggle.
- Per-year plot and OG summary / per-year cards: subtitle leads with the last 12 months; the current-year bar keeps its projection (Phase 2 range).
- OG `ytd` card mirrors whatever the section defaults to.

Open: naming ("Last 12 months" vs "Trailing year"); whether the per-year plot gains a trailing-12-month bar.

**Done (phase 3)**, on dev 2026-12-13, with "Last 12 months" and no trailing bar (both pending Ryan's OK):

- `Ytd.prior_365_crashes`: the 365 days before the trailing window, replayed as of a year ago; `projected.csv` gains `prior_365*`. Statewide on Dec 11: 549 deaths in the last 12 months, 560 in the 12 before.
- Per-year subtitle: "Last 12 months: 549 deaths (560 in the 12 before)", over the `?t=` types.
- `YtdDeathsPlot` opens in the trailing view ("Last 12 mo", first of the toggles), headed "Last 12 Months", subtitle "Fatalities in the 365 days to Dec 13, each year, 2002–present"; the other views keep "YTD Deaths". `sections.ts` titles the section "Last 12 Months" (og:title).
- OG `ytd` card: the trailing view (`trailing365Series`, shared with the page), with "549 in the last 12 months, 560 in the 12 before" from `projected.csv`.


[`projection-and-yoy-audit.md`]: projection-and-yoy-audit.md
