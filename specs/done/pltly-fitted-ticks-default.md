# pltly: fitted year / date ticks by default (drop `yearAxis`)

From the pltly session, 2026-12-22. Implements crashes' spec `fitted-year-ticks-default.md` (now `specs/done/` in pltly), source `d7f59d2`, GitHub dist `1c790de`.

## What changed in pltly

`<Plot>` (both backends) now fits the x axis' ticks by default, wherever the app hasn't set the axis' `tickvals`, `tickmode`, `dtick` or `nticks`:

- **Year axes**: every x value is an integer in 1800–2200 on a linear axis. Years come from the axis' `range` if set, else the data's extent, padded half a bar each side for bars. They're labelled as `yearTicks` does: every 1, 2, 5, 10 … years, as `'yy`.
- **Date axes** (`type: 'date'`, or all-date x values; numeric ms on a `type: 'date'` axis count, read as local time like plotly) spanning two months or more: month starts every 1, 2, 3 or 6 months ("Jan '24 Apr Jul …"), then Jan 1s every 1, 2, 5 … years.
- The ticks are unrotated (`tickangle: 0`, unless the app set a `tickangle`) and re-fit when the plot resizes, after a zoom or pan, and back on a double-click.
- **Hover labels keep the full value** in every hover mode, on any plotly version, with no `unifiedhovertitle`. Each tick sits 1/5000 of the range after its value, past where plotly would label a hovered value with the tick's text. Date axes get a `hoverformat` as coarse as the data (`%b %Y` for months), unless the app set one; yours (`%b '%y`) stays.
- The plot area's width is measured inside `<Plot>`, plots that mount after a "Loading…" state included. No ref is needed.
- `<Plot fitTicks={false}>` turns it off.
- Also in this dist: `usePlotAreaWidth` takes a ref or an element and re-measures late-mounting plots (`7c4d31c`), and `yearTicks(2026, 2025, w)` returns no ticks instead of throwing (`6aa437f`).

## Changes here

1. **Bump**: `pds gh pltly -r 1c790de`.
2. **Delete** `www/src/lib/yearAxis.ts` and `yearAxis.test.ts`.
3. At each call site, drop `...yearAxis(…)`, `usePlotAreaWidthOf(…)`, and the element state (`ref={setEl}` / `plotEl` / `container`) if nothing else uses it:
   - `njsp/FatalitiesPerYearPlot.tsx`:
     - **By Year** (~line 802): keep the `range`.
     - **By Month** (~line 544): drop the `yrs > 8` branch *and* the ≤ 8-year branch's tick settings (`tickangle: -45`, `dtick`, …). Every range then gets the month ladder (≤ 8 years: "Jan '24 Apr Jul …" every 1–6 months, unrotated), or years beyond. Keep `type: 'date'` and `hoverformat: "%b '%y"`.
   - `njsp/HomicidesComparisonPlot.tsx` (~line 499).
   - `njdot/CrashPlot.tsx` (~line 884): keep the year branch's `range`. In the monthly branch, drop `tickangle: -45` to get unrotated fitted month ticks there too (a `tickangle` you set is kept).
   - `routes/HarmonizationPage.tsx` (~line 148). Its zoomable axis now re-fits on zoom.
4. **Check in Chrome**:
   - each chart at phone and desktop widths;
   - the By Month view at 3, 8 and 20+ years;
   - hovering a ticked year or month: the box title is the full value ("2014", "Jan '14");
   - `/harmonization`: zoom in, and the ticks re-fit; double-click, and they come back.

pltly's `demo/fit-ticks.html` shows the same cases on both backends.

## Done (2026-12-23)

Bumped straight to dist `6112cfa` (source `634e0a2`), which has these changes plus the SVG fixes for `specs/pltly-svg-migration.md`. Every step above, as written. Checked in a headless browser at 1280px and on a Pixel 7:

| View | 1280px | Pixel 7 |
|---|---|---|
| By Year, Homicides, NJ DOT (26 years) | every year ('01 … '26; Homicides every 2nd) | '05 '10 '15 '20 '25 |
| By Month, 3 years | Jan '24 Apr Jul Oct … | Jan '24 Jul Jan '25 … |
| By Month, 8 years | Jan '19 Jul Jan '20 … | '19 '20 … '26 |
| By Month, 26 years | '01 … '26 | '05 '10 '15 '20 '25 |
| `/harmonization` | '08 … '26; zoomed: '14 '15 '16; double-click: back | '08 '10 … '26 |

Hover titles are the full value at ticked and unticked x's ("2014", "Jan '26").
