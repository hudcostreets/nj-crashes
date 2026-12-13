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

[portal]: https://njdot.aashtowaresafety.net/njdot-crash-data-portal
