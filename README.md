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
