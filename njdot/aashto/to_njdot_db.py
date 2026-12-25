"""AASHTO crashes, vehicles, occupants, pedestrians and drivers (2023+) in the
crash-level DB schemas (`www/public/njdot/<tbl>.db`).

`njdot aashto db -t <tbl>` writes `njdot/data/aashto_db_<tbl>.parquet`, with
the same columns and dtypes as the legacy `njdot/data/<tbl>.parquet` (one row
per record, indexed by `id`). `njdot compute db -t <tbl>` replaces the legacy
rows of those years with it (`write_db`), after `check_appendable`.

The legacy combined parquets stay 2001–2023: `agg`/`cube` add AASHTO rows
from `aashto_supplemented_*` themselves (AASHTO supersedes the legacy 2023
there too), so adding them there would count them twice. The DBs follow the
charts:
  - 2023 comes from AASHTO, like 2024+ (`DB_YEARS`). AASHTO 2023's fatals
    match NJSP's exactly; the legacy files have about 75 more under a broader
    rule. AASHTO lacks vehicles' model, year, colour and registration, so
    those come from the legacy vehicle of the same crash and make
    (`with_legacy_vehicle_details`).
  - NJSP fatals NJ DOT has no fatal record of are in, as in the charts
    (`supplement_with_sp.njsp_fatals`): a non-fatal NJ DOT crash NJSP's is
    becomes fatal, and the rest are `case='NJSP-<njsp_id>'` crashes with no
    vehicles or people (`with_njsp_fatals`).
  - A crash entered twice at the same time is one crash (`normalize.dedup_crashes`).

IDs. AASHTO's `Crash ID` isn't stable: a re-ingestion gave most 2023–25
crashes new IDs, and an amended report gets a new one. So ids come from the
crash's natural key, `(cc, mc, case, date)`: `id = 2**52 + h`, with `h` the
key's BLAKE2b hash mod 2**52. That puts every id in `[2**52, 2**53)`: above
the legacy ids (< 2**31), and still an exact JS number (the API and site read
ids as numbers). Rows sharing a natural key (a few dozen a year: the same
case number at different times, after `dedup_crashes`) are ranked by
`Crash ID` and suffixed `|1`, `|2`, ….
Children hash the crash's key plus `v|<vn>`, `o|<vn>|<on>`, `p|<pn>` or
`d|<vn>`. A hash collision (≈3e-5 expected per table) moves the larger key to
the next free id.

Which records:
  - crashes whose `(County, Municipality)` resolves to `(cc, mc)` (as in
    `agg.load_combined`; the crash page's URL needs both);
  - vehicles: `Unit Type == 'Vehicle'` (pedestrians, cyclists and personal
    conveyances are units in AASHTO, with copied vehicle fields); `make` is
    the raw `Vehicle Make` (`'None'` → null), unlike the cube's `makes.py`
    groups;
  - occupants: `Person Type` Driver or Passenger; `vehicle_id` is null when
    the person's unit isn't a DB vehicle;
  - pedestrians: `Person Type` Pedestrian or Pedalcyclist;
  - drivers: one per DB vehicle, `sex` from its Driver person.

Severity is strict (`Fatal Crash Indicator == 'Y'`, see `infer_severity`);
`tk` is `Crash Fatality Count`, `tk0` NJ DOT's broader `Total Killed`. The
victim-count columns (`df`…`un`) come from the person records, as in
`supplement_with_sp.compute_vtc`. Codes follow the 2017+ NJTR-1 tables
(`njdot/codes.py`, `www/src/njdot/codes.json`); a label missing from a map
raises, so a new label fails the build instead of turning null. Columns
without an AASHTO counterpart are null; none holds names, plates, licence
numbers, birth dates or addresses.
"""
import sys
from functools import partial
from hashlib import blake2b
from typing import Optional

import click
import pandas as pd

from njdot.aashto.supplement_with_sp import CONDITION_MAP, VTC_COLS, _pos_to_vt, fill_fatal_vtc, njsp_fatals, njsp_residuals
from njdot.aashto.to_njdot_persons import SEVERITY_MAP, SEX_MAP, normalize_age
from njdot.aashto.to_njdot_schema import infer_severity, load_cc2mc2mn, lookup_cc_mc, to_int
from njdot.aashto.to_njdot_vehicles import map_departure
from njdot.paths import CRASHES_PQT, VEHICLES_PQT, aashto_db_path, aashto_year_path
from njdot.tbls import Tbl, tbls_opt
from njsp.match_njdot import VICTIM_KILLED
from njsp.paths import NJSP_NJDOT_RESIDUALS

err = partial(print, file=sys.stderr)

DB_YEARS = (2023, 2024, 2025)
ID_BASE = 1 << 52
ID_MASK = ID_BASE - 1

# Legacy `njdot/data/<tbl>.parquet` dtypes (index `id`), except the AASHTO
# ids and foreign keys need 64 bits (`Int64`/`int64`), and `cell_phone` is
# unknown (`boolean`, all NA).
SCHEMAS = {
    'crashes': {
        'year': 'int32',
        'cc': 'int8',
        'mc': 'float64',
        'case': 'object',
        'dt': 'datetime64[us]',
        'mc_dot': 'int8',
        'pdc': 'object',
        'pdn': 'object',
        'station': 'object',
        'tk0': 'int8',
        'ti0': 'int8',
        'pk0': 'int8',
        'pi0': 'int8',
        'severity': 'object',
        'Intersection': 'object',
        'alcohol': 'bool',
        'hazmat': 'bool',
        'crash_type': 'Int8',
        'tv': 'int8',
        'road': 'object',
        'road_direction': 'object',
        'route': 'Int16',
        'Route Suffix': 'object',
        'sri': 'object',
        'mp': 'float32',
        'road_system': 'Int8',
        'road_character': 'Int8',
        'road_surface': 'Int8',
        'surface_condition': 'Int8',
        'light_condition': 'Int8',
        'env_condition': 'Int8',
        'road_divided': 'Int8',
        'ttcz': 'object',
        'cross_street_distance': 'Int16',
        'Unit Of Measurement': 'object',
        'Direction From Cross Street': 'object',
        'cross_street': 'object',
        'Is Ramp': 'object',
        'ramp_route': 'object',
        'Ramp To/From Route Direction': 'object',
        'speed_limit': 'Int8',
        'speed_limit_cross': 'Int8',
        'olat': 'float64',
        'olon': 'float64',
        'cell_phone': 'boolean',
        'Other Property Damage': 'object',
        'Reporting Badge No.': 'object',
        'cc0': 'Int8',
        'mc0': 'Int8',
        'occ': 'Int8',
        'omc': 'Int8',
        'reason': 'object',
        'ilon': 'float64',
        'ilat': 'float64',
        'icc': 'Int8',
        'imc': 'Int8',
        'horizontal_alignment': 'Int8',
        'road_grade': 'Int8',
        'first_harmful_event': 'Int8',
        **{col: 'int64' for col in VTC_COLS},
        'tk': 'int8',
        'ti': 'int8',
        'pk': 'int8',
        'pi': 'int8',
    },
    'vehicles': {
        'crash_id': 'Int64',
        'vn': 'int8',
        'ins_co': 'Int16',
        'owner_state': 'object',
        'make': 'object',
        'model': 'object',
        'color': 'object',
        'vy': 'Int16',
        'state': 'object',
        'rm_by': 'Int8',
        'impact_loc': 'Int8',
        'damage_loc': 'Int8',
        'type': 'Int8',
        'use': 'object',
        'cargo_type': 'Int8',
        'cir1': 'Int8',
        'cir2': 'Int8',
        'dir': 'Int8',
        'act': 'Int8',
        'ev1': 'Int8',
        'ev2': 'Int8',
        'ev3': 'Int8',
        'ev4': 'Int8',
        'oversize': 'Int8',
        'hit_run': 'bool',
        'departure': 'Int8',
        'damage': 'Int8',
        'ev': 'Int8',
    },
    'occupants': {
        'crash_id': 'Int64',
        'vehicle_id': 'Int64',
        'on': 'Int8',
        'condition': 'Int8',
        'pos': 'Int8',
        'eject': 'Int8',
        'age': 'Int8',
        'sex': 'object',
        'inj_loc': 'Int8',
        'inj_type': 'Int8',
        'med_refused': 'object',
        'safety_avail': 'Int8',
        'safety_used': 'Int8',
        'airbag': 'Int8',
        'hospital': 'object',
    },
    'pedestrians': {
        'crash_id': 'Int64',
        'pn': 'Int8',
        'condition': 'Int8',
        'city': 'object',
        'state': 'object',
        'zip': 'object',
        'dob': 'object',
        'age': 'Int8',
        'sex': 'object',
        'alc_test_given': 'object',
        'alc_test_type': 'object',
        'alc_test_results': 'object',
        'charge1': 'object',
        'summons1': 'object',
        'traffic_controls': 'Int8',
        'cir1': 'Int8',
        'cir2': 'Int8',
        'dir': 'Int8',
        'act': 'Int8',
        'inj_loc': 'Int8',
        'inj_type': 'Int8',
        'med_refused': 'Int8',
        'safety_used': 'Int8',
        'hospital': 'object',
        'status1': 'Int8',
        'cyclist': 'bool',
        'other': 'bool',
        'charge2': 'object',
        'summons2': 'object',
        'charge3': 'object',
        'summons3': 'object',
        'charge4': 'object',
        'summons4': 'object',
        'status2': 'Int8',
    },
    'drivers': {
        'crash_id': 'Int64',
        'vn': 'int8',
        'city': 'object',
        'state': 'object',
        'zip': 'object',
        'license_state': 'object',
        'dob': 'object',
        'sex': 'object',
        'alc_test_given': 'object',
        'alc_test_type': 'object',
        'alc_test_results': 'object',
        'charge1': 'object',
        'summons1': 'object',
        'status1': 'Int8',
        'pn': 'Int8',
        'charge2': 'object',
        'summons2': 'object',
        'charge3': 'object',
        'summons3': 'object',
        'charge4': 'object',
        'summons4': 'object',
        'status2': 'Int8',
    },
}

# (legacy, AASHTO) dtype pairs `check_appendable` accepts besides equality:
# 64-bit ids / FKs, and nullable `cell_phone`. SQLite stores both sides alike.
COMPATIBLE_DTYPES = {
    ('int32', 'int64'),
    ('Int32', 'Int64'),
    ('bool', 'boolean'),
}

# Label → code maps. A `None` value means "known label, no code" (→ null).
NA_CODES = {'Unknown': 0, 'Not Applicable': 98}
LIGHT = {
    'Daylight': 1,
    'Dawn': 2,
    'Dusk': 3,
    'Dark (street lights off)': 4,
    'Dark (no street lights)': 5,
    'Dark (street lights on, continuous)': 6,
    'Dark (street lights on, spot)': 7,
    **NA_CODES,
}
SURFACE = {
    'Dry': 1,
    'Wet': 2,
    'Snowy': 3,
    'Icy': 4,
    'Slush': 5,
    'Water (Standing/Moving)': 6,
    'Sand': 7,
    'Oil/Fuel': 8,
    'Mud, Dirt, Gravel': 9,
    **NA_CODES,
}
WEATHER = {
    'Clear': 1,
    'Rain': 2,
    'Snow': 3,
    'Fog/Smog/Smoke': 4,
    'Overcast': 5,
    'Sleet/Hail': 6,
    'Freezing Rain': 7,
    'Blowing Snow': 8,
    'Blowing Sand/Dirt': 9,
    'Severe Crosswinds': 10,
    **NA_CODES,
}
ROAD_SYSTEM = {
    'NJDOT Interstate': 1,
    'NJDOT State Highway': 2,
    'State Authority': 3,
    'State Park or Institution': 4,
    'County': 5,
    'Co Auth, Park or Inst': 6,
    'Municipal': 7,
    'Mun Auth, Park or Inst': 8,
    'Private Property': 9,
    'US Govt Property': 10,
    **NA_CODES,
}
ROAD_SURFACE = {
    'Concrete': 1,
    'Blacktop': 2,
    'Gravel': 3,
    'Steel Grid': 4,
    'Dirt': 5,
    **NA_CODES,
}
ROAD_MEDIAN = {
    'Barrier Median': 1,
    'Curbed Median': 2,
    'Grass Median': 3,
    'Painted Median': 4,
    'None': 5,
    **NA_CODES,
}
HORIZONTAL_ALIGNMENT = {
    'Straight': 1,
    'Curved Left': 2,
    'Curved Right': 3,
    **NA_CODES,
}
ROAD_GRADE = {
    'Level': 4,
    'Down Hill': 5,
    'Up Hill': 6,
    'Hill Crest': 7,
    'Sag (Bottom)': 8,
    **NA_CODES,
}
# Legacy `ttcz` is a 2-char string code.
TRAFFIC_CONTROL_ZONE = {
    'None': '01',
    'Construction Zone': '02',
    'Maintenance Zone': '03',
    'Utility Zone': '04',
    'Incident Zone': '05',
    'Unknown': '00',
    'Not Applicable': '98',
}
CRASH_TYPE = {
    'Same Direction (Rear End)': 1,
    'Same Direction (Side Swipe)': 2,
    'Right Angle': 3,
    'Opposite Direction (Head On, Angular)': 4,
    'Opposite Direction (Side Swipe)': 5,
    'Struck Parked Vehicle': 6,
    'Left Turn/U Turn': 7,
    'Backing': 8,
    'Encroachment': 9,
    'Overturned': 10,
    'Fixed Object': 11,
    'Animal': 12,
    'Pedestrian': 13,
    'Pedalcyclist': 14,
    'Non-Fixed Object': 15,
    'Railcar - Vehicle': 16,
    'Non-Collision': 99,  # no NJTR-1 code; legacy "Other" (99) is about this much larger than AASHTO's
    'Other': 99,
    'Unknown': 0,
}
# First / Most Harmful Event (crash and vehicle tables spell a few differently)
EVENT = {
    'Overturn/Rollover': 1,
    'Fire/Explosion': 2,
    'Immersion': 3,
    'Jackknife': 4,
    'Ran Off Road - Right': 5,
    'Ran Off Road - Left': 6,
    'Crossed Median': 7,
    'Crossed Centerline': 8,
    'Cargo/Equipment Loss or Shift': 9,
    'Separation of Units': 10,
    'Fell/Jumped From Vehicle': 11,
    'Fell/Jumped from Vehicle': 11,
    'Thrown/Fallen/Falling Object': 12,
    'Equipment Failure': 13,
    'Downhill/Runaway': 14,
    'Reentered Roadway': 15,
    'Other Non-Collision': 19,
    'Pedalcyclist': 21,
    'Pedacyclist': 21,
    'Pedestrian': 22,
    'Train/Trolley/Other Railcar': 23,
    'Deer': 24,
    'Other Animal': 25,
    'MV in Transport': 26,
    'MV in Transport, Other Roadway': 27,
    'Parked MV': 28,
    'Work Zone or Maint Equipment': 29,
    'Struck by Object Set in Motion by MV': 30,
    'Other Non-Fixed Object': 39,
    'Impact Attenuator or Crash Cushion': 41,
    'Impact Attenuator or/Crash Cushion': 41,
    'Bridge Overhead Structure': 42,
    'Bridge Pier or Support': 43,
    'Bridge Parapet End': 44,
    'Bridge Rail': 45,
    'Guide Rail Face': 46,
    'Guide Rail End': 47,
    'Concrete Traffic Barrier': 48,
    'Other Traffic Barrier': 49,
    'Traffic Sign Support': 50,
    'Traffic Signal Standard': 51,
    'Utility Pole': 52,
    'Light Standard': 53,
    'Other Post, Pole, Support': 54,
    'Culvert': 55,
    'Curb': 56,
    'Ditch': 57,
    'Embankment': 58,
    'Fence': 59,
    'Tree': 60,
    'Mailbox': 61,
    'Fire Hydrant': 62,
    'Other Fixed Object': 69,
    **NA_CODES,
}
VEHICLE_TYPE = {
    'Car/Station Wagon/Minivan': 1,
    'Passenger Van (<9 Seats)': 2,
    'Cargo Van (10K lbs or less)': 3,
    'Sport Utility Vehicle': 4,
    'Pick Up': 5,
    'Recreational Vehicle': 6,
    'All Terrain Vehicle': 7,
    'Motorcycle': 8,
    '(reserved)': 9,
    'Any previous w/Trailer': 10,
    'Motorized Bicycle (Moped)': 11,
    'Streetcar/Trolley': 12,
    'Pedacycle': 13,
    'Golf Cart': 14,
    'Low Speed Vehicle': 15,
    'Snowmobile': 16,
    'Personal Conveyance': 17,
    'Other Pass Vehicle*': 19,
    'Single Unit (2 axle)': 20,
    'Single Unit (3 axle)': 21,
    'Truck 2Axle w/Trailer': 22,
    'Truck 3Axle w/Trailer': 23,
    'Truck Tractor (Bobtail)': 24,
    'Tractor Semi- Trailer': 25,
    'Tractor Double': 26,
    'Tractor Triple': 27,
    'Other Truck*': 29,
    'Bus/Large Van/Limo (9-15 Seats)': 30,
    'Bus (More than 15 Seats)': 31,
    'Equipment/Machinery': 40,
    **NA_CODES,
}
# Legacy `use` is a 2-char string code.
VEHICLE_USE = {
    'Personal': '01',
    'Business/Commerce': '02',
    'Government': '03',
    'Responding to Emergency': '04',
    'Machinery in Use': '05',
    'Unknown': '00',
    'Not Applicable': '98',
}
DIRECTION = {
    'North': 1,
    'East': 2,
    'South': 3,
    'West': 4,
    **NA_CODES,
}
# Clock points, as the legacy `impact_loc` (12 = front, 6 = rear).
IMPACT = {
    'Right Side - Far Front': 1,
    'Right Side - Near Front': 2,
    'Right Side - Center': 3,
    'Right Side - Near Rear': 4,
    'Right Side - Far Rear': 5,
    'Rear End': 6,
    'Left Side - Far Rear': 7,
    'Left Side - Near Rear': 8,
    'Left Side - Center': 9,
    'Left Side - Near Front': 10,
    'Left Side - Far Front': 11,
    'Front End': 12,
    'Roof': 13,
    'Undercarriage': 14,
    'Overturned': 15,
    'None Visible': None,  # legacy code unknown (17 matches its share, unconfirmed)
}
PRE_CRASH_ACTION = {
    'Going Straight Ahead': 1,
    'Making Right Turn ( not turn on red)': 2,
    'Making Left Turn': 3,
    'Making U-Turn': 4,
    'Starting From Parking': 5,
    'Starting From Traffic': 6,
    'Slowing or Stopping': 7,
    'Stopped in Traffic': 8,
    'Parking': 9,
    'Parked': 10,
    'Changing Lanes': 11,
    'Merging/Entering Traf Lane': 12,
    'Backing': 13,
    'Driverless': 14,
    'Passing': 15,
    'Negotiating Curve': 16,
    'Driving on Shoulder': 17,
    'Right turn on Red': 18,
    'Deliberate Action': 19,  # vehicle/cyclist code (pedestrians' is 46; DB vehicles are vehicles)
    'Other Veh/Cyclist Action': 29,
    'Pedestrian off Road': 31,
    'Walking To/From School': 32,
    'Walking/Jogging With Traffic': 33,
    'Walking/Jogging Against Traffic': 34,
    'Playing in Road': 35,
    'Standing/Lying/Kneeling in Road': 36,
    'Getting On/Off Vehicle': 37,
    'Pushing/Working on Vehicle': 38,
    'Other Working in Roadway': 39,
    'Approaching/Leaving School Bus': 40,
    'Coming From Behind Parked Veh': 41,
    'Crossing/Jaywalking': 42,
    'Crossing at Marked Crosswalk at Intersection': 43,
    'Crossing at Unmarked Crosswalk at Intersection': 44,
    'Crossing at Marked Crosswalk at Mid-Block': 45,
    'Other Pedestrian Action': 49,
    **NA_CODES,
}
DAMAGE = {
    'None': 1,
    'Minor': 2,
    'Moderate/Functional': 3,
    'Disabling': 4,
    **NA_CODES,
}
# `to_njdot_persons.POSITION_MAP`, with the NJTR-1 codes for cargo area (10),
# outside (11) and bus (12). Unknown / n/a stay 0, so the victim counts match
# the persons supplement's.
POSITION = {
    'Driver': 1,
    'Front Seat - Middle': 2,
    'Front Seat - Right Side': 3,
    'Middle Seat - Left Side': 4,
    'Middle Seat - Middle': 5,
    'Middle Seat - Right Side': 6,
    'Rear Seat - Left Side': 7,
    'Rear Seat - Middle': 8,
    'Rear Seat - Right Side': 9,
    'Cargo Area': 10,
    'Riding/Hanging on Outside': 11,
    'Bus Seating': 12,
    'Unknown': 0,
    'Not Applicable': 0,
}
EJECTION = {
    'Not Ejected': 1,
    'Partial Ejection': 2,
    'Ejected': 3,
    'Trapped': 4,
    **NA_CODES,
}
SAFETY_EQUIPMENT = {
    'None': 1,
    'Lap Belt': 2,
    'Harness': 3,
    'Lap Belt & Harness': 4,
    'Child Restraint - Forward Facing': 5,
    'Child Restraint - Rear Facing': 6,
    'Child Restraint - Booster': 7,
    'Helmet': 8,
    'Unapproved Helmet': 9,
    'Safety Vest (Ped only)': 12,
    **NA_CODES,
}
CONDITION = {
    **SEVERITY_MAP,
}
ALC_TEST_GIVEN = {'No': 'N', 'Yes': 'Y', 'Refused': 'R'}
ALC_TEST_TYPE = {'Breath': 'BR', 'Blood': 'BL', 'Urine': 'UR'}
NJSP_ORI = 'NJNSP0000'

# AASHTO columns each table reads
CRASH_KEY_COLS = ['crash_id', 'Case Number', 'County', 'Municipality', 'Date & Time of Crash']
CRASH_COLS = CRASH_KEY_COLS + [
    'Department ORI', 'State Police Station',
    'Fatal Crash Indicator', 'Crash Fatality Count', 'Total Killed', 'Total Injured',
    'Total Pedestrians Killed', 'Total Injured Pedestrians', 'Total Vehicles',
    'Latitude', 'Longitude', 'Geopoint (Calculated)', 'Unable to Geocode Crash',
    'SRI', 'Milepost', 'Route Number', 'Route Suffix', 'Street Name', 'Intersect Street Name',
    'Distance From Intersection (Ft)', 'Direction From Intersection', 'Ramp', 'Ramp Route Number',
    'Speed Limit', 'Intersection Speed Limit',
    'Light Condition', 'Surface Condition', 'Weather Condition', 'Crash Type', 'Road System',
    'Road Surface Type', 'Road Character - Grade', 'Road Horizontal Alignment', 'Road Median',
    'At Intersection', 'Roadway Direction', 'Traffic Control Zone',
    'Alcohol Involved', 'Hazmat Involved', 'First Harmful Event',
]
VEHICLE_COLS = [
    'crash_id', 'vehicle_index', 'Unit Type', 'Vehicle Make', 'Vehicle Type', 'Vehicle Use',
    'Direction of Travel', 'Initial Impact', 'Most Harmful Event of Unit', 'Pre-Crash Action',
    'Extent of Damage', 'Hit and Run', 'Removed To', 'Alcohol Test Given', 'Alcohol Test Type',
]
PERSON_COLS = [
    'crash_id', 'person_index', 'vehicle_index', 'Person Type', 'Position in Vehicle', 'Ejection',
    'Severity Rating (Person)', 'Age', 'Sex', 'Safety Equipment Used', 'Safety Equipment Available',
]
# Inputs each table needs, besides crashes
TBL_INPUTS = {
    'crashes': ['persons'],
    'vehicles': ['vehicles'],
    'occupants': ['vehicles', 'persons'],
    'pedestrians': ['persons'],
    'drivers': ['vehicles', 'persons'],
}


def key_id(key: str) -> int:
    """`key`'s id before collision handling: `2**52 + (BLAKE2b-64(key) mod 2**52)`."""
    digest = blake2b(key.encode(), digest_size=8).digest()
    return ID_BASE + (int.from_bytes(digest, 'big') & ID_MASK)


def assign_ids(keys: pd.Series, taken: Optional[set] = None) -> pd.Series:
    """Ids in `[2**52, 2**53)` for unique string `keys` (same index), avoiding
    ids in `taken`.

    Keys are taken in sorted order; one whose id is taken moves to the next
    free id (wrapping within the range), so the result depends only on the
    set of keys (and `taken`)."""
    if keys.isna().any():
        raise ValueError(f"{keys.isna().sum()} null keys")
    dupes = keys[keys.duplicated(keep=False)]
    if len(dupes):
        raise ValueError(f"{len(dupes)} duplicate keys, e.g. {sorted(dupes.unique())[:3]}")
    taken = set(taken or ())
    ids = {}
    for idx, key in keys.sort_values(kind='stable').items():
        i = key_id(key)
        while i in taken:
            i = ID_BASE + ((i - ID_BASE + 1) & ID_MASK)
        taken.add(i)
        ids[idx] = i
    return pd.Series(ids, dtype='int64').reindex(keys.index)


def code(s: pd.Series, mapping: dict, dtype: str = 'Int8') -> pd.Series:
    """Map labels to codes. Null → null; a label `mapping` lacks raises."""
    unmapped = s[s.notna() & ~s.isin(list(mapping))]
    if len(unmapped):
        counts = unmapped.value_counts().to_dict()
        raise ValueError(f"{s.name!r}: unmapped labels {counts}")
    out = s.map(mapping)
    if dtype == 'object':
        return out.astype(object).where(out.notna(), None)
    return out.astype(dtype)


def num(s: pd.Series, dtype: str, lo: Optional[float] = None, hi: Optional[float] = None) -> pd.Series:
    """Numeric values within `[lo, hi]`, rounded for integer dtypes; others null."""
    v = pd.to_numeric(s, errors='coerce')
    if lo is not None:
        v = v.where(v >= lo)
    if hi is not None:
        v = v.where(v <= hi)
    if dtype.lower().startswith('int'):
        v = v.round()
    return v.astype(dtype)


def small_int(s: pd.Series, dtype: str = 'int8') -> pd.Series:
    """Cast to `dtype`, raising (instead of wrapping) on out-of-range values."""
    info = {'int8': 127, 'Int8': 127, 'int16': 32767, 'Int16': 32767}[dtype]
    bad = s[s.notna() & ((s > info) | (s < -info - 1))]
    if len(bad):
        raise ValueError(f"{s.name!r}: {len(bad)} values outside {dtype}, e.g. {bad.iloc[0]}")
    return s.astype(dtype)


def text(s: pd.Series) -> pd.Series:
    """Strings, with null as `None`."""
    return s.astype(object).where(s.notna(), None)


def first_value(s: pd.Series) -> pd.Series:
    """First non-empty `;`-separated value ('No;No' → 'No', ';No' → 'No'); null stays null."""
    parts = s.str.split(';')
    return parts.map(lambda vs: next((v.strip() for v in vs if v.strip()), None) if isinstance(vs, list) else None)


def first_char(s: pd.Series) -> pd.Series:
    """'North' → 'N'; null stays null."""
    return text(s.str[:1])


def conform(df: pd.DataFrame, tbl: Tbl) -> pd.DataFrame:
    """`df`'s columns in `SCHEMAS[tbl]` order and dtypes; absent columns null."""
    out = pd.DataFrame(index=df.index)
    for col, dtype in SCHEMAS[tbl].items():
        if col in df:
            s = df[col]
            out[col] = text(s) if dtype == 'object' else s.astype(dtype)
        elif dtype == 'object':
            out[col] = pd.Series([None] * len(df), index=df.index, dtype=object)
        elif dtype in ('bool', 'int8', 'int32', 'int64'):
            raise ValueError(f"{tbl}.{col}: non-nullable {dtype} column missing")
        else:
            out[col] = pd.Series(None, index=df.index, dtype=dtype)
    return out


def resolve_crashes(crashes: pd.DataFrame, year: int, lookup: dict) -> pd.DataFrame:
    """One year's AASHTO crashes with resolvable `(cc, mc)`, plus `year`, `cc`,
    `mc`, the natural key `ck` (`cc|mc|case|date`, suffixed `|k` for the
    k-th repeat by `Crash ID`) and `ckb`, the unsuffixed key of crashes that
    don't share it (else null). Unresolvable rows are dropped (logged)."""
    cc_mc = [lookup_cc_mc(lookup, c, m) for c, m in zip(crashes['County'], crashes['Municipality'])]
    cc = pd.Series([x[0] for x in cc_mc], index=crashes.index, dtype='Int64')
    mc = pd.Series([x[1] for x in cc_mc], index=crashes.index, dtype='Int64')
    resolved = cc.notna() & mc.notna()
    n_unresolved = (~resolved).sum()
    if n_unresolved:
        err(f"  {year}: dropping {n_unresolved:,} of {len(crashes):,} crashes with unresolved (County, Municipality)")
    c = crashes[resolved].copy()
    c['year'] = year
    c['cc'] = cc[resolved]
    c['mc'] = mc[resolved]
    dt = pd.to_datetime(c['Date & Time of Crash'], format='ISO8601')
    if dt.isna().any():
        raise ValueError(f"{year}: {dt.isna().sum()} crashes without a date")
    other_years = dt.dt.year != year
    if other_years.any():
        raise ValueError(f"{year}: {other_years.sum()} crashes dated in other years")
    c['dt'] = dt.astype('datetime64[us]')
    case = c['Case Number'].astype(str).str.strip()
    base = c['cc'].astype(str) + '|' + c['mc'].astype(str) + '|' + case + '|' + dt.dt.strftime('%Y-%m-%d')
    c['case'] = case
    c['_base'] = base
    c['_cid'] = pd.to_numeric(c['crash_id'], errors='raise')
    c = c.sort_values(['_base', '_cid'])
    rank = c.groupby('_base').cumcount()
    c['ck'] = c['_base'].where(rank == 0, c['_base'] + '|' + rank.astype(str))
    c['ckb'] = c['_base'].where(c.groupby('_base')['_base'].transform('size') == 1)
    n_repeats = (rank > 0).sum()
    if n_repeats:
        err(f"  {year}: {n_repeats:,} crashes repeat an earlier (cc, mc, case, date)")
    return c.drop(columns=['_base', '_cid']).sort_index()


def join_crashes(children: pd.DataFrame, crashes: pd.DataFrame) -> pd.DataFrame:
    """AASHTO child rows of `crashes` (resolved, with `id`), with the crash's
    `year`, `ck`, `ckb` and `crash_db_id`. Children of dropped crashes are dropped."""
    keys = crashes[['year', 'crash_id', 'ck', 'ckb', 'id']].rename(columns={'id': 'crash_db_id'})
    return children.merge(keys, on=['year', 'crash_id'], how='inner', validate='many_to_one')


def vehicle_frame(vehicles: pd.DataFrame) -> pd.DataFrame:
    """AASHTO vehicle units (joined to crashes) → DB vehicles (`ck` kept)."""
    v = vehicles[vehicles['Unit Type'] == 'Vehicle'].copy()
    vn = pd.to_numeric(v['vehicle_index'], errors='raise').astype('int64') + 1
    v['vn'] = small_int(vn.rename('vn'))
    v['crash_id'] = v['crash_db_id'].astype('Int64')
    v['make'] = text(v['Vehicle Make'].mask(v['Vehicle Make'] == 'None'))
    v['impact_loc'] = code(v['Initial Impact'], IMPACT)
    v['type'] = code(v['Vehicle Type'], VEHICLE_TYPE)
    v['use'] = code(v['Vehicle Use'], VEHICLE_USE, 'object')
    v['dir'] = code(v['Direction of Travel'], DIRECTION)
    v['act'] = code(v['Pre-Crash Action'], PRE_CRASH_ACTION)
    v['ev'] = code(v['Most Harmful Event of Unit'], EVENT)
    v['damage'] = code(v['Extent of Damage'], DAMAGE)
    v['departure'] = v['Removed To'].map(map_departure).fillna(0).astype('Int8')
    v['hit_run'] = v['Hit and Run'] == 'Yes'
    v['vkey'] = v['ck'] + '|v|' + v['vn'].astype(str)
    v.index = pd.Index(assign_ids(v['vkey']).values, name='id')
    return v


def person_frame(persons: pd.DataFrame) -> pd.DataFrame:
    """AASHTO persons (joined to crashes), with `vn` (0 when unlinked) and
    `ghost` (a Driver with no position; see `to_njdot_persons`)."""
    p = persons.copy()
    vi = pd.to_numeric(p['vehicle_index'], errors='raise').astype('Int64')
    p['vn'] = small_int((vi + 1).fillna(0).astype('int64').rename('vn'))
    p['_pi'] = pd.to_numeric(p['person_index'], errors='raise').astype('int64')
    pos_blank = p['Position in Vehicle'].isna() | (p['Position in Vehicle'] == 'None')
    p['ghost'] = (p['Person Type'] == 'Driver') & pos_blank
    return p


def occupants_frame(persons: pd.DataFrame, vehicles: Optional[pd.DataFrame] = None) -> pd.DataFrame:
    """Drivers and passengers → DB occupants. `vehicles` (`vehicle_frame`
    output) gives `vehicle_id`; without it, or for a unit that isn't a DB
    vehicle, it's null."""
    o = persons[persons['Person Type'].isin(['Driver', 'Passenger'])].copy()
    o = o.sort_values(['crash_db_id', 'vn', '_pi'])
    o['on'] = small_int((o.groupby(['crash_db_id', 'vn']).cumcount() + 1).rename('on')).astype('Int8')
    o['crash_id'] = o['crash_db_id'].astype('Int64')
    if vehicles is None:
        o['vehicle_id'] = pd.Series(pd.NA, index=o.index, dtype='Int64')
    else:
        vids = pd.DataFrame({'crash_id': vehicles['crash_id'].values, 'vn': vehicles['vn'].values, 'vehicle_id': vehicles.index.values})
        o = o.reset_index(drop=True).merge(vids, on=['crash_id', 'vn'], how='left', validate='many_to_one')
        o['vehicle_id'] = o['vehicle_id'].astype('Int64')
    label = o['Position in Vehicle']
    pos = code(label.mask(o['ghost'] | (label == 'None')), POSITION)
    real_driver = (o['Person Type'] == 'Driver') & ~o['ghost']
    o['pos'] = pos.mask(real_driver, 1).mask(o['ghost'], 0).astype('Int8')
    o['condition'] = code(o['Severity Rating (Person)'], CONDITION)
    o['eject'] = code(o['Ejection'], EJECTION)
    o['age'] = normalize_age(o['Age'])
    o['sex'] = code(o['Sex'], SEX_MAP, 'object').fillna('')
    o['safety_used'] = code(o['Safety Equipment Used'], SAFETY_EQUIPMENT)
    o['safety_avail'] = code(o['Safety Equipment Available'], SAFETY_EQUIPMENT)
    okey = o['ck'] + '|o|' + o['vn'].astype(str) + '|' + o['on'].astype(str)
    o.index = pd.Index(assign_ids(okey).values, name='id')
    return o


def pedestrians_frame(persons: pd.DataFrame) -> pd.DataFrame:
    """Pedestrians and pedalcyclists → DB pedestrians."""
    p = persons[persons['Person Type'].isin(['Pedestrian', 'Pedalcyclist'])].copy()
    p = p.sort_values(['crash_db_id', '_pi'])
    p['pn'] = small_int((p.groupby('crash_db_id').cumcount() + 1).rename('pn')).astype('Int8')
    p['crash_id'] = p['crash_db_id'].astype('Int64')
    p['condition'] = code(p['Severity Rating (Person)'], CONDITION)
    p['age'] = normalize_age(p['Age'])
    p['sex'] = code(p['Sex'], SEX_MAP, 'object').fillna('')
    p['safety_used'] = code(p['Safety Equipment Used'], SAFETY_EQUIPMENT)
    p['cyclist'] = p['Person Type'] == 'Pedalcyclist'
    p['other'] = False
    p['pkey'] = p['ck'] + '|p|' + p['pn'].astype(str)
    p.index = pd.Index(assign_ids(p['pkey']).values, name='id')
    return p


def drivers_frame(vehicles: pd.DataFrame, persons: pd.DataFrame) -> pd.DataFrame:
    """One row per DB vehicle; `sex` from its Driver person (one with a
    position first, then the lowest `person_index`), else ''."""
    d = persons[persons['Person Type'] == 'Driver'].sort_values(['crash_db_id', 'vn', 'ghost', '_pi'])
    d = d.drop_duplicates(['crash_db_id', 'vn'])
    sexes = pd.DataFrame({
        'crash_id': d['crash_db_id'].astype('Int64').values,
        'vn': d['vn'].values,
        'sex': code(d['Sex'], SEX_MAP, 'object').fillna('').values,
    })
    v = vehicles
    out = pd.DataFrame({
        'crash_id': v['crash_id'].values,
        'vn': v['vn'].values,
        'alc_test_given': code(first_value(v['Alcohol Test Given']), ALC_TEST_GIVEN, 'object').fillna('').values,
        'alc_test_type': code(first_value(v['Alcohol Test Type']), ALC_TEST_TYPE, 'object').fillna('').values,
    })
    out = out.merge(sexes, on=['crash_id', 'vn'], how='left', validate='one_to_one')
    out['sex'] = out['sex'].fillna('')
    dkey = v['ck'].values + '|d|' + v['vn'].astype(str).values
    out.index = pd.Index(assign_ids(pd.Series(dkey)).values, name='id')
    return out


def victim_counts(occupants: pd.DataFrame, pedestrians: pd.DataFrame) -> pd.DataFrame:
    """25 victim-type × condition counts per `crash_id`, as `compute_vtc`."""
    o = pd.DataFrame({
        'crash_id': occupants['crash_id'],
        'vtc': occupants['pos'].map(_pos_to_vt) + occupants['condition'].map(CONDITION_MAP).fillna('n'),
    })
    p = pd.DataFrame({
        'crash_id': pedestrians['crash_id'],
        'vtc': pedestrians['cyclist'].map({True: 'b', False: 'p'}) + pedestrians['condition'].map(CONDITION_MAP).fillna('n'),
    })
    vp = pd.concat([o, p], ignore_index=True)
    counts = vp.groupby(['crash_id', 'vtc']).size().unstack(fill_value=0)
    counts.index = counts.index.astype('int64')
    return counts.reindex(columns=VTC_COLS, fill_value=0).astype('int64')


def crashes_frame(c: pd.DataFrame, vtc: pd.DataFrame) -> pd.DataFrame:
    """Resolved AASHTO crashes (with `id`) → DB crashes."""
    out = pd.DataFrame(index=pd.Index(c['id'].values, name='id'))
    col = lambda name: pd.Series(c[name].values, index=out.index, name=name)
    out['year'] = col('year').astype('int32')
    out['cc'] = small_int(col('cc').astype('int64').rename('cc'))
    out['mc'] = col('mc').astype('float64')
    out['case'] = col('case')
    out['dt'] = col('dt')
    out['mc_dot'] = small_int(col('mc').astype('int64').rename('mc_dot'))
    njsp = col('Department ORI') == NJSP_ORI
    out['pdc'] = text(pd.Series('02', index=out.index).where(njsp))
    out['pdn'] = text(pd.Series('New Jersey State Police', index=out.index).where(njsp))
    out['station'] = text(col('State Police Station'))
    count = lambda name: small_int(col(name).map(to_int).rename(name))
    out['tk0'] = count('Total Killed')
    out['ti0'] = count('Total Injured')
    out['pk0'] = count('Total Pedestrians Killed')
    out['pi0'] = count('Total Injured Pedestrians')
    fatal = col('Fatal Crash Indicator').fillna('')
    out['severity'] = [infer_severity(f, i) for f, i in zip(fatal, out['ti0'])]
    out['Intersection'] = code(col('At Intersection'), {'Yes': 'I', 'No': 'B'}, 'object')
    out['alcohol'] = col('Alcohol Involved') == 'Yes'
    out['hazmat'] = col('Hazmat Involved') == 'Yes'
    out['crash_type'] = code(col('Crash Type'), CRASH_TYPE)
    out['tv'] = count('Total Vehicles')
    out['road'] = text(col('Street Name'))
    out['road_direction'] = first_char(col('Roadway Direction'))
    out['route'] = num(col('Route Number'), 'Int16', lo=0, hi=32767)
    out['Route Suffix'] = text(col('Route Suffix').replace('None', ''))
    out['sri'] = text(col('SRI'))
    out['mp'] = num(col('Milepost'), 'float32')
    out['road_system'] = code(col('Road System'), ROAD_SYSTEM)
    out['road_surface'] = code(col('Road Surface Type'), ROAD_SURFACE)
    out['surface_condition'] = code(col('Surface Condition'), SURFACE)
    out['light_condition'] = code(col('Light Condition'), LIGHT)
    out['env_condition'] = code(col('Weather Condition'), WEATHER)
    out['road_divided'] = code(col('Road Median'), ROAD_MEDIAN)
    out['ttcz'] = code(col('Traffic Control Zone'), TRAFFIC_CONTROL_ZONE, 'object')
    distance = num(col('Distance From Intersection (Ft)'), 'Int16', lo=0, hi=32767)
    out['cross_street_distance'] = distance
    out['Unit Of Measurement'] = text(pd.Series('FT', index=out.index).where(distance.notna()))
    out['Direction From Cross Street'] = first_char(col('Direction From Intersection'))
    out['cross_street'] = text(col('Intersect Street Name'))
    out['Is Ramp'] = code(col('Ramp'), {'Yes': 'T', 'No': ''}, 'object')
    out['ramp_route'] = text(col('Ramp Route Number'))
    out['speed_limit'] = num(col('Speed Limit'), 'Int8', lo=1, hi=127)
    out['speed_limit_cross'] = num(col('Intersection Speed Limit'), 'Int8', lo=1, hi=127)
    out['olat'] = num(col('Latitude'), 'float64')
    out['olon'] = num(col('Longitude'), 'float64')
    geocoded = col('Unable to Geocode Crash') != 'Yes'
    calc = col('Geopoint (Calculated)').astype('string')
    out['ilat'] = num(calc.str.extract(r'"lat":\s*(-?[\d.]+)')[0], 'float64').where(geocoded)
    out['ilon'] = num(calc.str.extract(r'"lon":\s*(-?[\d.]+)')[0], 'float64').where(geocoded)
    out['cc0'] = out['cc'].astype('Int8')
    out['mc0'] = out['mc_dot'].astype('Int8')
    out['horizontal_alignment'] = code(col('Road Horizontal Alignment'), HORIZONTAL_ALIGNMENT)
    out['road_grade'] = code(col('Road Character - Grade'), ROAD_GRADE)
    out['first_harmful_event'] = code(col('First Harmful Event'), EVENT)
    counts = vtc.reindex(out.index, fill_value=0)
    for vc in VTC_COLS:
        out[vc] = counts[vc].astype('int64')
    out['tk'] = count('Crash Fatality Count')
    out['ti'] = out['ti0']
    out['pk'] = out['pk0'].where(fatal == 'Y', 0).astype('int8')
    out['pi'] = out['pi0']
    return conform(out, 'crashes')


# Legacy vehicle columns AASHTO lacks (model, year, colour, registration, …)
LEGACY_VEHICLE_COLS = [
    'ins_co', 'owner_state', 'model', 'color', 'vy', 'state', 'rm_by', 'damage_loc',
    'cargo_type', 'cir1', 'cir2', 'ev1', 'ev2', 'ev3', 'ev4', 'oversize',
]


def make_key(s: pd.Series) -> pd.Series:
    """Vehicle make for pairing legacy and AASHTO vehicles ('None' / '' → null)."""
    m = s.astype('string').str.strip().str.upper()
    return m.mask(m.isin(['', 'NONE']))


def legacy_vehicles(years: tuple[int, ...]) -> Optional[pd.DataFrame]:
    """The legacy per-table vehicles (`njdot/data/vehicles.parquet`) of
    `years`' crashes, with the crash's natural key `ckb` (`cc|mc|case|date`,
    as `resolve_crashes`; crashes sharing one are left out), `make_key` and
    `LEGACY_VEHICLE_COLS`. None if no year has legacy crashes."""
    lc = pd.read_parquet(CRASHES_PQT, columns=['year', 'cc', 'mc', 'case', 'dt'], filters=[('year', 'in', list(years))])
    if lc.empty:
        return None
    lc = lc.dropna(subset=['cc', 'mc', 'case', 'dt'])
    ckb = (
        lc['cc'].astype('int64').astype(str) + '|' + lc['mc'].astype('int64').astype(str) + '|'
        + lc['case'].astype(str).str.strip() + '|' + pd.to_datetime(lc['dt']).dt.strftime('%Y-%m-%d')
    )
    ckb = ckb[~ckb.duplicated(keep=False)]
    lv = pd.read_parquet(
        VEHICLES_PQT,
        columns=['crash_id', 'make', *LEGACY_VEHICLE_COLS],
        filters=[('crash_id', '>=', int(lc.index.min())), ('crash_id', '<=', int(lc.index.max()))],
    )
    lv = lv[lv['crash_id'].isin(ckb.index)].copy()
    lv['ckb'] = lv['crash_id'].map(ckb)
    lv['make_key'] = make_key(lv['make'])
    return lv


def with_legacy_vehicle_details(v: pd.DataFrame, legacy: Optional[pd.DataFrame]) -> pd.DataFrame:
    """`vehicle_frame` output, with `LEGACY_VEHICLE_COLS` from the legacy
    vehicle of the same crash and make, where the crash (`ckb`) and the make
    are each unique, on both sides. The two sources number a crash's vehicles
    differently, so the make pairs them."""
    if legacy is None:
        return v
    def unique_makes(df: pd.DataFrame) -> pd.DataFrame:
        df = df[df['ckb'].notna() & df['make_key'].notna()]
        return df[~df.duplicated(['ckb', 'make_key'], keep=False)]
    a = unique_makes(v.assign(make_key=make_key(v['Vehicle Make']), _id=v.index))
    lv = unique_makes(legacy)
    pairs = a[['_id', 'ckb', 'make_key']].merge(lv[['ckb', 'make_key', *LEGACY_VEHICLE_COLS]], on=['ckb', 'make_key'], validate='one_to_one')
    err(f"  vehicles: legacy details for {len(pairs):,} of {len(v):,} (same crash and make)")
    out = v.copy()
    details = pairs.set_index('_id')[LEGACY_VEHICLE_COLS]
    for col in LEGACY_VEHICLE_COLS:
        out[col] = details[col].reindex(out.index)
    return out


def with_njsp_fatals(out: pd.DataFrame, sp: pd.DataFrame) -> pd.DataFrame:
    """DB crashes (`crashes_frame`), with NJSP fatals NJ DOT has no fatal
    record of (`sp`, `njsp_residuals`), by `supplement_with_sp`'s rule
    (`njsp_fatals`): a non-fatal crash NJSP's is becomes fatal with NJSP's
    `tk`; the rest are added as `case='NJSP-<njsp_id>'` rows (no vehicles or
    people; `road` is NJSP's location, the `*0` NJ DOT totals 0), with ids
    after the AASHTO crashes'. Fatal victim counts get NJSP's killed by type
    (added rows), and `uf` takes deaths they miss."""
    upgrades, additions = njsp_fatals(out, sp)
    err(f"  crashes: {len(sp)} NJSP fatals without an NJ DOT fatal: {len(upgrades)} upgrade a non-fatal crash, {len(additions)} added")
    out = out.copy()
    idx = upgrades['idx'].values
    out.loc[idx, 'severity'] = 'f'
    out.loc[idx, 'tk'] = upgrades['tk'].astype('int8').values
    add = additions.reset_index(drop=True)
    date = pd.to_datetime(add['dt']).dt.strftime('%Y-%m-%d')
    case = 'NJSP-' + add['njsp_id'].astype(str)
    keys = add['cc'].astype(str) + '|' + add['mc'].astype(str) + '|' + case + '|' + date
    ids = assign_ids(keys, taken=set(out.index))
    zero = pd.Series(0, index=add.index)
    rows = pd.DataFrame({
        'year': add['year'], 'cc': add['cc'], 'mc': add['mc'].astype('float64'), 'case': case,
        'dt': pd.to_datetime(add['dt']), 'mc_dot': add['mc'], 'severity': 'f',
        'tk0': zero, 'ti0': zero, 'pk0': zero, 'pi0': zero, 'alcohol': False, 'hazmat': False, 'tv': zero,
        'road': add['hint'].mask(add['hint'] == ''), 'mp': add['mp'],
        'cc0': add['cc'], 'mc0': add['mc'],
        **{vc: zero for vc in VTC_COLS},
        'tk': add['tk'], 'ti': zero, 'pk': add['pk'].fillna(0), 'pi': zero,
    })
    rows.index = pd.Index(ids.values, name='id')
    rows = conform(rows, 'crashes')
    out = pd.concat([out, rows])
    added = pd.Series(out.index.isin(rows.index), index=out.index)
    touched = added | pd.Series(out.index.isin(idx), index=out.index)
    killed = add[VICTIM_KILLED].set_axis(rows.index).reindex(out.index)
    fill_fatal_vtc(out, added, touched, killed)
    return out


def read_year(year: int, name: str, columns: list[str]) -> pd.DataFrame:
    df = pd.read_parquet(aashto_year_path(year, f'{name}.parquet'), columns=columns)
    df['year'] = year
    return df


def load_crashes(years: tuple[int, ...], lookup: dict, columns: list[str]) -> pd.DataFrame:
    """Resolved crashes of `years`, with `id`s over all of them."""
    c = pd.concat(
        [resolve_crashes(read_year(y, 'crashes', columns), y, lookup) for y in years],
        ignore_index=True,
    )
    c['id'] = assign_ids(c['ck'])
    return c


def build(
    tbl: Tbl,
    crashes: pd.DataFrame,
    vehicles: Optional[pd.DataFrame] = None,
    persons: Optional[pd.DataFrame] = None,
    sp: Optional[pd.DataFrame] = None,
    legacy: Optional[pd.DataFrame] = None,
) -> pd.DataFrame:
    """`tbl`'s DB rows, from resolved `crashes` (with `id`) and the AASHTO
    `vehicles` / `persons` rows (with `year`) it needs (`TBL_INPUTS`).
    Crashes: plus NJSP's fatals (`sp`, `with_njsp_fatals`). Vehicles: plus
    legacy details (`legacy`, `with_legacy_vehicle_details`)."""
    v = vehicle_frame(join_crashes(vehicles, crashes)) if vehicles is not None else None
    p = person_frame(join_crashes(persons, crashes)) if persons is not None else None
    if tbl == 'crashes':
        vtc = victim_counts(occupants_frame(p), pedestrians_frame(p))
        out = crashes_frame(crashes, vtc)
        return with_njsp_fatals(out, sp) if sp is not None else out
    if tbl == 'vehicles':
        return conform(with_legacy_vehicle_details(v, legacy), 'vehicles')
    if tbl == 'occupants':
        return conform(occupants_frame(p, v), 'occupants')
    if tbl == 'pedestrians':
        return conform(pedestrians_frame(p), 'pedestrians')
    if tbl == 'drivers':
        return conform(drivers_frame(v, p), 'drivers')
    raise ValueError(f"Unknown table {tbl}")


def load(tbl: Tbl, years: tuple[int, ...] = DB_YEARS) -> pd.DataFrame:
    lookup = load_cc2mc2mn()
    columns = CRASH_COLS if tbl == 'crashes' else CRASH_KEY_COLS
    crashes = load_crashes(years, lookup, columns)
    inputs = TBL_INPUTS[tbl]
    vehicles = pd.concat([read_year(y, 'vehicles', VEHICLE_COLS) for y in years], ignore_index=True) if 'vehicles' in inputs else None
    persons = pd.concat([read_year(y, 'persons', PERSON_COLS) for y in years], ignore_index=True) if 'persons' in inputs else None
    sp = njsp_residuals(NJSP_NJDOT_RESIDUALS, years) if tbl == 'crashes' else None
    legacy = legacy_vehicles(years) if tbl == 'vehicles' else None
    return build(tbl, crashes, vehicles=vehicles, persons=persons, sp=sp, legacy=legacy)


def check_appendable(legacy: pd.DataFrame, extra: pd.DataFrame, tbl: str) -> None:
    """Raise unless `extra` rows can be appended to `legacy`'s table as-is:
    same columns, compatible dtypes, and unique ids above `legacy`'s."""
    if list(extra.columns) != list(legacy.columns):
        missing = [c for c in legacy.columns if c not in extra.columns]
        added = [c for c in extra.columns if c not in legacy.columns]
        raise ValueError(f"{tbl}: columns differ (missing {missing}, extra {added}, or order)")
    bad = {
        col: (str(legacy[col].dtype), str(extra[col].dtype))
        for col in legacy.columns
        if str(legacy[col].dtype) != str(extra[col].dtype)
        and (str(legacy[col].dtype), str(extra[col].dtype)) not in COMPATIBLE_DTYPES
    }
    if bad:
        raise ValueError(f"{tbl}: dtypes differ: {bad}")
    if legacy.index.name != extra.index.name:
        raise ValueError(f"{tbl}: index {extra.index.name!r} != {legacy.index.name!r}")
    if not extra.index.is_unique:
        raise ValueError(f"{tbl}: {extra.index.duplicated().sum()} duplicate ids")
    if len(extra) and len(legacy) and extra.index.min() <= legacy.index.max():
        raise ValueError(f"{tbl}: ids overlap ({extra.index.min()} <= {legacy.index.max()})")


@click.command('db')
@click.option('-o', '--out', help='Output path (one table only; default: `njdot/data/aashto_db_<tbl>.parquet`)')
@tbls_opt
@click.option('-y', '--years', default=','.join(map(str, DB_YEARS)), help='Comma-separated AASHTO years')
def db(out: Optional[str], tbls: list[Tbl], years: str):
    """AASHTO crashes / vehicles / occupants / pedestrians / drivers in the
    crash-level DB schemas, for `njdot compute db` to append."""
    if out and len(tbls) != 1:
        raise click.UsageError("-o/--out needs exactly one table")
    yrs = tuple(int(y) for y in years.split(','))
    for tbl in tbls:
        df = load(tbl, yrs)
        path = out or aashto_db_path(tbl)
        err(f"{tbl}: {len(df):,} rows → {path}")
        df.to_parquet(path)
