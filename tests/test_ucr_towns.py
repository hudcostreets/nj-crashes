from njsp.cli.ucr_towns import Row, parse_row

WILLINGBORO_2014 = (
    'Willingboro Twp.      2014      807      123      684     25.3        3.9       21.5       24    18      43         60'
    '         256       404         24            3       31,877       7.60    4,194.3      Suburban       58       4      9        71'
)
ABSECON_2004 = (
    'Absecon City         2004      285          37      248    36.4       4.7      31.7       1       2      13       21'
    '           37      193       18          2        90    -            7,835     5.70     1,374.6 Suburban          26     -        7      33'
)


def test_text_rows():
    # 2001–03, 2008–09, 2015: the table stops at Aggravated Assault; '-' is 0
    assert parse_row('Atlantic City        2001    7,268         629    6,639     179.4     15.5     163.9      7    33      268      321', 2001, narrow=True) == Row('Atlantic City', 2001, 7, checked=True)
    assert parse_row('                     2000      267          34      233      35.0      4.5      30.5     -        1        6     27', 2001, narrow=True) == Row('', 2000, 0, checked=True)
    assert parse_row('Pine Valley Boro      2001           1        0        1        +        +         +      -        -        -       -', 2001, narrow=True) == Row('Pine Valley Boro', 2001, 0, checked=True)
    # 2004–07, 2014, 2016: rows run on through population, area, density, character, police counts
    assert parse_row(ABSECON_2004, 2004, narrow=False) == Row('Absecon City', 2004, 1, population=7835, checked=True)
    # 2014's text layer glues a stray digit onto some Murder cells: 2 + 18 + 43 + 60 = 123
    assert parse_row(WILLINGBORO_2014, 2014, narrow=False) == Row('Willingboro Twp.', 2014, 2, population=31877, checked=True)


def test_ocr_rows():
    # Table rules read as `]`
    assert parse_row('Atlantic City 2012] 3,694] 707 2,987] 93.5 17.9 75.6 18 35 326 328', 2012, narrow=True, ocr=True) == Row('Atlantic City', 2012, 18, checked=True)
    # A lone `|` that is a 1 (17 = 1 + 16) …
    assert parse_row('2012 17 | 16 8.8 0.5 8.3 0 0 0 1', 2013, narrow=True, ocr=True) == Row('', 2012, 0, checked=True)
    # … and one that is a rule (10,801 = 1,394 + 9,407)
    assert parse_row('ATLANTIC COUNTY 2011] 10,801 | 1,394 9,407] 39.3 5.1 34.3 22 57 603 712', 2012, narrow=True, ocr=True) == Row('ATLANTIC COUNTY', 2011, 22, checked=True)
    # A trailing `]` that is a 1 (41 = 9 + 32)
    assert parse_row('2009 4] 9 32 78 1.7 6.1 0 3 0 6', 2010, narrow=True, ocr=True) == Row('', 2009, 0, checked=True)
    # An unreadable total, inferred from violent + nonviolent
    assert parse_row('Park Ridge Boro 2012 a1 2 39| 4.6 0.2 4.4 0 0 0 2', 2012, narrow=True, ocr=True) == Row('Park Ridge Boro', 2012, 0, checked=True)


def test_non_rows():
    assert parse_row('MUNICIPALITY                TOTAL        CRIME   CRIME     1,000 per 1,000 per 1,000 Murder Rape Robbery   Assault', 2001, narrow=True) is None
    # The facing page's columns (no year)
    assert parse_row('    70       192     10       0       77    1                                                    25        1       7      33', 2008, narrow=True) is None
    # A year outside the report's two
    assert parse_row('                     1999      267          34      233      35.0      4.5      30.5     -        1        6     27', 2001, narrow=True) is None
