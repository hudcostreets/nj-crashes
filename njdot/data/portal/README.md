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
- **Count fatal crashes with `fatalcrashind = 'Y'`** (588 in 2025), not `fatalitycount > 0` (671). The second includes deaths from natural causes, suicides, deaths on private property, and deaths more than 30 days later.
- **`property_damage.personid` often has no match in `person`** (about 1 in 5): property owners who weren't in the crash aren't listed there.
- **The site's plots don't use these yet.** They use the [2024](../2024/) and [2025](../2025/) `Crash.csv` exports, downloaded in July 2026. Those have 1,791 fewer crashes in 2025, including 148 fatal ones.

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
