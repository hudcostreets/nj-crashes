# NJ Car Crash Data
Analysis of [NJ State Police fatal crash data][NJSP data] (2008-present) and [NJDOT crash data][NJDOT data] (2001-2023)

- Plots: [crashes.hudcostreets.org](https://crashes.hudcostreets.org/)
- Map: [crashes.hudcostreets.org/map](https://crashes.hudcostreets.org/map)
- [Using the data](#using-the-data): where it comes from, downloads, example query, what the codes mean

[![](screenshots/map/www/overview.png)][hudco map]

Fatal crash data updates daily (via [GitHub Action](https://github.com/hudcostreets/nj-crashes/actions)), plots below are current through either the most recent month or year.

### NJ traffic deaths w/ 12mo rolling avg

[![](www/public/plots/fatalities_per_month.png)](https://crashes.hudcostreets.org/)

### 2021 and 2022 set 17-year highs for traffic deaths in NJ

[![](www/public/plots/fatalities_per_year_by_type.png)](https://crashes.hudcostreets.org/)

(NJSP only includes victim-type data since 2020)

### In NJ, traffic deaths are 1.5x-2x homicides

![](www/public/plots/crash_homicide_cmp.png)

([Uniform Crime Reports][UCR data] 1990-2020, [Disaster Center][Disaster Center data] 1960-2019)

#### Traffic deaths, by month

![](www/public/plots/fatalities_by_month_bars.png)

---

## Using the data

### Where it comes from
When police in NJ investigate a crash involving an injury, a death, or more than $500 in property damage, they file a standard form, the **NJTR-1**. Officers combine physical evidence with accounts from drivers, pedestrians, and witnesses. NJDOT compiles the forms and publishes their coded fields as tables ([2001–2023][NJDOT data]; later years are in a [dashboard][NJDOT dashboard]).

The written narratives and witness statements aren't in the public data, and neither are crashes that were never reported to police. Copies of individual reports come from the police department that took them (or [State Police][NJSP reports]).

### Downloads
- **Cleaned tables, all years (2001–2023)**: [browse][processed], or download `https://crashes-data.hccs.dev/raw/njdot/processed/{crashes,vehicles,drivers,occupants,pedestrians}.parquet`. Columns and joins are described [here](njdot/processed/README.md).
- **NJDOT's original files, by year (2001–2025)**: [browse][raw]; formats are described [here](njdot/data/README.md).
- **In the browser**: [crashes.hccs.dev/sql](https://crashes.hccs.dev/sql) runs SQL against any of these.

### Example
Pedestrians and cyclists in Glassboro's crash records, by year, and how many were in the rain ([DuckDB]):
```sql
SELECT c.year, count(*) AS people, count(*) FILTER (p.cyclist) AS cyclists,
  count(*) FILTER (c.env_condition = 2) AS in_rain
FROM read_parquet('https://crashes-data.hccs.dev/raw/njdot/processed/pedestrians.parquet') p
JOIN read_parquet('https://crashes-data.hccs.dev/raw/njdot/processed/crashes.parquet') c ON p.crash_id = c.id
WHERE c.cc = 8 AND c.mc = 6  -- Gloucester County, Glassboro
GROUP BY c.year ORDER BY c.year;
```
County and municipality codes are in [`cc2mc2mn.json`](https://crashes.hccs.dev/njdot/cc2mc2mn.json).

### Crash counts for maps
The site's crash map draws from `https://crashes-cells.hccs.dev`, which any site can use too (cars.dont.fit does). It counts crashes in [S2] cells: a request names a level and an area, and gets back each cell's counts.

`GET /v1/cells`:

| Parameter | What |
|---|---|
| `res` | S2 level, 4–21 (the manifest's `pyramid_levels`). Higher is smaller cells: level 14 is about 600 m across, 18 about 40 m. Required. |
| `bbox=w,s,e,n` or `polygon=lon,lat,lon,lat,…` | the area: a rectangle, or a polygon of 3 or more corners. Without either, all of NJ. |
| `years=YYYY-YYYY` | a range of years; all years if omitted |
| `severities` | any of `f` (fatal), `i` (injury), `p` (property damage only), e.g. `fi` |
| `maxCells` | at most this many cells: the service serves a coarser level until the area fits, and says which in `res` |
| `labels` | `full` (default): counts and road names; `nums`: counts only. Above 20,000 cells, `full` serves `nums`. |
| `cells` | which of the service's S2 shards to read; all of them if omitted (NJ is two level-4 cells, `89b` and `89d`) |

The response has `res` (the level served), `year_range`, `data_version`, and `cells`, one per cell with crashes:

| Field | What |
|---|---|
| `cellid` | the cell's S2 token; its center is the cell's location |
| `n_fatal`, `n_pdo` | fatal and property-damage-only crashes |
| `n_inj_ped`, `n_inj_other` | pedestrians injured, and other people injured |
| `n_killed`, `n_killed_ped` | people killed, and pedestrians killed |
| `n_vehs` | vehicles in its crashes |
| `fatal_years` | years with a fatal crash (absent if none) |
| `sld_name`, `cross_sld_name`, `mun`, `county` | the road at the cell, a cross street if one is near, its town and county (with `labels=full`) |

`GET /v1/manifest` gives `year_range` (2001–2025 now) and `final_through`: 2001–2023 are NJDOT's published annual tables, and later years come from its newer system, which still revises them as late reports and fatal reclassifications arrive.

Responses are cached for an hour, and carry an `ETag` that changes with `data_version`, when the cells are rebuilt. These parameters and fields, and the manifest's `year_range`, are a public interface: breaking changes would go under `/v2`, with notice to the sites using them.

The counts come from NJDOT's crash records: credit NJDOT if you publish them, and don't present them as complete, since crashes never reported to police aren't in them.

### What the codes mean
Weather (`env_condition`) was renumbered in 2017:

| Code | 2001–2005 | 2006–2016 | 2017+ |
|---|---|---|---|
| 1 | Clear | Clear | Clear |
| 2 | Rain | Rain | Rain |
| 3 | Snow | Snow | Snow |
| 4 | Fog/smog/smoke | Fog/smog/smoke | Fog/smog/smoke |
| 5 | | Overcast | Overcast |
| 6 | | Sleet/hail/freezing rain | Sleet/hail |
| 7 | | Blowing snow/sand/dirt | Freezing rain |
| 8 | | Severe crosswinds | Blowing snow |
| 9 | | | Blowing sand/dirt |
| 10 | | | Severe crosswinds |

0 is unknown and 99 is other. Light, road surface, and vehicle type labels are in [`codes.json`](www/src/njdot/codes.json), and NJDOT's [code key][NJTR-1 overlay] covers every field on the current form. NJDOT's "Accidents" files have the same codes, zero-padded (`01`), under "Environmental Condition".

---

## Setup

This project uses [uv](https://docs.astral.sh/uv/) for Python dependency management:

```bash
# Install dependencies
uv sync

# Run scripts
uv run njsp refresh_data
uv run njdot compute db

# Or activate the virtual environment
source .venv/bin/activate
njsp refresh_data
```

## Data Management

This repository tracks two distinct crash datasets with different update patterns:

### NJSP (Daily Updates, Git-tracked)
- **Source**: [NJ State Police fatal crash XMLs][NJSP data]
- **Coverage**: Fatal crashes only, 2008-present
- **Update Frequency**: Daily (via [GitHub Action](https://github.com/hudcostreets/nj-crashes/actions))
- **Size**: Small (~1-2MB databases)
- **Storage**: XMLs committed to git, databases regenerated locally
- **Regenerate**:
  ```bash
  njsp refresh_data  # By default, current year and 2 preceding
  njsp update_data   # Generate parquets from XMLs
  njsp update_pqts   # Update SQLite databases
  ```

### NJDOT (Annual Updates, DVC-tracked)
- **Source**: [NJDOT crash data][NJDOT data] (zip files)
- **Coverage**: All crashes (fatal, injury, property damage), 2001-present
- **Update Frequency**: Annual
- **Size**: Large (2.4GB crashes.db, ~280MB parquets)
- **Storage**: DVX-tracked, stored in Cloudflare R2 (public, no credentials needed to pull)
- **Pipeline**: See [njdot/README.md](./njdot/README.md#new-year-pipeline)
- **Pull databases**:
  ```bash
  dvx pull www/public/njdot/crashes.db.dvc
  # Or regenerate (slow, requires geo-processing):
  env -u PYTHONPATH njdot compute pqt -f
  env -u PYTHONPATH njdot compute db -f
  ```

## Analysis
- [parse-njsp-xmls.ipynb](./parse-njsp-xmls.ipynb)
- [nj-crime-stats.ipynb](./nj-crime-stats.ipynb)
- [Hudson Crashes.ipynb](./Hudson%20Crashes.ipynb)

NJDOT crash data parsing / analysis in [njdot/](./njdot).

[NJDOT data]: https://www.state.nj.us/transportation/refdata/accident/rawdata01-current.shtm
[NJDOT dashboard]: https://njdot.aashtowaresafety.net/njdot-crash-data-dashboard
[NJSP reports]: https://www.njportal.com/njsp/crashreports/
[NJTR-1 overlay]: https://www.nj.gov/transportation/refdata/accident/pdf/NJTR-1_Overlays.pdf
[processed]: https://crashes.hccs.dev/raw/njdot/processed/
[raw]: https://crashes.hccs.dev/raw/njdot/data/
[DuckDB]: https://duckdb.org
[NJSP data]: https://nj.gov/njsp/info/fatalacc/index.shtml
[hudco map]: https://crashes.hudcostreets.org/map/hudson
[UCR data]: https://nj.gov/njsp/ucr/uniform-crime-reports.shtml
[Disaster Center data]: https://www.disastercenter.com/crime/njcrimn.htm
[S2]: https://s2geometry.io/devguide/s2cell_hierarchy
