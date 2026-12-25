#!/usr/bin/env python3
"""Snapshot each production D1 database's schema (tables and indexes, no data) into `api/test/schema/<db>.sql`, for
the rows-read budget tests. Reads only `sqlite_master`. Run from `api/` with HCCS Cloudflare credentials:

    python3 ../infra/hccs-run python3 scripts/d1-schemas.py
"""
import json
import subprocess
import sys

DBS = ['crashes', 'vehicles', 'occupants', 'pedestrians', 'cmymc', 'njsp-crashes']
QUERY = (
    "SELECT type, name, sql FROM sqlite_master "
    "WHERE sql IS NOT NULL AND name NOT LIKE '_cf_%' AND name NOT LIKE 'sqlite_%' "
    "ORDER BY type DESC, name"
)

for db in DBS:
    out = subprocess.run(
        ['./node_modules/.bin/wrangler', 'd1', 'execute', db, '--remote', '--json', '--command', QUERY],
        capture_output=True, text=True, check=True,
    ).stdout
    rows = json.loads(out)[0]['results']
    path = f'test/schema/{db}.sql'
    with open(path, 'w') as f:
        for r in rows:
            f.write(r['sql'].strip() + ';\n')
    print(f'{path}: {sum(r["type"] == "table" for r in rows)} tables, {sum(r["type"] == "index" for r in rows)} indexes', file=sys.stderr)
