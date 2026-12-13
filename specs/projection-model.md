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

## Phase 2: adopt

The best backtested model replaces `projected_roy_deaths` in `update_projections`; `projected.csv` gains `projected_lo` / `projected_hi` (80%). The page and OG cards show a range ("~6–11"), or no projection where the range is wider than the count itself (most towns).

## Phase 3: "last 12 months" over "YTD"

Lead with the trailing 12 months wherever a year-to-date number leads now. The pieces exist: `YtdDeathsPlot`'s "Trailing" mode (Phase 3 of the audit spec) and `trailing_365*` in `projected.csv` (Phase 2A).

- Headline: "N deaths in the last 12 months (M in the 12 before)". The latest weeks are under-reported, so compare like with like: the prior window as reported a year ago (crash-log replay), or both windows nowcast with `L`.
- `YtdDeathsPlot` defaults to Trailing (title follows the mode); YTD stays a toggle.
- Per-year plot and OG summary / per-year cards: subtitle leads with the last 12 months; the current-year bar keeps its projection (Phase 2 range).
- OG `ytd` card mirrors whatever the section defaults to.

Open: naming ("Last 12 months" vs "Trailing year"); whether the per-year plot gains a trailing-12-month bar.

[`projection-and-yoy-audit.md`]: projection-and-yoy-audit.md
