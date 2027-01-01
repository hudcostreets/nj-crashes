# NJDOT portal: use the normalized 2019+ tables

The [portal][portal]'s "Raw Tables" tab now offers six linked tables, 2019 to present: Crash, Person, Unit, Vehicle, Property Damage, Citation. They replace the one-row-per-crash `Crash.csv` that `njdot/aashto/` unpicks today for 2024–2025.

## Downloaded 2026-12-11 (`tmp/aashto-{2025,2026}/`, hashes in `tmp/aashto-sha256.txt`)

| Table | 2025 | 2026 (to early Dec) | Columns | Build time |
|---|---|---|---|---|
| Crash | 262,965 | 242,425 | 125 | ~5 min |
| Person | 645,625 | 597,522 | 69 | 7–8 min |
| Unit | 500,175 | 463,207 | 39 | 1–3 min |
| Vehicle | 492,653 | 456,660 | 65 | ~1.5 min |
| Property Damage | 27,571 | 24,468 | 4 | <1 min |
| Citation | 281,176 | 235,570 | 5 | <1 min |

Checked: row counts match the portal, IDs are unique, every row has the full column count, and no Unit/Person/Vehicle row points to a missing crash or unit.

## Why switch

- **2025 fatal crashes** (`Fatal Crash Indicator`): 441 in our file, 588 here; State Police 546. 1,791 crashes are new, 148 of them fatal. Largest gaps: Essex 19 → 43 (SP 44), Middlesex 33 → 54 (SP 49), Ocean 40 → 55 (SP 55).
- **2026** is available at all: 477 fatal here, 494 at State Police through Dec 9. Recent months lag.
- Real per-person and per-vehicle rows, instead of rows reconstructed from a flattened file.
- `Crash` has the street SRI on ~97% of rows (2026), a milepost on ~97%, and coordinates on all.

Crashes with `fatalitycount > 0` but no indicator (83 in 2025) are nearly all coded as natural causes, suicide, private property, or death after 30 days. Keep using the indicator.

## Personal details

The public bucket gets only `njdot aashto portal` output; `portal_schema.json` lists what's dropped. The original CSVs are kept byte for byte in the private bucket (`njdot/data/portal/raw/`, dvx remote `private`; see `njdot-portal-snapshots.md`). Plates may appear on the site per crash (`done/plate-history.md`), but not as a bulk download. The already-public 2024/2025 `Crash.csv` still has ZIP+4: retire it once nothing reads it.

## Plan

1. ~~Import: CSV → parquet, minus personal details.~~ Done for 2025 and 2026: `njdot aashto portal <year> <dir>` → `njdot/data/portal/<year>/`.
2. Map to the existing crash/vehicle/driver/occupant/pedestrian schema; replace `njdot/aashto/to_njdot_*.py`.
3. Compare 2019–2023 against the yearly files before deciding which to use for those years.
4. Re-run downstream on Batch. `supplement_with_sp.py` should have much less to fill in.
5. Fetching: the "Download Table" button `POST`s `api/dashboards/<dashboard>/metrics/<metric>/download/status` with `{filters, fileName, columns}`, authorized by an `entityToken` the portal embeds in its page (`PORTAL.entityToken`), and re-`POST`s every 15 s until `FILE_READY` (with a download link). The page sends anything not identifying as a current browser to `/oldbrowser` (HTTP 426). Calling this from a script was blocked on 2026-12-13 as unauthorized access (copying the page's token, posing as a browser), so scheduled fetching waits on Ryan: ask NJDOT for an OK or a feed, or snapshot through the browser meanwhile (Crashes Notebook #4).
6. Freshness: `njdot aashto portal-stats` adds each snapshot's daily crash counts by county to `www/public/data/njdot/portal-snapshots.parquet` (git-tracked, ~40 KB; rerunning replaces the rows of the snapshots it reads). `/njdot/portal` shows the latest snapshot's weekly crashes vs. the year before, a county × week table of the same ratio, and portal vs. NJSP deaths by month.
   - From the 12-11 snapshot: crashes are complete (≥ 95% of 2025's) through Oct 28, about 6 weeks before the export; 82% for the week of Nov 19, 46% the week after. By county, Passaic is behind from early October, Hudson is near-complete through late November. Fatal crashes lag far more: portal deaths are 84% of NJSP's for September, 63% October, 40% November.

Gotchas: one download at a time (starting a second stops the page polling the first, though the build carries on server-side, and clicking Download again picks it up); the Year filter applies to all six tables.

[portal]: https://njdot.aashtowaresafety.net/njdot-crash-data-portal
