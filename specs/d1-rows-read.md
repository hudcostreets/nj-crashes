# D1 rows read: the forced index on counts, totals that aren't counted per request, and link previews that warm the cache

From the tk session (`~/c/hccs/tk`), 2026-12-23. The measurements are in `~/c/hccs/tk/tmp/cf-spend/` (`crashes-*`). Code references are to `h/main`; the local clone was on `data-cube`, 76 commits behind, when this was written.

## Status

- **Step 1: done, deployed 2026-12-25** (version `03ef0a5c`). Town lists use `cc_mc_severity_dt`, county and state lists keep `dt_severity`, and the count has no hint. Deployed to the dev tier (`crashes-api-dev`); its answers match production's.
  - Rows read per query, measured on the production database (7,093,648 rows, 2001–2025, after the 2024–25 import), `before=2026-12-26`:

    | Query | Before | After |
    |---|---|---|
    | List, small town (East Newark, `cc=9&mc=2`) | 166,287 | 26 |
    | List, Jersey City (`cc=9&mc=6`) | 1,806 | 28 |
    | List, Hudson (`cc=9`) | 905 | 905 (planner's own pick: 582,396) |
    | List, statewide | 50 | 50 |
    | Count, East Newark | 7,093,648 | 361 |
    | Count, Jersey City | 7,093,648 | 38,981 |
    | Count, Hudson | 7,093,648 | 489,000 |
    | Count, statewide | 7,093,648 | 7,093,648 (step 2) |

  - The forced-index counts also overload the database: three in a few seconds got `D1 DB is overloaded. Too many resources consumed within a 10 second window.`, for every query, until it recovered.
- **Step 2: done.** The API part is deployed with step 1; the page part is on `main` (`79e2916c45`) and ships with the next daily. The table's "N total" sums whole months from the monthly count files the charts use (`yms`, `ymccs`, `ymccmcs/<cc>`; `www/src/njdot/crashTotal.ts`). The API counts only a month the chosen date cuts short (`/njdot/crashes/count?after=`, with the list's index choice): 12,847 rows for half of Dec 2025 statewide, 66 for Jersey City. The default view (through the data's end) sends no count request.
  - The files and the database agree to 0.02% (statewide 1,624,638 vs 1,624,419; Hudson 93,408 vs 93,396; East Newark 357 both). The gap is the charts' 2023 AASHTO rows and NJSP-only fatals, which the database doesn't have yet. Chosen-date totals match a full count exactly (Hudson through 2019-06-16: 73,548).
  - The table also waits for the page's county and town to load before fetching. Until then they read as statewide, so every county or town page fetched the statewide list and count first, then threw them away.
  - **Deploy order:** the API (for `after`) before the page. An older API ignores `after`, so a chosen mid-month date would count everything before it twice.
- **Step 4: done, deployed** (production responses carry `X-D1-Rows-Read`).
  - **Per request:** every API response carries `X-D1-Rows-Read`, the rows its queries read (`api/src/rows-read.ts` wraps each D1 binding). A request past 50k rows (`LOG_ROWS_READ`) is logged with each query's count; `[observability]` is on, with invocation logs off, so only those lines are stored.
  - **Tests:** `api/test/rows-read.test.ts` (35 tests, about 7 s; a CI job). It runs the page's real requests for each route and scope (state, county, big town, tiny town; first and deep page) on local D1, with production's schema (`api/test/schema/`, from `api/scripts/d1-schemas.py`) and 100k synthetic crashes whose towns differ in size the way Jersey City and East Newark do. Each test checks the answer and a rows-read budget derived from the plan. Each of the old bad plans fails: the forced count index fails 5 tests, `dt_severity` for town lists 6, the crash lookup without an index 1.
    - D1 counts a row each time it goes through a sort, too, so a query whose ORDER BY its index can't serve reads its rows twice (`yc`: 125 scanned + 125 sorted = 250).
    - Synthetic rows instead of "a full-size local copy of each database": project data stays off laptops and CI, and the skew, not the size, is what made the bad plans expensive.
  - **Daily:** `cloud-spend.py --post` (daily GHA) also posts when one D1 database reads more than 300M rows in a day (`D1_DAY_ALERT`; the account's 25B a month is about 830M a day). Dec 23: `crashes` 5.7B; Dec 24: 4.2B (both before step 1's deploy). `ctbk-gbfs` (another project) reads about 155M a day.
  - **Found by the tests: the crash page's lookup reads the whole town.** `WHERE year=? AND cc=? AND mc=? AND "case"=?` can use `cc_mc_severity_dt` only up to `(cc, mc)`: 189,760 rows for one Jersey City crash, on every crash-page view. The fix is an index on `(year, cc, mc, "case")`:
    - In `CRASH_IDXS` (`njdot/load.py`) on the NJ DOT DB branch, so rebuilt `crashes.db`s have it.
    - Created in production 2026-12-25 with a one-off `CREATE INDEX` (the incremental import doesn't compare schemas): 10.0 s, inside D1's 30 s limit per statement; 7.09M rows written, 14.3M read; no request errors. One Jersey City crash page now reads 16 rows (was 22,369). The test schema is re-snapshotted, and `PENDING_INDEXES` (`api/test/seed.ts`) is empty, kept for the next index production lacks.
  - `/njsp/crashes/count` statewide reads the NJSP table (15,279 rows) per uncached view, about 1.4M rows a day in all, so it stays.
- **In production (2026-12-26):** in the 21 hours after the 12-25 daily deployed the page (20:45Z), `crashes` read 7.2M rows from 2,568 queries. In the 39 hours before, it read 5.4B (138M an hour). The 7.1M of that came in one hour (10:00Z), the size of one statewide count without `after`: an old page left open, or something calling `/njdot/crashes/count` directly. Every other hour read under 0.1M.
- Steps 3 and 5: not started.

## Context

HCCS's Cloudflare bill for Nov 24–Dec 23 is $84.59, of which $55.77 is D1 rows read. The `crashes` database accounts for about 95% of D1 reads: 81.4B rows in 30 days, from 42k queries. The 25B rows a month that the plan includes is shared by every D1 database on the account.

**The cause** is `/njdot/crashes/count` (`api/src/index.ts:148`), which forces `INDEXED BY dt_severity`:
- Its `before` bound reaches past the newest crash (2023-12-31), so the `dt` range is the whole table, and every count reads all 6,567,550 rows, whatever the scope.
- There were 12,854 count runs in 30 days. One day's top query, the count by county and town, ran 564 times and read 3.7B rows. Its P50 was 5.1 s.
- The hint came in `9e3ceac89e` (2026-05-21; `specs/page-weight-and-api-perf.md` §4), to avoid a full table scan.
- The table now has `cc_mc_severity_dt(cc, mc, severity, dt)`. Without the hint, the planner answers the count from that index alone: `SEARCH crashes USING COVERING INDEX cc_mc_severity_dt (cc=? AND mc=? AND severity=? AND dt<?)`. The plans are in tk's `tmp/cf-spend/crashes-explain.txt`.

Rows read by one count, measured on the production database:

| Scope | Now (forced `dt_severity`) | Without the hint |
|---|---|---|
| Biggest town (`cc=9&mc=6`) | 6,567,550 | 35,923 |
| Average town | 6,567,550 | about 2.7k |
| Hudson County (`cc=9`) | 6,567,550 | 456,109 |
| Statewide | 6,567,550 | 6,567,550 |

**Why it started in December:** no code change. At about 1.6B rows a day, the month's 25B ran out around Dec 8. From about Dec 11, crashes-api requests rose from 2–3k to 5–20k a day (Dec 18: 20.4k).
- A sample of 13 requests were all crawlers, Googlebot and ExaSearchBot, on town and crash pages.
- Per-page OG cards (`e50857d691`, Dec 11) are a possible trigger, unconfirmed.

**The list query** (`/njdot/crashes`, `index.ts:135`) forces the same index. For a small town it walks the whole state's crashes newest first until it has a page of that town's. That costs about 1.3B rows a month.

## Requirements

### 1. Drop the forced index from the count, and choose the list's index by scope

Ship this first, on its own: by the table above it takes the daily rows read from about 4.4B to about 0.43B, under the included 25B a month, so the D1 charge goes to about $0.

- Remove `INDEXED BY dt_severity` from the count.
- For the list:
  - A town or a county should use `cc_mc_severity_dt`. The query reads that scope's matching rows and sorts them; for a town that is at most 36k rows.
  - Statewide should use `dt_severity`, walking newest first.
  - Either drop the hint and check that the planner picks those indexes, or choose the index in code by scope.
  - Note that `OFFSET` paging reads offset + limit rows.
- After changing indexes, run `PRAGMA optimize` on the remote database, so the planner has statistics.

### 2. Statewide and county totals shouldn't be counted per request

After step 1, a statewide count still reads 6.57M rows and Hudson County's 456k. NJDOT data changes only at an (annual) import, so these totals can be computed ahead of time.

- **Preferred: from data the page already ships.**
  - `/data/njdot/yms.parquet`, `ymccs.parquet` and `ymccmcs/<cc>.parquet` hold per-month, per-severity counts for the state, each county and each town. The OG cards read them already (`www/worker/og/data.ts:318`).
  - The total before a date is the sum of the whole months before it, plus that one month's crashes up to the date. Either snap `before` to month bounds or count the partial month with an indexed query over one month of one scope.
  - Static assets cost nothing to serve, and the CDN caches them everywhere.
- **Or a `_counts` table** written at import (perf spec §4), by `(cc, mc, month)`, so a count reads a few rows.
- **Target:** no count request reads more than about 10k rows, at any scope.

### 3. Link previews that do real work cache it, for later unfurls and for the page itself

The user's rule: a link preview that does real work should make sure the result is cached, both for later requests for the same card and for the page itself if someone clicks through.

Today:
- `serve.ts` caches each PNG in the colo's Cache API, keyed by the deployed version.
- So every daily deploy, and every colo, renders the card again. Each unfurler (Slack, iMessage) and crawler in a new colo pays for the card's API queries again.
- The page's own API requests, from whoever clicks, usually land in a different colo from the unfurler's, so the page doesn't benefit from them.

Changes:
- **Store rendered cards in R2**, keyed by the card's URL and the version of the data it draws, not the deploy version. A deploy that doesn't change a card's data then keeps the card. Check R2 after the colo cache: on a hit serve it; on a miss render, store, then serve.
- **Make the card fetch exactly what the page will fetch.** For the view a card shows, its API requests should be the same URLs the page requests, with the same parameters, order, formatting and `limit`, so both fill and read the same cache entries. Add a test: for a sample of views, the API URLs the card fetches are a subset of those the page fetches.
- **Cache expensive NJDOT API responses globally.** The Cache API is per colo. Add a read-through R2 layer in crashes-api for NJDOT routes, keyed by the canonical URL and the data version, so a card rendered in one colo warms the page for a reader in another.
  - Use it only for queries that read many rows. One R2 read (Class B, $0.36 per million) costs as much as about 360 D1 rows read ($0.001 per million), so cheap indexed lookups should stay on D1 behind the Cache API.

### 4. A rows-read budget per route, enforced in tests and watched in production

The forced index wouldn't have been caught by a "no full scans" rule: its plan was `SEARCH crashes USING INDEX dt_severity (dt<?)`, which looks indexed. What catches it is counting the rows read.

- **Tests:** a test per API route and scope runs the route's queries against a full-size local copy of each database and asserts a rows-read budget, using D1's `meta.rows_read` or SQLite's own counters. Cover state, county, town, and the first and a deep page.
- **Production:** log `meta.rows_read` per route, and alert past a threshold (`tk-cfw`'s `alerts` can post it). tk may add a shared D1 wrapper for this to `tk-cfw`; use it if it lands first.
- **No `INDEXED BY`** unless a test pins rows read for every scope that query serves.

### 5. Crawlers: decide with the user

Googlebot renders pages and fetches the API as a browser would. Blocking the API host in `robots.txt` would leave Google's copy of each page without its data. Prefer making crawler traffic cheap (steps 1–3).

If the user wants AI crawlers such as ExaSearchBot kept out, Cloudflare's AI Crawl Control can block them for the zone. That is a dashboard setting, so it's theirs to make.

## Acceptance criteria

- **Count reads:** after step 1, they match the "without the hint" column above; after step 2, no count request reads more than about 10k rows.
- **Daily reads:** D1 insights for `crashes` (`wrangler d1 insights crashes --timePeriod 1d --sortBy reads`) show under 0.5B rows a day after step 1 and under 50M after step 2. Before: about 4.4B.
- **Cards:**
  - A second request for the same card from another colo reads R2, not D1.
  - A deploy that doesn't change a card's data doesn't re-render it.
  - The card/page URL-parity test passes.
- **CI:** rows-read budgets fail the build when a route exceeds its budget. Check this by putting the old forced index back and seeing the test fail (TFFP).
