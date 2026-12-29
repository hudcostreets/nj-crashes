# Districts and officials, from electeds

Asked 2026-12-28: "start on the LDs and electeds use too pls, that will be good to incorporate here" (after "should we import LDs and other geos / elected info from electeds project?").

electeds (`hccs/electeds`, `electeds.hccs.dev`, API `electeds-api.hccs.dev`) keeps NJ's officials and their areas: governor, all 120 legislators, the House delegation, every county's commissioners, executive and sheriff, and Hudson's towns (mayors, councils, wards). It serves:
- `/point?lat&lon[&at]`: the areas a point is in and their officials' terms (CORS open, cached an hour).
- `/areas/:id?scope=overlapping`: for a town or county, the LDs and CDs it's partly in, with each one's share.
- Boundary GeoJSON per area (`/geo/boundaries/<id>.json`; LDs `34-ld-1…40` on the map seated in 2024, CDs `34-cd-1…12` seated in 2023) and simplified TopoJSON of all of them (`/geo/areas.json`). Its README asks that bulk point joins download the boundaries rather than call `/point` per point.
- Terms carry start dates; past holders and earlier district maps aren't loaded yet (its `specs/person-links-and-history.md`).

Use it rather than copy it: crashes' own `Legislative_Districts_of_NJ` / `Congressional_Districts_of_NJ` files in `www/public/` are unused.

## Steps

1. **Crash pages: "Represented by"** (done 2026-12-28). `/crash/:year/:cc/:mc/:case` calls `/point` for the crash's coordinates and lists, by area: the town's mayor and council (Hudson only), the county's executive and commissioners, the legislative district's senator and Assembly members, the House member, and the governor, each linking to electeds. Says these are today's officials, and for crashes before the current maps, that district lines have changed. `src/electeds.ts`, `src/components/RepresentedBy.tsx`.
2. **Town and county pages**: under the title, the LDs and CDs the place is in (`/areas/<GEOID>?scope=overlapping`, with shares where it's split), and its officials. Needs cc/mc → Census GEOID in the frontend (`census/data/nj_cousub_codes.parquet` has it; county FIPS = `2*cc - 1`).
3. **District outlines on the map**: an LD/CD layer from electeds' TopoJSON, toggled from the map's controls; a crash's district highlighted on the crash page's inset.
4. **Crashes by district**: `ld` and `cd` on each NJDOT crash from a point-in-polygon join against electeds' boundary files, beside the muni join in `njdot/crashes.py` (crashes without coordinates: by town, where the town is in one district), then district pages (`/ld/32`) with the same charts as towns, and the cube gaining district place keys. Runs in CI.
5. **"During X's time in office"**: per-official stats once electeds has past holders and earlier maps; until then only for current holders, on the current map.

## From electeds

- **Caching** (done 2026-12-28, electeds `1cc175f`): `/point` sends `Cache-Control: public, max-age=3600`. Browsers reuse an answer for an hour; Cloudflare doesn't cache a Worker's responses at its edge, so each visitor's first view of a crash page still queries D1 (cheap at our traffic; electeds can add Workers Cache API edge caching if that changes). Not on `/areas/<GEOID>` yet: ask when step 2 uses it.
- **Officials on the crash date**: `/point?at=<date>` exists, but until electeds loads past holders it only knows current and incoming officials back to their own start dates, so for most crashes it would return a partial list. Crash pages show today's officials until then, and switch to `at=<crash date>` after.
- **Past holders and the 2011/2012 maps** (electeds' `specs/person-links-and-history.md` §2), for step 5 and the above: not started, waiting to be scheduled there.
