# Homicides: one model over NJSP and FBI counts, for every agency, town, county and state

## Goal

A best guess of homicides (murder and nonnegligent manslaughter, UCR's definition; excludes traffic deaths) for every police agency, town, county and the state, every year from 2001, from one model that uses every source in every year it exists. It replaces the earlier split: NJSP's published totals through 2024, then the FBI's statewide count for 2025.

Downstream: the "Car Crash Deaths vs. Homicides" chart (`www/src/njsp/HomicidesComparisonPlot.tsx`) at all three geo levels, including towns, which it couldn't show before.

## Sources

|          | state                                                             | county                                                                          | agency / town                                                                                             |
|----------|-------------------------------------------------------------------|---------------------------------------------------------------------------------|-----------------------------------------------------------------------------------------------------------|
| **NJSP** | the reports' printed totals                                       | the reports' county totals                                                      | PDFs 2001–2016: per **town**, place of occurrence; 2017 PDF and 2018–2024 workbooks: per **agency** (ORI) |
| **FBI**  | `summarized/state/NJ/HOM`, monthly (`cde_homicides`)              | sum of agencies                                                                 | `summarized/agency/{ORI}/HOM`, monthly, 2000– (`fetch_cde_agencies`)                                      |

The earlier series, now only checks:

- `data/homicides.parquet` (statewide, 1960–2024): built by `crime/nj-crime-stats.ipynb` (2024-11). Through 2019 it's [disastercenter.com]'s NJ crime table, which republishes the FBI's yearly state figures; from 2020, NJSP's workbook totals. That's why it differs from NJSP's own reports in most of 2001–2016.
- `data/county_homicides.parquet` (by county, 2006–2024; deleted once the model replaced it): 2018–2024 from the workbooks, by `crime/nj-crime-stats.ipynb` (`6aaa91f553`, 2025-06); 2006–2017 added in a Claude session (`36471c7d01`, 2026-03) from the reports' "Murders by County" map pages, partly with `pdfplumber` and partly (2010–2012, 2016–2017) read off the page images, with no script committed. The parsed town tables reproduced 250 of its 252 county-years; the other 2 were 2008 values the 2009 report revised.

[disastercenter.com]: https://www.disastercenter.com/crime/njcrimn.htm

NJSP's reports are in `crime/`: PDFs for 2001–2017 (each also has the prior year's figures), workbooks for 2018–2024. NJSP publishes a year about 14 months after it ends; the 2024 workbook is dated 2026-02-24.

### What the sources look like (checked 2026-12-20)

- **NJSP PDFs, 2001–2016** (`njsp ucr_towns`): the section "Municipal-County Offense & Demographic Data" lists every town under its county, with two rows (prior year, report year), then the county total.
  - Offenses are counted in the town where they happened, whichever agency investigated, so towns NJSP patrols have their own rows.
  - 2010–2013 have no usable text layer (Identity-H fonts without a ToUnicode map) and are OCR'd with `tesseract`. Each OCR row takes the reading of misread characters (`]`, `|`, …) that makes the row's totals add up.
  - Towns sum to the printed county totals in 712 of 714 county-years (both misses are in 2017, below), OCR years included. The two printings of each year differ in 4 of 8,796 rows, all of them 2008 revisions printed in the 2009 report.
  - The county totals sum to each report's own statewide MURDER figure. **`data/homicides.parquet` differs from those in most of 2001–2016** (2001 −5, 2013 +3, 2015 −6, 2016 −6, …), so it probably came from another source. The model follows the reports.
- **NJSP 2017 PDF**: one page per agency (ORI), with 2016 and 2017. NJSP appears as county agencies (`NJ001SP`), and patrolled towns have no rows. Essex's towns sum to 104 against a printed 103 (NJ Transit's 1); Gloucester's sum to 6 against 7 (in the source).
- **NJSP workbooks, 2018–2024** (`njsp ucr_agencies`): one sheet per county, one block per agency keyed by ORI, with Murder and Months reported. A "County Totals" block closes each sheet.
  - Agencies sum to NJSP's statewide totals exactly for 2019–2024 (2018: 286 vs. 285), and to the County Totals blocks exactly.
  - 2017–2018 write `NJ001SP` for `NJ001SP00` (`normalize_ori`).
  - NJSP's county agencies reported 9 months in 2018 and 2–5 in 2021. In 2022–2023 NJSP reported statewide only (`NJNSP2200`: 4 and 5 murders). 2024 has county rows again.
- **FBI agencies**: 579 current agencies (488 municipal, 22 State Police, 21 county, 16 university, 32 other). Series exist only for current ORIs, and a month not reported is null, not 0. These are the same ORIs as NJSP's workbooks (577 shared).
- **NJSP vs FBI, per agency, both reporting 12 months**: they agree almost always. 1–4 agencies a year differ, each by 1, except in 2021 (the NIBRS transition). That year 10 of 119 differ, by up to 16 (Paterson: NJSP 30, FBI 46; New Brunswick 10 vs. 5; Atlantic City 10 vs. 6).
- **Statewide, FBI vs NJSP**: within 1 in most years; 2021 −80, 2022 −21, 2023 −8. Most of the gap is agencies that sent the FBI nothing, or only part of the year.

## Units (`njsp/crime/agencies.py`: `agency_units`)

Every ORI in either source gets a `level`:

- **town** (488): a municipal police department, name-matched to its town within the county.
  - 455 match by name, 31 need a type word to decide between same-stem towns, and 2 use the ORI's town code (Shrewsbury Boro, Boonton Town).
  - The ORI's digits are old NJSP/UCR town codes, not the site's, so they only break ties. Where both exist, they agree for all 453 name matches.
  - Pine Hill has two ORIs, because Pine Valley merged into it (2022). A department of a town that merged away (`muni_changes`) has no rows from the merger on (`merged_away`).
- **njsp** (21): `NJ0ccSP00`, the NJSP agency in county `cc`, covering the towns it patrols.
- **county** (63): sheriffs, prosecutors, county police, universities, parks.
- **state** (10): `NJNSP2200`, NJ Transit, Port Authority, Corrections and other agencies without a county.

**Renames and mergers** (`nj_crashes/muni_changes.py`: Dover Twp → Toms River, West Paterson → Woodland Park, Princeton Boro + Twp → Princeton, …) fold old names onto today's towns in every year. Sources adopt new names late: NJSP's reports printed "West Paterson" through 2012, four years after the rename.

**Town**: `(cc, mc)` in the site's muni codes (`data/county-city-codes.parquet`; Princeton is `mc=14` in all years). 79 towns have no police department of their own and are patrolled by NJSP (Sussex 13, Cumberland 11, Hunterdon 11, Warren 9, Burlington 8, Salem 7, …).

## Model (`njsp/crime/model.py`, `njsp homicide_model`)

Per ORI and year, the same way in every year:

1. **Observations**.
   - NJSP 2001–2016 (by town, latest printing): each town row goes to its police department's ORI, rows of patrolled towns go to the county's NJSP ORI, and every other agency gets 0 (its cases are in the town rows). All count as 12 months.
   - NJSP 2017–2024: each agency's count and months reported.
   - FBI: each agency's monthly counts and how many months were reported.
2. **The source covering more months wins; on a tie, NJSP's.** Where both are complete they nearly always agree. 2021 is the exception, and there NJSP's annual compilation is the later and fuller one.
3. **Unreported months** are filled at the agency's own monthly rate over its chosen observations within ±2 years (all years if none), kept apart as `imputed`. A flat rate, not a trend. NJSP's statewide agency is two series: its own few cases, and (2022–2023) all of NJSP's (`rate_keys`); one rate for both had put 1.9 of the counties' cases into its unreported 2021 months.
   - How much: 5.6 homicides over all 25 years (of ~8,700). 4.1 of them are the State Police's county agencies in 2021, which reported 5 months; then Kearny 2024 (4 months, 0.4), Manchester 2021 (0.4), Howell 2025 (0.2). Many small departments reported part of a year or none (2021–2025: 349 town-years in 178 towns, 36 with no reports), but at a rate of about 0, so nothing is filled.
4. **NJSP's 2022–2023 statewide count** is split among its county agencies in proportion to their expected counts (`allocated`).
5. **Towns** are the sum of their police departments.
   - Patrolled towns get their own PDF count for 2001–2016, then a population share of NJSP's estimate for the county (`allocated`).
   - **Counties** are the sum of their agencies (statewide agencies excluded). The **state** is the sum of all agencies.
6. **Checks**, logged on every run: counties and their sum vs. the county totals the reports print, statewide vs. the FBI's statewide series, and a backtest without NJSP.

Results (2026-12-20):

- **Statewide** equals the reports' printed totals (summed over counties) in every year but three: 2021 +4.3, 2023 +1.1, 2024 +0.5, the months agencies didn't report even to NJSP, filled. 2025 is 184.5 (184 reported, 0.5 imputed).
- **Counties**: 488 of 504 county-years (2001–2024) are within 0.5 of the reports' county totals. The rest:
  - Essex, Mercer and Hudson are −1 in some of 2021–24. These are statewide agencies, which NJSP files under their headquarters county.
  - Cumberland is +1.4 to +2.5 in 2021–23, from filling in NJSP's partial reporting.
  - Mercer 2019 is −3.
- **Backtest, FBI only**:
  - 2001–2020: within ±3 of the full model, except 2015 (−7).
  - 2021–2024: −39, −10, −2, +4.
  - That's the uncertainty on a year NJSP hasn't published: a few homicides in a normal year, many more in a year agencies under-reported to the FBI.

**Known discontinuity**: through 2016, town counts are by where the homicide happened; from 2017, by which agency handled it. Statewide and county totals are unaffected. A town's own count can shift by the odd case that another agency (a county prosecutor, NJSP) took.

## Outputs (`crime/data/`)

- `sp_towns.parquet` (DVC), from `njsp ucr_towns`. Columns: `year, report_year, county, cc, mc, name, ori, murders, population, row_type (town / agency / county_total / state_total), checked, ocr`.
- `sp_agencies.parquet` (DVC), from `njsp ucr_agencies`. Columns: `year, county, ori, agency, population, murders, clearances, months, row_type, report_date`.
- `fbi_agencies.parquet`, `fbi_agency_months.parquet` (git), from `njsp fetch_cde_agencies`.
- `agency_units.parquet`, `homicide_estimates.parquet` (DVC), from `njsp homicide_model`. The estimates are long, with columns `year, level (agency / town / county / state), cc, mc, ori, observed, imputed, allocated, homicides, months, source, sp, sp_months, fbi, fbi_months, njsp_patrolled`. `months` (agencies and towns): the months the reports cover; a town's is its departments' fewest, or for a patrolled town from 2017 its NJSP agency's (2022–2023: the statewide report's).

## Pipeline

- `crime/data/sp_towns.parquet.dvc`, `sp_agencies.parquet.dvc`: static. They rerun only when NJSP publishes a year or the parsers change.
  - `ucr_towns` needs `pdftotext` and `tesseract`, which the GHA runner lacks, so run it locally.
  - `-c tmp/ocr-cache` reuses OCR text between runs.
- `crime/data/fbi.dvc`: a weekly fetch (`fetch.schedule`, Mondays) of ~580 API calls, under api.data.gov's limit of 1,000 an hour.
- `crime/data/model.dvc` → `www/public/njsp/csvs.dvc` (`update_www_data`): daily steps, after `cde_homicides`.

## Frontend

- `crash-homicide.parquet`: NJSP traffic deaths vs. the model at state, county and town level (`mc` on town rows); NJDOT statewide.
  - `homicides_filled` is the imputed + allocated part.
  - `homicides_source` is `fbi` for years NJSP hasn't published.
  - `njsp_patrolled` is set on town rows; `njsp_county_homicides` and `njsp_share` on patrolled towns' rows.
  - `homicides_months` is set on town rows.
- The chart shows the filled part hatched, with "X homicides (Y estimated)" on hover.
- Town pages now have the chart.
- Ratio: deaths over homicides summed over 1, 3 or 5 years (picker), by default the shortest whose noise √(1/deaths + 1/homicides) is typically ≤ 35%. None where a window has under 1 homicide. Where estimates move it 3% or more, a band rises to the ratio of reported homicides only.
- Town years whose reports cover under 12 months get a shaded column and a note in the annotation panel (⚑ partial, ⚠ none). A year with no reports shows no bar, and ratio windows skip it.

## Later: crashes ↔ police departments

NJDOT crash records carry the investigating department: `pdc` (code), `pdn` (name) and `station` (`njdot/crashes.py`). Mapping them to ORIs would allow per-department comparisons, with NJSP stations mapping to `NJ0ccSP00`. It would also cross-check the ORI→town map.

## Status

**Done** (2026-12-20: `caa6b5d0e8`, `9039fbf25b`, `cfcb4d59f8`, `531a5eeada`, `f1f02023f8`; on `main`, run daily). The leftover, crashes ↔ police departments, moved to `specs/ROADMAP.md`.

- [x] `njsp ucr_agencies`: 2018–2024 workbooks.
- [x] `njsp ucr_towns`: 2001–2017 PDFs (OCR for 2010–2013).
- [x] `njsp fetch_cde_agencies`.
- [x] ORI → town map.
- [x] `njsp homicide_model` + backtest; `tests/test_homicide_model.py`.
- [x] Pipeline stages; daily steps.
- [x] `update_www_data` + chart, incl. town pages.
- [x] Review; then `dvx push` the new blobs and land on `main`.
- [ ] Crashes ↔ police departments (moved to `specs/ROADMAP.md`).
