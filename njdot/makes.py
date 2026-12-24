"""Vehicle makes: free-text `make` values from crash reports → a fixed list of names.

NJDOT's `make` field is typed by hand: 215k distinct strings over 12.4M legacy vehicle rows, with abbreviations ("TOY",
"HON", "CHEV"), model names appended ("HONDA ACCORD", "TOY CAM") and typos. The first word (or first two) identifies
the make in ~97% of rows; `ALIASES` maps those to a name. Anything else is `OTHER`; blanks and placeholders ("0",
"UNK", "None", "UNKOWN") are `UNKNOWN`.

AASHTO's `Vehicle Make` (2023 on) is the same kind of text, plus NCIC-style codes ("LEXS", "SUBU") and, from 2024, makes
cut to their first 7 letters ("CHEVROL", "VOLKSWA"), which `ALIASES` also covers.

Ambiguous abbreviations resolve to the make they usually mean in this data: "MER" / "MERC" are Mercury (Sable, Cougar)
unless followed by "BENZ"; "STR" is Saturn (SL1, SL2, Ion); "VOL" is Volvo (850, S70). "GM" alone stays `OTHER`.
"""
import re
from functools import lru_cache

OTHER = 'Other'
UNKNOWN = 'Unknown'

# Name → first words (or first-two-word prefixes) that mean it, after upper-casing and replacing punctuation by spaces.
MAKES: dict[str, list[str]] = {
    'Acura': ['ACURA', 'ACU', 'ACUR', 'ACCURA'],
    'Alfa Romeo': ['ALFA', 'ALF'],
    'Aston Martin': ['ASTON'],
    'Audi': ['AUDI', 'AUD'],
    'Bentley': ['BENTLEY', 'BENT'],
    'Blue Bird': ['BLUEBIRD', 'BLUE BIRD', 'BLUE', 'BLU', 'BLUB', 'BB', 'B B'],
    'BMW': ['BMW', 'B M W'],
    'Buick': ['BUICK', 'BUI', 'BUIC', 'BUIK'],
    'Cadillac': ['CADILLAC', 'CAD', 'CADI', 'CADDY', 'CADILAC', 'CADD'],
    'Chevrolet': ['CHEVROLET', 'CHEVY', 'CHEV', 'CHE', 'CHEVROLE', 'CHEVORLET', 'CHEVR', 'CHEVEROLET', 'CHVY', 'CHEVEY', 'CHV'],
    'Chrysler': ['CHRYSLER', 'CHR', 'CHRY', 'CHRYS', 'CHRYSLR', 'CHRYLSER', 'CHRYSTLER'],
    'Daewoo': ['DAEWOO', 'DAE'],
    'Dodge': ['DODGE', 'DOD', 'DODG', 'DODGR'],
    'Eagle': ['EAGLE', 'EAG'],
    'Ferrari': ['FERRARI', 'FERR'],
    'Fiat': ['FIAT', 'FIA'],
    'Ford': ['FORD', 'FOR', 'FRD', 'FORF', 'FOED'],
    'Freightliner': ['FREIGHTLINER', 'FRHT', 'FRE', 'FREIGHT', 'FRT', 'FRTL', 'FREIGHTLINR', 'FRGHT', 'FRTLNR', 'FREI', 'FRH', 'FTL', 'FREIGHTLI', 'FREIGHTLIN', 'FREIGHTLINE'],
    'Genesis': ['GENESIS'],
    'Geo': ['GEO'],
    'GMC': ['GMC', 'G M C'],
    'Harley-Davidson': ['HARLEY', 'HARL', 'AMF HARLEY'],
    'Hino': ['HINO', 'HIN'],
    'Honda': ['HONDA', 'HON', 'HOND', 'HOMDA', 'HONA', 'HONDS'],
    'Hummer': ['HUMMER', 'HUMM', 'HUM'],
    'Hyundai': ['HYUNDAI', 'HYU', 'HYUN', 'HYD', 'HYUND', 'HYUNDIA', 'HUYNDAI', 'HYNDAI', 'HUNDAI', 'HUND', 'HYN'],
    'Infiniti': ['INFINITI', 'INF', 'INFINITY', 'INFI', 'INFIN', 'INFINTI'],
    'International': ['INTERNATIONAL', 'INT', 'INTL', 'INTER', 'INTERNATIONL', 'INTERNATIONA', 'IC', 'NAVISTAR', 'IHC', 'INTR', 'I C', 'INTERNATI'],
    'Isuzu': ['ISUZU', 'ISU', 'ISZU', 'ISUZ'],
    'Jaguar': ['JAGUAR', 'JAG', 'JAGU'],
    'Jeep': ['JEEP', 'JEE', 'JEP'],
    'Kawasaki': ['KAWASAKI', 'KAWA', 'KAW'],
    'Kenworth': ['KENWORTH', 'KEN', 'KW', 'KENW', 'KENWORT'],
    'Kia': ['KIA'],
    'Lamborghini': ['LAMBORGHINI', 'LAMB'],
    'Land Rover': ['LAND', 'LANDROVER', 'LNDR', 'LND', 'LAN', 'L R', 'LR', 'ROVE', 'ROVER', 'RANGE ROVER'],
    'Lexus': ['LEXUS', 'LEX', 'LEXU', 'LEXS'],
    'Lincoln': ['LINCOLN', 'LIN', 'LINC', 'LINCOL'],
    'Lucid': ['LUCID'],
    'Mack': ['MACK', 'MAC'],
    'Maserati': ['MASERATI', 'MASE'],
    'Mazda': ['MAZDA', 'MAZ', 'MAZD'],
    'MCI': ['MCI', 'MCIN', 'M C I', 'MOTOR COACH', 'MOTOR C'],
    'Mercedes-Benz': ['MERCEDES', 'MB', 'M B', 'M BENZ', 'MER BENZ', 'MERC BENZ', 'MERZ', 'BENZ', 'MERCEDEZ', 'MERCEDES BENZ', 'MBZ'],
    'Mercury': ['MERCURY', 'MER', 'MERC', 'MERCU', 'MERCRY', 'MRCY', 'CAPRI'],
    'Mini': ['MINI', 'MIN', 'MNNI'],
    'Mitsubishi': ['MITSUBISHI', 'MIT', 'MITS', 'MITSU', 'MITSUB', 'MITSUBISH', 'MITZ'],
    'Nabi': ['NABI', 'NAB'],
    'Nissan': ['NISSAN', 'NIS', 'NISS', 'NISAN', 'NISSA', 'NISSIAN', 'DATSUN'],
    'Oldsmobile': ['OLDSMOBILE', 'OLDS', 'OLD', 'OLDSMOBIL', 'OLDSMOBLE'],
    'Peterbilt': ['PETERBILT', 'PET', 'PTRB', 'PETERBUILT', 'PETE', 'PETER'],
    'Plymouth': ['PLYMOUTH', 'PLY', 'PLYM', 'PLYMOTH'],
    'Polestar': ['POLESTAR'],
    'Pontiac': ['PONTIAC', 'PON', 'PONT', 'PONTI', 'PONTAIC'],
    'Porsche': ['PORSCHE', 'PORS', 'POR', 'PORCHE'],
    'Ram': ['RAM'],
    'Rivian': ['RIVIAN', 'RIV'],
    'Rolls-Royce': ['ROLLS'],
    'Saab': ['SAAB', 'SAA'],
    'Saturn': ['SATURN', 'SAT', 'STR', 'SATU', 'SATN'],
    'Scion': ['SCION', 'SCIO'],
    'Smart': ['SMART'],
    'Sterling': ['STERLING', 'STER', 'STRL'],
    'Subaru': ['SUBARU', 'SUB', 'SUBA', 'SUBR', 'SUBU', 'SUBURU'],
    'Suzuki': ['SUZUKI', 'SUZ', 'SUZI', 'SUZU'],
    'Tesla': ['TESLA', 'TESL', 'TES', 'TSLA'],
    'Thomas': ['THOMAS', 'THO', 'THOM', 'THMS'],
    'Toyota': ['TOYOTA', 'TOY', 'TOYT', 'TOYO', 'TOYOT', 'TOYTA', 'TOYOYA', 'TOTOTA', 'TOYOTO'],
    'Triumph': ['TRIUMPH'],
    'Volkswagen': ['VOLKSWAGEN', 'VW', 'V W', 'VOLKSWAGON', 'VOLKS', 'VOLK', 'VOLKSWAG', 'VOLKSWAGN', 'VOLKSW', 'VOLKSWAGE'],
    'Volvo': ['VOLVO', 'VOL', 'VLV', 'VOLV', 'VOVLO'],
    'Western Star': ['WESTERN', 'WES', 'WSTR'],
    'Yamaha': ['YAMAHA', 'YAM', 'YAMA'],
}
# Placeholders for "no make recorded" (AASHTO's commonest is the string "None"), and the first letters of misspelled
# "UNKNOWN"s ("UNKOWN", "UKNOWN", "UNKNWON").
BLANKS = {'', '0', '00', '000', '0000', 'U', 'UNK', 'UNKN', 'UNKNOWN', 'UNKNWN', 'NA', 'N A', 'NONE', 'X', 'XX', 'XXX', 'UK'}
BLANK_PREFIXES = ('UNK', 'UKN')
# AASHTO reports from 2024 on sometimes cut the make to this many letters ("CHEVROL", "MITSUBI").
TRUNCATED = 7

ALIASES: dict[str, str] = {}
for _name, _aliases in MAKES.items():
    for _a in _aliases + ([_aliases[0][:TRUNCATED]] if len(_aliases[0]) > TRUNCATED else []):
        assert ALIASES.get(_a, _name) == _name, f'{_a!r}: {ALIASES[_a]} and {_name}'
        ALIASES[_a] = _name

_NON_ALNUM = re.compile(r'[^A-Z0-9 ]')


@lru_cache(maxsize=None)
def normalize_make(raw: str | None) -> str:
    """`"HONDA ACCORD"` → `"Honda"`; `"MER BENZ"` → `"Mercedes-Benz"`; `"ZZZ"` → `OTHER`; `""` / `"0"` → `UNKNOWN`."""
    words = _NON_ALNUM.sub(' ', (raw or '').upper()).split()
    s = ' '.join(words)
    if s in BLANKS or words[0].startswith(BLANK_PREFIXES):
        return UNKNOWN
    for n in (3, 2):
        if len(words) >= n and (name := ALIASES.get(' '.join(words[:n]))):
            return name
    return ALIASES.get(words[0], OTHER)
