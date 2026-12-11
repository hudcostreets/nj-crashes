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
| `by-month-bars` | Fatalities by Month | this year's months vs the prior years' range | `njsp/month-year.parquet` |
| `njdot` | Reported Crashes | bars per year stacked by severity | `/data/njdot/{yms,ymccs}.parquet`, `ymccmcs/<cc>.parquet` |
| `stats` | Annual Statistics | table of recent years | same |
| `map`, `njdot-crashes` | | phase 3; until then, the summary card | |

The Worker reads the same files the page plots (`env.ASSETS.fetch`, hyparquet), so a card can't disagree with its page.

### 5. Testing and review

- vitest: `pageView` (routes × params → kind + canonical params), canonicalization, card SVGs for fixture data (structure + key labels, exact), and one end-to-end PNG render per kind written to `tmp/og/` for review.
- `/og/review`: a page listing every card kind for a few scopes (statewide, a county, a muni), as hbt and disky have.
- After deploying to dev: `curl -A Slackbot` the page URLs and check `og:image`, fetch each image, and check a real unfurl.

## Phases

1. Client param-mode spy + `use-prms` bump; registry.
2. Worker: routes, render, cache, fallback; `summary`, `per-year`, `njsp-crashes` cards; `/og/review`.
3. `ytd`, `vs-homicides`, `by-month-bars`, `njdot`, `stats` cards.
4. `map` (Browser Rendering screenshots, or per-scope captures per `og-images-and-cfw-ogmd.md`), `njdot-crashes`, per-crash `/crash/:id` cards; point the Pages middleware (`crashes.hudcostreets.org`) at the same card URLs.

[`use-prms/sections`]: https://github.com/runsascoded/use-prms/blob/main/specs/done/section-spy.md
[`use-prms-sections.md`]: ../../../disky/specs/done/use-prms-sections.md
[`dynamic-ogi.md`]: ../../../disky/specs/done/dynamic-ogi.md
