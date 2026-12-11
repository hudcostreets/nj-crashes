# One data browser: every file behind the site, at its own name

Supersedes the browsing parts of `data-sources-page.md` and `primary-source-mirrors.md`.

## Goal

Every file the site keeps or reads is browsable, previewable and downloadable at a stable, readable URL, and every view on the site links to the file(s) it's drawn from. READMEs add explanation on top; they don't decide what's visible.

## Today

| | `/raw` | `/files` |
|---|---|---|
| Viewer | Bespoke (`www/src/raw/`, ~1,100 lines) | `@rdub/file-tree`, pinned to an old build, most viewers not wired up, titled "PoC" |
| API | `/v1/raw/*` | `/v1/files/*` |
| Shows | R2 `raw/` prefix | Same R2 `raw/` prefix |

Two UIs over one prefix, and that prefix is a hand-maintained **copy** of part of what DVX already stores: `scripts/mirror_{bulk,fields,raw_readmes,njsp_pdfs}_to_r2.*` and `publish_processed.py` each copy a hardcoded list. Anything not on a list is invisible, including files the homepage is drawn from (`ymccmc`, `cmymc.db`, the 2023–2025 `aashto_supplemented_*` tables).

DVX already tracks all of it: 1,391 outputs, 12.5 GB, 168 with the command that built them.

## Design

### The tree is the DVX tree

A manifest, generated from the repo's `.dvc` files, maps each path to its current content hash:

```jsonc
{
  "commit": "…",
  "files": {
    "njdot/data/crashes.parquet": {
      "md5": "1211e215…", "size": 347010864, "rows": 6567550,
      "cmd": "njdot compute pqt -t crashes",
      "deps": ["njdot/data/2001/NewJersey2001Accidents.pqt", "…"]
    }
  }
}
```

- `.dir` outputs expand to their member files.
- Git-tracked docs that belong in the tree (`**/README.md` under data dirs, `njdot/data/fields/*`, `codes.json`) are included from an allowlist, and stored in R2 by hash like everything else.
- `rows`: from the parquet footer / SQLite / a CSV line count, cached by md5, so only new content is ever counted.
- Written by a DVX side-effect stage at the end of the daily, so the tree always matches the deployed data.

### Readable URLs for people, hash URLs for code

The manifest is public, so anything that has it can go straight to the bytes.

| Reader | URL | Why |
|---|---|---|
| The site's own code (viewer, `/sql`, plots) | Hash, from the manifest: `crashes-data.hccs.dev/.dvc/files/md5/…` | No Worker in the path, and the content can never change, so it can be cached forever |
| People, `curl`, notebooks, READMEs | Name, via the Worker: `…/njdot/data/crashes.parquet` | Stable, always current, saves under its own name |

Measured 2026-12-11 (one location, 5 runs each, different files): a 64 KB range read took 101-121 ms by hash and 183-265 ms through the Worker. A full 3.6 MB download was the same either way, ~0.21 s. Range reads are what the viewer and DuckDB do, several per page, so this is where it matters.

- **By name**: streamed, with `ETag: <md5>`, `Cache-Control: no-cache`, and `Range` support. Not a redirect to the hash URL: that costs a second round trip, and browsers would save the file as `7e72cacb…`.
- **By hash**: currently sent with no `Cache-Control`, and `cf-cache-status: DYNAMIC`, i.e. not cached by Cloudflare either. Add a cache rule in Pulumi for `/.dvc/files/md5/*` (immutable, 1 year; objects over 512 MB aren't cacheable below an Enterprise plan), then measure again.
- The file page shows both, the hash one as "permanent link".

This also fixes a bug hit on 2026-12-11: the API marks by-name responses `immutable` for 24h, so a replaced file shows stale (and potentially mixed old/new) bytes.

### One UI

`/files/*`, on current `@rdub/file-tree`, with a `ManifestStore` (its `Store` interface: `list` + `get` + `getUrl`). `/raw/*` redirects to the same path under `/files/`; `/v1/raw/get` keeps working, since its URLs have been shared.

Nothing in either browser gets lost:

| Feature | `/raw` | `/files` today | Current file-tree |
|---|---|---|---|
| READMEs in listings | ✓ above the listing | ✗ supported, but we never passed a markdown renderer | ✓ below the listing; also inside zips |
| Filter with `*` / `?`, kept in the URL | ✓ | Not kept in the URL | ✓ with `usePersistedState` |
| Zip contents, preview of large entries | ✓ | ✓ | ✓, plus tar |
| CSV as a table | ✓ | ✗ | ✓ with `csvRenderer` |
| CSV table ↔ raw text switch | ✓ | ✗ | **✗ add** |
| Parquet, incl. zstd | Snappy only | Snappy only | ✓ |
| "Open in SQL" | ✓ | ✗ | ✓ with `viewerActions` |
| PDF | ✓ | ✓ | ✓ |
| SQLite, JSON, notebooks, images | ✗ | Images only | ✓ |
| Folder sizes, treemap, ⌘K path search | ✗ | ✗ | ✓ given a tree source (the manifest) |
| Row counts, expandable previews | ✗ | ✗ | **✗ add** |
| README above the listing | ✓ | ✗ | **✗ add as an option** |
| Page titles | ✓ | ✗ | Ours to set |

The three "add"s are in `file-tree/specs/listing-row-details.md`. Each feature gets an e2e check before `/raw` is retired.

Per file page: preview, row count, download, permanent link, "open in SQL", and **provenance**: the command that built it, its inputs, and what's built from it, all links. That's the `.dvc` metadata, so it needs no upkeep.

### From every view to its data

- Each plot/table/map gets a "data" link to its file(s). Declared next to the fetch, and a test asserts each target is in the manifest.
- ⌘K searches file paths from any page.

## Queries: API for common questions, SQL for the rest

"Pedestrian/cyclist crashes in Glassboro, with weather" shouldn't need a 1,300-character SQL link. `/njdot/crashes` filters only by place and end date today. Add `from`/`to`, victim type, severity, weather, light, and put the same filters on the place pages' crash list, with the state in the URL: `/c/gloucester/glassboro?victims=pc&weather=rain`. D1-backed: fast, works on phones, shareable, downloadable as CSV.

Keep `/sql` (DuckDB-WASM) for open-ended questions. It runs on the visitor's machine, so arbitrary SQL costs us nothing and can't overload D1; exposing arbitrary SQL through a Worker would mean building quotas and timeouts to get back to the same place.

## Prerequisites

- **Birth dates.** `drivers.parquet` / `pedestrians.parquet` have `dob` (2001–2020); `publish_processed.py` swaps it for `age` in its copies. Move that into `njdot/{drivers,pedestrians}.py`, so the canonical tables are publishable as they are, and rerun the affected stages on Batch. NJDOT's own yearly files stay as published.
- **`cells-api` on `main` can't be deployed** until the map branch merges. Land this on that branch, or make it a separate Worker (cleaner: file serving and map cells are unrelated).

## Then delete

`www/src/raw/`, `/v1/raw/{list,zip-entries,zip-entry}`, the four mirror scripts, `publish_processed.py` + `njdot/processed/publish.dvc`, and (after a check for outside links) the duplicate `raw/` objects in R2.

## Phases

1. `age` into the pipeline (Batch).
2. Manifest stage + by-name serving.
3. `/files` on current file-tree; `/raw` redirects; delete the old browser and copies.
4. "data" links on every view; ⌘K.
5. Crash-list filters.

1, 2 and 5 are independent of each other.
