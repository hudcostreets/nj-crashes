"""`nearest_mp`'s cross-street must be a different *road*, not just a different SRI.

NJDOT's SLD splits one physical road across several SRIs: divided highways
carry a record per direction (`I-76` @ `I-76`), county routes are cut into
Roman-numeral segments (`BERGEN COUNTY 56 III` @ `BERGEN COUNTY 56 II`), and
some segments are misspelled (`TONNELE AVE` vs `TONNELLE AVE` at Tonnelle &
Sip, Jersey City). Picking the first different-SRI milepost labeled ~22k S2
cells (0.55%) as a road crossing itself; the label should skip to the nearest
differently-named road, or have no cross street at all.
"""
import pandas as pd
import pytest

from njdot.sld import nearest_mp, road_key


@pytest.mark.parametrize("name,key", [
    ("TONNELE AVE", "TONELE AVE"),
    ("TONNELLE AVE", "TONELE AVE"),
    ("51st ST", "51ST ST"),
    ("BERGEN COUNTY 56 III", "BERGEN COUNTY 56"),
    ("BERGEN COUNTY 56 II", "BERGEN COUNTY 56"),
    ("MONMOUTH COUNTY 13B I", "MONMOUTH COUNTY 13B"),
    ("US 1", "US 1"),
    ("US 11", "US 11"),
    ("I-76", "I-76"),
    ("RT 9W", "RT 9W"),
])
def test_road_key(name: str, key: str):
    assert road_key(name) == key


def mps(*rows: tuple[str, str, float, float]) -> pd.DataFrame:
    """`(SRI, SLD_NAME, lon, lat)` rows → an `nj_mp_tenths`-shaped frame."""
    return pd.DataFrame(
        [(sri, name, i / 10, 1, lon, lat) for i, (sri, name, lon, lat) in enumerate(rows)],
        columns=["SRI", "SLD_NAME", "MP", "ROUTE_SUBT", "lon", "lat"],
    )


def cross_labels(mp: pd.DataFrame) -> list[tuple[str, str | None]]:
    """Label a single cell centered at (0, 0); return `(sld_name, cross_sld_name)`."""
    cell = pd.DataFrame({"cell": ["c"], "lon": [0.0], "lat": [0.0]})
    out = nearest_mp(cell, mp)
    return list(zip(out.sld_name, out.cross_sld_name))


def test_misspelled_twin_sri_is_not_a_cross_street():
    mp = mps(
        ("A", "TONNELE AVE", 0.0001, 0),
        ("B", "TONNELLE AVE", 0.0003, 0),
        ("C", "SIP AVE", 0, 0.0005),
    )
    assert cross_labels(mp) == [("TONNELE AVE", "SIP AVE")]


def test_divided_road_with_no_other_road_has_no_cross_street():
    mp = mps(
        ("A", "I-76", 0.0001, 0),
        ("B", "I-76", 0.0002, 0),
        ("C", "MAIN ST", 0.002, 0),  # beyond CROSS_DIST_THRESHOLD
    )
    assert cross_labels(mp) == [("I-76", None)]


def test_roman_numeral_segment_is_not_a_cross_street():
    mp = mps(
        ("A", "BERGEN COUNTY 56 III", 0.0001, 0),
        ("B", "BERGEN COUNTY 56 II", 0.0002, 0),
        ("C", "MAIN ST", 0, 0.0004),
    )
    assert cross_labels(mp) == [("BERGEN COUNTY 56 III", "MAIN ST")]


def test_same_name_on_same_sri_is_skipped():
    mp = mps(
        ("A", "SIP AVE", 0.0001, 0),
        ("A", "SIP AVE", 0.0002, 0),
        ("C", "JFK BLVD", 0, 0.0003),
    )
    assert cross_labels(mp) == [("SIP AVE", "JFK BLVD")]
