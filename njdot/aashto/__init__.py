"""AASHTO Crash.csv ingestion pipeline.

Subcommands exposed via `njdot aashto`:
  - `schema`     — AASHTO crashes → NJDOT-schema combined parquet
  - `persons`    — AASHTO persons → DOTr-style occupants + pedestrians supplements
  - `vehicles`   — AASHTO vehicles → DOTr-style vehicles supplement (damage + departure)
  - `supplement` — combine AASHTO + NJSP-only fatals + per-crash VTC matrix
  - `db`         — AASHTO crashes / vehicles / occupants / pedestrians / drivers in the crash-level DB schemas
  - `portal`     — portal "Raw Tables" CSVs (2019+) → parquet, minus personal details
  - `portal-stats` — each portal snapshot's daily crash counts by county (freshness page)
  - `portal-history` — per-version count changes in each year's latest export (the freshness page's "as of" slider)
  - `portal-ingest` — archive portal downloads (private remote), logging rows added/removed/changed

The lower-level `normalize.py` (Crash.csv → AASHTO per-table parquets) is
still a `uv run --script` entrypoint since it only runs locally after a
manual `Crash.csv` download.
"""
import click


@click.group('aashto')
def aashto():
    """Tools for AASHTO Crash.csv pipeline."""
    pass


from njdot.aashto.to_njdot_schema import schema
from njdot.aashto.to_njdot_persons import persons
from njdot.aashto.to_njdot_vehicles import vehicles
from njdot.aashto.supplement_with_sp import supplement
from njdot.aashto.to_njdot_db import db
from njdot.aashto.portal import portal
from njdot.aashto.portal_history import portal_history
from njdot.aashto.portal_stats import portal_stats
from njdot.aashto.portal_ingest import portal_ingest

aashto.add_command(schema)
aashto.add_command(persons)
aashto.add_command(vehicles)
aashto.add_command(supplement)
aashto.add_command(db)
aashto.add_command(portal)
aashto.add_command(portal_history)
aashto.add_command(portal_stats)
aashto.add_command(portal_ingest)
