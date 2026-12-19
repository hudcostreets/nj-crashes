import pandas as pd

from njsp.homicides import fbi_years, statewide_homicides


def cde(months: dict[str, tuple[int, float]]) -> pd.DataFrame:
    """`fetch_cde_homicides`-shaped rows from `{month: (homicides, coverage)}`, NJ's population fixed at 1,000,000."""
    return pd.DataFrame([
        dict(month=m, homicides=h, population=1_000_000, covered=round(c * 1_000_000))
        for m, (h, c) in months.items()
    ])


def year(y: int, homicides: int, coverage: float, months: int = 12) -> dict[str, tuple[int, float]]:
    return {f'{y}-{m:02d}': (homicides, coverage) for m in range(1, months + 1)}


def test_fbi_years():
    df = cde({
        **year(2022, 20, 0.95),
        **year(2023, 20, 0.95) | {'2023-07': (20, 0.85)},  # one month under 90%
        **year(2024, 15, 0.98),
        **year(2025, 10, 0.97),  # full, but the latest month's year is 2025: may still fill in
    })
    assert fbi_years(df).to_dict('index') == {
        2022: {'homicides': 240, 'coverage': 0.95},
        2024: {'homicides': 180, 'coverage': 0.98},
    }


def test_fbi_years_partial_year():
    df = cde({**year(2024, 15, 0.98, months=11), **year(2025, 10, 0.97, months=3)})
    assert fbi_years(df).empty


def test_statewide_homicides():
    njsp = pd.Series({2022: 300, 2023: 265}, name='homicides')
    df = cde({**year(2022, 20, 0.95), **year(2023, 20, 0.95), **year(2024, 15, 0.975), **year(2025, 1, 0.5, months=2)})
    out = statewide_homicides(njsp, df)
    assert out.reset_index().fillna({'homicide_coverage': -1}).to_dict('records') == [
        {'year': 2022, 'homicides': 300, 'homicide_source': 'njsp', 'homicide_coverage': -1},
        {'year': 2023, 'homicides': 265, 'homicide_source': 'njsp', 'homicide_coverage': -1},
        {'year': 2024, 'homicides': 180, 'homicide_source': 'fbi', 'homicide_coverage': 0.975},
    ]
