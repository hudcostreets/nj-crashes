#!/usr/bin/env bash
# Import local SQLite databases into D1.
#
# Modes:
#   remote   — staging-swap workflow (default): create fresh staging D1,
#              import, verify, atomic binding swap via `wrangler.toml`
#              edit + `wrangler deploy`. Zero-downtime; mutates
#              `wrangler.toml` (must be committed). Always full import.
#   local    — `wrangler dev` local D1; direct DROP+CREATE+INSERT.
#   inplace  — remote, existing binding. Default uses exact-diff against
#              the prior `.db` (fetched via DVC md5 from local cache or
#              the public remote) so write volume tracks actual deltas. Pass `--full`
#              to force DROP+CREATE+INSERT (escape hatch for schema
#              changes or recovery). Without a stamped prior md5 (or its
#              `.db`), it falls back to a full import, unless `--diff-only`
#              (exit instead). `--dry-run` computes the diffs, prints their
#              delete/upsert counts and writes nothing (implies `--diff-only`).
#
# `--tables-prefix P` (cells-s2 only, with --inplace or --local): import a
# fresh, *versioned* table set — `cells_s2_l{N}` is renamed `P{N}` in the
# dump stream — alongside the live one, which isn't touched. No drop, no diff;
# `CREATE TABLE` fails if the set already exists. The worker switches to it
# when a manifest names it (`njdot compute cells push -d P`). See
# specs/cells-immutable-keys.md § D1, specs/cells-d1-years.md.
#
# Usage:
#   bash scripts/d1-import.sh --local            [db_name ...]
#   bash scripts/d1-import.sh --inplace          [db_name ...]   # exact diff
#   bash scripts/d1-import.sh --inplace --full   [db_name ...]   # full re-import
#   bash scripts/d1-import.sh --inplace --dry-run [db_name ...]  # diff counts only
#   bash scripts/d1-import.sh --inplace --tables-prefix cells_s2_<v>_l cells-s2
#   bash scripts/d1-import.sh                    [db_name ...]   # remote, staging
set -euo pipefail
# Absolute path to this script's dir, resolved BEFORE the cd below — later
# references (dump-compat.py, d1-diff.py) must not re-derive from `$0`, which
# is relative to the original CWD and breaks once we cd.
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR/.."

MODE="remote"
FULL=0
DIFF_ONLY=0
DRY_RUN=0
TABLES_PREFIX=""
while [[ $# -gt 0 ]]; do
    case "$1" in
        --local)   MODE="local";   shift ;;
        --inplace) MODE="inplace"; shift ;;
        --full)    FULL=1;         shift ;;
        --diff-only) DIFF_ONLY=1;  shift ;;
        --dry-run) DRY_RUN=1; DIFF_ONLY=1; shift ;;
        --tables-prefix) TABLES_PREFIX="$2"; shift 2 ;;
        --) shift; break ;;
        -*)
            echo "Unknown flag: $1" >&2
            exit 2
            ;;
        *) break ;;
    esac
done

if [[ ( "$DIFF_ONLY" -eq 1 || "$DRY_RUN" -eq 1 ) && ( "$MODE" != "inplace" || "$FULL" -eq 1 ) ]]; then
    echo "--diff-only / --dry-run need --inplace (exact diff), without --full" >&2
    exit 2
fi
WWW="../www/public"
CHUNK_DIR="tmp/chunks"
CHUNK_SIZE=200000
SMALL_THRESHOLD=$((50 * 1024 * 1024))  # 50MB
DVC_CACHE=".dvc/cache/files/md5"
# Public read of the DVX cache (HCCS R2 `crashes`, the `public` remote): no creds.
DVC_PUBLIC_PREFIX="https://crashes-data.hccs.dev/.dvc/files/md5"
# Universal natural-key columns (cmymc-style dims + njsp-crashes id/dt +
# cells cellid). The exact-diff picks whichever are present per table.
NATURAL_KEYS=(cc mc y m condition id dt cellid)

declare -A DB_MAP=(
    [crashes]="$WWW/njdot/crashes.db"
    [vehicles]="$WWW/njdot/vehicles.db"
    [occupants]="$WWW/njdot/occupants.db"
    [pedestrians]="$WWW/njdot/pedestrians.db"
    [cmymc]="$WWW/njdot/cmymc.db"
    [njsp-crashes]="$WWW/njsp/crashes.db"
    [cells-s2]="../data/cells/cells-s2.db"
)

# Binding names in wrangler.toml, keyed by db_name
declare -A BINDING_MAP=(
    [crashes]="CRASHES_DB"
    [vehicles]="VEHICLES_DB"
    [occupants]="OCCUPANTS_DB"
    [pedestrians]="PEDESTRIANS_DB"
    [cmymc]="CMYMC_DB"
    [njsp-crashes]="NJSP_CRASHES_DB"
    [cells-s2]="CELLS_S2_DB"
)

requested=("$@")

# The fixed table-name prefix in `cells-s2.db` that `--tables-prefix` renames.
CELLS_TABLE_PREFIX="cells_s2_l"
if [[ -n "$TABLES_PREFIX" ]]; then
    if [[ "$MODE" == "remote" || "$FULL" -eq 1 ]]; then
        echo "--tables-prefix needs --inplace or --local (and not --full)" >&2
        exit 2
    fi
    # A fresh table set has nothing to diff against, so it would write for real.
    if [[ "$DIFF_ONLY" -eq 1 ]]; then
        echo "--tables-prefix can't take --diff-only / --dry-run (it imports a new table set; nothing to diff)" >&2
        exit 2
    fi
    if [[ "${requested[*]:-}" != "cells-s2" ]]; then
        echo "--tables-prefix only applies to cells-s2 (got: ${requested[*]:-<all>})" >&2
        exit 2
    fi
    if [[ ! "$TABLES_PREFIX" =~ ^[A-Za-z_][A-Za-z0-9_]*$ || "$TABLES_PREFIX" == "$CELLS_TABLE_PREFIX" ]]; then
        echo "--tables-prefix must be an SQL identifier other than $CELLS_TABLE_PREFIX (got: $TABLES_PREFIX)" >&2
        exit 2
    fi
fi

# Rename `cells_s2_l{N}` → `$TABLES_PREFIX{N}` in a .schema / INSERT stream
# (identity without --tables-prefix). Anchored at line start, so it can only
# touch the statement's table name, never data.
rewrite_tables() {
    if [[ -z "$TABLES_PREFIX" ]]; then
        cat
    else
        sed -E "s/^(CREATE TABLE|INSERT INTO) \"?${CELLS_TABLE_PREFIX}([0-9]+)\"?/\1 ${TABLES_PREFIX}\2/"
    fi
}

# The name a local table has in D1 (see `rewrite_tables`).
target_table() {
    echo "$1" | rewrite_tables_name
}
rewrite_tables_name() {
    if [[ -z "$TABLES_PREFIX" ]]; then
        cat
    else
        sed -E "s/^${CELLS_TABLE_PREFIX}([0-9]+)$/${TABLES_PREFIX}\1/"
    fi
}

wrangler_exec() {
    local db_name="$1" file="$2"
    if [[ "$MODE" == "local" ]]; then
        npx wrangler d1 execute "$db_name" --local --file="$file"
    else
        npx wrangler d1 execute "$db_name" --remote --file="$file"
    fi
}

drop_tables() {
    local db_name="$1" local_path="$2"
    local tables
    tables=$(sqlite3 "$local_path" ".tables")
    if [[ -z "$tables" ]]; then return; fi
    local drop_file="$CHUNK_DIR/${db_name}_drop.sql"
    : > "$drop_file"
    for t in $tables; do
        echo "DROP TABLE IF EXISTS \"$t\";" >> "$drop_file"
    done
    echo "  Dropping existing tables..."
    wrangler_exec "$db_name" "$drop_file"
    rm -f "$drop_file"
}

import_data() {
    local db_name="$1" local_path="$2"
    local file_size
    file_size=$(stat -f%z "$local_path" 2>/dev/null || stat -c%s "$local_path")

    # Schema first (handles multi-line CREATE statements)
    local schema_file="$CHUNK_DIR/${db_name}_schema.sql"
    sqlite3 "$local_path" .schema | rewrite_tables > "$schema_file"
    echo "  Importing schema..."
    wrangler_exec "$db_name" "$schema_file"
    rm -f "$schema_file"

    # Dump INSERT statements
    local inserts_file="$CHUNK_DIR/${db_name}_inserts.sql"
    echo "  Dumping INSERT statements..."
    sqlite3 "$local_path" .dump | python3 "$SCRIPT_DIR/dump-compat.py" | grep '^INSERT ' | rewrite_tables > "$inserts_file"

    local insert_lines
    insert_lines=$(wc -l < "$inserts_file")

    if [[ $file_size -lt $SMALL_THRESHOLD ]]; then
        echo "  Importing $insert_lines statements..."
        wrangler_exec "$db_name" "$inserts_file"
        rm -f "$inserts_file"
    else
        local num_chunks=$(( (insert_lines + CHUNK_SIZE - 1) / CHUNK_SIZE ))
        echo "  $insert_lines INSERT statements → $num_chunks chunks"
        split -l "$CHUNK_SIZE" "$inserts_file" "$CHUNK_DIR/${db_name}_chunk_"
        rm -f "$inserts_file"

        local i=0
        for chunk_file in "$CHUNK_DIR/${db_name}_chunk_"*; do
            i=$((i + 1))
            local chunk_lines
            chunk_lines=$(wc -l < "$chunk_file")
            echo "  Chunk $i/$num_chunks ($chunk_lines statements)..."
            wrangler_exec "$db_name" "$chunk_file"
            rm -f "$chunk_file"
        done
    fi
}

write_metadata() {
    local db_name="$1" local_path="$2"
    local md5
    md5=$(md5sum "$local_path" 2>/dev/null | cut -d' ' -f1 || md5 -q "$local_path")
    local ts
    ts=$(date -u +%Y-%m-%dT%H:%M:%SZ)
    local meta_file="$CHUNK_DIR/${db_name}_metadata.sql"
    cat > "$meta_file" <<SQL
CREATE TABLE IF NOT EXISTS _metadata (source_md5 TEXT, imported_at TEXT, source_path TEXT);
DELETE FROM _metadata;
INSERT INTO _metadata VALUES ('$md5', '$ts', '$local_path');
SQL
    echo "  Writing _metadata (md5=$md5)..."
    wrangler_exec "$db_name" "$meta_file"
    rm -f "$meta_file"
}

# Get row count from a local .db file for a given table
local_row_count() {
    local db_path="$1" table="$2"
    sqlite3 "$db_path" "SELECT count(*) FROM \"$table\";"
}

# Get row count from a D1 database for a given table
d1_row_count() {
    local db_name="$1" table="$2"
    local flag="--remote"
    if [[ "$MODE" == "local" ]]; then flag="--local"; fi
    npx wrangler d1 execute "$db_name" $flag \
        --command="SELECT count(*) as n FROM \"$table\";" --json 2>/dev/null \
        | python3 -c "import json,sys; print(json.load(sys.stdin)[0]['results'][0]['n'])"
}

verify_import() {
    local db_name="$1" local_path="$2"
    echo "  Verifying row counts..."
    local tables
    tables=$(sqlite3 "$local_path" ".tables")
    local ok=true
    for t in $tables; do
        local expected actual
        expected=$(local_row_count "$local_path" "$t")
        actual=$(d1_row_count "$db_name" "$(target_table "$t")")
        if [[ "$expected" != "$actual" ]]; then
            echo "  MISMATCH $(target_table "$t"): expected $expected, got $actual"
            ok=false
        else
            echo "  $(target_table "$t"): $actual rows ✓"
        fi
    done
    if ! $ok; then
        echo "  VERIFICATION FAILED"
        return 1
    fi
}

# Echo D1's stamped source_md5 for db_name, or empty if missing/unreadable.
read_source_md5() {
    local db_name="$1"
    local flag="--remote"
    if [[ "$MODE" == "local" ]]; then flag="--local"; fi
    npx wrangler d1 execute "$db_name" $flag \
        --command="SELECT source_md5 FROM _metadata LIMIT 1;" --json 2>/dev/null \
        | python3 -c "
import json, sys
try:
    d = json.load(sys.stdin)
    rows = d[0]['results']
    print(rows[0]['source_md5'] if rows else '')
except Exception:
    print('')
" || echo ""
}

# Resolve a md5 to a local .db file (cache hit) or fetch it from the public remote.
fetch_prior_db() {
    local md5="$1" out_path="$2"
    local rel="${md5:0:2}/${md5:2}"
    if [[ -f "$DVC_CACHE/$rel" ]]; then
        cp "$DVC_CACHE/$rel" "$out_path"
        return 0
    fi
    curl -fsSL -o "$out_path" "$DVC_PUBLIC_PREFIX/$rel"
}

# Echo comma-separated natural-key columns present in (local_db, table).
natural_key_cols() {
    local local_path="$1" table="$2"
    local in_list
    in_list=$(printf "'%s'," "${NATURAL_KEYS[@]}")
    in_list="${in_list%,}"
    sqlite3 "$local_path" \
        "SELECT name FROM pragma_table_info('$table') WHERE name IN ($in_list);" \
        | paste -sd, -
}

# Exact-diff per-db: read prior md5, fetch prior .db, diff each table, apply.
#
# Why exact-diff and not a rundate/time-window incremental filter: EDA on
# `crash-log.parquet` (2026, abandoned `worktree-agent-abfbdcc` branch) found a
# time window is unsafe — 5.2% of new NJSP fatal crashes first appear in the XML
# feed >90 days after the crash date (some >365d), and 74% of *edit* events on
# existing crashes have rundate-vs-`dt` lag >90 days. A window would silently
# miss those; we have the actual prior `.db`, so we diff against it exactly.
# Motivation was D1 free-tier writes: a full daily replay writes ~694k rows/day
# (~15k njsp-crashes + ~679k cmymc) ≈ 37% of the 50M/mo free ceiling.
import_db_diff() {
    local db_name="$1" local_path="$2"
    local current_md5 prior_md5
    current_md5=$(md5sum "$local_path" 2>/dev/null | cut -d' ' -f1 || md5 -q "$local_path")
    prior_md5=$(read_source_md5 "$db_name")
    echo "  current_md5=$current_md5"
    echo "  prior_md5=${prior_md5:-<none>}"
    if [[ -n "$prior_md5" && "$prior_md5" == "$current_md5" ]]; then
        echo "  no changes since last sync — skipping"
        return 0
    fi
    if [[ -z "$prior_md5" ]]; then
        if [[ "$DIFF_ONLY" -eq 1 ]]; then
            echo "  no prior md5 stamped — refusing the full-import fallback (--diff-only)" >&2
            exit 1
        fi
        echo "  no prior md5 stamped — falling back to full import"
        drop_tables "$db_name" "$local_path"
        import_data "$db_name" "$local_path"
        write_metadata "$db_name" "$local_path"
        return 0
    fi

    local prior_db="$CHUNK_DIR/${db_name}_prior.db"
    rm -f "$prior_db"
    if ! fetch_prior_db "$prior_md5" "$prior_db"; then
        if [[ "$DIFF_ONLY" -eq 1 ]]; then
            echo "  prior .db ($prior_md5) not available in cache or the public remote — refusing the full-import fallback (--diff-only)" >&2
            exit 1
        fi
        echo "  prior .db ($prior_md5) not available in cache or the public remote — falling back to full import"
        drop_tables "$db_name" "$local_path"
        import_data "$db_name" "$local_path"
        write_metadata "$db_name" "$local_path"
        return 0
    fi

    local tables t pk del_file ins_file
    tables=$(sqlite3 "$local_path" ".tables")
    for t in $tables; do
        if [[ "$t" == "_metadata" ]]; then continue; fi
        pk=$(natural_key_cols "$local_path" "$t")
        if [[ -z "$pk" && "$DIFF_ONLY" -eq 1 ]]; then
            echo "  $t: no natural-key columns — refusing DROP+CREATE+INSERT (--diff-only)" >&2
            exit 1
        fi
        if [[ -z "$pk" ]]; then
            echo "  $t: no natural-key columns — falling back to DROP+CREATE+INSERT"
            local drop_file="$CHUNK_DIR/${db_name}_${t}_drop.sql"
            echo "DROP TABLE IF EXISTS \"$t\";" > "$drop_file"
            wrangler_exec "$db_name" "$drop_file"
            rm -f "$drop_file"
            local schema_file="$CHUNK_DIR/${db_name}_${t}_schema.sql"
            sqlite3 "$local_path" ".schema \"$t\"" > "$schema_file"
            wrangler_exec "$db_name" "$schema_file"
            rm -f "$schema_file"
            local inserts_file="$CHUNK_DIR/${db_name}_${t}_inserts.sql"
            sqlite3 "$local_path" ".dump \"$t\"" \
                | python3 "$SCRIPT_DIR/dump-compat.py" \
                | grep '^INSERT ' > "$inserts_file" || true
            if [[ -s "$inserts_file" ]]; then
                wrangler_exec "$db_name" "$inserts_file"
            fi
            rm -f "$inserts_file"
            continue
        fi

        del_file="$CHUNK_DIR/${db_name}_${t}_delete.sql"
        ins_file="$CHUNK_DIR/${db_name}_${t}_upsert.sql"
        echo "  $t: pk=($pk)"
        python3 "$SCRIPT_DIR/d1-diff.py" \
            --curr "$local_path" \
            --prior "$prior_db" \
            --table "$t" \
            --pk "$pk" \
            --out-delete "$del_file" \
            --out-upsert "$ins_file"
        if [[ "$DRY_RUN" -eq 1 ]]; then
            echo "  $t: dry run — $(wc -l < "$del_file" | tr -d ' ') DELETE + $(wc -l < "$ins_file" | tr -d ' ') INSERT statement(s) not applied"
            rm -f "$del_file" "$ins_file"
            continue
        fi
        if [[ -s "$del_file" ]]; then
            wrangler_exec "$db_name" "$del_file"
        fi
        if [[ -s "$ins_file" ]]; then
            wrangler_exec "$db_name" "$ins_file"
        fi
        rm -f "$del_file" "$ins_file"
    done
    rm -f "$prior_db"

    if [[ "$DRY_RUN" -eq 1 ]]; then return 0; fi
    write_metadata "$db_name" "$local_path"
}

# Create a staging D1 database, returns the new database_id
create_staging_db() {
    local db_name="$1"
    local staging_name="${db_name}-staging-$(date +%Y%m%d-%H%M%S)"
    echo "  Creating staging database: $staging_name"
    local output
    output=$(npx wrangler d1 create "$staging_name" 2>&1)
    local new_id
    new_id=$(echo "$output" | grep -oE '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' | tail -1)
    if [[ -z "$new_id" ]]; then
        echo "  ERROR: Could not extract database_id from wrangler output:"
        echo "$output"
        return 1
    fi
    echo "  Staging database_id: $new_id"
    echo "$new_id"
}

# Update wrangler.toml: replace database_id for a given database_name
update_wrangler_toml() {
    local db_name="$1" new_id="$2"
    local old_id
    old_id=$(grep -A2 "database_name = \"$db_name\"" wrangler.toml | grep database_id | grep -oE '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}')
    if [[ -z "$old_id" ]]; then
        echo "  ERROR: Could not find database_id for $db_name in wrangler.toml"
        return 1
    fi
    sed -i.bak "s/$old_id/$new_id/" wrangler.toml
    rm -f wrangler.toml.bak
    echo "  Updated wrangler.toml: $db_name → $new_id (was $old_id)"
}

mkdir -p "$CHUNK_DIR"

# Collect databases to import
declare -a import_dbs=()
for db_name in "${!DB_MAP[@]}"; do
    if [[ ${#requested[@]} -gt 0 ]]; then
        skip=true
        for r in "${requested[@]}"; do
            if [[ "$r" == "$db_name" ]]; then skip=false; break; fi
        done
        if $skip; then continue; fi
    fi
    local_path="${DB_MAP[$db_name]}"
    if [[ ! -f "$local_path" ]]; then
        echo "SKIP $db_name: $local_path not found"
        continue
    fi
    import_dbs+=("$db_name")
done

if [[ ${#import_dbs[@]} -eq 0 ]]; then
    echo "No databases to import."
    exit 0
fi

if [[ "$MODE" == "local" || "$MODE" == "inplace" ]]; then
    if [[ -n "$TABLES_PREFIX" ]]; then
        echo "Importing into $MODE D1 as a new table set: ${CELLS_TABLE_PREFIX}{N} → ${TABLES_PREFIX}{N}"
    elif [[ "$MODE" == "local" ]]; then
        echo "Importing into LOCAL D1 databases"
    elif [[ "$FULL" -eq 1 ]]; then
        echo "Importing into REMOTE D1 databases (in-place, full DROP+CREATE+INSERT)"
    else
        echo "Importing into REMOTE D1 databases (in-place, exact diff$( [[ "$DRY_RUN" -eq 1 ]] && echo ", dry run: no writes" ))"
    fi
    echo
    for db_name in "${import_dbs[@]}"; do
        local_path="${DB_MAP[$db_name]}"
        size_human=$(du -h "$local_path" | cut -f1)
        echo "Importing $db_name ($size_human)..."
        if [[ -n "$TABLES_PREFIX" ]]; then
            import_data "$db_name" "$local_path"
            write_metadata "$db_name" "$local_path"
        elif [[ "$MODE" == "inplace" && "$FULL" -eq 0 ]]; then
            import_db_diff "$db_name" "$local_path"
        else
            drop_tables "$db_name" "$local_path"
            import_data "$db_name" "$local_path"
            write_metadata "$db_name" "$local_path"
        fi
        if [[ "$MODE" == "inplace" && "$DRY_RUN" -eq 0 ]]; then
            verify_import "$db_name" "$local_path"
        fi
        echo "  Done: $db_name"
        echo
    done
else
    echo "Importing into REMOTE D1 databases (staging workflow)"
    echo

    # Save wrangler.toml before appending staging entries. The happy path
    # restores from this backup and then rewrites the prod IDs (below). If
    # the script aborts before reaching that point, restore via trap — earlier
    # runs that crashed mid-import left orphaned `STAGING_*` bindings, which
    # then collided on the next run with "binding assigned to multiple D1
    # Database bindings".
    cp wrangler.toml "$CHUNK_DIR/wrangler.toml.pre-staging"
    staging_done=0
    trap '[[ $staging_done -eq 0 ]] && cp "$CHUNK_DIR/wrangler.toml.pre-staging" wrangler.toml || true' EXIT

    # Track staging database names/IDs for the deploy step
    declare -A staging_ids=()
    declare -A staging_names=()

    for db_name in "${import_dbs[@]}"; do
        local_path="${DB_MAP[$db_name]}"
        size_human=$(du -h "$local_path" | cut -f1)
        echo "=== $db_name ($size_human) ==="

        # Create staging database
        staging_name="${db_name}-staging-$(date +%Y%m%d-%H%M%S)"
        echo "  Creating staging database: $staging_name"
        output=$(npx wrangler d1 create "$staging_name" 2>&1)
        new_id=$(echo "$output" | grep -oE '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' | tail -1)
        if [[ -z "$new_id" ]]; then
            echo "  ERROR: Could not extract database_id:"
            echo "$output"
            exit 1
        fi
        echo "  Staging database_id: $new_id"
        staging_ids[$db_name]="$new_id"
        staging_names[$db_name]="$staging_name"

        # Temporarily add staging db to wrangler.toml so wrangler can find it
        # We use the staging name for import, then swap to production name
        cat >> wrangler.toml <<TOML

[[d1_databases]]
binding = "STAGING_${BINDING_MAP[$db_name]}"
database_name = "$staging_name"
database_id = "$new_id"
TOML

        # Import into staging
        import_data "$staging_name" "$local_path"
        write_metadata "$staging_name" "$local_path"

        # Verify
        verify_import "$staging_name" "$local_path"
        echo "  Done importing: $db_name"
        echo
    done

    # All imports verified — now swap bindings atomically (single deploy)
    echo "=== Swapping bindings ==="

    # Restore wrangler.toml from pre-staging backup, then update IDs
    cp "$CHUNK_DIR/wrangler.toml.pre-staging" wrangler.toml
    for db_name in "${import_dbs[@]}"; do
        new_id="${staging_ids[$db_name]}"
        update_wrangler_toml "$db_name" "$new_id"
    done
    staging_done=1  # past the trap-driven cleanup window

    echo
    echo "Deploying worker with new bindings..."
    npx wrangler deploy
    echo
    echo "Deploy complete. Old databases can be deleted manually:"
    echo "  npx wrangler d1 list"
    echo "  npx wrangler d1 delete <old-database-name>"
fi

echo "All imports complete."

# Signal DVX to commit
if [ -n "${DVX_COMMIT_MSG_FILE:-}" ]; then
    echo "Import databases to D1" > "$DVX_COMMIT_MSG_FILE"
fi
