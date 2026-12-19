# NJDOT portal: keep every export, fetch on a schedule, show freshness

The [Crash Data Portal][portal] is NJDOT's; it runs on AASHTOWare Safety, AASHTO's crash-records product, hence the `aashtowaresafety.net` host and our `njdot/aashto/` module. Its "Raw Tables" exports (six linked tables, 2019+) change as reports are added and corrected for months after each crash. We keep each export we fetch, byte for byte, the way `njsp-snapshot` keeps NJSP's feed ("git-scraping"), and publish what the sequence of snapshots says about completeness.

## Storage (done 2026-12-13)

- R2 bucket `crashes-private` (`infra/__main__.py`): no r2.dev domain, no custom domain, no CORS.
- dvx remote `private` (`.dvc/config`). Raw CSVs live at `njdot/data/portal/raw/<year>/<Table>.csv` under the portal's own file names, and each `.dvc` pins `remote: private`. DVC skips an output pinned to another remote, so `dvx push -r r2` and anonymous `dvx pull` never touch them (tested against a scratch remote: pinned 0 pushed, unpinned control 1 pushed).
- Each `.dvc` records `meta.source`: portal URL, tab, table, year, and `fetched` (when the download finished).
- First snapshot: the 2025 and 2026 exports of 2026-12-11 (12 files, 1.47 GB; sha256s match those taken at download).

**Pushed 2026-12-13**: all 12 files are on `crashes-private`, and an independent listing matches every md5 and size. Credentials: account API token "crashes-private RW" (Object Read & Write, `crashes-private` only), held in `.dvc/config.local` (mode 600) as the `private` remote's `url`, `endpointurl`, `access_key_id` and `secret_access_key`; dvx validates `config.local` on its own, so it needs `url` too. The existing `R2_HCCS_RW_*` key is limited to `crashes`, which is right for the daily's CI secret. Push with plain `dvx push <targets>`, without `r2-run`.

- Caveat: an untargeted `dvx pull` with no `-r` includes pinned outputs, so anonymous clones would fail on these files. The daily pulls only named targets with `-r r2`, so it's unaffected.

## Next

1. **Drop the local copies** with `dvx drop` once it lands (`~/c/dvx/specs/drop-verified-local-copies.md`); `dvx pull njdot/data/portal/raw` restores them.
2. **Backfill 2019–2024**: 36 downloads, each under 10 minutes.
3. **Wire provenance**: make `njdot/data/portal/<year>/*.parquet` (the stripped, public tables) computations of `njdot aashto portal <year> njdot/data/portal/raw/<year>`, with the raw CSVs as deps. A new snapshot then marks them stale.
4. **Scheduled fetch** (GHA, like `njsp-snapshot`): drive the download API (`POST …/metrics/<id>/download/status`, poll `…/download` until `FILE_READY`, fetch the link; see `njdot-portal-tables.md` plan step 5). Commit new `.dvc` hashes only when bytes change. Cadence: current and previous year weekly, older years monthly. Needs the `private` key as a GHA secret.
   - Storage EM: a year's six tables are ~0.7 GB raw, so weekly snapshots of two years add ~70 GB/yr (~$1/mo at R2's $0.015/GB-mo by year end). If that grows, store zstd-compressed copies (lossless; the `.dvc` would then hash the `.zst`).
5. **Freshness page** (below).

## Freshness / completeness page

Public, aggregate-only, built from the snapshots. Proposed route `/njdot/portal`.

- **Per snapshot**: fetched time, newest `dateofcrash`, rows per table, crashes and fatal crashes (`fatalcrashind`) per crash month.
- **Reporting lag, from a single snapshot**: `verifieddate − dateofcrash`. For 2025 crashes (2026-12-11 export), the median is 20 days, p75 82, p90 147 and p99 265.
- **Lag curves, across snapshots**: for each crash month, its count as of each snapshot. This is the "how complete is last month?" curve, the same shape as NJSP's reporting-delay analysis in `projection-model.md`.
- **vs. NJSP**: fatal crashes per month and county, portal vs. NJSP, with the match rate from `njsp_njdot_match`.
- **Churn between snapshots**: crash IDs added, removed and changed, per crash month.

Data: `njdot/data/portal/snapshots.parquet` (snapshot × year × month × county → crashes, fatal crashes, people, killed), on the public bucket.

## Time travel: one export holds its own history (checked 2026-12-19)

The portal doesn't overwrite a report: an amendment is another `crash` row, with a new `id_cr` and a later `verifieddate`. So one export, cut to rows verified by a date D (each crash in its latest version as of D), approximates what NJDOT's system held on D. That's enough for an "as of" slider on the freshness page, or an animation of a year filling in, without older snapshots.

**Checked against an independent export**: the dashboard's 2025 `Crash.csv` (in the pipeline by 2026-05-08, DVX-tracked 2026-07-08; 261,173 rows, 441 fatal), joined to the 2026-12-11 portal export on case number, crash date and county:

- Every dashboard crash is in the portal export.
- The 1,595 portal crashes it lacks were all first verified on or after 2026-04-16; none earlier.
- Fatal flags: 438 agree. Every portal crash first flagged fatal by March 2026 is fatal in the dashboard; of those first flagged in April, 9 are and 33 aren't; none flagged from May on is. Five disagree otherwise (two fatal only in the dashboard, two the reverse, one flag the portal dropped).
- So NJDOT's dashboard had last loaded around 2026-04-15/16, up to three weeks before we downloaded it. `/harmonization` dated it by the download ("as of May"); it now says mid-April, the date of its newest data.

2025 as rebuilt from the 2026-12-11 export (crashes in latest version, fatal crashes, deaths):

| As of | Crashes | Fatal | Deaths |
|---|---|---|---|
| 2026-01-31 | 258,438 | 383 | 406 |
| 2026-03-31 | 260,951 | 431 | 459 |
| 2026-04-15 | 260,981 | 440 | 469 |
| 2026-05-31 | 261,129 | 522 | 554 |
| 2026-07-08 | 261,163 | 535 | 568 |
| 2026-08-31 | 261,318 | 542 | 576 |
| 2026-12-11 | 262,584 | 542 | 576 |

**Limits**:
- `verifieddate` is a date, so frames are daily at best.
- Changes NJDOT makes in place, without a new version (deletions, silent corrections), don't show. Successive snapshots measure how often that happens, which is one reason to keep taking them.
- The public portal shows only what its last load included, so "verified by D" runs ahead of "visible on the portal on D" by up to one load interval (at least ten days in December 2026).
- Only 2023 on: older rows mostly have no `verifieddate` (2019: none, 2020: 0.1%, 2021: 0.6%, 2022: 21.8%). 2023's history starts in April 2023.

**Built (2026-12-19)**: `njdot aashto portal-history` writes `www/public/data/njdot/portal-history/<year>.parquet` (2023–26, 90–190 KB each, git-tracked like `portal-snapshots.parquet`). Each row is the change one week's verified versions make to one crash day and county: `(date, cc, verified, crashes, fatal, deaths, injury)`, `verified` being the Sunday ending that week. A crash adds +1 at its first version; each later version adds the change in its fatal flag, deaths and injuries. Summing rows with `verified ≤ D` gives the year as of D; summing all of them must equal `portal_stats.counts(year)` (the command raises otherwise). The weekly rows match the table above at its weekly dates (2026-02-01: 258,438 / 383 / 406; 2026-05-31: 261,129 / 522 / 554).

`/njdot/portal` reads it (`www/src/njdot/portal.ts` `asOfYear`, unit-tested in `portal.test.ts`): a year picker (`?yr=`), a slider over the year's weeks (`?at=YYYY-MM-DD`, dropped at the last stop, which is the export) and a Play button stepping a week every 300 ms. As of D, the summary table, weekly chart, county table and deaths chart show that year as of D, with the year before from its latest export and later years left out. The weekly chart's axes hold still while it plays.

[portal]: https://njdot.aashtowaresafety.net/njdot-crash-data-portal
