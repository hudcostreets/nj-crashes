# Moving crashes off plotly.js, onto pltly's SVG renderer

*(Done 2026-12-23: every chart is on SVG and plotly.js is gone; see [`pltly-svg-migration.md`](./pltly-svg-migration.md). Its open items: pltly's dist is pinned from GitHub, pltly built the gaps, and the `?svg` survey went with plotly.)*

*(2026-12-17. Prototype on branch `svg-backend`, worktree `wt/svg-backend`. pltly side: [`svg-backend.md`][pltly-spec] on pltly's `svg` branch, and the crashes asks in [`crashes-gaps.md`][pltly-asks].)*

## Decision

Move off plotly, but not by building anything in this repo. pltly already has a second renderer, `<Plot backend="svg">`: React components emitting plain SVG, no plotly.js, with the same props and the same plotly-subset `data`/`layout` our charts already build. Charts move one at a time by flipping a prop. plotly.js leaves the bundle when the last chart flips.

Why it's worth it here: crashes carries more plotly workarounds than any other pltly consumer, and each one goes away on SVG:
- `CrashPlot`: per-trace `uid` to defeat `Plotly.react`'s SVG reuse, `datarevision` + `revision`, dropping `barmode` for a single trace, and hand-placed above-bar totals because `textposition: 'outside'` breaks on one trace.
- `FatalitiesPerYearPlot`: a `MutationObserver` that rewrites `.hoverlayer` transforms to pin the hover box's height; a `key=` remount for a d3 data-join bug.
- `YtdDeathsPlot`: its built-in hover box outgrew the plot at 25 years and hid the date (now a React tooltip), and its legend scrolled (now `legend.maxheight` in px, running below the SVG via CSS `overflow: visible`).
- A forked plotly.js pin (`runsascoded/plotly.js#cf90c76`) for React-interop bugs, plus `plotly-basic.d.ts` / `plotly-augment.d.ts` shims.

Bundle: `pltly/svg` is 103 KB minified, 40 KB gzipped (with d3-format / d3-time-format; measured 2026-12-17), against about 1 MB / 270 KB for plotly-basic.

## Where pltly stands

Phase 1 of its spec is mostly done, in four slices: axes and ticks, bars and lines, legend hover/pin/solo, hover labels and spikes, category axes, tick angles, automargin, titles. Each slice is checked against plotly for exact tick values and labels, legend entries, hover rows, and mark geometry within 0.5 px.

Not built yet: bar text (Phase 1), and all of Phase 2 (`yaxis2`, shapes, annotations and their events, `zorder`, pan/brush).

The `svg` branch is local-only: 39 commits ahead of pltly `main`, nothing on `main` it lacks, and no `dist` build to pin. Until pltly pushes it, crashes can only use it through `pds local`, so nothing here can ship.

## Prototype (branch `svg-backend`)

- `lib/plot-wrapper.tsx`: `backend` and `strict` props, passed to `<Plot>`. Also a dev-only survey: `?svg` puts every chart on SVG, non-strict, minus the props SVG rejects. The console then lists what each chart loses.
- `/harmonization`'s three-way stacked bars on `backend="svg"`. Bars, ticks, legend and the unified hover box match the plotly version on screen.
- `?svg` on the home page: all seven charts render. Missing are exactly the gaps below: bar totals and labels, the Pop and homicide-ratio lines (second y-axis), the projected-year hatching, and the ⚠ annotations.
- The worktree links pltly's `wt/svg` with `pds l pltly` (uncommitted `package.json` / `pnpm-workspace.yaml` / `vite.config.ts` changes), and symlinks `www/public` data from the main checkout.

Found on the way: `/harmonization` was blank, live too. hyparquet reads int64 as BigInt, and a sort comparator returned one. Fixed in `useParquet` (`037a0dcafe on main`), with an e2e test.

## Charts and what each one needs

Nine mounted charts. The paths are what `<Plot backend="svg">` rejects today.

| Chart | Ready on SVG today | Blocked by |
|---|---|---|
| Harmonization: three-way bars | yes (prototype) | none |
| Harmonization: county lag (h-bars) | almost | `<b>` in hovertemplates; `layout.shapes` (one dotted line) |
| Portal: deaths | almost | `<b>` in hovertemplates |
| Portal: weekly | almost | `<b>`; `scatter.line.shape: 'hvh'` |
| Car Crash Deaths, By Month | yes, without Pop | Pop: `yaxis2`. Also the pinned-height hover box (the observer matches nothing on SVG) |
| YTD Deaths | almost | custom tooltip (`useCustomHover` gets no position from SVG hover events); right legend taller than the plot (`legend.maxheight` in px, drawn past the SVG's bottom); `layout.shapes` (the "today" line); `activeStyle` dotted key |
| Fatalities by Month | no | bar text; `zorder`; right legend at the scrolling threshold |
| Car Crash Deaths, By Year | no | bar text; `layout.annotations` (totals); `marker.pattern` (projected hatching); `marker.opacity`; Pop: `yaxis2` |
| Deaths vs. Homicides | no | `yaxis2` (ratio line); bar text and `zorder` on pin; `xaxis.domain`; `title.standoff`; shapes, annotations and annotation events (⚠ notes) |
| NJDOT Crash Data (`CrashPlot`) | no | bar text; annotations, shapes and their events; `barnorm`; `layout.revision` |

## Gaps, by charts blocked

| Gap | Charts | Owner |
|---|---|---|
| Bar text (`text`, `texttemplate`, `textposition`, `textfont`, `textangle`, `constraintext`, `cliponaxis`) | 4 | pltly, Phase 1 |
| `layout.shapes` (lines, rects; data and paper refs; `layer: 'below'`) | 4 | pltly, Phase 2 |
| `<b>` in hovertemplates (8 strings) | 4 | pltly (small: a bold `tspan`); or crashes drops the bold |
| `layout.annotations` | 3 | pltly, Phase 2 |
| Annotation events | 2 | pltly, Phase 2 |
| `yaxis2` + `trace.yaxis` | 2 | pltly, Phase 2 (first item) |
| `zorder` | 2 | pltly, Phase 2 |
| A legend taller than the plot: `legend.maxheight` in px, drawn past the SVG (YTD); or scrolling (FBM) | 2 | pltly, unscheduled |
| `useCustomHover` on SVG events | 1 | pltly bug |
| `activeStyle` dotted keys (`'line.width'`) | 1 | pltly bug. crashes can't write `{ line: { width } }`: on plotly that restyles the whole `line`, color included |
| Pinned-height unified hover box | 1 | pltly option; replaces FPY's observer |
| `marker.pattern`, `line.shape: 'hvh'`, `xaxis.domain`, `title.standoff`, `marker.opacity` | 1 each | pltly, small; most have crashes-side substitutes |

## Crashes-side changes (work on both renderers)

Done (2026-12-17):
- `HomicidesComparisonPlot`: dropped `fadeInactiveAxis` (checked: neither axis faded while hovering its legend items).
- `FatalitiesPerYearPlot`: the hidden "Total" markers have only `marker.size: 0`.
- Deleted dead code: `njdot/VictimSeverityPlot.tsx`, `njsp/FatalitiesPerMonthPlot.tsx`, `njsp/plot.tsx` (with `projections.ts` and `ytc.ts`, which only it used), `lib/plot.tsx`, `lib/data.ts`'s `loadPlot`/`loadPlots`/`loadCounties`, and PlotWrapper's `onLegendClick`, `onLegendDoubleClick` and `onRelayout`.

Not crashes-side after all:
- `activeStyle` dotted keys: see the gaps table.
- `CrashPlot`'s `layout.revision` forces plotly's layout redraw; pltly's SVG path should ignore it (like `datarevision`) until CrashPlot flips.
- `CrashPlot`'s `barnorm: 'percent'` isn't provably redundant: a stack mode that leaves rows out of every trace sums below 100, and plotly re-normalizes. Keep it; pltly supports `barnorm` or CrashPlot drops it when it flips.
- `HomicidesComparisonPlot`'s `xaxis.domain` → `margin.r` moves the plot; leave it for pltly (`xaxis.domain` is small).

## Order

Each step flips charts whose gaps are closed, keeps the e2e tests passing on the new renderer, and deletes the workaround it made unnecessary.

1. Harmonization three-way bars (done in the prototype).
2. Portal deaths and weekly, Harmonization county lag: after `<b>`, `line.shape` and shapes.
3. YTD Deaths: after the `useCustomHover` fix, a legend that can run past the plot, and shapes.
4. Car Crash Deaths, By Month: after `yaxis2` and the pinned hover option. Deletes the observer.
5. Fatalities by Month: after bar text and `zorder`.
6. Car Crash Deaths, By Year: after annotations and `marker.pattern`.
7. Deaths vs. Homicides: after annotation events.
8. NJDOT Crash Data: deletes `uid`, `datarevision`/`revision`, the barmode drop and the hand-placed totals.
9. Remove `plotly.js` (the fork pin), `@types/plotly.js`, `PlotlyProvider` and the `.d.ts` shims. Measure the bundle before and after.

## Acceptance

Per chart, as in pltly's spec: the same tick values and labels, legend entries and order, and hover rows as on plotly, not the same pixels. The existing e2e tests (`legend-ux`, `ytd-hover`, `harmonization`) must pass with the chart on SVG; their plotly-DOM selectors (`.js-plotly-plot`, `.legend .traces`) will need renderer-neutral replacements. Before/after screenshots for review, not as a gate. Charts are expected to differ where plotly is wrong today, e.g. above-bar totals placed by the renderer instead of by hand.

## Open

- pltly pushes `svg` (or merges it to `main`) so crashes can pin a `dist` build. Adopting it also changes the plotly path for charts not yet flipped (shared interaction core, hover dismissal); the e2e suite should pass first.
- Who builds the pltly gaps: the pltly session, from [`crashes-gaps.md`][pltly-asks].
- Keep the `?svg` survey flag for the duration of the move, then delete it with plotly.

[pltly-spec]: ../../../../js/pltly/specs/svg-backend.md
[pltly-asks]: ../../../../js/pltly/specs/done/crashes-gaps.md
