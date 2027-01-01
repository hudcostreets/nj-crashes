# A sliceable crash cube: geo × time × crash × victim × vehicle

Goal: filter and group NJDOT crash data by any combination of place, time, crash, victim and vehicle attributes. Example: "pedestrians killed or seriously injured by SUVs in Hudson County, by year", or "crashes involving a Dodge Ram, by municipality".

## Where things stand (2026-12-13)

- **Aggregates are a fixed, wide cube.** `yms` / `ymccs` / `ymccmc[s]` (`www/public/data/njdot/`) are keyed `(y, m, cc[, mc], s)` with `s` = crash severity. Every other breakdown is its own column: victims by type × condition (`df`…`un`), vehicle damage (`vd*`), departure (`vep*`), counts by role (`n_d/n_o/n_p/n_b`). Each new attribute multiplies columns, and a combination like victim type × vehicle make can't be expressed at all.
- **Facets**: Damage and Departure have shipped (`specs/done/vehicle-facets.md` phases 1, 2 and 4). Make is specced (phase 3; ROADMAP (k)) but not built. Model isn't started.
- **Row-level data** exists: legacy `crashes` / `vehicles` / `drivers` / `occupants` / `pedestrians` parquets (2001–2023), also in D1 behind `crashes-api` (per-crash lookups and lists, no group-by). The portal tables (2019+, `njdot-portal-tables.md`) add per-person and per-vehicle rows for recent years.
- **Reads**: app pages are moving off DuckDB-WASM onto hyparquet range reads (`off-duckdb-wasm.md`). `/sql` keeps DuckDB-WASM for ad hoc queries.

## Proposal

1. **Long-format marginal cubes** replace the wide aggregates. Rows are `(y, m, cc, mc, dim, val) → crashes, killed, seriously injured, …`, one block of rows per dimension: severity, victim role × condition, vehicle type, make, model, model year, damage, victim age band, sex, crash type, light, weather, …
   - A new attribute adds rows, not columns. Make and model become `dim='make', val='Toyota'`.
   - Sorted by `(dim, cc, mc, y)` so hyparquet reads one dimension for one place.
   - Top-N plus `OTHER` for high-cardinality dims (make, model), per the normalization in `specs/done/vehicle-facets.md` phase 3.
2. **Selected 2-D crosses** for the combinations people ask for, e.g. victim role × vehicle type and victim role × make: `dim='role×vtype'`, `val='pedestrian|SUV'`. Each cross is a deliberate addition. The full cross product is too large to precompute.
3. **Ad hoc beyond those**: the per-person and per-vehicle fact tables on the public bucket, queryable from `/sql` today. A server-side group-by endpoint (D1, or DuckDB in a container over R2) is a later phase, once we know which queries the marginals miss.

## Phases

1. Generator for the long format covering today's dimensions, plus a `CrashPlot` read path, with every total checked against the wide files.
2. Make normalization and the make dim (`specs/done/vehicle-facets.md` phase 3), then model.
3. Victim age band and sex; crash-level conditions.
4. 2-D crosses: role × vehicle type, role × make.
5. UI: a general "filter by / stack by" picker over any dim, instead of per-facet code.
6. Server-side ad hoc group-by, if the marginals and crosses leave real gaps.

## Phase 1 progress (2026-12-13)

- **`njdot cube build`** (`njdot/cube.py`) writes `www/public/data/njdot/cube/<dim>/`: `s.parquet` (statewide), `cc.parquet` (counties), `mc/<cc>.parquet` (municipalities). One directory per dim, so a page downloads only the dims it shows (Sussex: `make` is 241 KB of 696 KB). Columns `val, [cc,] [mc,] y, m, s, n, k`: `n` = crashes with at least one unit of the value, `k` = units (crashes, people or vehicles). Both sum across places and months. Severity `s` stays a key on every row, since `CrashPlot` filters every breakdown by it.
- **Dims**: `all`, `total` (the crash record's `tk ti pk pi tv`), `victim` (role × condition, the wide files' 25 codes), `role`, `damage`, `departure`, and `make` (phase 2's data, done early: `njdot/makes.py`). Codes and units are in the module docstring.
- **Shared loading**: `njdot agg`'s per-crash frame moved into `agg.load_combined()`, which both commands use, so the two can't drift. Vehicle facets join on the crashes' `id` (== row number) instead of position, so a one-county extract joins the same way.
- **`njdot cube check`** pivots the long rows back to every wide column (`n`, totals, the 25 victim cells, damage, departure, `n_d/o/p/b`) and requires equality on every row of `yms`, `ymccs` and each `ymccmcs/<cc>`. The build also asserts the makes count the same vehicles as the damage tiers.
- **Verified on Sussex** (all rows of cc 19 extracted from the public remote): `njdot agg` on the extract reproduces the committed `ymccmcs/19.parquet` value for value, and the cube checks clean against it at all three levels. Sussex: 214k municipal rows (433 KB) against 12k wide (178 KB); 67 makes.
- **Stage**: `www/public/data/njdot/cube.dvc` (placeholder until its first run). The full build runs in CI, not on the laptop.
- **Day files** (2026-12-28, `day-of-year-views.md`): `<dim>/d.parquet`, statewide by day and hour, for the crash and victim dims; `cube check` sums them to `s.parquet`. Since 12-31 also `<dim>/d/<cc>.parquet`, a county's (~40 MB over the 84 files; the largest, Essex's `all`, 0.5 MB), which `cube check` sums to `cc.parquet`. `count_rows` groups only the crashes with a nonzero count, value by value, so day × county rows don't build every group's zeros (~88M entries for `victim`).
- **Since**: `CrashPlot` reads the cube for its make filter and stack (`b0de72c9ac`). Makes for 2023 on come from AASHTO's `Vehicle Make` (2026-12-24): `njdot aashto vehicles` keeps it as `make`, and `make_rows` joins those vehicles to AASHTO crashes on `(year, cc, mc, case)`, as `load_combined` does for damage. Before, every 2023+ vehicle was `Unknown`.

## Phase 3 plan: people by age, sex, ZIP (asked 2026-12-13, Crashes Notebook #7)

Stats on victims and participants by ZIP, age, type and condition; not linkable to plates (`plate-pages.md`).

- **Sources**: legacy `occupants` (`age`, `sex`), `pedestrians` (`age`, `sex`, `zip`, `cyclist`), `drivers` (`dob`, `sex`, `zip`; age from `dob` and the crash date). Drivers' injury condition is on their `occupants` row. 2023+ from the AASHTO supplements and the portal `Person` table (columns to check).
- **`age`** dim: val = band × condition, like `victim` is role × condition (`65-74:f`), so "killed or seriously injured by age" is one read and summing conditions gives everyone. Bands `0-15 16-20 21-24 25-34 35-44 45-54 55-64 65-74 75+ u`. Unit: person.
- **`sex`** dim: `m` `f` `u` × condition, the same way.
- **ZIP is where people live, not where the crash was**, so it can't share the place keys. A separate set, `cube-zip/`: rows `(zip, y, role, condition) → people`, statewide only, drivers and pedestrians (occupants have no ZIP). Out-of-state ZIPs grouped by state.
- Check against the wide files as today: the age and sex dims must sum to the `victim` totals per row.

## Open questions

- **Which years?** Legacy 2001–2023 vs. portal 2019+ overlap for 2019–2023. Pick per `njdot-portal-tables.md` step 3, then harmonize codes (vehicle type, condition) across the two.
- **Small cells**: muni × month × make × age band can isolate one person. Fine under the current "public data" stance, but worth a minimum-count rule for crosses below county level?
