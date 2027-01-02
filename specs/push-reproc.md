# Rebuild exactly what's stale, on every push

Every push to `main` should rebuild the stages whose recorded inputs changed, plus everything downstream of them, on the right compute, and land the results on `main`. The daily shrinks to "fetch, then rebuild whatever is stale".

Depends on dvx `specs/status-metadata-only.md` (`dvx status -m --json`: the stale set from `.dvc` files alone) and, for the prod-facing stages below, dvx `specs/explicit-only-stages.md`.

## Today

- **The daily hand-lists its stages** (`.github/workflows/daily.yml`, 18 `$DVX <target>` steps). A stage not in the list never runs on its own.
- **Roads and cells aren't in it.** The cells landing (`63e351237a`, 2026-12-31) removed the cells steps, and `njdot/data/crashes_geocode_backfill.parquet` went with them. Its inputs (crash log, NJSP↔NJDOT match) change several times a day, so it is stale on `main` within hours of any rebuild.
- **Batch jobs are submitted by hand** (`batch/submit`), and `batch/entrypoint.sh` pushes results to a `reproc-results/<ts>` branch, from which `.dvc`s get copied to `main` by hand (2027-01-01: 8 of the 9).
- **Nothing reports staleness.** On the GHA checkout `dvx status` says `Missing: 1445` (it needs the data present); see the dvx spec.

## Design

### Planner (GHA)

Workflow `plan.yml`, triggered by push to `main`, `workflow_dispatch`, and at the end of any run that pushed (below). `concurrency: {group: main-writers, cancel-in-progress: false}`; the daily moves into the same group, so two writers never race on `main`.

1. Check out `main` (shallow is enough).
2. `dvx status -m --json` → stale + transitive stages.
3. Drop `fetch:` stages (they run on their schedule, from the daily) and `explicit: true` stages (below).
4. Route each remaining stage: `batch` if its `.dvc` says `runner: batch` (dvx spec §3), else `gha`.
5. Run the `gha` stages whose stale ancestors are all `gha`: `dvx run --commit --push each -r r2 <targets>` in this job (dvx orders them and skips anything fresh).
6. If any `batch` stages are stale and no auto Batch job is already running (`aws batch list-jobs`, name prefix `nj-crashes-auto-`), submit one job with all of them. `gha` stages downstream of a `batch` stage wait for the next plan.
7. Write the plan (stage, reason, runner, action) to the job summary.

No path filter on the push trigger: step 2 takes seconds and a push that changes nothing stale is a no-op.

### Batch results land on `main`

`batch/entrypoint.sh` gets a `RESULTS_BRANCH=main` mode: after the run, commit the regenerated `.dvc`s as one commit, `git pull --rebase` onto `main`, push, retry on a lost race (a few times, with backoff). A Batch job only rewrites its own stages' `.dvc`s, and step 6 never submits a stage that's already in flight, so rebases shouldn't conflict; if one does, push to `reproc-results/<ts>` as today and fail loudly.

Then the job dispatches `plan.yml`, so the `gha` stages it unblocked run next.

### Loop and termination

Each run that pushes dispatches the planner once at the end; a plan with nothing stale pushes nothing and dispatches nothing. Use an explicit `workflow_dispatch` rather than relying on push events from bot commits (those depend on which token pushed).

### Which compute

- **GHA runner** (public repo: free; 4 vCPU, 16 GB RAM, ~14 GB disk): everything the daily runs today, plus the geocode backfill (~2 min incl. pulling `crashes.parquet`).
- **Batch** (`nj-crashes-reproc`, 16 vCPU / 64 GB, Fargate Spot): roads, recovered points, cells raw / SLD / DB / pyramid, the `aashto_db_*` and `*.db` builds, `crashes.parquet` and its siblings. Label each with `runner: batch`; `resources.mem_gb` > 12 is a good first cut.
- **Cloudflare Workers**: triggers only (`njsp-snapshot` already dispatches the daily).
- **AWS Lambda**: not now. It could take mid-size stages (10 GB, 15 min, the Batch image works as a Lambda image) with faster startup than Fargate, but that's a third executor to maintain; revisit if Batch startup latency matters.

### Cost guard

Batch submissions from step 6 go through a GHA environment `batch` with a required reviewer: the plan job pauses until someone approves. Relax this once the planner has run for a while and the spend watch (`.github/scripts/cloud-spend.py`) shows what it costs.

### Side-effect stages

They're stages like any other: stale exactly when their inputs changed. Policy per stage:

| Stage | Runs |
|---|---|
| `www/deploy.dvc`, `www/og-image.dvc`, `api/d1-import.dvc`, `njsp/data/slack_post.dvc`, `njsp/data/harmonize.dvc` | automatically (the daily runs them today) |
| `data/cells/promote.dvc` (D1 cells import + manifest switch) | `explicit: true`; by hand or an approved dispatch |
| `cells-api/deploy.dvc` (`wrangler deploy`; must not skew against the www client) | `explicit: true` |
| `njdot/processed/publish.dvc`, `www/public/njdot/map_sync.dvc` | decide on first plan |

`explicit` stages still show in the plan summary ("prod behind: N deps changed") so they don't drift silently.

### The daily

Becomes: fetch stages (`refresh.dvc`, FBI fetches, `summaries.dvc`) → the same plan-and-run steps as `plan.yml` (call it as a reusable workflow). The hand-listed steps go away in phase 3.

## Phases

1. **Report only.** `plan.yml` runs steps 1–4 and 7 on every push and after the daily; posts the plan to the job summary and, when anything is stale, to the CI Slack channel. Triage the first plan's list (known on 2027-01-01: the geocode backfill, `cells-api/deploy`, `promote`, `county-city-codes`, `muni_codes`, `publish`, `cc2mc2mn`, `map_sync`): each gets run, gets its deps fixed, or gets `explicit: true`.
2. **Run `gha` stages.** Steps 5 and the end-of-run dispatch. The daily keeps its list for now; both share the concurrency group.
3. **Batch**, behind the `batch` environment: step 6 and the `main` landing mode. Drop the daily's hand-listed steps.
4. Relax the approval once costs are known.

## Dep hygiene

With this in place, the declared deps are the whole contract:
- **Missing deps** mean silent missed rebuilds. The periodic full reproc (byte-diff against `main`) stays the check for them.
- **Over-broad deps** only cost a rerun of that one stage: identical output doesn't propagate. Narrow them where the rerun is expensive or frequent (e.g. the backfill reads all of the crash log but only uses records matched to NJDOT crashes without coordinates).
- **`git_deps`** cover a stage's own script, not the helpers it imports or library versions, so a library bump doesn't trigger anything. Add shared modules to `git_deps` where a change should rebuild.
- **Determinism**: a stage that doesn't reproduce its bytes makes everything downstream rerun on every plan. Known nondeterministic stages should be fixed or flagged before phase 2.
