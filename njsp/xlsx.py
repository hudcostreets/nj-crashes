"""Read cell values from an `.xlsx` workbook with only the standard library (no `openpyxl` dependency)."""
import re
from xml.etree.ElementTree import fromstring
from zipfile import ZipFile

NS = {
    'm': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main',
    'r': 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
    'rel': 'http://schemas.openxmlformats.org/package/2006/relationships',
}
Cell = str | float | int | None


def col_index(ref: str) -> int:
    """`'C7'` → 2."""
    letters = re.match(r'[A-Z]+', ref).group()
    n = 0
    for ch in letters:
        n = n * 26 + ord(ch) - ord('A') + 1
    return n - 1


def number(text: str) -> float | int:
    v = float(text)
    return int(v) if v.is_integer() else v


def read_sheets(path: str) -> dict[str, list[list[Cell]]]:
    """Each sheet's rows, by sheet name, in workbook order. Empty cells are `None`; numbers are `int` where integral."""
    with ZipFile(path) as z:
        names = set(z.namelist())
        strings = []
        if 'xl/sharedStrings.xml' in names:
            for si in fromstring(z.read('xl/sharedStrings.xml')).findall('m:si', NS):
                strings.append(''.join(t.text or '' for t in si.iter(f'{{{NS["m"]}}}t')))
        rels = {
            r.get('Id'): r.get('Target')
            for r in fromstring(z.read('xl/_rels/workbook.xml.rels')).findall('rel:Relationship', NS)
        }
        sheets = {}
        for sheet in fromstring(z.read('xl/workbook.xml')).find('m:sheets', NS):
            target = rels[sheet.get(f'{{{NS["r"]}}}id')].lstrip('/')
            target = target if target.startswith('xl/') else f'xl/{target}'
            rows = []
            for row in fromstring(z.read(target)).iter(f'{{{NS["m"]}}}row'):
                values = {}
                for c in row.findall('m:c', NS):
                    kind = c.get('t')
                    v = c.find('m:v', NS)
                    if kind == 'inlineStr':
                        value = ''.join(t.text or '' for t in c.iter(f'{{{NS["m"]}}}t'))
                    elif v is None:
                        continue
                    elif kind == 's':
                        value = strings[int(v.text)]
                    elif kind in ('str', 'e'):
                        value = v.text
                    elif kind == 'b':
                        value = int(v.text)
                    else:
                        value = number(v.text)
                    values[col_index(c.get('r'))] = value
                index = int(row.get('r')) - 1
                rows.extend([] for _ in range(index - len(rows)))
                rows.append([values.get(i) for i in range(max(values) + 1)] if values else [])
            sheets[sheet.get('name')] = rows
        return sheets
