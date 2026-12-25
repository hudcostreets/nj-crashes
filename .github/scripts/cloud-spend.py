#!/usr/bin/env python3
"""HCCS cloud spend this month (AWS + Cloudflare), and a Slack post each time it passes a multiple of $10, or a D1
database reads more than `D1_DAY_ALERT` rows in a day.

AWS is the billed amount (Cost Explorer, net of credits). Cloudflare is an estimate: usage from its GraphQL
analytics times list prices (Workers Paid base, R2 storage and operations, Workers requests and CPU, D1 rows read and
written and storage), because
the account token can't read billing. Both cover the whole HCCS account (ctbk, njt, … as well as crashes).

AWS counts from the 1st of the month; Cloudflare from the start of its billing cycle (the 24th, `CF_CYCLE_DAY`), since
its included usage (25B D1 rows read, …) resets then. Compares spend through yesterday with spend through the day
before, so it keeps no state: run it daily.

Env:
    CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID — Cloudflare analytics (read)
    AWS credentials (or `--aws-profile`)        — `ce:GetCostAndUsage` ($0.01 a request; 2 a run)
    SLACK_BOT_TOKEN, SLACK_CI_CHANNEL_ID        — where crossings are posted (`--post`)
"""
import json
import os
import subprocess
import sys
import urllib.error
import urllib.request
from argparse import ArgumentParser
from calendar import monthrange
from datetime import date, timedelta

STEP = 10  # dollars
# The HCCS Cloudflare account's billing cycle starts on this day of the month (dashboard → Billing → Billable usage:
# the "Dec 2026" period is Nov 24–Dec 23).
CF_CYCLE_DAY = 24

# Cloudflare list prices (https://developers.cloudflare.com/r2/pricing/, …/workers/platform/pricing/)
WORKERS_BASE = 5.00
R2_GB_MONTH, R2_FREE_GB = .015, 10
R2_A, R2_A_FREE = 4.50 / 1e6, 1e6
R2_B, R2_B_FREE = .36 / 1e6, 10e6
W_REQ, W_REQ_FREE = .30 / 1e6, 10e6
W_CPU_MS, W_CPU_FREE = .02 / 1e6, 30e6
# D1 (https://developers.cloudflare.com/d1/platform/pricing/): the included rows are per month, account-wide
D1_READ, D1_READ_FREE = .001 / 1e6, 25e9
D1_WRITE, D1_WRITE_FREE = 1.00 / 1e6, 50e6
D1_GB_MONTH, D1_FREE_GB = .75, 5
# Rows one D1 database may read in a day before a Slack post. The account's 25B a month is about 830M a day; one
# forced index on the crashes API's count read 1.6B a day in Dec 2026 (`specs/d1-rows-read.md`).
D1_DAY_ALERT = 300e6
R2_FREE_OPS = {'DeleteObject', 'DeleteObjects', 'DeleteBucket', 'AbortMultipartUpload'}
R2_CLASS_B = {'HeadBucket', 'HeadObject', 'GetObject', 'UsageSummary', 'GetBucketEncryption', 'GetBucketLocation',
              'GetBucketCors', 'GetBucketLifecycleConfiguration'}


def err(*a):
    print(*a, file=sys.stderr)


def aws_mtd(start: date, end: date, profile: str | None) -> dict[str, float]:
    """Net AWS cost by service, `start` ≤ day < `end`."""
    if end <= start:
        return {}
    cmd = ['aws', 'ce', 'get-cost-and-usage', '--time-period', f'Start={start},End={end}', '--granularity', 'MONTHLY',
           '--metrics', 'NetUnblendedCost', '--group-by', 'Type=DIMENSION,Key=SERVICE', '--output', 'json']
    if profile:
        cmd += ['--profile', profile]
    d = json.loads(subprocess.check_output(cmd))
    out: dict[str, float] = {}
    for r in d['ResultsByTime']:
        for g in r['Groups']:
            out[g['Keys'][0]] = out.get(g['Keys'][0], 0) + float(g['Metrics']['NetUnblendedCost']['Amount'])
    return out


def cf_usage(start: date, end: date) -> dict:
    """Cloudflare usage, `start` ≤ day < `end`."""
    q = '''query($a: String!, $s: Date!, $e: Date!) { viewer { accounts(filter: {accountTag: $a}) {
      r2StorageAdaptiveGroups(limit: 10000, filter: {date_geq: $s, date_lt: $e}) { max { payloadSize metadataSize } dimensions { bucketName date } }
      r2OperationsAdaptiveGroups(limit: 10000, filter: {date_geq: $s, date_lt: $e}) { sum { requests } dimensions { actionType bucketName } }
      workersInvocationsAdaptive(limit: 10000, filter: {date_geq: $s, date_lt: $e}) { sum { requests cpuTimeUs } dimensions { scriptName } }
      d1AnalyticsAdaptiveGroups(limit: 10000, filter: {date_geq: $s, date_lt: $e}) { sum { rowsRead rowsWritten } dimensions { databaseId } }
      d1StorageAdaptiveGroups(limit: 10000, filter: {date_geq: $s, date_lt: $e}) { max { databaseSizeBytes } dimensions { databaseId date } }
    } } }'''
    body = json.dumps(dict(query=q, variables=dict(a=os.environ['CLOUDFLARE_ACCOUNT_ID'], s=str(start), e=str(end)))).encode()
    req = urllib.request.Request('https://api.cloudflare.com/client/v4/graphql', data=body, headers={
        'Authorization': f"Bearer {os.environ['CLOUDFLARE_API_TOKEN']}", 'Content-Type': 'application/json'})
    d = json.load(urllib.request.urlopen(req, timeout=60))
    if d.get('errors'):
        raise RuntimeError(f"Cloudflare GraphQL: {[e.get('message') for e in d['errors']]}")
    return d['data']['viewer']['accounts'][0]


def cf_cycle(day: date) -> tuple[date, int]:
    """The start of the Cloudflare billing cycle containing `day`, and the cycle's length in days."""
    start = day.replace(day=CF_CYCLE_DAY) if day.day >= CF_CYCLE_DAY else (day.replace(day=1) - timedelta(days=1)).replace(day=CF_CYCLE_DAY)
    return start, monthrange(start.year, start.month)[1]


def cf_cost(u: dict, start: date, end: date, days: int) -> tuple[float, dict[str, float]]:
    """Estimated Cloudflare cost for `start` ≤ day < `end`, within one billing cycle of `days` days (the included
    storage prorated, the rest whole), and usage by project (name prefix)."""
    frac = (end - start).days / days
    gb_days: dict[str, float] = {}
    for g in u['r2StorageAdaptiveGroups']:
        b = g['dimensions']['bucketName']
        gb_days[b] = gb_days.get(b, 0) + (g['max']['payloadSize'] + g['max']['metadataSize']) / 1e9
    gb_month = sum(gb_days.values()) / days  # GB-months accrued so far
    storage = max(0, gb_month - R2_FREE_GB * frac) * R2_GB_MONTH
    a = b = 0
    for g in u['r2OperationsAdaptiveGroups']:
        op, n = g['dimensions']['actionType'], g['sum']['requests']
        if op in R2_FREE_OPS:
            continue
        if op in R2_CLASS_B:
            b += n
        else:
            a += n
    ops = max(0, a - R2_A_FREE) * R2_A + max(0, b - R2_B_FREE) * R2_B
    req = sum(g['sum']['requests'] for g in u['workersInvocationsAdaptive'])
    cpu_ms = sum(g['sum']['cpuTimeUs'] for g in u['workersInvocationsAdaptive']) / 1e3
    workers = WORKERS_BASE * frac + max(0, req - W_REQ_FREE) * W_REQ + max(0, cpu_ms - W_CPU_FREE) * W_CPU_MS
    rows_read = sum(g['sum']['rowsRead'] for g in u['d1AnalyticsAdaptiveGroups'])
    rows_written = sum(g['sum']['rowsWritten'] for g in u['d1AnalyticsAdaptiveGroups'])
    d1_gb_month = sum(g['max']['databaseSizeBytes'] for g in u['d1StorageAdaptiveGroups']) / 1e9 / days
    d1 = (max(0, rows_read - D1_READ_FREE) * D1_READ + max(0, rows_written - D1_WRITE_FREE) * D1_WRITE
          + max(0, d1_gb_month - D1_FREE_GB * frac) * D1_GB_MONTH)
    by = {}
    for bucket, v in gb_days.items():
        p = bucket.split('-')[0]
        by[p] = by.get(p, 0) + v / days * R2_GB_MONTH
    return storage + ops + workers + d1, dict(r2_storage=storage, r2_ops=ops, workers=workers, d1=d1, d1_rows_read=rows_read,
                                              d1_rows_written=rows_written, gb=sum(gb_days.values()) / max(1, (end - start).days), storage_by_project=by)


def d1_rows_read(day: date) -> dict[str, int]:
    """Rows read on `day` per D1 database, by name (by id if the token can't list databases)."""
    q = '''query($a: String!, $s: Date!, $e: Date!) { viewer { accounts(filter: {accountTag: $a}) {
      d1AnalyticsAdaptiveGroups(limit: 10000, filter: {date_geq: $s, date_lt: $e}) { sum { rowsRead } dimensions { databaseId } }
    } } }'''
    body = json.dumps(dict(query=q, variables=dict(a=os.environ['CLOUDFLARE_ACCOUNT_ID'], s=str(day), e=str(day + timedelta(days=1))))).encode()
    req = urllib.request.Request('https://api.cloudflare.com/client/v4/graphql', data=body, headers={
        'Authorization': f"Bearer {os.environ['CLOUDFLARE_API_TOKEN']}", 'Content-Type': 'application/json'})
    d = json.load(urllib.request.urlopen(req, timeout=60))
    if d.get('errors'):
        raise RuntimeError(f"Cloudflare GraphQL: {[e.get('message') for e in d['errors']]}")
    names = {}
    req = urllib.request.Request(f"https://api.cloudflare.com/client/v4/accounts/{os.environ['CLOUDFLARE_ACCOUNT_ID']}/d1/database?per_page=1000",
                                 headers={'Authorization': f"Bearer {os.environ['CLOUDFLARE_API_TOKEN']}"})
    try:
        names = {db['uuid']: db['name'] for db in json.load(urllib.request.urlopen(req, timeout=60))['result']}
    except urllib.error.HTTPError as e:
        # Listing needs "D1 Read", which an analytics-only token lacks; the alert still works, naming ids.
        if e.code != 403:
            raise
        err('D1 database names: the token lacks D1 Read; naming databases by id')
    out: dict[str, int] = {}
    for g in d['data']['viewer']['accounts'][0]['d1AnalyticsAdaptiveGroups']:
        name = names.get(g['dimensions']['databaseId'], g['dimensions']['databaseId'])
        out[name] = out.get(name, 0) + g['sum']['rowsRead']
    return out


def spend(through: date, profile: str | None, aws_start: date | None = None, cycle: tuple[date, int] | None = None) -> dict:
    """Spend through `through` inclusive: AWS from `aws_start` (default: the 1st), Cloudflare from the start of
    `cycle` (default: the billing cycle containing `through`)."""
    end = through + timedelta(days=1)
    aws = aws_mtd(aws_start or through.replace(day=1), end, profile)
    cf_start, cf_days = cycle or cf_cycle(through)
    cf, parts = cf_cost(cf_usage(cf_start, end), cf_start, end, cf_days)
    return dict(through=str(through), cf_start=str(cf_start), aws=sum(aws.values()), aws_by_service=aws, cf=cf, cf_parts=parts,
                total=sum(aws.values()) + cf)


def fmt(s: dict) -> str:
    top = sorted(s['aws_by_service'].items(), key=lambda kv: -kv[1])[:3]
    p = s['cf_parts']
    by = ', '.join(f'{k} ${v:.2f}' for k, v in sorted(p['storage_by_project'].items(), key=lambda kv: -kv[1])[:3])
    return (f"HCCS cloud spend through {s['through']}: ${s['total']:.2f}\n"
            f"• AWS ${s['aws']:.2f} this month (billed): {', '.join(f'{k} ${v:.2f}' for k, v in top if v >= .01) or 'nothing'}\n"
            f"• Cloudflare ≈${s['cf']:.2f} this billing cycle, from {s['cf_start']} (estimated from usage): Workers ${p['workers']:.2f}, R2 storage ${p['r2_storage']:.2f} "
            f"({p['gb']:.0f} GB; {by}), R2 operations ${p['r2_ops']:.2f}, "
            f"D1 ${p['d1']:.2f} ({p['d1_rows_read'] / 1e9:.1f}B rows read, {p['d1_rows_written'] / 1e6:.1f}M written)")


def slack(text: str) -> None:
    body = json.dumps(dict(channel=os.environ['SLACK_CI_CHANNEL_ID'], text=text)).encode()
    req = urllib.request.Request('https://slack.com/api/chat.postMessage', data=body, headers={
        'Authorization': f"Bearer {os.environ['SLACK_BOT_TOKEN']}", 'Content-Type': 'application/json; charset=utf-8'})
    r = json.load(urllib.request.urlopen(req, timeout=30))
    if not r.get('ok'):
        raise RuntimeError(f"Slack: {r.get('error')}")


def main() -> None:
    ap = ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('-d', '--date', help='last day to count (default: yesterday, UTC)')
    ap.add_argument('-p', '--aws-profile', help='AWS CLI profile (default: env credentials)')
    ap.add_argument('-P', '--post', action='store_true', help=f'post to Slack if spend passed a multiple of ${STEP} that day, or a D1 database read more than {D1_DAY_ALERT / 1e6:.0f}M rows')
    args = ap.parse_args()
    day = date.fromisoformat(args.date) if args.date else date.today() - timedelta(days=1)
    now = spend(day, args.aws_profile)
    print(fmt(now))
    # The same running totals a day earlier (AWS from the 1st, Cloudflare from its cycle's start), so a reset of either
    # isn't read as a crossing.
    prev = spend(day - timedelta(days=1), args.aws_profile, day.replace(day=1), cf_cycle(day))['total']
    crossed = int(now['total'] // STEP) > int(prev // STEP)
    err(f'previous day: ${prev:.2f}; passed a multiple of ${STEP}: {crossed}')
    if crossed and args.post:
        slack(f"Passed ${int(now['total'] // STEP) * STEP}. " + fmt(now))
    reads = d1_rows_read(day)
    err(f"D1 rows read on {day}: {', '.join(f'{k} {v / 1e6:,.1f}M' for k, v in sorted(reads.items(), key=lambda kv: -kv[1]))}")
    over = {k: v for k, v in reads.items() if v > D1_DAY_ALERT}
    if over and args.post:
        slack(f"D1 rows read on {day} passed {D1_DAY_ALERT / 1e6:.0f}M: "
              + ', '.join(f'{k} {v / 1e6:,.0f}M' for k, v in sorted(over.items(), key=lambda kv: -kv[1]))
              + ". Find the query with `wrangler d1 insights <db> --timePeriod 1d --sortBy reads`.")


if __name__ == '__main__':
    main()
