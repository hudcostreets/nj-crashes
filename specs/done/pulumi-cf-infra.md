# Spec: Pulumi for Cloudflare infra (crashes) + HCCS standup

Bring the crashes **Cloudflare** stack (R2 + Workers + D1 + Pages + custom domain)
under Pulumi, then use it to stand up a canonical copy in the **HCCS** account —
replacing the ad-hoc dashboard/wrangler + hand-edited-script cutover.

Supersedes the manual playbook steps in [`s3-to-r2-hccs.md`](s3-to-r2-hccs.md) for
crashes (that file's provisioned-resource coords + credential table still apply).

## Status (2026-12-25)

**Done.** Everything runs in HCCS: the `infra/` stack `hccs` (`pulumi up` 2026-09-11); cells-api and its D1s (2026-09-12); `njdot/map/`, `og.jpg`, the DVX cache and the daily's writes on R2 (2026-09-13); the FE (Pages 2026-09-13, since replaced by the `crashes-www` Worker, whose domains `infra/` manages); `crashes-api` with the window-2 D1s, and the dev workers (2026-09-26; `specs/done/rac-to-hccs.md` phase 2). Every built `.db` stage now has `git_deps` on its builder. The two "orphan" blobs `e3c72d25` / `3863ad0d` are earlier `FAUQStats2025/2026.xml` hashes (`d2a84efaef`): git-tracked, so never on a remote. The leftover, a GHA workflow for `infra/` (§GHA), moved to `specs/ROADMAP.md`; disabling the interim `pub-f247f516…r2.dev` domain, a RAC-retirement step, went there with `specs/done/rac-to-hccs.md` phase 5. Not done, optional: the dev-binding override (§"Deferred polish").

## References
- **ctbk** already did this (the pattern to mirror): `$c/hccs/ctbk/infra/`
  (`__main__.py`, `Pulumi.yaml`, `Pulumi.hccs.yaml`) + `ctbk/specs/pulumi-cf-infra.md`
  + `.github/workflows/infra-drift.yml`. Cross-check ctbk's recent session/`tmp/pulumi-hccs-*`
  for standup gotchas before running `pulumi up`.
- **crashes** already uses Pulumi for AWS: `batch/infra/` (`pulumi_aws`, Fargate
  reproc; `specs/done/reproc-infra-iac.md`). This CF stack is separate.
- Provider: `pulumi-cloudflare >= 6.14.0` (has `R2Bucket`, `R2CustomDomain`,
  `R2BucketCors`, `R2ManagedDomain`, `R2BucketEventNotification`, `D1Database`).

## Decisions (locked)
- **Move EVERYTHING to HCCS** — both Workers (`crashes-cells-api` + `crashes-api`)
  and all their D1 DBs, not just cells-api. Full consolidation; RAC's only future is
  deletion once cut away from (no `rac` import stack).
- **Custom public domain: `crashes.hccs.dev`** (`hccs.dev` is a CF zone in HCCS →
  `R2CustomDomain` attaches with no DNS/zone work). Aspiration: nice custom domains
  for the Workers/APIs too — under `hccs.dev` (see naming below).
- **D1 cutover is transparent** — export/import every D1's data (incl. `tune`'s user
  votes) so users/me see no gap.
- **Keep the interim `pub-f247f516…r2.dev`** through the transition; disable at RAC
  retirement.
- **Approach: IaC-first.** Pulumi owns CF *resources* + Worker *bindings*; wrangler
  stays authoritative for Worker *code*. Stand up the HCCS copy via `pulumi up`,
  then cut over; keep prod (RAC/S3) live throughout, retire after green days.
- **Backend:** Pulumi local file backend committed to git, `PULUMI_CONFIG_PASSPHRASE`
  -encrypted (ctbk pattern) — `infra/state/`. (crashes' *batch* infra uses an S3
  backend; the CF stack follows ctbk for cross-project consistency.)

## Standup status (2026-09-11) — `pulumi up` GREEN
`infra/` stack `hccs` applied (11 created, 1 imported). Verified: `crashes.hccs.dev`
serves HTTPS 200 (cert provisioned), ranged CORS 206 with `allow-origin:*` + exposed
headers. Run the stack only via `infra/pul` (sets `CLOUDFLARE_API_TOKEN=$CF_HCCS_INFRA_TOKEN`);
bare `pulumi` picks up the RAC token from `.envrc` → 403.

- **hccs.dev zone id:** `584473ace73a57527f4c093c9e2a49f8`
- **Pulumi token:** `crashes-infra` (account: R2/D1/Workers Scripts Edit; zone hccs.dev:
  DNS Edit, Zone Read, Workers Routes Edit) → `.envrc` `CF_HCCS_INFRA_TOKEN`.
- **New HCCS D1 `database_id`s** (for the wrangler.tomls):
  `cells-s2` 5f3f02b6-4ff6-439d-be66-a9d1436c649b ·
  `tune` b9eea284-d436-4045-bb3b-c30ebf53f9b7 ·
  `crashes` 2960b2cd-4baa-42ab-aaeb-bf3867ea5433 ·
  `vehicles` 21091342-2c9e-4b69-bf11-2b4ec098e4c6 ·
  `occupants` 8fc968db-4a84-4bc2-8130-3359003a0ccc ·
  `pedestrians` f06cc3cc-e40e-4a6b-b1dd-64157a9fb6b6 ·
  `cmymc` 5afec3ab-91b7-4d1f-a34e-6e81f00c2e6b ·
  `njsp-crashes` d29fda93-ed68-4229-a2b9-da55460e80a1
- Next: data copy (map/og) → D1 export/import → worker redeploys → FE/write repoint.

## DNS facts (verified 2026-09-11)
- **`hccs.dev` = CF zone in HCCS.** Use it for all custom domains (data + workers).
- **`hudcostreets.org` DNS = Squarespace (ex-Google Domains), NOT Cloudflare or GCP.**
  `crashes.hudcostreets.org` is a CNAME → `nj-crashes.pages.dev`. The FE site domain
  **stays** — just re-CNAME it (in Squarespace DNS) to the new HCCS Pages project (no
  zone move). Don't put data/worker custom domains under `hudcostreets.org` (would
  need a full zone move).
- The two `.claude/`-config hostnames were **stale** (both NXDOMAIN):
  `nj-crashes-cells.hudcostreets.workers.dev`, `www.nj-crashes.com` — delete those refs.

### Custom-domain naming (under `hccs.dev`)
**All first-level** — CF Universal SSL only covers apex + `*.hccs.dev` (one label);
`*.crashes.hccs.dev` (two-deep) would need paid Advanced Cert Manager. So keep every
custom hostname one label deep:
- Data (R2): **`crashes.hccs.dev`**.
- cells+raw Worker: **`crashes-cells.hccs.dev`**.
- njsp D1 API Worker: **`crashes-api.hccs.dev`**.
- FE Pages: keep **`crashes.hudcostreets.org`** (re-CNAME to HCCS Pages).

## Current topology (what we're consolidating)
Three stores today, all effectively named `nj-crashes`:
1. **RAC R2** `nj-crashes` (`pub-170b5acc…r2.dev`, acct `0dcad`) — `raw/` + `cells/`.
   Read by cells-api Worker + FE raw-download. ✅ already copied → HCCS `crashes`.
2. **AWS S3** `nj-crashes` — `njdot/map/` + `og.jpg` (FE direct reads), **plus** the
   DVX cache / NJSP-internal parquets / batch-Pulumi state.
3. **Workers** `crashes-cells-api` (R2 `CELLS_BUCKET` + D1 `cells-s2`,`tune`) and
   `crashes-api` (D1), both in **RAC** `0dcad`. R2 + D1 are account-scoped.

Config funnels through one root: `NJC_S3` (`nj_crashes/paths.py`) + `R2_BUCKET`/
profile defaults (`njdot/cli/cells.py`, `scripts/mirror_*`), so the repoint is a
handful of edits.

## Scope
**IN — the FE/Worker public stack → canonical in HCCS:**
- R2 `crashes` bucket (imported), `crashes.hccs.dev` custom domain, CORS.
- D1 `cells-s2`, `tune` (recreated in HCCS).
- `raw/`, `cells/`, `njdot/map/`, `og.jpg` canonical in HCCS `crashes`.
- Workers `crashes-cells-api` (+ `crashes-api`) redeployed against HCCS.
- FE reads + write-side scripts repointed to `crashes.hccs.dev` / HCCS RW.

**OUT — deferred (heavier, tangled with AWS reproc infra):** the DVX cache
(`.dvc`/`.dvc-reproc`), NJSP-internal S3 parquets/dbs, batch/Pulumi state, and the
e2e test's public S3 fetch. These stay on AWS S3 for now.

## `infra/` layout (mirror ctbk)
```
infra/
  Pulumi.yaml            # name: crashes-infra; backend: file://./state
  Pulumi.hccs.yaml       # stack: HCCS acct (cloudflare_account_id secure)
  Pulumi.rac.yaml        # stack: import existing 0dcad resources (Phase 2, drift)
  __main__.py            # R2 bucket + custom domain + CORS + D1; workers documented
  requirements.txt       # pulumi, pulumi-cloudflare>=6.14
  state/                 # local backend, committed, encrypted
  README.md
```
`account_id = env CLOUDFLARE_ACCOUNT_ID or config.require_secret('cloudflare_account_id')`.
Run the `hccs` stack with an **HCCS-scoped** `CLOUDFLARE_API_TOKEN`.

### Resources (hccs stack)
- `cf.R2Bucket('crashes', import_='<hccs>/crashes/default', protect=True)` — adopt
  the bucket already created 2026-09-10.
- `cf.R2CustomDomain` — `crashes.hccs.dev` on the `hccs.dev` zone (creates the CNAME).
- `cf.R2BucketCors` — `GET,HEAD`; origins `*`; allow `Range,Authorization`; expose
  `Accept-Ranges,Content-Range,Content-Length,Content-Encoding,ETag` (playbook §3).
- `cf.D1Database` for **every** D1: `cells-s2`, `tune` (cells-api) + `njsp-crashes`
  and the njdot DBs (crashes-api). See **D1 migration strategy** below.
- `cf.R2ManagedDomain` — keep the interim `pub-f247f516…r2.dev` during transition;
  disable at RAC retirement.
- `cf.WorkersCustomDomain` — `crashes-cells.hccs.dev` (cells-api),
  `crashes-api.hccs.dev` (njsp API); first-level for Universal-SSL coverage.
  (Provider has `workers_custom_domain`.)
- Workers scripts: **documented, wrangler-deployed** (bindings reference the above).

## D1 migration strategy (cost-driven; 2026-09-11)

D1 bills **rows written incl. index rows** ($1/M over 50M/mo included, Workers Paid).
A naive full re-seed = **149M writes ≈ $99**. HCCS is on Workers Paid; **usage resets
on the 24th** (fresh 50M/window). RAC's allowance can't cover HCCS writes (separate
accounts) — but HCCS's window starts empty.

**Index audit (EXPLAIN vs `api/src/index.ts` queries):** of `crashes`'s 8 indexes,
only **2 are used** — `dt_severity` (main list/count, forced `INDEXED BY`) and
`cc_mc_severity_dt` (crash-detail `cc,mc`). Dead: `cc_severity_dt`, `crashes_if_dt`,
`severity_dt_cc_mc`, `severity_icc_dt`, `severity_ilat_ilon`, `ix_crashes_id`.
Child tables (`vehicles`/`occupants`/`pedestrians`) are only queried by `crash_id`,
so their `ix_*_id` (pandas `to_sql` auto-index on the `id` index) is dead too.

**Refactor (proper, benefits every rebuild + storage):**
- `njdot/cli/base.py` `CRASH_IDXS` → keep only `dt_severity` + `cc_mc_severity_dt`.
- `id INTEGER PRIMARY KEY` (rowid) on crashes/vehicles/occupants/pedestrians — needs
  explicit table DDL (pandas `to_sql` can't declare a PK; `sql.py:58`), which also
  removes the `ix_*_id` auto-index for free + gives fast id lookups. TFFP: rebuild
  a DB locally, assert schema (id PK, 2 crashes indexes) + EXPLAIN + row parity.
- Result: **149M → ~83M** writes (crashes 59→20M, occupants 45→30M, vehicles 37→25M).

**Seeding (transparent, ~$0):** derived DBs rebuilt in HCCS via `d1-import.sh`
(identical rows — not multi-GB SQL replay); `tune` votes via `wrangler d1 export`→
import. Split ~83M across **2 reset windows** (≤50M now + ≤50M after Sep 24) = **$0**.
E.g. window 1: occupants (30M) + crashes (20M); window 2: vehicles (25M) + the rest.

**Staging — keep RAC serving meanwhile:** each worker binds only its own account's
D1s, and the FE addresses each by its own base URL, so cut over **per worker** as its
DBs land: `cells-api` (+ R2 data) → HCCS now; `crashes-api` **stays on RAC** (its
RAC URL, RAC njdot D1s) until its 6 DBs are seeded in HCCS, then flip `VITE_API_URL`.

## Seed progress (2026-09-11/12)

**Window 1 seeded into HCCS D1 + verified** (trimmed schema — `id INTEGER PRIMARY KEY` + minimal indexes):
- `pedestrians` — 193,109 ✓
- `occupants` — 14,905,918 ✓
- `crashes` — 6,567,550 ✓ (2 indexes `cc_mc_severity_dt`,`dt_severity`; 3 writes/row confirmed)

`crashes.db` gotcha (fixed, commit `dc1d9213de7`): it was **stale — the OLD fat schema** (7 indexes, `id BIGINT`). Root cause: `www/public/njdot/crashes.db.dvc` has **no `git_dep` on the builder code**, so the index-trim commit (`bc7b53b8cdb`) never invalidated it (only dep `crashes.parquet` was unchanged). Rebuilt trimmed; `sql.py` `to_sql` gained `chunksize=100_000` (the wide 6.5M-row insert OOM'd a 61 GB box without it). **Gap-closer TODO:** give every `.db` `.dvc` a `git_dep` on its builder (`njdot/cli/base.py`, `nj_crashes/utils/sql.py`) so code changes invalidate them — same class as the missing D1-propagation edge.

Cost note: ~$8 over w1's free 50M — a killed fat-`crashes` attempt burned ~9.6M writes before the stale schema was caught.

**Operational how-to (for window 2 + cutover):**
- Devbox `e` = EC2 `i-06708b0d46a8ac2a4` ("ctbk", RAC acct, `m6g.4xlarge`), **STOPPED** 2026-09-12 (EBS preserved). Start: `env -u AWS_ACCESS_KEY_ID -u AWS_SECRET_ACCESS_KEY AWS_PROFILE=r aws ec2 start-instances --instance-ids i-06708b0d46a8ac2a4` (HCCS admin creds in `$hccs/.envrc` override `AWS_PROFILE`, so unset them for RAC-account ops — same fix as `ei`).
- wrangler needs **node ≥22** — `e` default node is 18; use nvm's v24: `export PATH="$HOME/.nvm/versions/node/v24.12.0/bin:$PATH"`.
- Seed cmd (HCCS creds via wrapper, no token in shell): `python3 infra/hccs-run bash api/scripts/d1-import.sh --inplace --full <db>` — runs from `e` where the `.db`s live.
- `e`'s `api/wrangler.toml` is **retargeted to HCCS `database_id`s but UNCOMMITTED** — a `grhh` on `e` reverts it, so redo the sed (HCCS ids in "New HCCS D1 database_id`s" above) after any reset before seeding.

**Window 2 (after Sep 24 reset):** `vehicles` (~25M) + `cmymc` + `njsp-crashes` for the **crashes-api** cutover. Then worker deploy → FE `VITE_API_URL` repoint → flip.

## cells-api cutover — DONE + LIVE (2026-09-12)

**First per-worker flip complete.** cells-api (map + `/raw`) now served from HCCS; RAC crashes-api untouched (still serves the njdot/njsp D1s until window 2).
- **Seeded to HCCS D1** (from RAC-parity sources, verified table-by-table): `cells-s2` (~8M writes; canonical `cells-s2.db` 3fa70b06 pulled from DVC — the worktree copy c803a6ea was a drifted non-canonical build), `tune` (32 votes, `wrangler d1 export` RAC → import HCCS).
- **Worker deployed** → `crashes-cells-api.hccs-ctbk.workers.dev`; `cells-api/wrangler.toml` retargeted (`bucket_name='crashes'`, HCCS `cells-s2`/`tune` ids).
- **Custom domain** `crashes-cells.hccs.dev` via Pulumi (`manage_worker_domains=true` + `deployed_workers=crashes-cells-api` gate, so crashes-api's domain waits for window 2).
- **FE repointed + deployed** (`www/deploy.sh` `VITE_CELLS_API_BASE` → `https://crashes-cells.hccs.dev`); a2a-verified drop-in (manifest/cells/raw byte-identical to RAC) and **CIC prod** (`crashes.hudcostreets.org`: map renders, `/v1/cells`→HCCS 200, `/raw` lists from HCCS R2).
- **Follow-ups:** (a) `TUNE_TOKEN` secret set on the HCCS worker (2026-09-12) — votes enabled; (b) the daily's `api/d1-import.dvc` still targets RAC, so HCCS `cells-s2` won't get daily deltas until the write-side repoint (#5) — low urgency (cells-s2 rarely changes); (c) retire RAC cells-api worker after green days.

## map → HCCS R2 — DONE (2026-09-12); og deferred

- **`njdot/map/`** (44 objects, 2.4 MB — county/muni geojson outlines + `v2/manifest.v2.json`; static, mtime 2026-05-17, no daily stage rebuilds it) copied RAC S3 → HCCS `crashes` R2 via `wrangler r2 object put`. `www/deploy.sh` + `www/dev-restart.sh` `VITE_MAP_BASE_URL` → `https://crashes.hccs.dev/njdot/map`. Deployed + CIC-verified prod: live bundle carries the HCCS base (0 S3 refs), `/c/hudson` fetched `crashes.hccs.dev/njdot/map/counties/09.geojson` 200, map renders.
- **`og.jpg` deferred** (copied to R2 already, but FE still reads S3): it's **daily-regenerated** (`og-image.dvc` re-uploads the homepage mosaic to S3 each run), so repointing reads to R2 without repointing the write would freeze it. Migrate og **read+write together** in the write-side batch (#5), once R2 S3-API creds exist.

## DVX cache → HCCS R2 (#4) — steps 1–3 DONE (2026-09-13); step 4 (daily flip) pending

RAC-retirement driver. Sizes were: `.dvc` (main) **6393 objs / 59.9 GiB**; `.dvc-reproc` **1642 objs**, **95% already in main** (only 79 reproc-unique stale-staging blobs).

**Decision: cache stays PUBLIC** (supports anonymous clone-and-`dvx pull`, no creds) — but on R2 that's cost-free (egress free; only ~$1/mo storage + Class-B ops past 10M/mo). It went in the **same public `crashes` bucket** under `.dvc` (exact parity with the old S3 layout; separate bucket bought nothing once public was required). *Correction to an earlier draft that recommended a private `crashes-dvc` bucket — that was moot once anonymous pull was a requirement.*

- **Step 1 ✓** `rclone copy racs3:nj-crashes/.dvc → hr2:crashes/.dvc` (via `infra/rclone-run`) — **6393 objs / 59.927 GiB, byte-exact** source=dest. (AWS's 100 GB/mo free egress ⇒ ~$0.)
- **Steps 2–3 ✓** `.dvc/config` gained `public` (http `https://crashes.hccs.dev/.dvc`, anonymous pull) + `r2` (`s3://crashes/.dvc` + endpoint, authenticated push); `core.remote` still `s3` (daily untouched). Verified: authenticated `dvx push -r r2` (0 to push, all present); **anonymous `dvx pull` with all creds stripped** → correct md5. (`dvx push -r r2` also flagged 2 pre-existing orphan blobs `e3c72d25`,`3863ad0d` — referenced by some `.dvc` but never in the S3 source either; audit later.)
- **Creds:** `R2_HCCS_RW_*` in `.envrc` (token = R2 Object R&W on `crashes`, verified); wrappers `infra/r2-run` (aws/boto3/dvx) + `infra/rclone-run` (dual-remote rclone) inject them with no secret in argv/global config. GH Actions secrets `R2_HCCS_RW_ACCESS_KEY_ID`/`SECRET` set for CI.

**Step 4 (daily-CI write-side flip = #5) — edits done, CI smoke-test pending (2026-09-13):**
Audit resolved the "mixed-cred hazard": once the cache + the whole `NJC_S3` surface are on R2, **every** S3 op in the daily targets R2, so the daily uses **R2-only `AWS_*`** — no per-command mixing. `CLOUDFLARE_*` stays RAC (d1-import → RAC D1, deploy → RAC Pages; separate cred).
- **Migrated S3→R2** (`crashes` bucket): `.dvc` cache (60 GiB ✓), `njsp/` (9 objs ✓), `njdot/data/` (123 objs / 7.5 GiB ✓), `og.jpg` (✓). All byte/count parity.
- **`.dvc/config`:** `core.remote` → `public` (anonymous pull default).
- **`daily.yml`:** `AWS_*` → `R2_HCCS_RW_*` secrets + `AWS_ENDPOINT_URL`=R2 + `AWS_DEFAULT_REGION=auto` + `NJC_S3=s3://crashes`; `$DVX` gained `-r r2`.
- **og:** write follows `NJC_S3` → R2 automatically; FE + `_middleware.ts` og reads → `crashes.hccs.dev/og.jpg`.
- **Not touched (deliberate):** `api/d1-import.dvc` still → RAC D1 (D1 cutover is window-2); `deploy.dvc` still → RAC Pages (Pages cutover with the dev-env effort). `og-image.sh`/`paths.py` keep `s3://nj-crashes` *defaults* (daily overrides via `NJC_S3`); update when RAC fully retired.
- **DONE + validated (2026-09-13):** full daily dispatch [`34762480139`] green on the R2 flip. All R2 paths verified — public-http `dvx pull` in CI ✓, `dvx push -r r2` ✓, aws-cli→R2 ✓, boto3(`s3.py`)→R2 ✓; prod og:image (normal + crawler/middleware) → `crashes.hccs.dev/og.jpg` serving 200. (A first `targets=og-image` smoke-test failed — isolation starved the screenshot of homepage data, unrelated to R2; the full run has all stages. The quiet full run pushed no new blobs / skipped og because crash-log output was byte-identical — correct.)
- **Remaining:** leave RAC S3 `.dvc` a few green days, then drop it + `.dvc-reproc`/`njsp`/`njdot/data`. `api/d1-import.dvc` → RAC D1 and `deploy.dvc` → RAC Pages still, pending the D1 (window-2) and Pages/dev-env cutovers.

## Pages + dev standup (2026-09-13) — FE on HCCS; last-mile is 2 user actions

**Live now:**
- HCCS Pages projects `crashes` (prod) + `crashes-dev` (dev), direct-upload (wrangler pages deploy; `--force` needed locally to bypass the delegation scan that trips on the repo `.venv`, not in CI).
- **`dev.crashes.hccs.dev`** serves the app (nested Pages cert — free; qr proved nested works). Points at **prod BE by default** (cells `crashes-cells.hccs.dev`, api RAC, data `crashes-data.hccs.dev`) — the "dev = code tier" model.
- **`crashes.hccs.dev`** now serves the **prod FE** (Pages), CIC-verified (map + plots render). Data moved off it → **`crashes-data.hccs.dev`** (R2, one-label; the FE keeps the short name because Pages issues its own cert).
- Live prod `crashes.hudcostreets.org` (still RAC `nj-crashes` Pages) redeployed to reference `crashes-data` — verified, so freeing `crashes.hccs.dev` didn't break it.

**Domain map:** `crashes.hccs.dev`=prod FE · `dev.crashes.hccs.dev`=dev FE · `crashes-data.hccs.dev`=R2 data (+dvx pull) · `crashes-cells`/`crashes-api`=workers.

**Last mile (2 user actions):**
1. **Keep `crashes.hccs.dev` fresh via the daily** — `deploy.dvc` must also deploy HCCS `crashes`, which needs **`CF_HCCS_INFRA_TOKEN` as a GH Actions secret** (CI has no `.envrc` for `hccs-run`). Then `deploy.sh` deploys both RAC `nj-crashes` (keeps hudcostreets fresh) + HCCS `crashes` until hudcostreets flips.
2. **hudcostreets → HCCS ✓ (2026-09-13)** — CNAME re-pointed to `crashes.pages.dev` in Squarespace DNS (user, via passkey), then `crashes.hudcostreets.org` removed from RAC `nj-crashes` Pages → HCCS `crashes` validated + went active. **Handoff blip ~2m25s** (16:38:11 RAC release → 16:40:36 HCCS active; HTTP 409 in between): CF forbids the hostname being active on two Pages projects, so HCCS can't pre-warm — the gap is unavoidable. `crashes.hccs.dev` unaffected throughout. RAC `nj-crashes` now has **zero custom domains** (still reachable at `nj-crashes.pages.dev`; project not yet deleted).
   - **RAC `nj-crashes` deploy line dropped from `www/deploy.sh` (2026-09-13)** — HCCS `crashes` is now the sole Pages deploy (serves both hostnames). RAC `nj-crashes` project kept (stale deploy = rollback target); delete at RAC account retirement.
   - **Default/canonical domain flipped → `crashes.hccs.dev` everywhere (2026-09-13):** `www/src/site.ts` (`domain`), `www/index.html` (`og:url`), `www/functions/_middleware.ts` (`SITE_URL`), `www/src/lib/useDomainToggle.ts` (`PROD_ORIGIN`), `nj_crashes/utils/__init__.py` (`SITE`, used for `/c/…` links in Slack/Bluesky posts). **NOT changed:** the Bluesky handle `@crashes.hudcostreets.org` (`njsp/cli/bsky/*`) — it's a domain-verified account identity, not a link.

**Dev backend (2026-09-26):** `crashes-cells-api-dev` / `crashes-api-dev` (`[env.dev]` in each `wrangler.toml`; `pnpm deploy:dev`) serve at `crashes-cells-dev.hccs.dev` / `crashes-api-dev.hccs.dev` (first-level, so Universal SSL covers them; domains via `infra/` `WORKER_DOMAINS`). They run new worker code against the prod data (read-only; no `TUNE_TOKEN`, so no tune votes). `www/deploy.sh dev` builds against them and deploys `crashes-dev` (`dev.crashes.hccs.dev`).

**Deferred polish:** dev-binding *override* (point dev at standalone dev D1/R2 when testing pyramids/schemas); IaC-import the Pages projects/domains into Pulumi (currently API/wrangler-managed).

## Cutover sequence (prod stays live)
1. **Finish the data copy:** `njdot/map/` + `og.jpg` (AWS S3 → HCCS `crashes`;
   cross-account, RAC/AWS-read + HCCS-RW). `raw/`+`cells/` already parity-verified.
2. **`pulumi up --stack hccs`:** bucket (import) + `crashes.hccs.dev` + CORS + D1s.
   Verify `https://crashes.hccs.dev/<key>` GET 200 + CORS headers.
3. **Redeploy Workers against HCCS:** `crashes-cells-api` (+ `crashes-api`) via
   wrangler with HCCS token/account; `wrangler.toml` `bucket_name='crashes'` +
   new D1 `database_id`s from Pulumi outputs. Re-import `cells-s2` (from
   `cells-s2.db` via `d1-import.sh cells-s2`); `tune` starts empty (or export/import
   votes — see open Qs). New worker URLs → `crashes-cells-api.<hccs>.workers.dev`.
4. **Repoint FE** (`www/deploy.sh` + `config.ts`/`api.ts` defaults):
   `MAP_BASE_URL`, `RAW_PUBLIC_BASE_URL`, og URLs → `https://crashes.hccs.dev`;
   `VITE_CELLS_API_BASE`/`VITE_API_URL` → the HCCS worker URLs. HEAD-503 check for
   the ~280 MB map parquets (playbook §6: keep ranged reads, pass known byteLength).
5. **Repoint writes → HCCS RW:** `NJC_S3` + `R2_BUCKET`/profile defaults so
   `cells push`, `mirror_*`, `njdot map sync`, `og-image.sh` write HCCS `crashes`.
6. **CI:** `daily.yml` / `www/deploy.sh` / cells-api deploy → HCCS account/token for
   the moved Workers + Pages (keep AWS `AWS_*` secrets for the still-on-S3 DVX cache).
7. **Verify + retire:** re-sync to catch drift, deploy, watch CI green, **CIC prod**
   (network panel: blobs from `crashes.hccs.dev`, GET 200, no 503). Leave RAC R2 +
   S3 public blobs intact a few green days, then retire.

## GHA
Add `.github/workflows/infra.yml` reusing `Open-Athena/pulumi/.github/workflows/pulumi.yml@v1`
(PR = preview, push = up), `working-directory: infra`. Secrets: `PULUMI_CONFIG_PASSPHRASE`
+ an HCCS-scoped `CLOUDFLARE_API_TOKEN`. Optional `infra-drift.yml` (ctbk has one).

## Also repoint (config, not data)
- `.claude/hooks/auto-approve.yml` + `.claude/settings.local.json` hardcode the old
  host/bucket (`nj-crashes.s3.amazonaws.com`, `pub-170b5acc…`, `s3://nj-crashes/…`,
  worker/pages names) — update the AA rules post-cutover.
- `www/dist/*` embeds old URLs but is a `pnpm build` output — regenerates, no manual edit.

## Resolved (was open questions)
1. **`crashes-api` too?** ✅ Yes — move both Workers + all D1s (full consolidation).
2. **`tune` votes:** ✅ export/import (transparent); same for the other D1s.
3. **`rac` import stack:** ✅ skip — RAC is retired (deleted) after cutover.
4. **Managed r2.dev domain:** ✅ keep during transition, disable at retirement.
5. **Mystery hostnames:** ✅ both stale (NXDOMAIN) — delete the `.claude/` refs. Custom
   domains go under `hccs.dev`; FE stays `crashes.hudcostreets.org` (Google DNS).
