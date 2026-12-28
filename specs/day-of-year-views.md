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
