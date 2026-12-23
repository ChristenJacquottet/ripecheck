"""Minimal, dependency-free reader for simple .xlsx sheets (shared strings + inline values).

Enough for dataset spreadsheets such as the Mendeley Hass ripening index; not a general
Excel parser (no formulas, dates are returned as their stored text/number).
"""

from __future__ import annotations

import re
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

_NS = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
_T = f"{{{_NS['m']}}}t"


def _col_index(ref: str) -> int:
    letters = re.match(r"[A-Z]+", ref)
    n = 0
    for ch in letters.group(0) if letters else "A":
        n = n * 26 + (ord(ch) - 64)
    return n - 1


def read_rows(path: str | Path, sheet: int = 1) -> list[list[str]]:
    """All rows of a worksheet as lists of strings (missing cells → '')."""
    with zipfile.ZipFile(path) as z:
        shared: list[str] = []
        if "xl/sharedStrings.xml" in z.namelist():
            root = ET.fromstring(z.read("xl/sharedStrings.xml"))
            shared = ["".join(t.text or "" for t in si.iter(_T)) for si in root.findall("m:si", _NS)]
        data = ET.fromstring(z.read(f"xl/worksheets/sheet{sheet}.xml")).find("m:sheetData", _NS)
    rows: list[list[str]] = []
    for r in data.findall("m:row", _NS) if data is not None else []:
        cells: dict[int, str] = {}
        for c in r.findall("m:c", _NS):
            v = c.find("m:v", _NS)
            if c.get("t") == "inlineStr":
                is_ = c.find("m:is", _NS)
                text = "".join(t.text or "" for t in is_.iter(_T)) if is_ is not None else ""
            elif v is None:
                text = ""
            elif c.get("t") == "s":
                text = shared[int(v.text)]
            else:
                text = v.text or ""
            cells[_col_index(c.get("r", "A1"))] = text
        if cells:
            rows.append([cells.get(i, "") for i in range(max(cells) + 1)])
    return rows


def read_table(path: str | Path, sheet: int = 1) -> list[dict[str, str]]:
    """Rows as dicts keyed by the first (header) row; blank rows are skipped."""
    rows = read_rows(path, sheet)
    if not rows:
        return []
    header = [h.strip() for h in rows[0]]
    out = []
    for r in rows[1:]:
        if not any(x.strip() for x in r):
            continue
        out.append({h: (r[i].strip() if i < len(r) else "") for i, h in enumerate(header)})
    return out


def write_simple_xlsx(path: str | Path, rows: list[list[str]]) -> Path:
    """Tiny writer used by tests to build look-alike spreadsheets (shared strings only)."""
    strings: list[str] = []
    index: dict[str, int] = {}

    def sidx(s: str) -> int:
        if s not in index:
            index[s] = len(strings)
            strings.append(s)
        return index[s]

    def col(i: int) -> str:
        s = ""
        i += 1
        while i:
            i, rem = divmod(i - 1, 26)
            s = chr(65 + rem) + s
        return s

    sheet_rows = []
    for ri, row in enumerate(rows, start=1):
        cells = "".join(f'<c r="{col(ci)}{ri}" t="s"><v>{sidx(str(v))}</v></c>' for ci, v in enumerate(row))
        sheet_rows.append(f'<row r="{ri}">{cells}</row>')
    ns = _NS["m"]
    sst = "".join(f"<si><t>{_esc(s)}</t></si>" for s in strings)
    files = {
        "[Content_Types].xml": (
            '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/'
            'package/2006/content-types"/>'
        ),
        "xl/workbook.xml": (f'<workbook xmlns="{ns}"><sheets><sheet name="DATABASE" sheetId="1"/></sheets></workbook>'),
        "xl/sharedStrings.xml": f'<sst xmlns="{ns}">{sst}</sst>',
        "xl/worksheets/sheet1.xml": (
            f'<worksheet xmlns="{ns}"><sheetData>{"".join(sheet_rows)}</sheetData></worksheet>'
        ),
    }
    with zipfile.ZipFile(path, "w") as z:
        for name, text in files.items():
            z.writestr(name, text)
    return Path(path)


def _esc(s: str) -> str:
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
