# NJDOT Crash Data Portal tables

Six linked tables from the "Raw Tables" tab of [NJDOT's Crash Data Portal][portal], which covers 2019 to the present. Downloaded 2026-12-11.

| File | One row per | Links to | 2025 | 2026 (to early Dec) |
|---|---|---|---|---|
| `crash` | Crash | | 262,965 | 242,425 |
| `unit` | Vehicle, pedestrian or cyclist in a crash | `crashreportid` → `crash.id_cr` | 500,175 | 463,207 |
| `vehicle` | Vehicle | `crashreportid`; `unitid` → `unit.id_u` | 492,653 | 456,660 |
| `person` | Driver, passenger, pedestrian or cyclist | `crashreportid`; `unitid` | 645,625 | 597,522 |
| `citation` | Citation | `crashreportid`; `personid` → `person.id_p` | 281,176 | 235,570 |
| `property_damage` | Damaged property (other than vehicles) | `crashreportid`; `personid` | 27,571 | 24,468 |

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
