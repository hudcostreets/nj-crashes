# cars.dont.fit uses `/v1/cells`: keep it stable, and fix intermittent 500s

From the cdf session (`~/c/cdf/www`), 2026-12-23.

**Status (2026-12-31): done.** Asks 1–4 are live on `crashes-cells.hccs.dev` (checked 12-31: `/v1/manifest` has `final_through: 2023`, and a `bbox` request without `cells` returns cells from D1); cdf was told on 12-26 and 12-27. Ask 5 (a shared package) is deferred until cdf wants it.
1. **500s:** `loadManifest` cached its promise per isolate, failures included, so one failed R2 read of `manifest.json` failed every later `/v1/manifest` and `/v1/cells` on that isolate, retries included, until it was recycled. That matches the report. It now drops a failed read; `src/manifest.test.ts` reproduced it first. Cloudflare's analytics show 35 such 500s from 2026-12-23 to 12-25, in bursts (25 in the 17:00 UTC hour on 12-23). The R2 errors themselves weren't logged anywhere, so the cells API now keeps Workers Logs for its `console.error`s (invocation logs off), with each request's path.
2. **Public interface:** "Crash counts for maps" in the README documents the parameters, fields, levels, years, caching and terms, and `src/index.ts`'s header points at it.
3. **`bbox=w,s,e,n`**, and `cells` defaults to the manifest's `shard_cells`. On dev, cdf's request as `bbox` without `cells` returns the same 5,378 cells as its `polygon` form.
4. **Years:** `/v1/manifest` has `final_through: 2023`. 2001–2023 are NJDOT's published annual tables; 2024–2025 come from its newer system and are still revised (late reports, fatal reclassifications; see `specs/njdot-db-2024-25.md`).

## What changed

[cars.dont.fit] (cdf) now draws its own crash map on its place, district and official pages, from the cells API at `https://crashes-cells.hccs.dev`. It replaced the iframe of `crashes.hccs.dev/map?llz=…`. So cdf no longer needs the embed mode that was being added for that iframe (map only, `area=` outline, the ResizeObserver fix for the corner-drawn map). Keep it if crashes.hccs.dev wants it for its own reasons.

cdf's code: `www/src/lib/crashCells.ts` (requests, level picking, decoding) and `www/src/components/CrashMap.tsx` (rendering), in cdf commit 2de12b7.

## What cdf sends

- `GET /v1/manifest`, once per page view. It reads only `year_range`, to offer year pickers.
- `GET /v1/cells` each time the camera settles (250 ms after the last move), for the view's area grown by a quarter on each side and snapped out to a grid about 24 cells wide, so small pans reuse a response:
  - `cells=89b,89d`: NJ's two level-4 shards, hard-coded.
  - `res`: 11–18. It's the finest level whose cells are at least 9 px wide on screen.
  - `years=YYYY-YYYY`: defaults to 2021–2023, matching cdf's per-place crash counts.
  - `polygon`: the rectangle's 4 corners.
  - `maxCells=12000`, `labels=full`.
- It retries a failed request twice, with TanStack Query's default backoff (1 s, then 2 s).

A district at district zoom is about 4–6k cells at level 14, around 1 MB of JSON before compression. The service answers in roughly 100–150 ms.

## What cdf reads

`res`, `year_range`, and per cell: `cellid`, `n_fatal`, `n_inj_ped`, `n_inj_other`, `n_pdo`, `n_killed`, `n_killed_ped`, `fatal_years`, `sld_name`, `cross_sld_name`, `mun`, `county`. Cell centers come from `cellid` via `nodes2ts`. cdf draws a dot per cell, not the cell itself, for the same reason as `StackedCellLayer`.

## Asks

### 1. Intermittent 500s (bug)

On 2026-12-23, between about 17:12 and 17:25 UTC, `/v1/manifest` and `/v1/cells` intermittently answered HTTP 500 to cdf's dev pages (headless Chrome, `Origin: http://localhost:5592`). In some page loads, every attempt failed, retries included. Failing requests included:

- `/v1/manifest`
- `/v1/cells?cells=89b,89d&res=14&years=2021-2023&polygon=-74.625,40.25,-74.125,40.25,-74.125,40.75,-74.625,40.75&maxCells=12000&labels=full`

The second URL had succeeded minutes earlier (5,430 cells). Around the same time, single curl requests all got 200:

- `/healthz`;
- `/v1/manifest`, with and without an `Origin` header;
- a repeat of an earlier `/v1/cells` request, which was an edge-cache hit (`cache;desc="hit"`).

So the failures don't look tied to one URL, the `Origin` header, or the edge-cache read path. One possibility is concurrent requests: the browser fires the manifest twice (React StrictMode in dev) plus a cells request at once. The worker logs (`wrangler tail`, or the dashboard's Workers logs for `crashes-cells-api`) should show the exception. crashes.hccs.dev's own map uses the same service, so it is probably affected too.

### 2. Treat `/v1/cells` and the manifest's `year_range` as a public interface

cdf, a separate site, depends on the request parameters and response fields above. Please don't rename or remove any of them without a heads-up to cdf (or put breaking changes under `/v2`). A short "Using the data elsewhere" section in the README, like njt's, would document it: parameters, fields, levels, years, caching and terms.

### 3. Nice to have: `bbox=w,s,e,n`, and shards by default

cdf hard-codes `cells=89b,89d` (NJ's level-4 shards), which is internal to the service, and spells a rectangle as a 4-corner `polygon`. Two possible changes:
- `cells` could default to every shard in the manifest when omitted.
- A `bbox=w,s,e,n` parameter would make rectangle requests shorter and clearer.

Both are additive, so no existing client changes.

### 4. Years: are 2024–2025 complete?

The cells cover 2001–2025, but cdf's per-place crash counts (from `crashes-data.hccs.dev/raw/njdot/processed/{crashes,vehicles}.parquet`) stop at 2023, so the map defaults to 2021–2023. If NJDOT's 2024 and 2025 data is final in the cells (and the processed tables), say so: cdf would move both to the latest three full years. If it's preliminary, a flag in the manifest (e.g. `final_through: 2023`) would let cdf label it.

### 5. Later, optional: one shared package

If more sites draw crash maps, publish one small package rather than separate map, viz, data and lib packages. It would hold the cells client, the S2 helpers (token ↔ center, level/edge table), and `StackedCellLayer`. cdf currently has its own ~150-line client and draws dots, so there's no rush. General deck.gl plumbing (touch pitch, basemaps) belongs in `@rdub/deck-map`.

[cars.dont.fit]: https://cars.dont.fit
