import pandas as pd
from pandas.testing import assert_frame_equal

from njsp.crime.agencies import clean, normalize_ori, ori_town_code
from njsp.crime.model import (
    Inputs,
    aggregate,
    allocate_njsp_statewide,
    choose,
    impute,
    merged_away,
    rate_keys,
    sp_town_years,
    town_estimates,
)

# Two counties: county 1 has a police department in town 1 (two ORIs, as Pine Hill has) and NJSP patrolling towns 2
# and 3; county 2 has one town with a police department.
UNITS = pd.DataFrame(
    [
        ('NJ0010100', 'Pine Hill Police Department', 'town', 1, 1),
        ('NJ0010199', 'Pine Hill Township Police Department', 'town', 1, 1),
        ('NJ001SP00', 'State Police: Atlantic County', 'njsp', 1, None),
        ('NJ0010000', 'Atlantic County Prosecutor', 'county', 1, None),
        ('NJ0020100', 'Allendale Police Department', 'town', 2, 1),
        ('NJ002SP00', 'State Police: Bergen County', 'njsp', 2, None),
        ('NJNSP2200', 'State Police', 'state', None, None),
    ],
    columns=['ori', 'agency', 'level', 'cc', 'mc'],
).astype(dict(cc='Int8', mc='Int16'))


def test_names():
    assert normalize_ori('NJ001SP') == 'NJ001SP00'
    assert normalize_ori('NJ001SP00') == 'NJ001SP00'
    assert normalize_ori('NJ0010100') == 'NJ0010100'
    assert clean('Mansfield Township Police Department, Burlington County') == 'MANSFIELD TOWNSHIP'
    assert clean('Mt. Laurel Twp PD') == 'MOUNT LAUREL TWP'
    assert ori_town_code('NJ0133000') == 30


def obs(rows):
    return pd.DataFrame(rows, columns=['ori', 'year', 'sp', 'sp_months', 'fbi', 'fbi_months']).astype(
        dict(sp='Int32', sp_months='Int8', fbi='Int32', fbi_months='Int8')
    )


def test_choose():
    df = choose(obs([
        ('A', 2021, 30, 12, 46, 12),  # both full: NJSP's
        ('B', 2021, 2, 5, 9, 12),  # NJSP partial: the FBI's
        ('C', 2021, 4, 12, None, None),  # NJSP only
        ('D', 2025, None, None, 3, 7),  # FBI only, partial
        ('E', 2025, None, None, None, None),  # nothing
    ]))
    assert df[['ori', 'source', 'observed', 'months']].values.tolist() == [
        ['A', 'sp', 30., 12],
        ['B', 'fbi', 9., 12],
        ['C', 'sp', 4., 12],
        ['D', 'fbi', 3., 7],
        ['E', 'none', 0., 0],
    ]


def test_impute():
    df = pd.DataFrame(
        [
            # 24 in 24 months within 2 years of each year: 1/month, so 2024's 6 missing months are 6
            ('A', 2022, 12., 12),
            ('A', 2023, 6., 6),
            ('A', 2024, 6., 6),
            # Nothing reported within 2 years of 2025: the rate over all its years
            ('B', 2020, 12., 12),
            ('B', 2021, 0., 0),
            ('B', 2022, 0., 0),
            ('B', 2023, 0., 0),
            ('B', 2024, 0., 0),
            ('B', 2025, 0., 0),
        ],
        columns=['ori', 'year', 'observed', 'months'],
    )
    df = impute(df)
    assert df[['ori', 'year', 'rate', 'imputed']].values.tolist() == [
        ['A', 2022, 1., 0.],
        ['A', 2023, 1., 6.],
        ['A', 2024, 1., 6.],
        ['B', 2020, 1., 0.],
        ['B', 2021, 1., 12.],
        ['B', 2022, 1., 12.],
        ['B', 2023, 1., 12.],
        ['B', 2024, 1., 12.],
        ['B', 2025, 1., 12.],
    ]


def test_merged_away():
    units = pd.DataFrame(
        [
            ('NJ0042800', 'Pine Hill Police Department', 'town', 4, 28),
            # Pine Valley merged into Pine Hill in 2022; its department is Pine Hill's town's from the start
            ('NJ0042900', 'Pine Valley Police Department', 'town', 4, 28),
            ('NJ1100900', 'Princeton Police Department', 'town', 11, 14),
        ],
        columns=['ori', 'agency', 'level', 'cc', 'mc'],
    )
    assert merged_away(units).to_dict() == {'NJ0042900': 2022}


def test_impute_njsp_statewide():
    df = pd.DataFrame(
        [
            # NJSP's statewide agency reports none of its own cases; in 2022–2023 it reported all of NJSP's (its county
            # agencies have no NJSP rows then). 2021's 10 missing months are filled at its own rate (0), and 2023's 2 at
            # its statewide rate (11 in 22 months), not a blend of the two.
            ('NJNSP2200', 2020, 0, 0., 12),
            ('NJNSP2200', 2021, 0, 0., 2),
            ('NJNSP2200', 2022, 6, 6., 12),
            ('NJNSP2200', 2023, 5, 5., 10),
            # A county agency: 3 in 18 months
            ('NJ001SP00', 2020, 2, 2., 12),
            ('NJ001SP00', 2021, 1, 1., 6),
            ('NJ001SP00', 2022, None, 0., 0),
            ('NJ001SP00', 2023, None, 0., 0),
        ],
        columns=['ori', 'year', 'sp', 'observed', 'months'],
    ).astype(dict(sp='Int32'))
    df = impute(df.assign(rate_key=rate_keys(df, UNITS)))
    assert df[['ori', 'year', 'rate', 'imputed']].values.tolist() == [
        ['NJ001SP00', 2020, 1 / 6, 0.],
        ['NJ001SP00', 2021, 1 / 6, 1.],
        ['NJ001SP00', 2022, 1 / 6, 2.],
        ['NJ001SP00', 2023, 1 / 6, 2.],
        ['NJNSP2200', 2020, 0., 0.],
        ['NJNSP2200', 2021, 0., 0.],
        ['NJNSP2200', 2022, .5, 0.],
        ['NJNSP2200', 2023, .5, 1.],
    ]


def test_allocate_njsp_statewide():
    df = pd.DataFrame(
        [
            # 2022: NJSP reported 6 statewide over 10 months, nothing per county; county 1's agency has 3× county 2's
            # rate. The counties' estimates cover the statewide report's 10 months.
            ('NJNSP2200', 2022, 6, 'sp', 6., 0., 0., 10),
            ('NJ001SP00', 2022, None, 'fbi', 1., 0., .75, 4),
            ('NJ002SP00', 2022, None, 'none', 0., 0., .25, 0),
            # 2024: per-county rows again; nothing to allocate
            ('NJ001SP00', 2024, 2, 'sp', 2., 0., .75, 12),
            ('NJ002SP00', 2024, 1, 'sp', 1., 0., .25, 12),
        ],
        columns=['ori', 'year', 'sp', 'source', 'observed', 'imputed', 'rate', 'months'],
    ).astype(dict(sp='Int32'))
    df = allocate_njsp_statewide(df, UNITS)
    assert df[['ori', 'year', 'source', 'observed', 'allocated', 'months']].values.tolist() == [
        ['NJNSP2200', 2022, 'allocated_to_counties', 0., 0., 10],
        ['NJ001SP00', 2022, 'sp_statewide', 0., 4.5, 10],
        ['NJ002SP00', 2022, 'sp_statewide', 0., 1.5, 10],
        ['NJ001SP00', 2024, 'sp', 2., 0., 12],
        ['NJ002SP00', 2024, 'sp', 1., 0., 12],
    ]


SP_TOWNS = pd.DataFrame(
    [
        # 2015, printed in the 2015 report and revised in the 2016 one (the later printing wins)
        (2015, 2015, 1, 1, None, 5, 'town'),
        (2015, 2016, 1, 1, None, 4, 'town'),
        (2015, 2016, 1, 2, None, 1, 'town'),  # patrolled by NJSP
        (2015, 2016, 1, 3, None, 0, 'town'),
        (2015, 2016, 2, 1, None, 2, 'town'),
        (2015, 2016, 1, None, None, 5, 'county_total'),
        # 2016 per agency, from the 2017 report (2016's own report counts by town, and is used instead)
        (2016, 2017, 1, 1, 'NJ0010100', 9, 'agency'),
        (2016, 2016, 1, 1, None, 3, 'town'),
        (2016, 2016, 1, 2, None, 0, 'town'),
        (2016, 2016, 1, 3, None, 2, 'town'),
        (2016, 2016, 2, 1, None, 1, 'town'),
        # 2017 per agency only
        (2017, 2017, 1, 1, 'NJ0010100', 2, 'agency'),
        (2017, 2017, 1, None, 'NJ001SP00', 1, 'agency'),
        (2017, 2017, 1, None, 'NJ0010000', 1, 'agency'),
    ],
    columns=['year', 'report_year', 'cc', 'mc', 'ori', 'murders', 'row_type'],
).astype(dict(cc='Int8', mc='Int16'))


def test_sp_town_years():
    df = sp_town_years(SP_TOWNS, UNITS).sort_values(['year', 'ori']).reset_index(drop=True)
    assert df.values.tolist() == [
        ['NJ0010000', 2015, 0, 12],
        ['NJ0010100', 2015, 4, 12],
        ['NJ0010199', 2015, 0, 12],
        ['NJ001SP00', 2015, 1, 12],
        ['NJ0020100', 2015, 2, 12],
        ['NJ002SP00', 2015, 0, 12],
        ['NJNSP2200', 2015, 0, 12],
        ['NJ0010000', 2016, 0, 12],
        ['NJ0010100', 2016, 3, 12],
        ['NJ0010199', 2016, 0, 12],
        ['NJ001SP00', 2016, 2, 12],
        ['NJ0020100', 2016, 1, 12],
        ['NJ002SP00', 2016, 0, 12],
        ['NJNSP2200', 2016, 0, 12],
        ['NJ0010000', 2017, 1, 12],
        ['NJ0010100', 2017, 2, 12],
        ['NJ001SP00', 2017, 1, 12],
    ]


def test_town_estimates():
    agencies = pd.DataFrame(
        [
            ('NJ0010100', 2016, 3., 0., 0., 12),
            ('NJ0010199', 2016, 0., 0., 0., 12),
            ('NJ001SP00', 2016, 2., 0., 0., 12),
            ('NJ0010100', 2024, 2., 1., 0., 8),
            ('NJ0010199', 2024, 1., 0., 0., 12),
            ('NJ001SP00', 2024, 4., 0., 0., 5),
        ],
        columns=['ori', 'year', 'observed', 'imputed', 'allocated', 'months'],
    )
    agencies['homicides'] = agencies.observed + agencies.imputed + agencies.allocated
    agencies = agencies.merge(UNITS, on='ori')
    populations = pd.DataFrame([(1, 1, 5000), (1, 2, 3000), (1, 3, 1000)], columns=['cc', 'mc', 'population']).astype(
        dict(cc='Int8', mc='Int16')
    )
    inputs = Inputs(units=UNITS, fbi_months=None, sp_agencies=None, sp_towns=SP_TOWNS, populations=populations)
    df = town_estimates(agencies, inputs)
    cols = ['cc', 'mc', 'year', 'observed', 'imputed', 'allocated', 'homicides', 'months', 'njsp_patrolled']
    assert df[cols].values.tolist() == [
        # Town 1's two ORIs summed; its reports cover the months the shorter one does
        [1, 1, 2016, 3., 0., 0., 3., 12, False],
        [1, 1, 2024, 3., 1., 0., 4., 8, False],
        # Patrolled towns: the 2016 report's own counts; in 2024, ¾ and ¼ of NJSP's 4 by population, over the 5
        # months NJSP's county agency reported
        [1, 2, 2016, 0., 0., 0., 0., 12, True],
        [1, 2, 2024, 0., 0., 3., 3., 5, True],
        [1, 3, 2016, 2., 0., 0., 2., 12, True],
        [1, 3, 2024, 0., 0., 1., 1., 5, True],
    ]


def test_aggregate():
    agencies = pd.DataFrame(
        [
            ('NJ0010100', 2022, 3., 1., 0.),
            ('NJ001SP00', 2022, 0., 0., 4.5),
            ('NJ002SP00', 2022, 0., 0., 1.5),
            ('NJNSP2200', 2022, 0., 0., 0.),
        ],
        columns=['ori', 'year', 'observed', 'imputed', 'allocated'],
    )
    agencies['homicides'] = agencies.observed + agencies.imputed + agencies.allocated
    counties, state = aggregate(agencies.merge(UNITS, on='ori'))
    assert counties.values.tolist() == [
        [1, 2022, 3., 1., 4.5, 8.5],
        [2, 2022, 0., 0., 1.5, 1.5],
    ]
    # Statewide, NJSP's allocated count is observed: it's only the split among counties that's estimated
    assert_frame_equal(
        state,
        pd.DataFrame([(2022, 9., 1., 0., 10.)], columns=['year', 'observed', 'imputed', 'allocated', 'homicides']),
    )
