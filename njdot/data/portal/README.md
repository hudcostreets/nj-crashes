# NJDOT Crash Data Portal tables

Six linked tables per year from the "Raw Tables" tab of [NJDOT's Crash Data Portal][portal], which covers 2019 to the present. Downloaded 2026-12-11 (2025–26), 2026-12-13 (2019–23) and 2026-12-14 (2024).

| File | One row per | Links to |
|---|---|---|
| `crash` | Crash | |
| `unit` | Vehicle, pedestrian or cyclist in a crash | `crashreportid` → `crash.id_cr` |
| `vehicle` | Vehicle | `crashreportid`; `unitid` → `unit.id_u` |
| `person` | Driver, passenger, pedestrian or cyclist | `crashreportid`; `unitid` |
| `citation` | Citation | `crashreportid`; `personid` → `person.id_p` |
| `property_damage` | Damaged property (other than vehicles) | `crashreportid`; `personid` |

Rows per year (2026 runs to early December):

| Year | `crash` | `unit` | `vehicle` | `person` | `citation` | `property_damage` |
|---|---:|---:|---:|---:|---:|---:|
| [2019](2019/) | 287,076 | 553,738 | 545,642 | 717,314 | 133,660 | 27,067 |
| [2020](2020/) | 197,693 | 372,135 | 366,539 | 475,022 | 95,454 | 23,741 |
| [2021](2021/) | 229,658 | 437,517 | 431,365 | 564,102 | 102,491 | 24,437 |
| [2022](2022/) | 244,661 | 468,298 | 461,217 | 605,888 | 102,346 | 25,551 |
| [2023](2023/) | 248,503 | 476,913 | 469,405 | 615,274 | 156,614 | 24,832 |
| [2024](2024/) | 268,432 | 512,760 | 504,674 | 666,336 | 257,378 | 27,365 |
| [2025](2025/) | 262,965 | 500,175 | 492,653 | 645,625 | 281,176 | 27,571 |
| [2026](2026/) | 242,425 | 463,207 | 456,660 | 597,522 | 235,570 | 24,468 |

Coded columns come in pairs: `weatherconditioncode` is the code, `Weather Condition` its meaning.

## Worth knowing

- **It's preliminary.** NJDOT adds and corrects reports for months, so recent months are undercounted.
- **A crash can appear more than once.** The portal keeps each amended report as another `crash` row, with a new `id_cr` and a later `verifieddate`: 2025's 262,965 rows are 262,584 crashes, and 2026's 477 fatal rows are 394 fatal crashes. To count crashes, keep the row with the latest `verifieddate` per `countycode`, `municipalitycode`, `casenumber` and `dateofcrash` (as the counts below do). A case number recurring on another date is usually a different crash.
- **Count fatal crashes with `fatalcrashind = 'Y'`** (542 in 2025), not `fatalitycount > 0` (622). The second includes deaths from natural causes, suicides, deaths on private property, and deaths more than 30 days later.
- **`property_damage.personid` often has no match in `person`** (about 1 in 5): property owners who weren't in the crash aren't listed there.
- **The site's plots mostly use older exports:** the [2024](../2024/) and [2025](../2025/) `Crash.csv` files, downloaded by early May 2026, with data through mid-April. Those have 261,174 crashes in 2025, 440 of them fatal, against 262,584 and 542 here. The [fatal-crash harmonization](https://crashes.hccs.dev/harmonization) page uses these tables from 2025 on.

## Changes from NJDOT's files

Values are otherwise as NJDOT published them.

- Columns that could identify someone are left out, along with two free-text columns (property damage descriptions, and where vehicles were towed).
- ZIP codes are cut to 5 digits.
- A few hundred free-text values are blank, because they contained something like a phone number or ID.
- `sex` and `state` are renamed `sexcode` and `statecode`, because many tools can't tell them from `Sex` and `State`.

Made by `njdot aashto portal` ([code][code], [columns][schema]). `njdot aashto portal-stats` adds each snapshot's daily crash counts by county to `www/public/data/njdot/portal-snapshots.parquet`, behind the [freshness page](https://crashes.hccs.dev/njdot/portal).

## Example

Crashes in 2026 where a pedestrian or cyclist was killed or seriously injured, by county:

```sql
SELECT County, count(DISTINCT id_cr) AS crashes
FROM 'https://crashes-data.hccs.dev/raw/njdot/data/portal/2026/crash.parquet' c
JOIN 'https://crashes-data.hccs.dev/raw/njdot/data/portal/2026/person.parquet' p ON p.crashreportid = c.id_cr
WHERE p."Person Type" IN ('Pedestrian', 'Pedalcyclist') AND p.severityrating >= 4
GROUP BY 1 ORDER BY 2 DESC
```

[portal]: https://njdot.aashtowaresafety.net/njdot-crash-data-portal
[code]: https://github.com/hudcostreets/nj-crashes/blob/31d0ad3c6d/njdot/aashto/portal.py
[schema]: https://github.com/hudcostreets/nj-crashes/blob/31d0ad3c6d/njdot/aashto/portal_schema.json
