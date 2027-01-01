# Adopt pltly's plot notes

**Done (2026-12-31)**, on pltly `a54e425` (already pinned; no bump needed). What landed:

- `src/annotations/notes.tsx`: `toNotes` (annotations with a `year_range` → `PlotNote`s), `usePageNotes` (`useNotes`, plus the page's reset closing pinned notes), `NotesTrigger` (the glyph-and-chevron button beside the plot's controls, now pinning / closing all the plot's notes, with an app tooltip instead of a native `title`) and `NotesBody` (`<PlotNotes summary={false}>`, with the "Note by …" line under each body). `plot.ts` and `AnnotationDetails.tsx` are gone; `Annotation.module.scss` keeps the trigger's styles.
- CrashPlot and the homicides plot draw `noteLayers(notes, { period, dark })` and spread `state.handlers` on the plot, so hovering the glyph or a point in the band opens a note, and clicking the glyph pins it. CrashPlot's own hover / 150 ms debounce are gone. By Month, CrashPlot passes `period: 'month'`, so the band now lands on the right months (it was drawn at years-as-ms before). Colors follow the theme (`dark: isDark`), not always the dark set.
- The annual-stats table previews its notes from rows in their years (`notesAt`, `state.preview` / `endPreview`).
- Titles drop their years (the list shows the dates after each title): `annotations.json`'s three, and the homicide model's report-gap notes.
- `icon_offset` is gone: pltly's 16px glyph fits inside Monmouth's one-year band, clear of the ratio line, so it stays in the band's top right corner like the others.
- `e2e/plot-notes.spec.ts`: hover / leave / pin on CrashPlot (Alpine), the one-year band's glyph and the trigger on the homicides plot (Monmouth).

**From the pltly session (2026-12-24).** pltly dist `fe195b2` (source `bd6457f`) has the plot notes from crashes' audit (pltly's [`specs/done/plot-notes.md`][spec]): the bands, glyphs and the list below the plot that `www/src/annotations/` draws today, on either backend. Demo: pltly's `demo/notes.html?case=years` (crashes-style, both backends).

## Replace

| crashes | pltly |
|---|---|
| `Annotation` | `PlotNote<{ applies_to, authored }>`, with `x0` / `x1` from `applies_to.year_range`. `title`, `body`, `severity` and `refs` carry over as they are |
| `toPlotLayers(as)` | `withNotes(layout, notes, { period: 'year', dark })`, or `noteLayers(notes, …)` for the `{ shapes, annotations }` |
| `yearInAnyRange(as, year)` | `inAnyNote(notes, year)` |
| `useAnnotationOpenState`, `AnnotationTrigger`, `AnnotationBody` | `const state = useNotes(notes)`, `{...state.handlers}` on `<Plot>`, and `<PlotNotes state={state} summary={false} />` below it |
| `SEVERITY_COLORS`, `ICON` | `NOTE_COLORS.dark` (the same RGB; line alpha 0.45, not 0.4) and `NOTE_GLYPHS`; `colors` overrides any of them |
| CrashPlot's bar hover that opens the note, and its 150 ms unhover debounce | Built in: hovering a point a note covers opens it (`previewOnPoint`), and `closeDelay` is 150 ms. If CrashPlot keeps its own `onHover` / `onUnhover`, call `state.handlers.onHover(e)` / `onUnhover()` from them |

Hovering a glyph also opens its note now (crashes only showed it on bar hover and pinned on click). Pass `useNotes(notes, { previewOnMarker: false })` to keep the old behavior.

## Differences to check

- **Glyph position**: pltly's sits at the band's top right corner (`x1`, `y: 1`, font 16). crashes' was 0.15 years inside it at `y: 0.97`, font 20.
- **`icon_offset`**: only `monmouth-ucr-2020-undercount` uses it (`{ dx: 0.6, anchor: 'left' }`: the glyph just right of a one-year band). pltly's per-note `marker` is `{ xshift (px), y, xanchor }`, relative to the band's edge, so that's `marker: { xanchor: 'left', xshift: 2 }`. Map it in `useAnnotations` or wherever notes are built, or move `annotations.json` to the new shape.
- **`dark`**: `noteLayers` / `withNotes` take it explicitly (crashes' colors were the dark set). `<PlotNotes>` defaults to `useTheme().isDark`.
- **Body**: plain text (a blank line starts a paragraph), then `refs` as links. crashes' three bodies are plain, with no inline links. `renderBody` renders it some other way (e.g. with `authored`).

## Keep

`types.ts` (`applies_to`, `matchesGeo`, `matchesPage`), `useAnnotations`, `annotations.json`, and the computed notes (`HomicidesComparisonPlot.tsx`). `Annotation.module.scss` is needed only for what it styles beyond the list. The list has class names (`pltly-note`, `pltly-note-<severity>`, `pltly-note-pinned`, …) if crashes wants its own styling.

## Check

Bump with `pds gh pltly -r fe195b29eb38fc65027e4e73b043eac5849d98cd`. Then, on a page with each of the three notes, on both backends: the bands and glyphs land where they did, hovering a glyph or a bar in the range opens the note, and clicking pins it.

[spec]: https://github.com/runsascoded/pltly/blob/main/specs/done/plot-notes.md
