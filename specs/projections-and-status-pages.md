# `/projections` and `/status` pages

## Problem

Two links under the Car Crash Deaths chart go to GitHub source and commit pages, which only developers can read:
- **"is on pace"** links to `njsp/cli/update_projections.py`. Readers who want to know how the projection works, how sure it is, or how it compares across counties get Python.
- **"As of Dec 26"** links to the NJSP refresh commit. Readers who want to know how fresh the data is, or whether the daily update ran, get a diff of XML files.

## `/projections`

The "is on pace" links go here. From a county or town page, they add `#<county slug>`, and that row is highlighted (`:target`).

### Phase 1 (front end only, from `projected.csv`)
- **How it works**, in plain words, from `specs/done/projection-model.md`: deaths reported so far, scaled up for reports that arrive late (from how much last year's count grew after the same date), plus the deaths still to come, from the last 3 years' rate for the rest of the year, pulled toward the county's or state's rate where a place's own numbers are small. The range is an 80% interval. In backtests over 2023–25, counties' final counts landed inside it 80–86% of the time.
- **Table**: the state, then each county, sortable by column. Columns:
  - deaths reported so far this year (`year-type-county.parquet`);
  - projected deaths, with its 80% range;
  - deaths in the last 365 days;
  - deaths in the 365 days before those, as reported a year ago;
  - the change between the two.
- **Statewide, by victim**: the same columns for each victim type, all deaths, and fatal crashes. In `projected.csv`, unsuffixed `trailing_365` / `prior_365` count fatal crashes; deaths are the sum of the per-type columns.

**Done** (`www/src/routes/ProjectionsPage.tsx`).
- **Links**: the model spec and the code on GitHub, for readers who do want them.

### Phase 2 (needs a pipeline stage)
- `njsp backtest_projections` writes `www/public/njsp/projection-history.parquet`: for each weekly as-of date of the current year and the 3 before it, the state's and each county's projection (point, `lo`, `hi`) and, for past years, the final count. It is a DVX stage in the daily, after `projections.dvc`. The backtest takes about 26 s.
- **This year's projection over time**: the state's point and 80% band by as-of date, with past years' bands and final counts beside it. This shows how the range narrows through the year, and how often past years ended inside it.
- **Accuracy**: average miss and 80% coverage by month of the year, statewide and per county, from the same file.

## `/status`

The "As of" link goes here.

### Phase 1 (front end only)
- **NJSP fatal crashes**: when the feed was last refreshed (`rundate.json`), and a link to the refresh commit.
- **Daily updates**: the last 10 runs of `daily.yml`, each with its result, start time, duration and a link to the run. These come from GitHub's public API, called from the browser. Unauthenticated calls allow 60 an hour per visitor, which is plenty for a page few people open. If the limit is hit, the page says so and links to the Actions page.
- **Other sources** (links for now): the NJDOT portal completeness page (`/njdot/portal`), and the raw-file browser (`/raw`).

**Done** (`www/src/routes/StatusPage.tsx`). The feed is checked hourly (`njsp-snapshot`) and a daily run takes 3–10 minutes, so the page promises an update "within about an hour" of a feed change.

### Phase 2 (needs a pipeline change)
- The daily writes `www/public/status.json`: each stage's last run, whether it changed its output, and the date range its data covers. Covered stages: NJSP feed, crash log, NJDOT portal export, FBI homicides, projections, D1 import, deploy. `/status` shows them as one table: source, covers through, last checked, last changed.
- If GitHub's limit becomes a problem: proxy the runs list through the www worker, with a 5-minute cache.

## Not in scope
- Alerting when the daily fails: GitHub already emails on a failed run.
