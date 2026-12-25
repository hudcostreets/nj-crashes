from os.path import exists, join, dirname, basename
from subprocess import CalledProcessError
from time import sleep

import click
import pandas as pd
from utz import process

from nj_crashes.utils import sql
from nj_crashes.utils.log import err
from nj_crashes.utils.parallel import njobs_opt
from njdot import crashes, vehicles, occupants, pedestrians, drivers
from njdot.load import CRASH_IDXS
from njdot.paths import DOT_DATA, WWW_DOT, DOT_DATA_S3
from njdot.tbls import Tbl, tbls_opt


@click.group('njdot')
def njdot():
    pass


@njdot.group('compute')
def compute():
    pass


@compute.command('pqt')
@click.option('-f', '--force-recompute', is_flag=True, help="Force recompute, don't read from existing Parquet")
@njobs_opt
@click.option('-n', '--dry-run', is_flag=True, help="Don't write Parquet or DB, or upload to S3")
@click.option('-p', '--pqt-path', 'pqt_path0', help=f'Write Parquet to this path (default: {DOT_DATA}/<tbl>.parquet`')
@tbls_opt
def compute_pqt(force_recompute, pqt_path0, n_jobs, dry_run, tbls: list[Tbl]):
    for tbl in tbls:
        pqt_path = pqt_path0 or f'{DOT_DATA}/{tbl}.parquet'
        if exists(pqt_path):
            if force_recompute:
                err(f"{pqt_path} exists; overwriting")
            else:
                err(f"{pqt_path} exists; use -f/--force-recompute to overwrite")
                continue
        else:
            err(f"{pqt_path} doesn't exist; computing")

        kwargs = dict(read_pqt=False, write_pqt=not dry_run, pqt_path=pqt_path, n_jobs=n_jobs)
        load_fn = {
            'crashes': crashes.load,
            'vehicles': vehicles.load,
            'occupants': occupants.load,
            'pedestrians': pedestrians.load,
            'drivers': drivers.load,
        }[tbl]
        load_fn(**kwargs)


def write_db(
        tbl: Tbl,
        db_path: str = None,
        pqt_dir: str = None,
        force_recompute: bool = False,
        dry_run: bool = False,
        replace: bool = False,
        page_size: int = 2**16,
        s3_url: str = None,
        no_s3: bool = False,
        no_aashto: bool = False,
):
    """Write `tbl`'s SQLite DB: the legacy rows (`<pqt_dir>/<tbl>.parquet`,
    2001–2023), then the AASHTO rows (`aashto_db_<tbl>.parquet`, 2023+;
    `njdot aashto db`) unless `no_aashto`. AASHTO replaces the legacy rows
    of its years (`to_njdot_db.DB_YEARS`), as in the charts (`agg.load_combined`)."""
    db_path = db_path or f'{WWW_DOT}/{tbl}.db'
    do_write_db = True
    if exists(db_path):
        if force_recompute:
            err(f"{db_path} exists; overwriting")
        else:
            err(f"{db_path} exists; use -f/--force-recompute to overwrite")
            do_write_db = False
    else:
        err(f"{db_path} doesn't exist; computing")

    if do_write_db and not dry_run:
        pqt_dir = pqt_dir or DOT_DATA
        pqt_path = join(pqt_dir, f'{tbl}.parquet')
        df = pd.read_parquet(pqt_path)
        appends = []
        if not no_aashto:
            from njdot.aashto.to_njdot_db import DB_YEARS, check_appendable
            aashto_path = join(pqt_dir, f'aashto_db_{tbl}.parquet')
            aashto_df = pd.read_parquet(aashto_path)
            crash_years = pd.read_parquet(join(pqt_dir, 'crashes.parquet'), columns=['year'])['year']
            replaced = crash_years.index[crash_years.isin(DB_YEARS)]
            if tbl == 'crashes':
                extra_years = sorted(set(aashto_df['year']) - set(DB_YEARS))
                if extra_years:
                    raise ValueError(f"{aashto_path} has years {extra_years} outside `DB_YEARS` {DB_YEARS}")
                in_replaced = df.index.isin(replaced)
            else:
                in_replaced = df['crash_id'].isin(replaced)
            err(f"{tbl}: dropping {in_replaced.sum():,} legacy rows of {list(DB_YEARS)} crashes (AASHTO has them)")
            df = df[~in_replaced]
            check_appendable(df, aashto_df, tbl)
            err(f"{tbl}: appending {len(aashto_df):,} AASHTO rows from {aashto_path} to {len(df):,} legacy rows")
            appends.append(aashto_df)
        idxs = CRASH_IDXS if tbl == 'crashes' else [('crash_id',)]
        sql.write(
            df=df,
            tbl=tbl,
            db_path=db_path,
            idxs=idxs,
            pk='id',  # id → INTEGER PRIMARY KEY (rowid); drops the pandas `ix_<tbl>_id`
            rm=not replace,
            replace=replace,
            page_size=page_size,
            appends=appends,
        )

    if not no_s3:
        s3_url = s3_url or f'{DOT_DATA_S3}/{tbl}.db'
        err(f'Uploading {db_path} to {s3_url}')
        db_dir = dirname(db_path)
        s3_dir = dirname(s3_url)
        sync_args = (
            'aws', 's3', 'sync',
            *(('--dryrun',) if dry_run else ()),
            '--exclude', '*',
            '--include', basename(db_path),
            f'{db_dir}/',
            f'{s3_dir}/',
        )
        # Retry the upload with backoff: in the batch reproc several multi-GB
        # `.db` syncs run concurrently and `aws s3 sync` intermittently exits 2
        # mid-transfer (bandwidth contention). A terminal-leaf upload flake
        # shouldn't fail the whole DAG.
        attempts = 3
        for attempt in range(1, attempts + 1):
            try:
                process.run(*sync_args)
                break
            except CalledProcessError:
                if attempt == attempts:
                    raise
                backoff = 5 * 2 ** (attempt - 1)
                err(f'{basename(db_path)} upload failed (attempt {attempt}/{attempts}); retrying in {backoff}s')
                sleep(backoff)


@compute.command('db')
@click.option('-A', '--no-aashto', is_flag=True, help="Legacy rows only: don't append `aashto_db_<tbl>.parquet` (2023+)")
@click.option('-f', '--force-recompute', is_flag=True, help="Force recompute, don't read from existing Parquet")
@njobs_opt
@click.option('-n', '--dry-run', is_flag=True, help="Don't write Parquet or DB, or upload to S3")
@click.option('-d', '--pqt-dir', help=f'Read Parquet files from this directory (default: {DOT_DATA}`')
@click.option('-r', '--replace', is_flag=True, help='Pass `if_exists="replace"` to `DataFrame.to_sql`')
@click.option('-s', '--page-size', type=int, default=2**16, help='Page size for SQLite DB (default: 2**16)')
@click.option('--s3-url', help=f'Upload to this S3 URL (default: `{DOT_DATA_S3}/<tbl>.db')
@click.option('-S', '--no-s3', is_flag=True, help='Do not upload to S3')
@tbls_opt
@click.argument('db-path', required=False)
def compute_db(no_aashto, force_recompute, db_path, n_jobs, dry_run, pqt_dir, replace, page_size, s3_url, no_s3, tbls: list[Tbl]):
    f"""Compute SQLite DB from Parquet files.

    db-path: write SQLite to this path (default: {WWW_DOT}/<tbl>.db'
    """
    kwargs = dict(
        db_path=db_path,
        pqt_dir=pqt_dir,
        force_recompute=force_recompute,
        dry_run=dry_run,
        replace=replace,
        page_size=page_size,
        s3_url=s3_url,
        no_s3=no_s3,
        no_aashto=no_aashto,
    )
    if len(tbls) > 1 and n_jobs != 1:
        from joblib import Parallel, delayed
        if not n_jobs:
            n_jobs = -1
        Parallel(n_jobs=n_jobs)(
            delayed(write_db)(tbl, **kwargs)
            for tbl in tbls
        )
    else:
        for tbl in tbls:
            write_db(tbl, **kwargs)


@compute.command('cm')
@click.option('-f', '--force', is_flag=True, help="Force recompute even if output exists")
@click.option('-n', '--dry-run', is_flag=True, help="Don't write output file")
def compute_cm(force, dry_run):
    """Compute county-month aggregations (cm.pqt) from crashes.parquet."""
    from njdot.data import cc2cn
    from njdot.paths import CM_PQT, CRASHES_PQT
    from utz import to_dt

    if exists(CM_PQT) and not force:
        err(f"{CM_PQT} exists; use -f/--force to overwrite")
        return

    err(f"Loading {CRASHES_PQT}...")
    df = pd.read_parquet(CRASHES_PQT, columns=['year', 'cc', 'dt', 'ti', 'tk', 'severity'])

    # Filter out Port Authority (cc=99)
    n_before = len(df)
    df = df[df.cc != 99]
    n_filtered = n_before - len(df)
    if n_filtered:
        err(f"Filtered {n_filtered} Port Authority crashes (cc=99)")

    # Map county code to name
    df['County'] = df.cc.map(cc2cn).str.upper()

    # Compute aggregation columns
    df['Total Injured'] = df.ti.fillna(0).astype(int)
    df['Total Killed'] = df.tk.fillna(0).astype(int)
    df['Property Damage'] = (df.severity == 'p').astype(int)
    df['Year'] = df.dt.dt.year
    df['Month'] = df.dt.dt.month

    # Aggregate by county-month
    keys = ['Total Injured', 'Property Damage', 'Total Killed']
    cm = (
        df
        .groupby(['Year', 'Month', 'County'])
        [keys]
        .sum()
        .reset_index()
    )
    cm['Date'] = cm.apply(lambda r: to_dt('%d-%02d' % (r.Year, r.Month)), axis=1)
    cm = cm[['Date', 'County'] + keys]

    err(f"Total rows: {len(cm)}")

    if not dry_run:
        err(f"Writing {CM_PQT}")
        cm.to_parquet(CM_PQT)
    else:
        err(f"Dry run; would write {CM_PQT}")


@compute.command('pk-dupes')
@click.option('-o', '--out-path', default=f'{DOT_DATA}/crash_pk_dupes.csv', help='Write the audit CSV here')
def compute_pk_dupes(out_path):
    """Audit crashes whose `(year, cc, mc, case)` logical PK is non-unique.

    The canonical crash key is the integer `id` (children FK via `crash_id`,
    resolved through the raw `mc_dot`, so joins are unaffected). But the
    harmonized `(year, cc, mc, case)` tuple is *not* unique: muni-code
    harmonization collapses distinct raw DOT codes (`mc_dot`) into one canonical
    `mc`, so two rows can share the 4-field key. Today these are all Princeton
    Boro/Twp (`mc_dot` 9/10) folded into merged Princeton (`mc=14`).

    Each collision group is classified by whether its rows share a `dt`:
    - `distinct`: different timestamps → genuinely separate crashes that
      coincidentally reused a case number across the two pre-merger departments'
      independent sequences. Keeping both is correct.
    - `true_dup`: identical `dt` → the same physical crash recorded under two
      muni codes. These over-count and should eventually be deduped (see the
      "Non-unique 4-field crash PK" note in CLAUDE.md; punted from the pipeline
      for now).
    """
    from njdot.paths import CRASHES_PQT
    cols = ['year', 'cc', 'mc', 'mc_dot', 'case', 'dt', 'severity', 'tk', 'ti', 'road', 'cross_street', 'pdn']
    err(f"Loading {CRASHES_PQT}...")
    df = pd.read_parquet(CRASHES_PQT, columns=cols)
    df = df.reset_index()  # expose `id`

    pk = ['year', 'cc', 'mc', 'case']
    sizes = df.groupby(pk).size()
    dupe_keys = sizes[sizes > 1].index
    dupes = df[df.set_index(pk).index.isin(set(dupe_keys))].copy()

    def summarize(g: pd.DataFrame) -> pd.Series:
        g = g.sort_values('mc_dot')
        dts = g['dt'].tolist()
        same_dt = g['dt'].nunique(dropna=False) == 1
        return pd.Series({
            'n': len(g),
            'kind': 'true_dup' if same_dt else 'distinct',
            'ids': '|'.join(str(i) for i in g['id']),
            'mc_dots': '|'.join(str(int(m)) for m in g['mc_dot']),
            'severities': '|'.join(g['severity'].astype(str)),
            'tks': '|'.join(str(int(t)) for t in g['tk']),
            'same_dt': same_dt,
            'dts': '|'.join(str(d) for d in dts),
            'roads': '|'.join(g['road'].fillna('').astype(str)),
        })

    audit = (
        dupes
        .groupby(pk, sort=True)
        .apply(summarize, include_groups=False)
        .reset_index()
    )
    audit['mc'] = audit['mc'].astype(int)  # nullable float in crashes.parquet; always populated for dupes

    n_true = int((audit['kind'] == 'true_dup').sum())
    n_distinct = int((audit['kind'] == 'distinct').sum())
    err(f"{len(audit)} collision groups ({dupes.shape[0]} rows): {n_distinct} distinct, {n_true} true_dup")
    if n_true:
        err("true_dup groups (same crash under two muni codes):")
        for _, r in audit[audit['kind'] == 'true_dup'].iterrows():
            err(f"  {r['year']} cc={r['cc']} mc={r['mc']} case={r['case']} "
                f"mc_dot={r['mc_dots']} sev={r['severities']} tk={r['tks']}")

    err(f"Writing {out_path}")
    audit.to_csv(out_path, index=False)


# Add rawdata subcommand at end to avoid import ordering issues
try:
    from njdot.rawdata import rawdata
    njdot.add_command(rawdata)
except ImportError:
    pass  # rawdata available as standalone CLI if dependencies missing

from njdot.aashto import aashto
from njdot.agg import agg
from njdot.cmymc import cmymc
from njdot.cube import cube

njdot.add_command(aashto)
njdot.add_command(agg)
njdot.add_command(cmymc)
njdot.add_command(cube)
