# Section scroll spy + dynamic OG images

Every shareable page URL unfurls with a card for what it shows. A URL naming a section (`/c/sussex?s=ytd`) gets **that section's** card. A URL naming none gets the scope's summary card. Page filters in the URL (`?y=` year range, `?t=` victim types, `?pc` per capita) apply to the card as they do to the page.

## Status quo (2026-12-11)

- **OG meta**: the FE Worker (`www/worker/index.ts`, `crashes-www`) rewrites `<title>` / `og:title` / `og:description` / `og:url` per route (`/c/:county[/:muni]`, `/crash/:id`). Every route's `og:image` is the same daily homepage mosaic, `https://crashes-data.hccs.dev/og.jpg` (`www/og-image.dvc`). Checked live: `/`, `/c/sussex`, `/c/hudson/jersey-city` and `/map?mode=heatmap` all point there.
- **Scroll spy**: `www/src/lib/useScrollAnchor.ts` writes the `h2[id]` in view to the URL **fragment** (`#ytd`) with `replaceState`, and restores a fragment on load. The omnibar's "Sections" entries (`SectionsOmnibar.tsx`) also write the fragment. Fragments never reach the server, so no server-side card can follow them.
- `crashes.hudcostreets.org` is still served by the `crashes` Pages project, whose `www/functions/_middleware.ts` is a copy of the Worker's OG logic.

## Reference: disky

disky ships this pattern in production; follow it, not a new design.

- [`use-prms/sections`] (`useSectionSpy`) is disky's former `hashSpy`, upstreamed, plus **param mode**: the section is a query param, which a Worker can see. disky's home page uses `mode: { kind: 'param', key: 'v' }` ([`use-prms-sections.md`]). Fragments that name a section are adopted into the param on load (`adoptFragment`), so old `#…` links keep working.
- `site/src/homeSections.ts`: a DOM-free section registry shared by the SPA and the Functions (`SECTION_KEY`, ids, legacy aliases).
- `site/functions/_lib/og/routes.ts` `pageView(url)` → `{ kind, params }`; `KIND_SECTION` maps sections to card kinds. The page's `og:image` becomes `/og/<kind>.png?<params>`.
- Cards are SVG strings drawn in the Worker (`card.ts`: frame, chart, legend, text helpers), rasterized by resvg-wasm (`packages/pages-kit/src/og/render.ts`), and colo-cached. Inter TTFs are served as static assets (`/_fonts/Inter-{400,600}.ttf`).
- Edge gotchas ([`dynamic-ogi.md`] §4): a Worker can't compile wasm from bytes at runtime, so the wasm is imported as a module; resvg needs TTF/OTF fonts, not woff2; keep the card code DOM-free.

`@disk-tree/pages-kit` is private and consumed as source, so the ~100 lines needed (render, text helpers) are copied here, not depended on.

## Design

### 1. Client: param-mode scroll spy

- Bump `use-prms` to the current dist build (`9f401bc`, `use-prms@0.5.0-dist.c281ec4`), which has `use-prms/sections`. The pin (`da21b49`, 2026-05-28) predates the Oct `UrlBinding` core refactor, so re-verify the existing `useUrlState` users (page filters, map view state, `/raw`, `/sql`).
- Replace `useScrollAnchor` with `useSectionSpy({ sections: { selector: 'h2[id]' }, mode: { kind: 'param', key: 's' } })` at the app root. `?s=` is unused in this site (unlike disky, whose `?s=` is a shade axis), and is use-prms' default key.
- `SectionsOmnibar` calls `jumpToSection(id)`; section heading links become `SectionLink`s, so their `href` is `?s=<id>`.
- `?s=` values are the existing `h2` ids: `map`, `per-year`, `njsp-crashes`, `ytd`, `vs-homicides`, `by-month-bars`, `njdot`, `stats`, `njdot-crashes`. Renaming any later goes through `aliases`.

**Done (phase 1).** Deltas from the plan above:
- The spy gets an explicit id list (`sections.ts` `SPY_IDS`: the home sections, then `/crash/:id`'s), not the `h2[id]` selector. A selector is read when the page first renders, before the lazily-mounted sections exist, so an older `#vs-homicides` link wasn't recognized (and so not moved into `?s=`).
- `index.html` still hides the page while a deep link is pending; `useRevealAtSection` (replacing `useScrollAnchor`'s reveal) shows it a frame after the section mounts.
- `e2e/section-spy.spec.ts`: deep link, `#id` adoption, reader scrolling (names the section, clears it at the top), heading links.

### 2. Shared section registry

`www/src/sections.ts` (DOM-free; imported by the SPA and the Worker): `SECTION_KEY = 's'`, the ids in page order, each section's title, and the card kind that draws it.

### 3. Worker: card routes

- **Meta**: for HTML routes, `pageView(url)` → `{ kind, scope, params }`. `og:image` / `twitter:image` → `/og/<kind>.png?<canonical params>`; `og:title` gains the section (`Sussex County · YTD Deaths — NJ Car Crash Data`); add `og:image:width` / `height` (1200×630).
- **Image**: `GET /og/<kind>.png?cc=&mc=&y=&t=&pc=` → load data → SVG → PNG. Added to `run_worker_first`.
- **Canonical params**: only the keys a card reads, sorted; scope as `cc` / `mc` codes (from the route's slugs, via `cc2mc2mn.json`), so `/c/sussex?s=ytd&llz=…` and `/c/sussex?s=ytd` share one image.
- **Cache**: `caches.default`, keyed by the canonical image URL plus the Worker version (`CF_VERSION_METADATA`). The daily deploy ships new data and a new version, so a card never outlives its data. `Cache-Control: public, max-age=86400`.
- **Fallback**: any failure (bad params, data fetch, render) → 302 to the mosaic, and log it. Never a 500 or a broken image.

### 4. Cards

All 1200×630, dark (as the mosaic): a header with the scope ("Sussex County, NJ") and section title, the chart or table, and a footer with `crashes.hccs.dev` and the data's as-of date.

| `?s=` | Section | Card | Data |
|---|---|---|---|
| none | page | summary: deaths per year (left) + recent fatal crashes (right), as the mosaic but per scope | `njsp/monthly.parquet`, `njsp/projected.csv`; API `/njsp/crashes` |
| `per-year` | Car Crash Deaths | bars per year stacked by victim type; current year's projection as a lighter cap; "N deaths in 2026 so far" | same |
| `njsp-crashes` | Recent Fatal Crashes | table, ~8 rows: date, municipality, victims, location | API `/njsp/crashes` |
| `ytd` | YTD Deaths | cumulative lines: this year bold, last year, earlier years faint; "N so far vs M by this date last year" | `njsp/ytd.parquet` |
| `vs-homicides` | Deaths vs. Homicides | bars (deaths, homicides) per year + the ratio | `njsp/crash-homicide.parquet` |
| `by-month-bars` | Fatalities by Month | per month, a bar per year, colored by year | `njsp/month-year.parquet` |
| `njdot` | Reported Crashes | bars per year stacked by severity | `/data/njdot/{yms,ymccs}.parquet`, `ymccmcs/<cc>.parquet` |
| `stats` | Annual Statistics | table of recent years | same |
| `njdot-crashes` | Crash Details | table, 8 rows: date (and time), municipality, outcome, location | API `/njdot/crashes` |
| `map` | | phase 4 (not done); until then, the summary card | |
| (`/crash/:year/:cc/:mc/:case`) | crash page | the crash: people, vehicles, conditions | API `/njdot/crash` |

The Worker reads the same files the page plots (`env.ASSETS.fetch`, hyparquet), so a card can't disagree with its page.

### 5. Testing and review

- vitest: `pageView` (routes × params → kind + canonical params), canonicalization, card SVGs for fixture data (structure + key labels, exact), and one end-to-end PNG render per kind written to `tmp/og/` for review.
- `/og/review`: a page listing every card kind for a few scopes (statewide, a county, a muni), as hbt and disky have.
- After deploying to dev: `curl -A Slackbot` the page URLs and check `og:image`, fetch each image, and check a real unfurl.

**Done (phase 2)**, verified locally (`wrangler dev` with the live site's data files; deploy to dev pending). Deltas from the plan above:

- **Modules** (`www/worker/og/`): `routes.ts` (page → scope, section, filters; card URLs, canonical and parsed back; meta), `data.ts` (loaders, with the parsing split out as pure functions), `svg.ts` (frame, stacked bars, legend, table), `cards.ts` (the three cards), `draw.ts` (view → SVG; no wasm, so Node tests import it), `render.ts` (resvg-wasm), `serve.ts` (`/og/<kind>.png`: cache, fallback), `review.ts` (`/og/review`).
- **Card params**: `cc`, `mc`, `t`, `y` (canonical order); `pc` waits for a per-capita card. Defaults are dropped, so the unfiltered statewide card is `/og/summary.png`.
- **Sections without a card yet** (`ytd`, `vs-homicides`, …) get the summary card; the page's `og:title` still names the section.
- **`run_worker_first`**: everything (`/*`) except static data dirs (`/assets/*`, `/njdot/*`, `/njsp/*.*`, …), instead of the listed SPA routes. `/:muniSlug` can't be listed, and a request carrying `Sec-Fetch-Mode: navigate` for an unlisted path gets `index.html` without the Worker: `wrangler dev` treats every request that way, and some link-preview fetchers send it.
- **Text measurement**: `inter-widths.ts`, Inter's advance widths generated from the TTFs (`inter-widths.py`); a test checks them against resvg's rendering (within 2%). Clipping and layout use them; the first cut (an average advance) overlapped columns.
- **Tables** size columns to their content; when the widest don't fit, they're cut to a common width (`columnWidths`). A municipality's cards drop the place column (it would repeat the name); its summary shows locations instead.
- **Per-year**: stack order, colors and legend as `FatalitiesPerYearPlot`; this year's projected remainder as lighter caps, and the bar labeled with the projected total starred (`14*`), as the page does. Deaths of unrecorded type stack as "Unknown" when no `?t=` filter is set.
- **API**: `API_URL` var per tier (`crashes-api[-dev].hccs.dev`, both Workers Custom Domains, which a same-zone Worker may fetch). A service binding would skip the hop; not needed yet.
- **`og:image:width` / `height`**: already 1200×630 in `index.html`, which every card and the mosaic are.
- **Timing** (`wrangler dev`): first card ~365 ms (wasm init + data), others 70–100 ms, a cache hit ~5 ms. `caches.default` is a no-op on `*.workers.dev`; prod and dev are on custom domains.
- **Tests**: `routes.test.ts` (scopes, page views, card URLs round-trip, meta), `cards.test.ts` (loaders, formatting, card text in order, widths vs resvg, fixture PNGs to `tmp/og/`), `live.test.ts` (off by default; `OG_LIVE=https://crashes.hccs.dev` renders real pages' cards from live data to `tmp/og/`). Worker tests run in vitest's `node` environment (per-file pragma; the SPA's `happy-dom` enforces CORS).
- **Finding**: municipal projections in `projected.csv` are noisy at small counts (Jersey City pedestrians: 3 so far, 9 projected on Dec 11, from 1 reported by this date last year); the page shows the same. Not a card issue.

**Done (phase 3)**, verified locally as phase 2 (22 sample pages on `/og/review`, from the live site's data). Deltas:

- **Kinds** `ytd`, `vs-homicides`, `by-month-bars`, `njdot`, `stats`, each named for its section (`section-cards.ts`); titles come from `src/sections.ts`.
- **Per-kind filters** (`KIND_FILTERS` in `routes.ts`): a card applies the filters its section does, and its URL keeps only those, so pages differing in the others share a card. Every section applies both, except Annual Statistics (years only). With `?t=`:
  - `by-month-bars` sums the types' columns of `monthly.parquet` (the file the page reads, rather than `month-year.parquet`).
  - `vs-homicides` takes the types' deaths per year from `year-type-county.parquet` (statewide: summed over counties), against the same homicide counts, as `HomicidesComparisonPlot` does.
  - `njdot` sums NJDOT's per-type crash counts `n_d` / `n_o` / `n_p` / `n_b` (driver, passenger (occupant), pedestrian, cyclist), as `CrashPlot` maps the page's types; a crash involving two selected types counts twice, as on the page.
- **Titles**: the two headings the page rewords for `?t=` ("Pedestrian Deaths vs. Homicides", "Pedestrian + Cyclist Fatalities by Month") are worded so on the card and in `og:title` (`sectionTitle`).
- **`og:url`** keeps the card's filters (`?s=…&t=…&y=…`), so a scraper that follows it gets the same card.
- **County-only sections**: the page has no `vs-homicides` for municipalities (no municipal homicide counts), so a municipality's `?s=vs-homicides` is treated as naming no section (the page opens at its top): summary card, no section in the title. `/og/vs-homicides.png?…&mc=` is invalid.
- **`ytd`**: the page's default ("faded") view: every year's running total, the part past today's date at 0.3 opacity, this year bold, inferno colors as the page computes them; subtitle compares this year with last year by the same date.
- **`by-month-bars`**: per month, a bar per year (not a range band, as first planned); subtitle compares the latest full month with its average over earlier years.
- **`vs-homicides`**: NJSP rows of `crash-homicide.parquet` (years with both counts; statewide rows have a blank county), side-by-side bars; subtitle gives the latest year's ratio.
- **`njdot`**: crashes per year stacked fatal / injury / other in the page's dark-mode colors, from `yms` / `ymccs` / `ymccmcs/<cc>.parquet`; the year span is the data's (2001–2025 now).
- **`stats`**: the API's `/njdot/year-stats` (as `use-year-stats.ts`), the 8 latest years in `?y=`'s range.
- **Dates** (today's day of year, the latest full month) come from the NJSP run date, not the clock, so cards are deterministic.
- Fixture `CC2MC2MN` moved to `fixtures.ts`: importing it from `routes.test.ts` had made vitest run that file's tests twice.

**Done (phase 4, part)**, deployed to dev 2026-12-13 (`/og/review` there lists both new cards). Deltas:

- **Per-crash cards** (`crash-card.ts`): `/og/crash.png?year=&cc=&mc=&case=`, the crash page's key (the page's route is `/crash/:year/:cc/:mc/:case`; the planned `/crash/:id` doesn't exist). Title "Fatal crash · Dec 19, 2023"; subtitle place · day and time · road & cross street. Left: the people, worst hurt first ("Pedestrian, 58F: killed", red when killed). Right: the vehicles (year, make, model), then light, surface, weather and speed limit. Footer: "NJDOT crash report, case …". The page's `og:title` / `og:description` come from the same record ("Fatal crash · Dec 19, 2023 · Jersey City, Hudson County"; "1 killed · NJ 440 & Danforth Ave"). A missing crash, or a failed lookup, falls back to the summary card and the default title.
- **`njdot-crashes`** (`njdot-crashes-card.ts`): the scope's 8 latest reports from `/njdot/crashes`, as the section's first page. No filters (the section has none, and pages back by date). When the rows share a day (a county's usually do: the data ends Dec 31), the subtitle gives the day and the rows their times; sharing a year, rows give day and time. Outcome is "N killed, M injured" or "Property damage".
- **Road names**: report text is upper case, title-cased for cards (keeping NJ, US, CR, …; ordinals stay lower case, "12th"), and stripped of the asterisks some reports pad names with.
- **`crashes.hudcostreets.org`** is already served by the `crashes-www` Worker (checked 2026-12-13: its `og:image` is `/og/summary.png?cc=19`, and that URL returns a PNG), so it gets the same cards with no Pages-middleware change. `www/functions/_middleware.ts` is dead code; it went with `www/functions/` (removed 2026-12-13); the Pages projects themselves wait on a go (`done/workers-assets-and-map-ogi.md` step 5).
- **Not done**: the `map` card (below) and a per-capita (`pc`) card parameter.

### Map card (from `done/workers-assets-and-map-ogi.md` §2)

- **Route:** `GET /og/map.png?<the map's own query params>` on the W+A Worker. `og:image` for `/map…` pages points at it with the page's (normalized) params.
- **Render:** Cloudflare **Browser Rendering** (`@cloudflare/puppeteer`, `[browser]` binding) loads the page itself at 1200×630 in a render mode (e.g. `?og=1`: no chrome/toolbox/omnibar, fixed camera, waits for a "map idle" signal from deck.gl/maplibre, as the e2e OG screenshot spec already does), screenshots it, and returns a JPEG.
- **Cache:** R2 `crashes` under `og/map/<hash(normalized params + data_version + build id)>.jpg`, plus the edge cache. Crawlers hit the same few shared links, so renders are rare. `data_version` (cells manifest) in the key means a data update re-renders instead of serving a stale view.
- **Normalization:** canonicalize params (sort, drop UI-only ones like debug/toolbox, round `llz`) so near-identical links share one cached image. Unknown or invalid params → the generic mosaic.
- **Fallback:** if a render fails or times out (crawlers wait ~5s), 302 to the static mosaic and render in the background (`ctx.waitUntil`) so the next fetch is warm.
- **Cost/limits:** Browser Rendering is metered by browser-seconds on Workers Paid (HCCS is on Paid); cached renders keep it small. Rate-limit per IP to avoid render-farming.

## Phases

1. Client param-mode spy + `use-prms` bump; registry.
2. Worker: routes, render, cache, fallback; `summary`, `per-year`, `njsp-crashes` cards; `/og/review`.
3. `ytd`, `vs-homicides`, `by-month-bars`, `njdot`, `stats` cards.
4. `map` (Browser Rendering screenshots, or per-scope captures per `og-images-and-cfw-ogmd.md`), `njdot-crashes`, per-crash `/crash/:id` cards; point the Pages middleware (`crashes.hudcostreets.org`) at the same card URLs.

[`use-prms/sections`]: https://github.com/runsascoded/use-prms/blob/main/specs/done/section-spy.md
[`use-prms-sections.md`]: ../../../disky/specs/done/use-prms-sections.md
[`dynamic-ogi.md`]: ../../../disky/specs/done/dynamic-ogi.md
