# Move crashes' charts onto pltly's SVG backend

From the pltly session (`~/c/js/pltly`), 2026-12-23. Picks up [`plotly-to-svg.md`] (on branch `svg-backend`) and replaces `specs/pltly-svg-backend-import.md`, which it folds in.

## Where things stand

Every gap pltly found in crashes' charts is closed in pltly dist `6112cfa` (source `634e0a2`). On 12-22 pltly read every chart on `pltly-bump` against its SVG schema. What would have thrown in strict mode, and where it's fixed:

| Chart | Attribute | Fixed in |
|---|---|---|
| Homicides | `bar.offsetgroup` (`HomicidesComparisonPlot.tsx:386`), `bar.base` (:385) | `245100f` |
| Homicides | the ratio band's `fill: 'toself'`, `fillcolor` (:425-426) | `634e0a2` |
| Homicides | `yaxis2.visible` (:518) | `245100f` |
| CrashPlot (years), FPY, Homicides, Harmonization 3-way | `xaxis.unifiedhovertitle`, from `lib/yearAxis.ts:33` | `d7f59d2` |

Everything else validated: bar text and `textangle`, `<b>` in templates, `zorder`, `marker.pattern` (incl. `fillmode: 'overlay'`), `yaxis2` with `.0%` ticks, `xaxis.domain`, `title.standoff`, `line.shape: 'hvh'`, `barnorm`, shapes, annotations and their events, `legend.maxheight`, spikes, YTD's dotted `activeStyle` key (`'line.width'`), `useCustomHover` with `hoverinfo: 'none'`, `PlotWrapper`'s `config`, `boldWeight`, `disableFade` / `disableSolo`.

If a chart has changed since 12-22, strict mode will say so (see "When something throws").

## What's lost on SVG without a change here

- **FPY's pinned hover box.** The `MutationObserver` (`FatalitiesPerYearPlot.tsx:258-282`) looks for `.js-plotly-plot .hoverlayer g.legend`, which SVG doesn't render. `<Plot unifiedHoverY={24}>` keeps the unified box's top at 24px on both backends. `PlotWrapper` doesn't forward it yet (`plot-wrapper.tsx:76-109`). Switch FPY to the prop and delete the observer; this works before the flip too.
- **Box zoom on Portal and Harmonization.** Neither sets `dragmode` or `fixedrange`, so on desktop plotly box-zooms. SVG didn't do `dragmode: 'zoom'` yet; pltly built it next (dist `05a70c4`, below).
- **`home.module.scss:59`** (mobile full bleed) targets `.js-plotly-plot`. SVG renders `<div>` → `<div>` → `<svg class="pltly-svg">`, so give the chart's wrapper a class of crashes' own and target that on both.
- **`njsp/plot.module.scss:91`** (`.legendSpill .main-svg`) isn't needed: SVG's `<svg>` has `overflow: visible`, so YTD's legend runs past the figure without it. Delete it with plotly.
- **`routes/Home.tsx:132-133`** (`.legend .traces`, `.trace`) matches nothing on SVG; :134's `.pltly-legend-item` already covers SVG legend clicks.
- **CrashPlot's `uid` (:445), `datarevision` / `revision` (:995)** are ignored on SVG. They're plotly workarounds; delete them once CrashPlot flips.

## Plan

1. **Base.** Finish `pltly-bump` first: its untracked spec, `specs/pltly-fitted-ticks-default.md` (in `wt/pltly-bump`), changes the same year axes (`lib/yearAxis.ts`). Merge it, then branch `svg` from the result.
2. **Carry over the prototype.** Cherry-pick `a05afdd618` (`plotly-to-svg.md`) and `cb2984412e` (`PlotWrapper`'s `backend` / `strict`, Harmonization on SVG). Adapt it to the current API: `<Plot>`'s `backend` takes the component, from its own entry, so apps that only use plotly don't bundle it:

   ```tsx
   import { SvgBackend } from 'pltly/react/svg'
   …
   <Plot backend={backend === 'svg' ? SvgBackend : 'plotly'} strict={strict} unifiedHoverY={unifiedHoverY} … />
   ```

   `PlotWrapper` keeps its own `backend?: 'plotly' | 'svg'`, so `HarmonizationPage` and the `?svg` survey stay as they are. `backend="svg"` on `<Plot>` throws, with a message naming the fix. The static import puts the backend in every page's bundle, which is fine while migrating; when plotly goes, it's the only renderer.
3. **Bump** to dist `6112cfa`: `pds gh pltly -r 6112cfa` (the pin is on GitHub since `pltly-bump`).
4. **Flip charts one at a time**, `strict` on (`<Plot>`'s default): Harmonization (both charts), Portal (both), YTD, FBM, FPY (with `unifiedHoverY`, deleting the observer), CrashPlot (deleting `uid` / `revision`), Homicides. For each, its e2e tests pass on SVG, and before / after screenshots go in the commit or PR for review, not as a gate.
5. **Remove plotly.js** once every chart is on SVG:
   - `main.tsx:6, 12, 18-22`: `PlotlyProvider` and the `plotly.js/lib/index-basic.js` loader.
   - `package.json`: the fork pin (`plotly.js`), `@types/plotly.js`; `vite.config.ts:57`'s dedupe; `plotly-augment.d.ts`, `plotly-basic.d.ts`.
   - Type imports from `plotly.js` (`PlotData`, `Layout`, `Margin`, `Annotations`, `Shape`, `LayoutAxis`, in 10 files): use `pltly/svg`'s `Trace`, `Layout`, `AnnotationLayout`, `ShapeLayout`, `AxisLayout`, which are what `<SvgBackend>` checks.
   - pltly imports: `pltly` and `pltly/react` import plotly's types. Move each to a plotly-free entry: `Plot` → `SvgBackend` (same props) from `pltly/react/svg`, which also has `useTheme`, `useCustomHover`, `usePlotAreaWidth`, `useContainerWidth`, `useAlignedDualAxes`, `useLegendPin`, `LegendRow`, `LegendItem`. `fadeColor`, `lightenColor`, `getColorAt`, `ColorScale`, `yearTicks` come from `pltly/plotly` (plotly-free since `f1b00a9`, despite the name), `StyleFn` from `pltly/interaction`.
   - Check: `pnpm build` has no plotly in its chunks, and `pnpm tsc` passes with plotly.js uninstalled. pltly's `test/no-plotly` is an app that does the same.

## e2e selectors

`legend-ux.spec.ts`, `ytd-hover.spec.ts`, `portal.spec.ts` and `og-screenshot.spec.ts` select plotly's DOM, and the first two use plotly's graph div (`gd.data`, `gd._hoverdata`, `gd.on`, `_fullLayout`). SVG has no graph div. What to use instead:

| plotly | SVG |
|---|---|
| `.js-plotly-plot`, picked by `.nth()` | `svg.pltly-svg`; better, a `data-testid` per chart, since `.nth()` shifts as charts flip |
| `.legend .traces`, `.legendtext` | `.pltly-legend-item`, its `text` |
| `.legendtoggle`, and the `plotly_legendclick` mouseup workaround (`legend-ux.spec.ts:43-67`) | click `.pltly-legend-item` (`.pltly-legend-hit` takes the pointer) |
| `.hoverlayer .legend .traces .legendtext` (unified hover rows) | `.pltly-hover-unified .pltly-hover-item text` (`data-trace` on each row) |
| `.nsewdrag` (hover target) | `rect.pltly-plot-bg`, the plot area |
| `_fullLayout.yaxis.range` | `g.pltly-yaxis`'s `data-range` (`"lo,hi"`) |
| `_fullLayout.legend.traceorder` | the order of `.pltly-legend-item`s |
| `_fullLayout.legend._height` / `_maxHeight` | `.pltly-legend-bg`'s height |
| `gd._hoverdata`, `gd.data` | `onHover`'s points (`curveNumber`, `pointNumber`, `x`, `y`, `customdata`, as on plotly), or `data-trace` on marks: `g.pltly-bars`, `g.pltly-scatter` |
| `text=Loading...` | unchanged (crashes' own) |

## When something throws

Strict mode throws `UnsupportedFeatureError`, naming the attribute (e.g. `bar.offsetgroup`, `layout.yaxis2.visible`). Don't work around it in crashes: message the pltly session with the chart, the error, and the `file:line` that sets it. It'll come back as a pltly fix and a dist SHA. Non-strict (`?svg`), the same attributes log a warning and are dropped.

## Acceptance

As in [`plotly-to-svg.md`]: per chart, the same tick values and labels, legend entries and order, and hover rows as on plotly, not the same pixels. The e2e tests pass with every chart on SVG, and the build has no plotly.js.

[`plotly-to-svg.md`]: ./plotly-to-svg.md

## Done (2026-12-23)

Every chart is on pltly's SVG renderer, strict, and plotly.js is out of `package.json` and the build. Nothing threw in strict mode, so there was nothing to send pltly. Branch `svg`, one commit per chart, each with what was compared against prod's plotly chart (headless, at 1280px and on a Pixel 7):

| Chart | Checked | Removed |
|---|---|---|
| Harmonization (both) | legend, ticks, 2017 hover rows: same as plotly; new e2e test | |
| Portal (both) | legends, weekly and monthly hover rows: same; e2e reads the SVG | the deaths chart's quarter ticks and year annotations (fitted ticks instead) |
| YTD | screenshots match in all four modes; React tooltip rows = legend years | |
| FBM | screenshots match, plain and with a year pinned | |
| FPY | hover rows match in 6 variants (By Year / Month, Pop, per 100k, a town); hover box 24px from the top on both | the hover-box `MutationObserver` (`unifiedHoverY={24}`) |
| CrashPlot | legends and hover rows match in 6 modes; live Stack-By and victim-type switches keep every trace's color and update the totals | `uid`, `datarevision` / `revision` |
| Homicides | hover rows match statewide, by county, by town, NJDOT source; Monmouth's ⚠ band | |

Then step 5 as written: `PlotlyProvider`, the plotly loader, `plotly.js` / `@types/plotly.js`, the dedupe entry and both `.d.ts` shims went; the type imports moved to `pltly/svg`'s `Trace` / `Layout` / `AnnotationLayout` / `ShapeLayout`, which the chart code already satisfied (no type errors); every import moved off `pltly` / `pltly/react` to `pltly/react/svg`, `pltly/plotly` and `pltly/interaction`, and `PlotWrapper` renders `<SvgBackend>` itself (`backend`, `fallback`, `config` and the `?svg` survey went). `pnpm build` has no plotly.js code; `pnpm tc`, 238 unit tests and the chart e2e specs pass.

Found along the way:
- **`Home.tsx`'s unpin-on-click handler** exempted plotly's `.legend .traces` / `.trace`. It now exempts pltly's `KEEP_PIN_SELECTOR`, which includes annotations since dist `05a70c4` (before that, `Home.tsx` added `.pltly-annotation` itself): without it, clicking a ⚠ note pinned it and unpinned it in the same click. Now a click pins the note and a plot click unpins it. Prod's plotly charts never pinned it.
- **FPY's "Total" markers** were meant to be invisible (hover only); plotly drew a dot on each bar after `986e084a30` dropped `marker.opacity: 0`. SVG doesn't draw them.
- **CrashPlot's legend click** pins the clicked item solo, on prod too; the e2e test expected plotly's hide-one toggle and passed only because it returned early.
- **e2e picked charts by `.nth()`**, which flipping YTD shifted, so two YTD tests passed while testing another chart. Charts are picked by their section's `<h2 id>` now, and the tests that returned early on a short legend wait for it instead.
- **`og-screenshot.spec.ts`** waited for `.js-plotly-plot`; it waits for `svg.pltly-svg`.
- **Mobile full bleed** (`home.module.scss`) hadn't applied on prod either: every home chart is the heading's width on a Pixel 7. Deleted rather than restored.
- `globals.css`'s dark-mode rules for plotly's hover box went too: pltly's hover box looks the same as plotly's in both themes.

Box zoom came back with dist `05a70c4` (source `9e95485`): on Portal's two charts and Harmonization's two, a drag zooms to the same ranges as prod's plotly, a drag under 8px zooms nothing, and a double-click restores the start. On a Pixel 7, as on prod, a touch swipe over a chart scrolls the page and never zooms. `e2e/harmonization.spec.ts` checks the zoom on the sources chart (and fails with `dragmode: false`).
