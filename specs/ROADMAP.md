# Roadmap

Living doc capturing relative priority across open specs. Update as
priorities shift; treat as a default ordering, not a contract.

## Active sequence (2026-04-28)

User-confirmed ordering. `e` and laptop work in parallel; nothing is
gating the other today.

### Backend (`e`)

1. **`dvx-external-https-deps.md`** — *in progress*. Adopt
   `dvx import-url --git` for NJSP XML / PDF fetching. Internal
   plumbing; user-invisible but cleans up custom Python fetch
   logic in `refresh_data` / `refresh_summaries`.
2. **`njsp-njdot-fatal-harmonization.md`** — multi-pass matcher
   between NJSP and NJDOT fatal crashes (currently ~93%
   coverage). Foundational for crash-detail enrichment +
   reconciled annual totals.
3. ~~**Map v2 Phase 3 (BE half)**~~ — done. `map.dvc` cmd
   rewritten to drop v1 outputs (`55cc13ba1f2`); local
   re-run shrunk `map/` 377MB → 127MB. CFP redeployed
   (`d9c8346ce4a`); `map_sync.dvc` ran `aws s3 sync --delete`
   so v1 S3 keys are gone (`manifest.json`, `by-year/`,
   `by-year-county/`, `hex-r{7,8}/` all return 404).

### Frontend (laptop)

1. ~~**Map v2 Phase 2 cleanup**~~ — done. Picker falls back to
   r6 single-file when shard count >30 (`4529a686`); `scale` field
   removed from public `CrashFilter` (`63f3247e`).
2. ~~**Map v2 Phase 3 (FE half)**~~ — done (`52ec2653a40`). v1
   fetch path deleted; `pickFetchPlanV2` viewport optional;
   `?v2=1` flag removed; `CrashMapSection` synthesizes initial
   viewState from county/muni bbox so embeds get fine prebins.
3. ~~**`done/map-multi-res-single-files.md`**~~ — done locally
   (`6155bea2287`, `335c83cdc9d`, `728128be313`). Per-resolution
   single-file fallbacks (`hex-r{6,7,8,9}.parquet`), picker prefers
   the finest single-file ≤ chosen res, `maxPointShards` bumped 2→10
   so county/muni z11+ views render raw points, `getResolution`
   render-res clamp fixes the "skinny columns on visible lattice"
   bug. Verification matrix complete; one follow-up logged: the
   year-range row-group pushdown isn't actually shrinking fetched
   bytes (~3% at /map z8.5 single-file, occasionally negative for
   sharded r9). Local-only — not pushed yet.
4. **`crash-detail-pages.md`** — per-crash pages aggregating
   NJSP + NJDOT + news links + Bluesky thread embed + Slack
   `#crash-bot` backfill. Builds on the harmonization
   matcher (BE #2 above), so partial implementation possible
   today against the existing matched-pair parquet. Phase 1
   (route + API endpoint) landed in `f26188d125e`.
5. **`crashplot-facet-by-police-dept.md`** — adds
   `Police Department` as a `CrashPlot` `stackBy` option;
   link target for the Alpine '13-'18 annotation tooltip. Needs
   the field exposed in the FE-facing parquet (small backend ask).

Annotations explicitly deprioritized — they only surface on
random sub-pages most users won't encounter.

## Home-page rework (2026-05-14)

Cluster of UX work surfaced in a single session; some small, some
significant. Order is roughly small→large; (a)/(b) land first as a
warm-up.

- (a) ~~**Intro paragraph: add AASHTO data source link**~~ — done
  (`2f05b828929`). Third link alongside NJSP + NJDOT.
- (b) ~~**Map default year range**~~ — done (`2f05b828929`, later
  widened to `[2016, 2025]` — `YEAR_RANGE_DEFAULT` in
  `CrashMapSection.tsx`). Year range is roughly free at fixed zoom —
  hex parquets are pre-aggregated per cell; year filtering changes
  counts per cell, not the fetched cell count.
- (c) ~~**Section reorder**~~ — done (`788cd4d16aa`): Map moved to
  top. Full unification of plot+table per section is items (e)/(f).
- (d) **Sticky geo nav** (state → county → muni) accessible on every
  page. Desktop = always-visible compact breadcrumb bar under main
  nav, county/muni dropdowns inline. Mobile = collapsed pill (`📍
  Hudson > Jersey City`); tap → slide-up sheet; auto-hide on
  scroll-down, show on scroll-up. Single React component, container
  queries (or vw breakpoint) to switch render. Existing
  `GeoNavBar` is the starting point.
- (e) **Unify NJSP plot + Recent Fatal Crashes table** into one
  `NjspSection` component. Geo filter, year range, type filters all
  drive both halves. Same factoring as (f).
- (f) **Unify NJDOT plot + crash table** into one `NjdotSection`.
  Today `CrashPlot` (`/njdot`) and `NjdotCrashesSection` (annual
  stats + per-crash table) are siblings; merge so filters cascade.
  Annual Statistics table is then conceptually a tabular view of
  the same plot bins (see (h)).
- (g) **Map click-through to crash list**: clicking a hex stack
  sets URL params (cell ID + year range) that filter a table below
  the map. Table reuses the existing `NjdotCrashesSection`
  component, scoped to the cell. Brushing (hover-highlight) is
  nice-to-have; click-pin is the core. Tooltip stays for quick
  numbers.
- (h) **Plot ↔ tabular view contract**: every plot gets a
  collapsible companion table. Two tabs: *raw rows* (the crashes in
  scope, paginated; reuses crash tables) and *aggregated bins*
  (the plot's underlying x/y, downloadable as CSV/parquet). Annual
  Statistics table becomes the (aggregated) view of CrashPlot bins
  by year + condition. Pattern generalizes to every plot on the
  page.
- (i) **Crash detail pages** — per-crash routes (NJSP and NJDOT,
  with harmonized cross-links where matched). Blocker for restored
  Bluesky posting. Partially specced in
  `crash-detail-pages.md` already. **PK question** (open): use
  `(source, year, cc, mc, case|accid)` as PK string, or assign
  separate auto-inc IDs per source + a mapping table. Lean toward
  the structured PK — human-readable, no migration surprises if
  source PKs already collide. Bluesky posts can encode the PK in
  the URL.
- (j) **Hex stack → readable location name**: ✅ v0 landed
  (`njdot export_hex_sld` → `hex-sld.parquet`, ~1.7 MB sidecar
  keyed by H3 cell; `useHexSld` hook → `CrashTooltip`). Snaps each
  hex centroid to nearest tenth-mile MP point in
  `nj_mp_tenths.parquet` (KD-tree) and surfaces `SLD_NAME`. Next:
  cross-streets via MP intersection routing (find two crossing
  roads near the centroid, name both) for "Route 9 between Main St
  and 3rd Ave"-style labels.
- (k) **Vehicle stack/aggregation by manufacturer** — extend
  CrashPlot StackBy with a `manufacturer` option for
  `measure='vehicles'`. Parallel to (e)–(g), not blocked by them.
  Data prereq: normalize free-text AASHTO `Vehicle Make` (similar
  messiness to `Removed To`); legacy NJDOT has a structured field
  already. Top-N + "Other" bucket on the FE. **Done**: Stack By /
  filter by Make (`b0de72c9ac`); AASHTO 2023+ makes wired through
  2026-12-24 (`specs/vehicle-facets.md` phase 3).

Dependency notes: (g) wants (e)+(f) done first (otherwise the
"table below" doesn't have a clean home). (j) depends on the
shapefile bulk download. (i) is independent and unblocks the
Bluesky restore. (k) only depends on the vehicle-make
normalization pipeline; no UI deps.

## Other queued work

- `slack-sync-lookback.md` — small win, but coordinate with
  `projection-and-yoy-audit.md`'s broader git-log-walking audit
- `slack-channel-client-cleanup.md` — defensive parsing, fixtures,
  tests; NaN-on-int fix was one symptom, more bugs likely lurking
- `projection-and-yoy-audit.md` — Phase 1 audit done (2026-05-21):
  the only unbounded git-walk is `oldest_commit_rundate_since`
  (`ytd.py`); Phase 1.5 logged to replace it with a
  `crash-log.parquet` query. Phase 2 (365d-lookback projection) +
  Phase 3 (trailing-365 YTD mode) still open — both user-facing,
  have unresolved open questions
- `crowdsourced-edits.md` — auth + Slack review queue for
  user-submitted edits

## Other open specs (not yet ranked)

- `njdot-portal-snapshots.md` (private archive of portal exports — storage done, push blocked on a `crashes-private` R2 key; scheduled fetch; freshness page)
- `data-cube.md` (long-format marginal cubes: any geo × time × crash × victim × vehicle slice; make/model as dims)
- `plate-history.md` (NJ "How's My Driving": per-crash plates, plate histories, driver-linkage findings)
- `crash-log-fsck.md`
- `dvx-gc-ephemeral-artifacts.md`
- `dot-table-vehicle-stats.md`
- `keyboard-nav-and-speed-dial.md` (omnibar portion done; SpeedDial
  + plot/table hotkeys still open)
- `njdot-bubble-plot.md`
- `njdot-victim-vehicle-plots.md`
- `page-weight-and-api-perf.md` (hex-sld lazy-load, v2-manifest slim,
  `api.ts` → TanStack Query, D1 date index)
- `njsp-historical-pdf-parsing.md`
- `njsp-muni-level-data.md`
- `njsp-pdf-data-quality.md` (findings doc, not actionable)
- `primary-source-mirrors.md`

## Known bugs / cleanups (not specced)

- **Phantom committed dep/leaf hashes** (found 2026-09-02, during the
  IaC-path reproc). Some committed `.dvc` files carry md5s that don't
  match their actual content — a pre-`39062ef09`-dvx artifact baked into
  the baseline. Two flavors: (1) **49 leaf `.dvc`** under `crime/` +
  `www/njsp/data/annual-reports/` record a phantom out-hash (e.g.
  `fatalacc_2001.pdf` HEAD=`2b496c51` but file=`a7e55f82`); their blobs
  were never in the remote and no in-scope reproc target deps on them, so
  they don't block reproc but are wrong. (2) **stale dep-hashes** inside
  computed stages (`njsp_njdot_residuals.parquet.dvc` recorded its
  `njsp/data/crashes.parquet` dep as `b9669bb1` vs the true `1f25c6f4`;
  `cc2mc2mn.json.dvc` had phantom FAUQStats2025/2026 dep-hashes) — dvx
  ≥`39062ef09` auto-corrects these on the next run (the reproc emitted
  exactly those 2 corrections, outputs byte-identical). Fix for (1): a
  bulk `dvx add` re-hash + push of the 49 leaves, committed deliberately
  (it rewrites 49 tracked `.dvc`). Fold into a reproc cycle.
- **Missing leaf blobs on the prod remote** (fixed 2026-09-02).
  `census/data/raw` (dir leaf) and `nj_sri_mp.db` were committed as
  deps but their blobs never `dvx push`ed → every from-scratch reproc
  died pulling them (`census` rounds 1-2, `sri_mp` "round 3"). Both now
  pushed. Guard: before a reproc, verify every in-scope leaf dep is
  either git-tracked or present in the remote (dump `aws s3 ls
  --recursive .../files/md5/` once, compare locally — one-listing beats
  per-blob `ls`). Consider a `batch/` subcommand for this preflight.
- **Reproc OOM = level-parallelism, not per-stage memory** (fixed
  2026-09-09, `04a45499731`). A from-scratch `dvx run -f` on 16-vCPU
  Fargate co-runs ~16 stages/level; the heavy trio (`njsp_njdot_match`,
  its residuals co-output, `crashes.db`) blew the 64 GB limit (exit 137)
  even though each runs daily on a ~14 GB GHA runner. Fixed with
  **memory-budget scheduling**, not a global `-j` cap (which would also
  throttle the many light stages): heavy stages carry
  `meta.computation.resources.mem_gb` labels (crashes.db 40, vehicles 32,
  drivers/occupants 30, cmymc 24, match 6, …) and `batch/entrypoint.sh`
  auto-injects `-m` = 85% of container RAM, so dvx's MemBudget scheduler
  serializes the heavy labeled stages while light ones stay parallel;
  `-m N` in `batch/submit` overrides. (The OOM run used a one-off 120 GB
  bump, since reverted; live job def back to the x86-audit resting
  default.) Non-crashes weights are buffered size-ratio estimates —
  refine by measurement. Also note `dvx run -f <target>` forces the
  target's whole upstream cone, not just the target.
- **Dedupe 3 Princeton `true_dup` crashes** (punted 2026-08-31). Of the
  50 non-unique-4-field-PK Princeton pairs (see CLAUDE.md "Non-unique
  4-field crash PK" + `njdot compute pk-dupes` / `njdot/data/crash_pk_dupes.csv`),
  47 are genuinely distinct crashes (keep both) but 3 are the *same*
  crash recorded under two muni codes (same `dt`): `12-18325` (2012),
  `13-16-AC` (2013), `16-30259` (2016). They over-count crashes by 3;
  the 2016 one is fatal under `mc_dot=10` but property under `mc_dot=14`
  (an inconsistent-severity artifact — matcher already keeps the fatal
  copy). The fix: dedupe these same-`dt` cross-`mc_dot` groups, keeping
  the more-complete/higher-`tk` row. Deferred because it removes rows →
  needs a full reproc + re-baseline; fold into the next reproc cycle
  rather than triggering one for 3 rows.
- `wrangler.toml` had duplicate `STAGING_OCCUPANTS_DB` bindings →
  fixed via `d1-import.sh` trap (`c3ad03f39c2`). Watch for
  recurrence.
- D1-import flakes on CF API timeout (`Cancelled due to no poll()`
  late in run). Each retry is fresh staging (~hours). Could add
  a resume-from-last-chunk mode.
- Statewide map at zoom 8 fetches r7 across 153 shards instead of
  r6 single-file — covered under Map v2 Phase 2 cleanup above.
- Replace the per-commit/per-blob GitHub API fallbacks in
  `njsp/commit_crashes.py` (`GithubCommit.from_sha`,
  `load_pqt_github`, `git fetch --depth=2` per SHA) with a single
  partial-clone deepen. `crash_log` walks 1,348 `FAUQStats*.xml`
  commits; on a shallow clone that becomes ~1.3k API round trips
  needing a token. `git clone --filter=blob:none` is 60 MB / 3.2s
  with full history and protocol-batched lazy blob fetches
  (`batch/Dockerfile` now does this). The stage should deepen its
  own clone when it runs out of local depth rather than falling
  back to the API — ideally fetching just `$hwm..HEAD`.
  Related dvx ask: express "these paths, including history since
  $sha" as a first-class dep, so the stage records the SHA it ran
  at and dvx checks for commits touching those paths since. That
  would let `crash_log` stop reading its own output entirely —
  freshness key and resume cursor are separate jobs.

## Done recently

See `specs/done/` for completed work. Highlights:
- Frontend perf + muni projections (2026-05-21): cells-api map
  outage fixed (worker/client deploy-skew, then a statewide
  empty-cover bug); njsp data files CSV → Parquet (~2.4MB → 283KB);
  route-level bundle splitting; municipality-level fatality
  projections (`projected.csv` gains `cc,mc` rows via
  `to_ytmc` + the NJSP→NJGIN muni-code map; `FatalitiesPerYearPlot`
  projects at all 3 geo levels); footer logo 126KB → 24KB; map
  refetch spinner un-occluded; perf-har HAR golden tests. Deferred
  page-weight follow-ups → `page-weight-and-api-perf.md`.
- Map v2 Phase 1 (`a965131`, `cb688cf1`, `06a5b26`) — H3 r5
  parent-cell sharding pipeline + manifest carry-overs +
  year column / hex year-sort
- Map v2 Phase 2 client stub (`e09327c`, `24a4d91`) — viewport-
  aware fetch plan, year-range pushdown, dataKind plumbing
- Map perf: per-res hex bin cache + idle prewarm (`7303ae4`)
- Sections jump in omnibar (`19d86c4`)
- `done/county-maps-and-og-images.md` — generalized DeckGL CrashMap
  supersedes the Hudson-only Leaflet implementation; OG images
  shipped at `/og`
- `done/omnibar-navigation.md` — Cmd+K nav for counties/munis +
  in-page section jumping via `use-kbd`
- Pre-2008 NJSP data extension (`done/njsp-pre-2008-crashes.md`)
- Annotations phase 1 (Alpine '13-'18)
- pltly fixes: solo-reset opacity leak + outside-click dismiss
- Slack `accid_thread` NaN-on-int fix
- Harmonize `.dvc` deps (unblocks GHA)
