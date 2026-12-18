#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["click", "pandas", "pyarrow"]
# ///
"""Generate `www/public/data/harmonization/county_lag.json`: per-county fatal,
injury and PDO crash counts for the two newest NJDOT portal years, over the
same days of each (the newest year runs only through the portal's last load).
`/harmonization` charts the newer/older ratios: where fatal ratios fall well
below injury and PDO ones, fatal classification lags behind reporting.

Reads the portal's crashes (latest report versions), not the NJSP-supplemented
ones, so the lag is visible.
"""
import json
import sys
from functools import partial
from pathlib import Path

import click
import pandas as pd

sys.path.insert(0, str(Path(__file__).parent.parent))
from njdot.aashto.to_njdot_schema import load_cc2mc2mn, portal_crashes  # type: ignore
from njsp.three_way_match import PORTAL_YEARS  # type: ignore

err = partial(print, file=sys.stderr)


@click.command()
@click.option("-o", "--out-json", default="www/public/data/harmonization/county_lag.json")
def main(out_json: str):
    lookup = load_cc2mc2mn()
    y_prev, y_cur = PORTAL_YEARS[-2:]
    cur = portal_crashes(y_cur, lookup)
    prev = portal_crashes(y_prev, lookup)
    through = cur["dt"].max().normalize()
    # Same days of the older year: on or before `through`'s month and day.
    cutoff = through.replace(year=y_prev) + pd.Timedelta(days=1)
    prev = prev[prev["dt"] < cutoff]

    def counts(df: pd.DataFrame) -> pd.DataFrame:
        df = df.dropna(subset=["cc"])
        return df.groupby(["cc", "severity"]).size().unstack("severity", fill_value=0)

    c, p = counts(cur), counts(prev)
    out = {"years": [y_prev, y_cur], "through": through.strftime("%Y-%m-%d"), "counties": []}
    for cc in sorted(set(c.index) | set(p.index)):
        n = lambda df, s: int(df.at[cc, s]) if cc in df.index and s in df.columns else 0
        out["counties"].append({
            "cc": int(cc),
            "f_prev": n(p, "f"), "f_cur": n(c, "f"),
            "i_prev": n(p, "i"), "i_cur": n(c, "i"),
            "p_prev": n(p, "p"), "p_cur": n(c, "p"),
        })

    out_path = Path(out_json)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(out, indent=2) + "\n")
    err(f"Wrote {out_path} ({len(out['counties'])} counties; {y_prev} → {y_cur}, through {out['through'][5:]})")


if __name__ == "__main__":
    main()
