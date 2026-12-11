# `njdot/processed/` — cleaned NJDOT crash tables, 2001–2023

The five [per-table files](../data/README.md) for every year, combined and cleaned: municipality codes made consistent across years, 2023's duplicate records merged, victim counts recomputed from the person-level records, and coordinates added from road + milepost. [crashes.hccs.dev](https://crashes.hccs.dev) is built from these, plus a separate NJDOT export for 2024–2025 that isn't in these files yet ([2024](../data/2024/), [2025](../data/2025/)).

| File | One row per | Rows | Joins on |
|---|---|---|---|
| `crashes.parquet` | crash | 6.57M | `id` |
| `vehicles.parquet` | vehicle | 12.4M | `crash_id` → `crashes.id` |
| `drivers.parquet` | driver | 12.4M | `crash_id` → `crashes.id` |
| `occupants.parquet` | vehicle occupant, incl. drivers | 14.9M | `crash_id` → `crashes.id`, `vehicle_id` → `vehicles.id` |
| `pedestrians.parquet` | pedestrian or cyclist (`cyclist` = true) | 193K | `crash_id` → `crashes.id` |

Download from `https://crashes-data.hccs.dev/raw/njdot/processed/<file>`, or query the URL directly (DuckDB, pandas, Polars).

## Columns worth knowing (`crashes`)

- `id`: unique crash ID. Always join on this: `(year, cc, mc, case)` is *almost* unique, but not quite.
- `dt`, `year`: crash date and time
- `cc`, `mc`: county and municipality codes ([names](https://crashes.hccs.dev/njdot/cc2mc2mn.json))
- `severity`: `f` fatal, `i` injury, `p` property damage only
- `tk`, `ti`, `pk`, `pi`: total killed / injured, pedestrians killed / injured
- `env_condition`, `light_condition`, `surface_condition`: weather, light, and road surface, as codes ([labels][codes])
- `olat`, `olon`: coordinates as reported (often blank). `ilat`, `ilon`: ours, from road + milepost

**Codes change over time**: NJDOT renumbered weather codes 6 and up in 2017, and "overcast" (5) isn't used before 2006. [`codes.json`][codes] has the labels for each range of years.

**Ages, not birth dates**: `drivers`, `occupants`, and `pedestrians` have `age` at the time of the crash. NJDOT's own files have birth dates for 2001–2020 and none since; here they're only used to work out ages. Driver ages come from the birth date, or else from the driver's record in `occupants`.

These files are copies, refreshed when the tables are rebuilt (typically once a year), so the URLs stay the same.

[codes]: https://github.com/hudcostreets/nj-crashes/blob/main/www/src/njdot/codes.json
