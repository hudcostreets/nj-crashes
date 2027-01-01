# Plate pages: each vehicle's crash record, How's My Driving NY style

Background and measurements: `done/plate-history.md`. Data: `njdot-portal-snapshots.md`, `njdot-portal-tables.md`.

## Decided (2026-12-13, Crashes Notebook #7)

- A page per plate showing **the vehicle's record**: its crashes (date, place on a map, severity, killed and injured counts, charges written at the crash) and the vehicle in each (make, model, year, colour, damage, parked or not). No person fields, as on How's My Driving NY.
- Crash pages link their vehicles' plates.
- Person attributes (age, sex, ZIP, person type, injury, condition) are published only as aggregates (the data cube, `data-cube.md`), never reachable from a plate. Ryan: they don't have to be "rev-lookup-able to individuals by LP".
- No bulk plate download (decided earlier). Raw portal exports stay private.

## Consequences

- **Crash pages that show plates don't show per-person age or sex.** Otherwise a plate page is one click from "driver: man, 34". Portal-era crash pages list people by role (driver, passenger, pedestrian, cyclist) and injury severity only. The 2001–2023 pages built from the annual files have no plates, so they keep their age and sex columns. For 2019–2023, the years both sources cover, the portal-based page is the one with plates.
- **Summons numbers stay private.** Municipal Court Case Search looks cases up by ticket number and returns the defendant's name. Charges are shown as statute and description only (`Citation.charge`), never `summonsnumber`.
- **Exact lookups only.** `GET /njdot/plate?state=NJ&plate=ABC1234` returns one plate's record. There is no listing, prefix search or "plates in this crash set" endpoint. The Worker rate-limits it per IP (Cloudflare's rate-limiting binding), so scripted enumeration of known plates is slow.
- **Not indexed by search engines** (`noindex` on plate pages, none in any sitemap). A search for a plate shouldn't land on its crash record; you get there by looking it up here, or from a crash page.

## Scope of data

- Plates exist only in the portal's `Vehicle` table (`platenumber`, `platestate`): 2019 onward, once the 2019–2024 snapshots are in (refresh under way 2026-12-13).
- Cleaning, as measured: upper-case, strip non-alphanumerics; drop placeholders (`NONE`, `00`, `UNKNOWN`, `UNK`, `NA`, `HITRUN`, `0`, …: values on more than 20 crashes, or under 3 characters; 68 values, 35k vehicles in 2025–26). Key is `(state, plate)`.
- Parked vehicles stay on the page, labelled "parked": being hit while parked is part of the record but not the driver's doing. Their crashes don't count toward the page's headline ("3 crashes, 1 while parked").

## Pieces

1. **Portal crash pages.** Today `/crash/:year/:cc/:mc/:case` reads D1 `crashes`, built from the annual files (2001–2023). Add a D1 database `portal` from the stripped portal tables (`njdot aashto portal` output): `crash`, `unit`, `vehicle` (with the cleaned plate), `person` (role and injury only), `citation` (charge only). Route: `/crash/:year/:cc/:mc/:case` resolves portal crashes too, using the same muni-code mapping as `njdot aashto schema`; a portal `id_cr` route (`/njdot/report/:id_cr`) as the fallback where the mapping fails. Open: whether `id_cr` is stable across snapshots (the 2026-12-13 refresh's `changes.csv` shows how many IDs disappear).
2. **Plates in D1.** `njdot aashto plates` builds `plates.db`: `(state, plate, id_cr, unit, parked, make, model, year, colour, damage)`. It reads the private raw `Vehicle.csv` (plates are dropped from the public parquets), so it runs wherever the private remote's key is: the laptop for now, CI after Crashes Notebook #1. The D1 import is per database, like the others (`api/scripts/d1-import.sh`).
3. **API**: `GET /njdot/plate` (above), and `/njdot/crash` returning `vehicles[].plate` for portal crashes.
4. **Frontend**: `/plate/:state/:plate` (record table, map of its crashes, vehicle details per crash); plate links on crash pages; a lookup box (state + plate) on the Crash Details section. `og:image` via dOGI shows the count and map, not the plate's details beyond what the page shows.

## Before anything is deployed

Plate data on any public server, dev included, publishes it. Build and check locally (`wrangler dev` with local D1), and show Ryan screenshots first.
