# Day-of-year views: a days × years heatmap, notable days (DST, Halloween), YTD "PDF" mode

Asked 2026-12-28. Written from another session; the data shapes below are guesses to check against this repo.

## The ask

- **Heatmap**: days of the year along x, years along y. Month boundaries as gridlines (or a sparkline per month), and a Feb 29 column that's empty 3 years in 4. The first question: does the "fall back" DST switch jump out? Halloween and DST are said to be spiky for injuries and deaths.
- **Notable days**: experiment with views of DST (±N days or weeks around the switch) against a baseline, Halloween (including the nearest or next weekend), and other notable days.
- **YTD plot**: the "PDF" mode it was meant to get (counts per day or week, not cumulative), as another way to view days of the year.
- **Measures**, for both the heatmap and YTD: fatalities, injuries, or all crashes; ideally any subset of victim conditions (the cube's `victim` dim, role × condition). Filters for pedestrian victims, and for children (age bands: `data-cube.md` phase 3).

## Things to design around

- **DST doesn't fall on a fixed day of the year.** Since 2007 it ends on the first Sunday of November (Nov 1–7) and starts on the second Sunday of March. In 2001–2006 it ended on the last Sunday of October (Oct 25–31, the week of Halloween) and started on the first Sunday of April. On a day-of-year axis the switch wanders by a week, and before 2007 it overlaps Halloween. So:
  - mark each year's switch on its row of the heatmap;
  - for the DST view, align each year on its own switch (days −N…+N), and keep 2001–2006 separate or flagged.
- **Weekdays run diagonally.** A date falls one weekday later each year (two after a Feb 29), so weekend peaks form diagonal stripes on a day-of-year grid, which can hide a one-day effect or fake one. Options: a weekday-aligned variant (x = week of year, with the weekday within the week, as in GitHub's contribution grid), or values relative to the same weekday's mean.
- **The baseline should be local, not just whole-year.** Pedestrian crashes rise through the fall as the evenings get darker, so a whole-year mean flatters any November date. Compare the weeks around the switch (e.g. the same weekdays, ±4 weeks), and show the whole-year baseline alongside.
- **Time of day sharpens DST.** The expected fall-back effect is in the evening commute, which is suddenly in the dark. An hour-of-day split (e.g. 4–8pm vs. the rest) should show it more clearly than daily totals, if the crash records carry a time.
- **Halloween**: Oct 31 is a fixed column, but its weekday varies, and the parties happen on the weekend nearest it. Show Oct 31 itself plus that weekend (and the next one).
- **Other candidate days**: New Year's Eve and Day, July 4, Thanksgiving (the fourth Thursday of November) and the night before, the Memorial Day and Labor Day weekends, St. Patrick's Day, Super Bowl Sunday. Moving holidays need the same per-year alignment as DST.
- **Sparsity**: NJ has roughly 600 traffic deaths a year, under 2 a day statewide, and most county-days have none. Fatality heatmaps probably need statewide scope or weekly bins. Injuries and all crashes are dense enough per day.
- **Sources**: NJSP's fatal crash data is daily and current; the YTD plot already reads it by `day_of_year`. NJDOT has every severity and victim condition, but lags a year or two, and its cube is keyed by `(y, m)`, so day-level views need a daily aggregate: either a new key, or a `date` or day-of-year dim.

## Possibly shared

If the days × years grid turns out generic (any daily series: day-of-year columns, a Feb 29 column, month boundaries, per-row markers for moving dates), it could live in pltly, next to its by-month plots, so other HCCS sites can reuse it.

## Progress (2026-12-28)

- **Data**: `njdot cube build` also writes `cube/<dim>/d.parquet` for the `all`, `total`, `victim` and `role` dims: statewide rows `(val, y, m, d, h, s) → n, k`, with `h` the hour the crash happened. NJDOT records times to the minute (about 2% fall in hour 0), so hours are a key rather than bands. Years and definitions are the month files' (legacy through 2022, AASHTO from 2023, 2001–2025), and `njdot cube check` requires the day files to sum to `s.parquet`. Sizes: 1.0 MB (`all`) to 3.4 MB (`victim`). Verified on a Sussex extract. Until the daily's `cube.dvc` builds them, dev serves a DuckDB stand-in over the public blobs, which matches the cube's statewide month files exactly for all four dims.
- **`/days`** (statewide NJDOT):
  - **Heatmap**: count crashes (by severity, optionally only those involving a pedestrian or cyclist) or people (role × condition); a time-of-day filter; color by count, by ratio to the year's mean, or by ratio to the same weekdays 4 weeks either side (diverging, ½× to 2×); day or week cells; columns by date (Feb 29 its own) or with weekdays lined up; each year's DST switches, Thanksgiving, Memorial Day and Labor Day marked on its row.
  - **DST chart**: each year aligned on its own switch, weeks −4…+4, one line per time-of-day band, each as a share of its own 4 weeks before. 2007 on, 2001–2006, or all.
  - **Halloween chart**: each day ±14, averaged over years, aligned on Oct 31 or on a Saturday near it (revised below).
- **Findings** (2007–2025, fall back):
  - Crashes from 4 to 8pm are 10% above the 4 weeks before in the week of the switch, and those from 6 to 10am 15% below.
  - For crashes involving a pedestrian: evenings go from 107% (the week before) to 129%, and mornings from 107% to 72%.
  - Spring forward mirrors this.
  - Halloween: about 19 pedestrian crashes on Oct 31 against about 15 on the days around it, and from 4 to 8pm it's the highest of the 29 days.
- **After review (2026-12-28)**:
  - **Same measure as the homepage**: `/days` dropped its own "Involving" radio and role list for `CrashPlot`'s controls, now shared (`njdot/MeasureControls.tsx`): Count = crashes, people or vehicles; Severity filters every measure; Condition (people); Victim Type (people: who's counted; crashes: those involving them). Vehicles read `total`'s `tv`. URL: `u`, `s`, `v`, `c`, `h`.
  - **Lined up on a holiday**: Columns can be "On a holiday": each row is that year's DST switch, Thanksgiving, Memorial Day or Labor Day ±26 weeks (into the years either side), the day's column outlined, ticks every 4 weeks. A legend above the grid has two targets per day, as awair's does: the swatch shows or hides its marks, the name lines the rows up on it (again: back to dates), and hovering highlights its marks.
  - **Marks** are ticks above and below the cell, so the day's own color shows (the filled markers hid it).
  - **Halloween** compares each day with the same weekday 4 weeks either side by default (bars up or down from 100%), so Fridays, busy every week, no longer look like a spike; counts per day are the other option. The second alignment is the last Saturday of October (on or before Oct 31), when parties tend to be, rather than the nearest Saturday.
  - **Hover**: the DST and Halloween charts use one unified, page-colored box (`themedHoverLabel`, also `CrashPlot`'s); pltly's default per-trace boxes had the line's color behind light text.
- **Findings, compared with the same weekday 4 weeks either side** (2001–2025): Oct 31 is +36% for pedestrians killed or injured, and +36% for crashes involving a pedestrian. The last Saturday of October is +26% (pedestrians), the Friday before it −6%. By Halloween's weekday (3–4 years each, so noisy): the Saturday before is +54% and +61% when Halloween is a Monday or Tuesday, +3% when it's a Wednesday.
- **Halloween in the legend** (12-29), marked by default with the DST switches and Thanksgiving. Lined up on it, rows center on Oct 31; that's a date, so weekdays don't line up there (the caption says so; the Halloween chart compares it with the same weekday).
- **The holiday legend is pltly's** (12-29, pltly `2bab9bf`): each day's marks are line shapes in one `legendgroup`, the first named, so it's a legend item (`specs/done/legend-targets.md` in pltly). The swatch toggles its marks (`legend.swatch.click: 'toggle'`; the marked days are pltly's `hiddenTraces`, kept in `?mk=`); the label lines the rows up on it (`onLegendItem`, returning `false`); hovering an item fades the other days' marks; `legend.showall` adds "Hide all" / "Show all". Replaces the HTML `HolidayLegend`; its tooltips are pltly's `legendTip` (pltly `b790806`), which change with the state ("Mark Halloween on each row" / "Unmark Halloween"; "Line the rows up on Halloween" / "Back to columns by date") and are each item's `aria-description`; an item's `aria-pressed` is whether its day is marked. Lined up on a day, its own marks are drawn too, while marked (its column is no longer outlined regardless: unmarked means unmarked). `e2e/days.spec.ts`.
- **Heatmap display options** (12-29):
  - **Palette** (`?pal=`, counts only): Heat (default: pale yellow → red on a light page, deep red → yellow on a dark one, so more reads hotter), Reds, Blues (the old default). Ratios stay blue ↔ red.
  - **Marks** are a line just outside each side of the day's cell (pixel-offset shapes), over a dark casing, so they show on any cell color and join up row to row; the earlier ticks above and below the cell were too faint.
  - **Month lines** on each row (`?ml=rows`) are opt-in, offered only where rows don't line up by date (by date they're straight and always drawn).
  - **Under the x-axis**, a bracket spans the columns where each month starts (a single tick by date) (`monthSpans`); month names stay where their middles fall.
  - At ~3 CSS px per day column on desktop (14 px rows); 0.7 px on a phone, where weeks (5 px) read better.
  - pltly is building colorbar hover that highlights cells near / above a value (`colorbar.highlight`); /days adopts it when it lands.
- **Holiday column** (`?hc=`, 12-29): lined up on a holiday, its column is where it usually falls (default, `usual`: its median day of the year over 2001–2028, `anchorCol`; Thanksgiving's is 328, 90% of the way across), so rows still run about Jan–Dec, each starting a few days before or after Jan 1; or in the middle (`middle`, ±26 weeks, the earlier layout). By week, its week's usual column by weekday. Switching holidays then barely moves anything.
- **Legend items over their days** (12-29, pltly `3032c75`): `legend.placement: 'x'`, each day's item at its median column (`legendx` on its first mark), with a line down to the grid, in tiers where they'd overlap; ordered by date, "Hide all" at the left. Names don't change with the alignment (a bold or "⇤⇥" anchor changed widths, and so the tiers: 3 → 6 on a phone); the "Columns" control names the holiday instead, in a picker (`On [Thanksgiving ▾]`, as wide as its longest name). On hover, the swatch or label under the pointer is highlighted (`DaysHeatmap.module.scss`).
- **Nothing moves** as the controls change (12-29): every control is always there, disabled where it doesn't apply (Palette for ratios; Holiday column and x-axis by date or weekday; Month lines where rows line up by date; Condition unless counting people; Victim Type for vehicles), with labels that don't change; a disabled checklist keeps its "only" buttons' space. With names fixed, the legend keeps its tiers (2 on a 1300px desktop, 3 on a phone) in every Jan–Dec view, so the grid's top stays put; lined up on Thanksgiving, Halloween and DST ends (3 columns apart) swap tiers. `e2e/days.spec.ts` checks the plot area over 13 changes.
- **Marks' casing** in dark mode is near-black (`#161616`); it was the plot's background, which is transparent there, so it didn't show.
- **DST chart by day** (`?du=day`): each day as a share of its weekday's mean in the 4 weeks before (`dayRatiosAround`), faint, with a trailing 7-day average (`trailingMean`) as the line; the hover box's title is "Day −3 · e.g. Thu Oct 31, 2024". Time-of-day spans now read "12–6am" and "8pm–12am".
- **x-axis, lined up on a holiday** (`?xa=`, 12-29): Months (default; a month's name where its 15th falls in the middle year, `monthTicks`, and a line on each row where its months start, jagged since each row is lined up differently) or Weeks from the day (every 4, as far as the row goes either side, with straight lines).
- **YTD**: its rolling mode already counts per day or per week (`?yv=1d`, `?yv=1w`, "Deaths per Week": the deaths in the day or week up to each date, one line per year), so there's no separate mode. Calendar-aligned weekly bins only if that turns out not to be enough.
- **Not yet**: county scope; more holidays (New Year's, July 4, Super Bowl Sunday); children (`data-cube.md` phase 3's age bands); a generic days × years plot in pltly.
