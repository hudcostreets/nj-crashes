from census.build import GEOID_REDIRECTS


def test_census_redirects():
    assert GEOID_REDIRECTS == {
        '3402568670': '3402537560',  # South Belmar Boro → Lake Como Boro
        '3402918130': '3402973125',  # Dover Twp → Toms River Twp
        '3402177210': '3402163850',  # Washington Twp (Mercer) → Robbinsville Twp
        '3403179820': '3403182423',  # West Paterson Boro → Woodland Park Boro
        '3402160915': '3402160900',  # Princeton Twp → Princeton
        '3400758920': '3400758770',  # Pine Valley Boro → Pine Hill Boro
        '3401309220': '3401309250',  # Caldwell Boro: new GEOID, same town
    }
