#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["boto3", "click", "duckdb", "pyyaml"]
# ///
"""Publish the combined, cleaned NJDOT tables under readable names, in R2.

`njdot/data/<table>.parquet` → `r2://crashes/raw/njdot/processed/<table>.parquet`,
i.e. https://crashes-data.hccs.dev/raw/njdot/processed/<table>.parquet, browsable at
https://crashes.hccs.dev/raw/njdot/processed/. (Under `raw/` because that's the
prefix the file browser's API serves.)

These are copies, not aliases: they change only when this runs. Tables are
server-side copied from the DVX cache, except those in `TRANSFORMS`, which are
rewritten with people's birth dates replaced by their ages. Input md5s + a hash of
the transform are stored as object metadata, so unchanged tables are skipped.

Runs as `njdot/processed/publish.dvc`, remotely:
  gh workflow run daily.yml -r main -f targets=njdot/processed/publish.dvc
"""
import sys
from dataclasses import dataclass
from functools import partial
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory

import boto3
import duckdb
import yaml
from botocore.exceptions import ClientError
from click import command, option

err = partial(print, file=sys.stderr)

ROOT = Path(__file__).resolve().parent.parent
BUCKET = 'crashes'
PREFIX = 'raw/njdot/processed/'
PUBLIC_URL = 'https://crashes-data.hccs.dev'
PARQUET_TYPE = 'application/vnd.apache.parquet'
# The site's `/raw` viewer (hyparquet) only reads snappy or uncompressed.
COPY_OPTS = 'FORMAT parquet, COMPRESSION snappy'
README = 'njdot/processed/README.md'
TABLES = ['crashes', 'vehicles', 'drivers', 'occupants', 'pedestrians']

# Age at the time of the crash. NJDOT's 2001-2020 files have birth dates (`MM/DD/YYYY`);
# it stopped including them in 2021. The 0-110 range matches `njdot/occupants.py`.
DOB_AGE = """(
    SELECT CASE WHEN a BETWEEN 0 AND 110 THEN a END::TINYINT
    FROM (SELECT date_sub('year', try_strptime({t}.dob, '%m/%d/%Y')::DATE, c.dt::DATE) AS a)
)"""

# Queries over the source tables (`{crashes}` etc. are parquet URLs/paths), for tables
# that aren't published as is. Each must preserve its table's rows.
TRANSFORMS = {
    # NJDOT's Drivers files have no age, but drivers are also listed (with age) in
    # Occupants, as position 1. Use that where there's no usable birth date.
    'drivers': """
        WITH occ AS (
            SELECT v.crash_id, v.vn, CASE WHEN count(*) = 1 THEN any_value(o.age) END AS age
            FROM read_parquet('{occupants}') o
            JOIN read_parquet('{vehicles}') v ON v.id = o.vehicle_id
            WHERE o.pos = 1
            GROUP BY ALL
        )
        SELECT * RENAME (dob AS age) FROM (
            SELECT d.* REPLACE (coalesce(""" + DOB_AGE.replace('{t}', 'd') + """, occ.age) AS dob)
            FROM read_parquet('{drivers}') d
            LEFT JOIN read_parquet('{crashes}') c ON c.id = d.crash_id
            LEFT JOIN occ ON occ.crash_id = d.crash_id AND occ.vn = d.vn
        )
        ORDER BY id
    """,
    'pedestrians': """
        SELECT p.* EXCLUDE (dob) REPLACE (coalesce(p.age, """ + DOB_AGE.replace('{t}', 'p') + """) AS age)
        FROM read_parquet('{pedestrians}') p
        LEFT JOIN read_parquet('{crashes}') c ON c.id = p.crash_id
        ORDER BY p.id
    """,
}


@dataclass
class Table:
    name: str
    md5: str
    size: int

    @property
    def src_key(self) -> str:
        return f'.dvc/files/md5/{self.md5[:2]}/{self.md5[2:]}'

    @property
    def dst_key(self) -> str:
        return f'{PREFIX}{self.name}.parquet'


def load_table(name: str) -> Table:
    doc = yaml.safe_load((ROOT / f'njdot/data/{name}.parquet.dvc').read_text())
    [out] = doc['outs']
    return Table(name=name, md5=out['md5'], size=out['size'])


def metadata(name: str, tables: dict[str, Table]) -> dict[str, str]:
    """Object metadata identifying what `name`'s published copy was built from."""
    sql = TRANSFORMS.get(name)
    if not sql:
        return {'inputs': tables[name].md5, 'transform': 'none'}
    inputs = [t.md5 for t in tables.values() if f'{{{t.name}}}' in sql]
    return {'inputs': ' '.join(inputs), 'transform': sha256(f'{sql}\n{COPY_OPTS}'.encode()).hexdigest()}


def transform(name: str, srcs: dict[str, str], dst: Path) -> int:
    """Write table `name`, transformed, to `dst`; return its row count. `srcs`: table name → parquet URL/path."""
    with TemporaryDirectory() as tmp:
        con = duckdb.connect(config={'temp_directory': tmp})
        con.execute(f"COPY ({TRANSFORMS[name].format(**srcs)}) TO '{dst}' ({COPY_OPTS})")
        [n_src], [n_dst] = (
            con.execute(f"SELECT count(*) FROM read_parquet('{path}')").fetchone()
            for path in (srcs[name], dst)
        )
    if n_src != n_dst:
        raise RuntimeError(f'{name}: {n_src} rows became {n_dst}')
    return n_dst


def published_metadata(r2, key: str) -> dict[str, str] | None:
    try:
        return r2.head_object(Bucket=BUCKET, Key=key)['Metadata']
    except ClientError as e:
        if e.response['Error']['Code'] in ('404', 'NoSuchKey'):
            return None
        raise


@command()
@option('-f', '--force', is_flag=True, help='Re-publish tables whose source md5 is unchanged')
@option('-n', '--dry-run', is_flag=True, help='Print the plan (no R2 access) and exit')
def main(force: bool, dry_run: bool):
    """Publish the processed NJDOT tables (+ README) to R2."""
    tables = {name: load_table(name) for name in TABLES}
    if dry_run:
        for t in tables.values():
            how = 'birth dates → ages' if t.name in TRANSFORMS else 'server-side copy'
            err(f'{t.src_key} → {t.dst_key} ({t.size:,} B, {how})')
        err(f'{README} → {PREFIX}README.md')
        return

    r2 = boto3.client('s3')
    for t in tables.values():
        meta = metadata(t.name, tables)
        if not force and published_metadata(r2, t.dst_key) == meta:
            err(f'{t.name}: unchanged')
            continue
        if t.name in TRANSFORMS:
            srcs = {u.name: f'{PUBLIC_URL}/{u.src_key}' for u in tables.values()}
            with TemporaryDirectory() as tmp:
                dst = Path(tmp) / f'{t.name}.parquet'
                n = transform(t.name, srcs, dst)
                r2.upload_file(str(dst), BUCKET, t.dst_key, ExtraArgs={'ContentType': PARQUET_TYPE, 'Metadata': meta})
            err(f'{t.name}: published {t.dst_key} ({n:,} rows)')
        else:
            r2.copy_object(
                Bucket=BUCKET,
                Key=t.dst_key,
                CopySource={'Bucket': BUCKET, 'Key': t.src_key},
                MetadataDirective='REPLACE',
                ContentType=PARQUET_TYPE,
                Metadata=meta,
            )
            err(f'{t.name}: published {t.dst_key}')
    r2.upload_file(str(ROOT / README), BUCKET, f'{PREFIX}README.md', ExtraArgs={'ContentType': 'text/markdown; charset=utf-8'})
    err(f'published {PREFIX}README.md')


if __name__ == '__main__':
    main()
