"""NJ towns renamed or merged since 1990: one list for every step that meets an old name or code.

The site folds every year onto today's towns (`data/county-city-codes.parquet`), so a change maps the old name to its
successor in every year: a renamed town keeps its territory, and a merged town's territory is part of its successor's.
`year` is when the change took effect. Sources pick new names up late (NJDOT wrote "Passaic Twp" until 2013, NJSP's
crime reports "West Paterson" through 2012), so steps accept either name in any year.

Used for NJDOT's town names (`njdot/harmonize_muni_codes.py`), the Census's town codes (`census/build.py`), and NJSP's
crime reports (`njsp/cli/ucr_towns.py`, `njsp/crime/agencies.py`). With these, every town in NJSP's 2001–2017 crime
reports, and every police department in NJSP's and the FBI's agency lists, matches a current town.
"""
import re
from dataclasses import dataclass
from typing import Literal

TYPE_RE = re.compile(r'\s+(Twp|Boro|City|Town|Village)$')


@dataclass(frozen=True)
class MuniChange:
    """`old_geoid` / `new_geoid`: the Census's town codes (state, county and county-subdivision FIPS) before and after;
    the same when the Census kept the code, `None` where it has no row for the old town (gone before 2000)."""
    cc: int
    old: str
    new: str
    kind: Literal['rename', 'merger']
    year: int
    old_geoid: str | None
    new_geoid: str

    @property
    def old_stem(self) -> str:
        return TYPE_RE.sub('', self.old)

    @property
    def new_stem(self) -> str:
        return TYPE_RE.sub('', self.new)


CHANGES = [
    MuniChange(14, 'Passaic Twp', 'Long Hill Twp', 'rename', 1992, '3402741362', '3402741362'),
    MuniChange(21, 'Pahaquarry Twp', 'Hardwick Twp', 'merger', 1997, None, '3404129820'),
    MuniChange(13, 'South Belmar Boro', 'Lake Como Boro', 'rename', 2005, '3402568670', '3402537560'),  # effective 2005-01-04
    MuniChange(15, 'Dover Twp', 'Toms River Twp', 'rename', 2006, '3402918130', '3402973125'),  # 2006-11-14
    MuniChange(11, 'Washington Twp', 'Robbinsville Twp', 'rename', 2007, '3402177210', '3402163850'),
    MuniChange(16, 'West Paterson Boro', 'Woodland Park Boro', 'rename', 2009, '3403179820', '3403182423'),  # approved 2008-11; 2009-01
    # The Census kept the Borough's code for the merged town.
    MuniChange(11, 'Princeton Boro', 'Princeton', 'merger', 2013, '3402160900', '3402160900'),
    MuniChange(11, 'Princeton Twp', 'Princeton', 'merger', 2013, '3402160915', '3402160900'),
    MuniChange(4, 'Pine Valley Boro', 'Pine Hill Boro', 'merger', 2022, '3400758920', '3400758770'),
]
