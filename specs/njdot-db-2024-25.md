# NJ DOT crash DBs: 2023–25 from AASHTO

**Status**: 2024–25 (branch `njdot-db-2025`) is on `main` and loaded into D1. Branch `njdot-db-v2` makes the DBs agree with the charts: 2023 from AASHTO too, NJSP's fatals that NJ DOT lacks, and crashes entered twice counted once. Its Batch build and D1 dry run are done; the D1 load waits for review (see "v2" below).

## Problem

The site's NJ DOT counts (charts, cube) run through 2025, but the crash-level data stops at 2023-12-31. That covers the Crash Details list, the per-crash pages (`/njdot/crash`), and the vehicles/occupants/pedestrians endpoints. Those read `www/public/njdot/{crashes,vehicles,occupants,pedestrians}.db` (D1), built by `njdot compute db` from the legacy per-table parquets, which are 2001–2023 only.

## Design

### Where the rows come from

`njdot aashto db -t <tbl>` ([`to_njdot_db.py`]) writes `njdot/data/aashto_db_<tbl>.parquet`: AASHTO 2023–25 records in the legacy table's columns, dtypes and order, indexed by `id`. `njdot compute db -t <tbl>` (`write_db`) drops the legacy rows of those years (crashes by `year`, children by those crashes' ids), checks it with `check_appendable` and appends it after the legacy rows (`sql.write(appends=…)`, a second `to_sql(if_exists='append')`). The table's DDL therefore still comes from the legacy frame. The legacy rows are written exactly as before, and there's no concat copy, so peak memory is unchanged. `-A/--no-aashto` builds legacy-only.

The legacy combined parquets (`njdot/data/<tbl>.parquet`) stay 2001–2023 on purpose: `agg`/`cube` already add AASHTO rows from `aashto_supplemented_*`, so adding them there would double-count.

### Which records

- **Crashes**: AASHTO crashes whose `(County, Municipality)` resolves to `(cc, mc)` (`lookup_cc_mc`, as in `agg.load_combined`; the crash page's URL needs both). ≈0.2% don't resolve and are dropped (logged).
- **NJSP's fatals NJ DOT lacks**: an NJSP fatal is more reliable than NJ DOT's lack of one (NJ DOT's fatal records lag a year or two), so the DBs follow the charts (`supplement_with_sp.njsp_fatals`, see "v2" below).
- **Vehicles**: `Unit Type == 'Vehicle'`. AASHTO also lists pedestrians, cyclists and personal conveyances as units, with copied vehicle fields.
- **Occupants**: `Person Type` Driver or Passenger. `vehicle_id` is null when the person's unit isn't a DB vehicle (22 of 8,113 in the sample).
- **Pedestrians**: `Person Type` Pedestrian or Pedalcyclist (`cyclist`).
- **Drivers**: one row per DB vehicle, with `sex` from its Driver person.

Expected rows (full 2024+2025, before the ≈0.2% unresolved drop):

| table | AASHTO rows | legacy rows |
|---|---:|---:|
| crashes | ≈526K (265,314 + 260,784) | 6,567,550 |
| vehicles | ≈1.01M | 12,375,667 |
| occupants | ≈1.25M | 14,905,918 |
| pedestrians | ≈15K | 193,109 |
| drivers | ≈1.01M | 12,381,057 |

### 2023

2023 comes from AASHTO, as in the charts. AASHTO 2023 has 248,493 crashes (248,328 with a resolvable town), 574 fatal with 606 killed: exactly NJSP's counts, and the matcher pairs every one. The legacy 2023 has 247,697 crashes, 649 `severity='f'` and `tk` 680, under NJ DOT's broader rule. On `(cc, mc, case, date)`, 245,643 crashes are in both; only 10 legacy crashes have no AASHTO crash with the same case number and date, so nothing at crash level needs merging.

AASHTO's vehicles lack model, model year, colour, registration state, insurer and a few others (`LEGACY_VEHICLE_COLS`), which the legacy 2023 has for ~95% of vehicles and the crash page shows. The two releases number a crash's vehicles differently (about half reversed), so a 2023 AASHTO vehicle takes those columns from the legacy vehicle of the same crash (`cc|mc|case|date`) and make, where both are unique on both sides (`with_legacy_vehicle_details`): about 85% of vehicles.

Lost for 2023: legacy-only person columns (occupants' and pedestrians' injury location and type, airbag, hospital; drivers' charges and birth dates). The crash page doesn't show them; the API's occupants endpoint returns `inj_loc`/`inj_type`, null for 2023 now as for 2024–25.

### IDs

AASHTO's `Crash ID` isn't stable. A re-ingestion moved most 2023–25 crashes to new IDs (74% / 58% / 51% of 2023 / 24 / 25, into the 6.5M–7.0M range), duplicate pairs show both old and new IDs, and an amended report gets a new one. So ids come from the crash's natural key, `cc|mc|case|YYYY-MM-DD`:

- `id = 2**52 + (BLAKE2b-64(key) mod 2**52)`, so every AASHTO id is in `[2**52, 2**53)`. That is above every legacy id (< 2**31), and still an exact JS number (the API and site read ids as numbers).
- **Deterministic and re-download-stable**: the id depends only on the key, not on `Crash ID`, row order or which other crashes are present.
- **Same-key repeats**: crashes entered twice at the same time are one crash (`normalize.dedup_crashes`, in both the charts and the DBs). The rest (the same case number on the same day at different times: 8 in 2023, 26 in 2024, 37 in 2025) are ranked by numeric `Crash ID` and suffixed `|1`, `|2`, …. If a re-download reverses their `Crash ID` order, the two copies swap ids.
- **Children** hash the crash's key plus `|v|<vn>`, `|o|<vn>|<on>`, `|p|<pn>` or `|d|<vn>`.
- **Hash collisions** (≈3e-5 expected per table): keys are walked in sorted order, and a later key takes the next free id (wrapping). This is deterministic for a given key set.

Alternatives rejected: offsetting AASHTO's `Crash ID` (not stable, see above); sequential ids after the legacy max (they shift whenever a year's rows change).

### Columns

The fatal definition is strict: `severity` comes from `infer_severity(Fatal Crash Indicator, Total Injured)`. `tk` is `Crash Fatality Count`, `pk` is `Total Pedestrians Killed` on fatal crashes, and `tk0`/`ti0`/`pk0`/`pi0` are NJ DOT's broader totals. The victim-count columns (`df`…`un`) are computed from the person records, as in `supplement_with_sp.compute_vtc`, so their fatal counts can disagree slightly with `tk` (broad versus strict).

Codes follow the 2017+ NJTR-1 tables (`njdot/codes.py`, `www/src/njdot/codes.json`). A label missing from a map raises an error, so a new label fails the build instead of turning null; every label in 2024 and 2025 is mapped. Vehicle `make` is the raw `Vehicle Make` (`'None'` → null), not the cube's `makes.py` groups. `olat`/`olon` come from `Latitude`/`Longitude`, and `ilat`/`ilon` from `Geopoint (Calculated)` (null when `Unable to Geocode Crash`). `pdc`/`pdn` are set only for NJSP (`Department ORI == 'NJNSP0000'` → `02` / `New Jersey State Police`), with `station` from `State Police Station`.

Mappings I'm less than sure of (worth checking against the NJTR-1 manual):

- `ttcz` (`Traffic Control Zone`): the order of 03/04.
- `impact_loc`: `None Visible` → null. The legacy table may have a code for it.
- `crash_type`: both `Non-Collision` and `Other` → 99.
- `olon` is negative, as AASHTO stores it. Legacy `olon` values are positive (unsigned), so a legacy crash with no `ilon` already links to the wrong hemisphere; AASHTO rows don't.

### Columns left null (no AASHTO counterpart)

- **crashes**: `road_character`, `Ramp To/From Route Direction`, `cell_phone`, `Other Property Damage`, `Reporting Badge No.`, `occ`, `omc`, `reason`, `icc`, `imc`. Also `pdc`/`pdn` for non-NJSP agencies (AASHTO only has the ORI; a lookup from ORI to agency name would fill them).
- **vehicles**: `ins_co`, `owner_state`, `model`, `color`, `vy`, `state`, `rm_by`, `damage_loc`, `cargo_type`, `cir1`, `cir2`, `ev1`–`ev4`, `oversize`.
- **occupants**: `inj_loc`, `inj_type`, `med_refused`, `airbag`, `hospital`.
- **pedestrians**: `city`, `state`, `zip`, `dob`, `alc_test_*`, `charge1`–`4`, `summons1`–`4`, `traffic_controls`, `cir1`, `cir2`, `dir`, `act`, `inj_loc`, `inj_type`, `med_refused`, `hospital`, `status1`, `status2`.
- **drivers**: `city`, `state`, `zip`, `license_state`, `dob`, `alc_test_results`, `charge1`–`4`, `summons1`–`4`, `status1`, `status2`, `pn`.

No new column holds names, plates, licence numbers, birth dates or addresses (the legacy DBs have none either). The builder reads only the public per-year `crashes`/`vehicles`/`persons` parquets, never `njdot/data/portal/**`.

### Side finding: `to_njdot_persons.POSITION_MAP`

[`to_njdot_persons.py`] maps `Bus Seating` → 11, `Cargo Area` → 12 and `Riding/Hanging on Outside` → 12. NJTR-1 has 10 = cargo area, 11 = riding/hanging outside, 12 = bus passenger (`njdot/codes.py`). The VTC buckets are unaffected (2–12 are all "occupant"), so I left it alone; fixing it would re-run the `aashto_supplemented_*` stage. The DB builder uses the corrected map.

## DVX stages

| stage | cmd | deps | `mem_gb` |
|---|---|---|---:|
| `njdot/data/aashto_db_crashes.parquet.dvc` | `njdot aashto db -t crashes -y 2023,2024,2025` | 2023–25 `crashes`, `persons`, `cc2mc2mn.json`, NJSP residuals | 6 |
| `njdot/data/aashto_db_vehicles.parquet.dvc` | `… -t vehicles …` | 2023–25 `crashes`, `vehicles`, `cc2mc2mn.json`, legacy `crashes`, `vehicles` | 8 |
| `njdot/data/aashto_db_occupants.parquet.dvc` | `… -t occupants …` | 2023–25 `crashes`, `vehicles`, `persons`, `cc2mc2mn.json` | 6 |
| `njdot/data/aashto_db_pedestrians.parquet.dvc` | `… -t pedestrians …` | 2023–25 `crashes`, `persons`, `cc2mc2mn.json` | 4 |
| `njdot/data/aashto_db_drivers.parquet.dvc` | `… -t drivers …` | 2023–25 `crashes`, `vehicles`, `persons`, `cc2mc2mn.json` | 6 |

The child `.db` stages also depend on the legacy `crashes.parquet` (to find the replaced 2023 rows).

Each stage's peak is ≈1–2 GB, measured by scaling a 0.7% sample. Each `www/public/njdot/<tbl>.db.dvc` gains a dep `/njdot/data/aashto_db_<tbl>.parquet: null`; `mem_gb` is unchanged, since the append adds at most ≈0.6 GB. All 10 stages are stale: the new ones have no output, and the `.db` stages have the new dep and changed `git_deps` (`njdot/cli/base.py`, `nj_crashes/utils/sql.py`). Nothing downstream depends on the `.db`s, so the daily doesn't rebuild them.

## Batch run

The Batch image bakes in a commit, so this branch must be on GitHub first:

1. Push, then `gh workflow run batch-image.yml -r main -f ref=<sha>`.
2. Bump `ref` in `batch/infra/Pulumi.hccs.yaml`, commit, and `pulumi up --stack hccs`.
3. Submit the build:
   ```bash
   AWS_PROFILE=h batch/submit -d nj-crashes-reproc -j njdot-db-2025 \
     -b reproc-results/$(date -u +%Y%m%d-%H%M%S) \
     run -r r2 --no-commit --push each \
     www/public/njdot/{crashes,vehicles,occupants,pedestrians,drivers}.db.dvc
   ```
   This builds the five `aashto_db_*` stages, then the five `.db`s (`.db` builds are 30–40 GB each; dvx schedules them under the job's ≈54 GB budget).
4. Rebase the results branch's `.dvc` updates onto `main` (keep `main` linear), push, and check the next daily.

`drivers.db` isn't loaded into D1 (see below), but it is built so the DAG stays fresh.

## Site and API

- **Crash list** (`NjdotCrashesSection`, `before=DOTEnd`=2025-12-31): starts at the newest 2025 crashes once the data is loaded, with no FE change. `dt` is stored in the same text form as legacy (`YYYY-MM-DD HH:MM:SS.ffffff`), so `before=` paging and the `dt_severity` index work across the 2023/2024 boundary (checked on a built sample DB).
- **`CrashIcons`**: a vehicle with `damage` 98/99 indexed past `CarDamageMap` and threw (149 legacy rows have 98; AASHTO uses 98 for "Not Applicable"). Such vehicles now fall back to "damage unknown". An occupant with `pos` 0/null now reads "Occupant", not "Passenger".
- **Crash page**:
  - Occupants whose `vehicle_id` is null, or isn't one of the crash's vehicles, were never shown. They're now listed under "Occupants of unlisted vehicles".
  - The role reads "Occupant" for `pos` 0/null.
  - `condition` 5 reads "no apparent injury" (was "condition 5").
- **`/njdot/crash`**: `ORDER BY id` before `LIMIT 1`, so a URL shared by several crashes always returns the same one. Collisions of `(year, cc, mc, case)`: 545 groups in 2024, 263 in 2025 (most are the same crash entered twice). Only the lowest-id copy is reachable by URL, the same limitation as legacy Princeton.

Browser checks after the D1 load:

1. The Crash Details list's first page shows late-December 2025 crashes, with casualty and vehicle icons.
2. Paging back with `before=` crosses from 2024-01-0x into 2023-12-3x without gaps or repeats.
3. A 2024/25 crash page shows:
   - vehicles with make (no year/model)
   - occupants nested under their vehicles
   - code labels (light, surface, weather, vehicle type)
   - a coordinates link that lands in NJ
   - "Reporting agency: New Jersey State Police" on an NJSP crash
4. A legacy crash with `damage` 98 renders in the list.
5. A county and a municipality page list 2025 crashes.

## D1 load

`drivers` isn't in `d1-import.sh`'s `DB_MAP`, and the API doesn't use `drivers.db`, so it isn't loaded. Neither mode changes the schema: the DDL comes from the legacy frame and is unchanged.

### Rows written

D1 bills one written row per inserted row, plus one per index that covers the row. `crashes` has 2 indexes besides its rowid PK, and each child table has 1 (`crash_id`).

| table | `--inplace` exact diff (AASHTO rows only) | staging swap (full reload) |
|---|---:|---:|
| crashes | 526K × 3 ≈ 1.58M | 7.09M × 3 ≈ 21.3M |
| vehicles | 1.01M × 2 ≈ 2.02M | 13.4M × 2 ≈ 26.8M |
| occupants | 1.25M × 2 ≈ 2.49M | 16.2M × 2 ≈ 32.3M |
| pedestrians | 15K × 2 ≈ 0.03M | 0.21M × 2 ≈ 0.42M |
| **total** | **≈6.1M** | **≈81M** |

Workers Paid includes 50M rows written a month, then $1/M. The account must already be on Paid, because `crashes` (≈2 GB) is over the Free plan's 500 MB database limit. The diff is ≈12% of the month's allowance. The full reload is ≈31M over it (≈$31), plus the daily's own writes, and needs a staging DB per table, a `wrangler.toml` swap and a deploy. D1's `crashes` grows from ≈2.1 GB to ≈2.3 GB, well under the 10 GB limit.

### Recommendation: `--inplace` exact diff, children first

The diff fetches the `.db` each D1 was last loaded from (by `_metadata.source_md5`, from the public DVX remote), and inserts only rows that differ. With the legacy rows unchanged, that is exactly the AASHTO rows: on a 3K-legacy + AASHTO-sample build, `d1-diff` gave delete=0 and upsert = the AASHTO count for all four tables.

Two script changes make this safe:

- **`d1-diff.py`**: `INSERT` batches now also stop at 90 KB. D1 rejects statements over 100 KB, and 200 rows of the 94-column `crashes` table run ≈85 KB, so wider rows could fail.
- **`d1-import.sh`**:
  - `--dry-run` computes each table's diff, prints its delete/upsert counts and writes nothing.
  - `--diff-only` exits instead of falling back to a full `DROP`+`CREATE`+`INSERT`. Without it, a missing `_metadata` row, or a prior `.db` absent from the remote, silently drops and reloads the live table (≈81M writes, with the table empty meanwhile).

Steps, once the new `.db.dvc` hashes are on `main` (so their blobs are on the public remote):

1. **Dry run**: dispatch [`d1-import-njdot.yml`] with `dry_run: true`. Each table should report `delete=0` and `upsert` ≈ its AASHTO row count. Larger counts mean D1 was loaded from an older build. The diff would still converge correctly, but it writes more; check the count before applying. A missing prior makes the dry run exit 1.
2. **Apply**: dispatch with `dry_run: false`. It syncs `vehicles occupants pedestrians crashes` in that order, so each new crash appears with its vehicles and people already in place (the API fetches children by `crash_id`). Each DB is verified by row count and stamped with its new `source_md5`.
3. Do the browser checks above.

Laptop alternative: `infra/hccs-run bash api/scripts/d1-import.sh --inplace --dry-run vehicles` (then `--diff-only`), one DB per call, in the same order. It needs the `.db` files locally (≈2.3 GB `crashes`, plus the prior fetched next to it), so GHA is better.

### Running from GitHub Actions

Yes: [`d1-import-njdot.yml`] is a manual (`workflow_dispatch`) workflow. It uses the same HCCS `CF_HCCS_INFRA_TOKEN` as the daily and pulls the `.db`s anonymously from the public remote. It runs one DB at a time and deletes that DB's files before the next. `crashes` peaks at ≈7 GB of disk (new and prior `.db`, SQLite's temp b-tree for the `EXCEPT`, the ≈220 MB upsert SQL) and ≈3–4 GB of RAM in `d1-diff.py`. That fits a standard `ubuntu-24.04` runner after the disk-freeing step. It has to be on `main` before it can be dispatched. The daily's `api/d1-import.dvc` (`njsp-crashes cmymc`) is untouched by this; it becomes stale once, because `d1-import.sh` changed, and re-runs as a no-op diff.

## v2

Branch `njdot-db-v2`:

1. **Crashes entered twice** (`normalize.dedup_crashes`): same County, Municipality, Case Number and time. Usually one copy is standardized and geocoded and the other raw; their counts agree. One is kept, in its fullest version (fatal first, then more killed, more injured, geocoded, then the latest `Crash ID`), and the others' vehicles and persons go too, each logged as a `duplicate_crash` issue. Groups: 738 in 2023, 458 in 2024, 152 in 2025. Since it's in `normalize`, the charts, the matcher and the DBs all drop them.
2. **NJSP fatals NJ DOT lacks** (`supplement_with_sp.njsp_fatals`, used by both `aashto_supplemented_crashes` and `aashto_db_crashes`), for each NJSP fatal crash the matcher couldn't pair with an NJ DOT fatal, in AASHTO years:
   - if NJ DOT has a non-fatal crash in the same town within a minute, and it's the only one and no other NJSP crash claims it, that crash becomes fatal with NJSP's `tk` (`njsp_id` set);
   - otherwise a crash `case='NJSP-<njsp_id>'` is added, with NJSP's time, location (`road`) and killed by type, and no vehicles or people. Its id is hashed like the others' and avoids theirs.

   In both, fatal victim counts that the person rows miss go in `uf`, so the fatal cells sum to `tk`. The matcher's residuals now carry `njsp_id`, local `dt` and killed by type.
3. **2023 from AASHTO** (above).
4. **Crash-page index** `year_cc_mc_case` (`CRASH_IDXS`): the API's `/njdot/crash` lookup (`WHERE year=? AND cc=? AND mc=? AND "case"=? ORDER BY id LIMIT 1`) searched `cc_mc_severity_dt` on `(cc, mc)` only, reading every crash in the town (189,760 rows for one Jersey City crash). The incremental D1 import doesn't create indexes, so production needs a one-off `CREATE INDEX year_cc_mc_case ON crashes(year, cc, mc, "case")`.

Legacy years (2008–2022) are unchanged. They have 533 NJSP-only fatal crashes (556 deaths). 244 of them have exactly one non-fatal NJ DOT crash in the same town within a minute (upgrade candidates) and 18 have several. 10 have an NJ DOT fatal within a minute that the matcher left unpaired. 180 have no NJ DOT crash within an hour; 28 of those have an unmatched NJ DOT fatal in the same county within 3 days, which may be matcher misses.

Results (Batch job `njdot-db-v2`; DB rows with a resolved town):

| year | DB crashes | fatal | killed | before |
|---|---:|---:|---:|---|
| 2023 | 247,590 | 574 | 606 | legacy: 247,697 / 649 / 680 |
| 2024 | 264,865 | 648 | 685 | 265,314 / 644 / 681 |
| 2025 | 260,734 | 553 | 588 | 260,784 / 441 / 470 |

- NJSP fatals: 2024 had 4 added; 2025 had 9 upgraded (10 deaths) and 103 added (108 deaths).
- Duplicates dropped: 738 in 2023, 453 in 2024 and 153 in 2025. None changed the fatal counts. Injured fell by 239, 193 and 40.
- Charts: crashes fell by 738, 453 and 163; 2025's fatal crashes and deaths each fell by 1 (an NJSP fatal the matcher now pairs).
- 2023 vehicles: model, year, colour and registration state come from the legacy vehicles for 403,533 of 478,583 (84%).
- `crashes.db` is 2.43 GB, up 186.6 MB (+8.3%) for `year_cc_mc_case`.

D1 dry run (`d1-import-njdot.yml`, branch `njdot-db-v2`):

| table | delete | upsert | rows written (× (1 + indexes)) |
|---|---:|---:|---:|
| vehicles | 469,504 | 479,101 | ≈1.90M |
| occupants | 607,393 | 537,559 | ≈2.29M |
| pedestrians | 7,683 | 7,060 | ≈0.03M |
| crashes | 248,801 | 248,195 | ≈1.49M (≈1.99M once `year_cc_mc_case` exists) |
| **total** | | | **≈5.7M (≈6.2M)** |

Creating `year_cc_mc_case` in production writes about one row per crash (≈7.1M).


## Open questions

1. Confirm the NJTR-1 codes flagged above (`ttcz` 03/04, `None Visible` impact, `Non-Collision`).
2. Is a ≈220 MB `wrangler d1 execute --file` into the live `crashes` DB OK? D1's import API may hold queries while it ingests; if that's a problem, split the upsert file.
3. Filling `pdn` for non-NJSP agencies needs a lookup from ORI to agency name.

[`to_njdot_db.py`]: ../njdot/aashto/to_njdot_db.py
[`to_njdot_persons.py`]: ../njdot/aashto/to_njdot_persons.py
[`d1-import-njdot.yml`]: ../.github/workflows/d1-import-njdot.yml
