"""Every text-mode file read/write names a UTF-8 encoding.

Without `encoding=`, Python uses the locale encoding: cp1252 on most Windows machines, so
reports containing "—", "≥" or "→" fail to round-trip unless PYTHONUTF8=1 is set. This
static check keeps the pipeline and its tests portable on every platform.

It knows each opener's real signature, so a positional encoding counts, and a mode in
the wrong position does not:

    open / io.open / os.fdopen (file, mode="r", buffering, encoding)
    codecs.open                (file, mode="r", encoding)
    <path>.open                (mode="r", buffering, encoding)
    gzip.open / bz2.open       (file, mode="rb", compresslevel, encoding)   text if "t"
    lzma.open                  (file, mode="rb", *, ..., encoding)          text if "t"
    <path>.read_text           (encoding)
    <path>.write_text          (data, encoding)
    subprocess.run / check_output / Popen: text mode via text=, universal_newlines= or
        errors=; encoding= is keyword-only

`encoding=None`, a non-UTF-8 codec such as "cp1252", or an encoding the checker cannot
read (a variable) all count as unspecified.
"""

from __future__ import annotations

import ast
from dataclasses import dataclass
from pathlib import Path

ML = Path(__file__).resolve().parents[1]
ROOTS = [ML / "ripecheck_ml", ML / "tests", ML.parent / "scripts"]
UTF8 = {"utf-8", "utf8", "utf-8-sig"}
# `<name>.open(...)` calls that open something other than a text file.
NOT_FILES = {"Image", "tarfile", "zipfile", "urllib", "request", "webbrowser"}


@dataclass(frozen=True)
class Opener:
    mode_pos: int | None  # positional index of `mode` (None: no mode argument)
    enc_pos: int | None  # positional index of `encoding` (None: keyword-only)
    default_mode: str = "r"
    text_if_t: bool = False  # binary by default; text only when the mode has "t"


OPEN = Opener(mode_pos=1, enc_pos=3)
CODECS_OPEN = Opener(mode_pos=1, enc_pos=2)
MODULE_OPENERS = {
    "io": OPEN,
    "builtins": OPEN,
    "Path": OPEN,  # unbound Path.open(path, mode, buffering, encoding)
    "pathlib.Path": OPEN,
    "codecs": CODECS_OPEN,
    "gzip": Opener(mode_pos=1, enc_pos=3, default_mode="rb", text_if_t=True),
    "bz2": Opener(mode_pos=1, enc_pos=3, default_mode="rb", text_if_t=True),
    "lzma": Opener(mode_pos=1, enc_pos=None, default_mode="rb", text_if_t=True),
}
PATH_OPEN = Opener(mode_pos=0, enc_pos=2)
READ_TEXT = Opener(mode_pos=None, enc_pos=0)
WRITE_TEXT = Opener(mode_pos=None, enc_pos=1)


def _kw(call: ast.Call, name: str) -> ast.expr | None:
    return next((kw.value for kw in call.keywords if kw.arg == name), None)


def _arg(call: ast.Call, name: str, position: int | None) -> ast.expr | None:
    value = _kw(call, name)
    if value is None and position is not None and len(call.args) > position:
        value = call.args[position]
    return value


def _is_utf8(value: ast.expr | None) -> bool:
    if not (isinstance(value, ast.Constant) and isinstance(value.value, str)):
        return False  # missing, None, or not checkable statically
    return value.value.lower().replace("_", "-") in UTF8


def _text_mode(call: ast.Call, opener: Opener) -> bool:
    if opener.mode_pos is None:
        return True
    if opener is CODECS_OPEN:
        # codecs.open wraps the underlying binary stream whenever a codec is supplied.
        encoding = _arg(call, "encoding", opener.enc_pos)
        if encoding is not None and not (isinstance(encoding, ast.Constant) and encoding.value is None):
            return True
    mode = _arg(call, "mode", opener.mode_pos)
    if mode is None:
        mode_text = opener.default_mode
    elif isinstance(mode, ast.Constant) and isinstance(mode.value, str):
        mode_text = mode.value
    else:
        return True  # unknown mode: assume text, so an encoding is required
    return "t" in mode_text if opener.text_if_t else "b" not in mode_text


def _truthy(value: ast.expr | None) -> bool:
    if value is None:
        return False
    return not (isinstance(value, ast.Constant) and not value.value)


def _qualified_name(expr: ast.expr, imports: dict[str, str]) -> str:
    if isinstance(expr, ast.Name):
        return imports.get(expr.id, expr.id)
    if isinstance(expr, ast.Attribute):
        return f"{_qualified_name(expr.value, imports)}.{expr.attr}"
    return ""  # e.g. the path expression in (directory / filename).open(...)


def _opener(name: str) -> Opener | None:
    if name in {"open", "os.fdopen"}:
        return OPEN
    owner, dot, method = name.rpartition(".")
    if not dot:
        return None
    if method == "read_text":
        return Opener(None, 1) if owner in {"Path", "pathlib.Path"} else READ_TEXT
    if method == "write_text":
        return Opener(None, 2) if owner in {"Path", "pathlib.Path"} else WRITE_TEXT
    if method == "open":
        if owner in MODULE_OPENERS:
            return MODULE_OPENERS[owner]
        return None if owner.rsplit(".", 1)[-1] in NOT_FILES else PATH_OPEN
    return None


def unspecified_encoding(source: str) -> list[int]:
    """Line numbers of text-mode I/O calls that do not name a UTF-8 encoding."""
    tree = ast.parse(source)
    imports = {}
    for stmt in tree.body:
        if isinstance(stmt, ast.Import):
            imports.update({a.asname: a.name for a in stmt.names if a.asname})
        elif isinstance(stmt, ast.ImportFrom):
            imports.update({a.asname or a.name: f"{stmt.module}.{a.name}" for a in stmt.names})
    lines = []
    for node in ast.walk(tree):
        if not isinstance(node, ast.Call):
            continue
        name = _qualified_name(node.func, imports)
        if name in {"subprocess.run", "subprocess.check_output", "subprocess.Popen"}:
            encoding = _kw(node, "encoding")
            text = encoding is not None or any(_truthy(_kw(node, k)) for k in ("text", "universal_newlines", "errors"))
            if text and not _is_utf8(encoding):
                lines.append(node.lineno)
            continue
        opener = _opener(name)
        if opener and _text_mode(node, opener) and not _is_utf8(_arg(node, "encoding", opener.enc_pos)):
            lines.append(node.lineno)
    return sorted(lines)


def _flags(source: str) -> bool:
    return unspecified_encoding(source) == [1]


def test_checker_flags_locale_dependent_calls() -> None:
    bad = [
        "p.read_text()",
        'p.write_text("x")',
        "open(p)",
        'open(p, "w")',
        'p.open("w")',
        "io.open(p)",
        'io.open(p, "w")',
        "codecs.open(p)",
        'codecs.open(p, "w")',
        "os.fdopen(fd, 'w')",
        'gzip.open(p, "rt")',
        'gzip.open(p, mode="wt")',
        'bz2.open(p, "rt")',
        'lzma.open(p, "rt")',
        "subprocess.run(c, text=True)",
        "subprocess.run(c, universal_newlines=True)",
        'subprocess.run(c, errors="replace")',
        "subprocess.check_output(c, text=True)",
        "subprocess.Popen(c, text=True)",
        "open(p, mode)",
    ]
    for source in bad:
        assert _flags(source), source


def test_checker_rejects_none_and_non_utf8_encodings() -> None:
    bad = [
        "p.read_text(encoding=None)",
        'p.read_text("cp1252")',
        'p.write_text("x", "latin-1")',
        'open(p, encoding="cp1252")',
        "open(p, encoding=None)",
        'open(p, "r", -1, "ascii")',
        'codecs.open(p, "r", "cp1252")',
        'codecs.open(p, "rb", "cp1252")',
        'io.open(p, "r", -1, None)',
        'Path.open(p, "r", -1, "ascii")',
        'gzip.open(p, "rt", encoding=None)',
        'p.open("r", -1, "cp1252")',
        'gzip.open(p, "rt", 9, "cp1252")',
        'subprocess.run(c, text=True, encoding="cp1252")',
        'subprocess.run(c, encoding="mbcs")',
        "open(p, encoding=enc)",
    ]
    for source in bad:
        assert _flags(source), source


def test_checker_accepts_utf8_and_binary_calls() -> None:
    good = [
        'p.read_text(encoding="utf-8")',
        'p.read_text("utf-8")',
        'p.write_text("x", "utf-8")',
        'p.write_text("x", encoding="UTF_8")',
        'open(p, encoding="utf-8")',
        'open(p, "r", -1, "utf-8")',
        'open(p, "rb")',
        'open(p, mode="wb")',
        'io.open(p, "r", encoding="utf8")',
        'io.open(p, "rb")',
        'codecs.open(p, "r", "utf-8")',
        'codecs.open(p, "rb")',
        'os.fdopen(fd, "wb")',
        'p.open("r", -1, "utf-8")',
        'p.open(encoding="utf-8-sig")',
        'p.open("wb")',
        'Path(p).open("rb")',
        'Path.open(p, "rb")',
        'pathlib.Path.open(p, "r", -1, "utf-8")',
        "gzip.open(p)",
        'gzip.open(p, "rb")',
        'gzip.open(p, "rt", encoding="utf-8")',
        'gzip.open(p, "rt", 9, "utf-8")',
        'lzma.open(p, "wt", encoding="utf-8")',
        "Image.open(p)",
        "zipfile.open(p)",
        'p.write_bytes(b"")',
        "subprocess.run(c)",
        "subprocess.run(c, text=False)",
        "subprocess.run(c, capture_output=True)",
        'subprocess.run(c, text=True, encoding="utf-8")',
        'subprocess.run(c, encoding="utf-8", errors="replace")',
        'subprocess.check_output(c, encoding="utf-8")',
    ]
    for source in good:
        assert unspecified_encoding(source) == [], source


def test_checker_does_not_read_mode_from_the_wrong_position() -> None:
    # io.open/codecs.open take the file first: "rb" here is the *mode*, binary, fine...
    assert unspecified_encoding('io.open(p, "rb")') == []
    # ...but a Path.open's first argument is the mode, and io.open's is not.
    assert unspecified_encoding('io.open("rb")') == [1]
    # A positional third argument to codecs.open is the encoding, to open() the buffering.
    assert unspecified_encoding('codecs.open(p, "r", "utf-8")') == []
    assert unspecified_encoding('open(p, "r", "utf-8")') == [1]


def test_checker_recognizes_imported_openers() -> None:
    assert unspecified_encoding("from gzip import open as gzopen\ngzopen(p, 'rt')\ngzopen(p)") == [2]
    assert unspecified_encoding("import codecs as c\nc.open(p, 'r', 'cp1252')\nc.open(p, 'r', 'utf8')") == [2]
    assert unspecified_encoding("from pathlib import Path as P\nP.open(p, 'rb')\nP(p).open('w')") == [3]


def test_all_text_io_names_an_encoding() -> None:
    problems = [
        f"{path.relative_to(ML.parent)}:{line}"
        for root in ROOTS
        for path in sorted(root.rglob("*.py"))
        for line in unspecified_encoding(path.read_text(encoding="utf-8"))
    ]
    assert problems == [], "pass encoding='utf-8' (see module docstring):\n" + "\n".join(problems)
