"""``ripecheck-ml doctor``: is this machine ready to train and evaluate? Prints fixes."""

from __future__ import annotations

import os
import platform
import shutil
import subprocess
import sys
import tomllib
from dataclasses import dataclass
from pathlib import Path

from .paths import CONFIG_DIR, ML_ROOT, REPO_ROOT

WIN = sys.platform == "win32"


@dataclass
class Check:
    name: str
    ok: bool
    detail: str
    fix: str = ""
    required: bool = True


def _run(cmd: list[str], cwd: Path | None = None, timeout: int = 60) -> tuple[int, str]:
    try:
        p = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            cwd=cwd,
            timeout=timeout,
            shell=WIN,
            check=False,
            encoding="utf-8",
            errors="replace",
        )
        return p.returncode, (p.stdout + p.stderr).strip()
    except (OSError, subprocess.TimeoutExpired) as e:
        return 1, str(e)


def check_python() -> Check:
    ok = sys.version_info >= (3, 12)
    return Check("python", ok, platform.python_version(), "Install Python ≥ 3.12 (uv python install 3.13)")


def check_uv() -> Check:
    path = shutil.which("uv")
    return Check(
        "uv",
        bool(path),
        path or "not on PATH",
        "Windows: winget install --id=astral-sh.uv -e   macOS/Linux: curl -LsSf https://astral.sh/uv/install.sh | sh",
    )


def check_torch(want_gpu: bool) -> list[Check]:
    try:
        import torch
    except ImportError:
        return [
            Check(
                "torch",
                False,
                "not installed",
                "cd ml && uv sync --extra cu132 --group dev   (NVIDIA; or --extra cu126 for older drivers, "
                "--extra cpu otherwise)",
            )
        ]
    out = [Check("torch", True, f"{torch.__version__} (CUDA build {torch.version.cuda})")]
    if torch.cuda.is_available():
        props = torch.cuda.get_device_properties(0)
        vram = props.total_memory / 2**30
        out.append(Check("gpu", True, f"{props.name}, {vram:.1f} GiB VRAM", required=want_gpu))
        if vram < 4:
            out.append(
                Check("vram", False, f"{vram:.1f} GiB", "Lower batch_size in the plan (e.g. 16)", required=False)
            )
    elif getattr(torch.backends, "mps", None) and torch.backends.mps.is_available():
        out.append(Check("gpu", True, "Apple MPS", required=False))
    else:
        cuda_build = torch.version.cuda is not None
        out.append(
            Check(
                "gpu",
                False,
                "no CUDA device visible" + ("" if cuda_build else " (CPU-only torch build)"),
                (
                    "Update the NVIDIA driver (nvidia-smi must work)."
                    if cuda_build
                    else "Reinstall with a CUDA extra: cd ml && uv sync --extra cu132 --group dev"
                ),
                required=want_gpu,
            )
        )
    return out


def check_node() -> list[Check]:
    node, npm = shutil.which("node"), shutil.which("npm")
    out = []
    if not node:
        return [
            Check(
                "node",
                False,
                "not on PATH",
                "Install Node 22 LTS (Windows: winget install OpenJS.NodeJS.LTS); needed for browser evaluation",
                required=False,
            )
        ]
    code, ver = _run(["node", "--version"])
    major = int(ver.lstrip("v").split(".")[0]) if code == 0 and ver.startswith("v") else 0
    out.append(Check("node", major >= 22, ver, "Node ≥ 22.12 required", required=False))
    out.append(Check("npm", bool(npm), npm or "missing", "Reinstall Node (npm ships with it)", required=False))
    web = REPO_ROOT / "web"
    out.append(
        Check(
            "web deps",
            (web / "node_modules").is_dir(),
            "web/node_modules " + ("present" if (web / "node_modules").is_dir() else "missing"),
            "cd web && npm ci",
            required=False,
        )
    )
    out.append(
        Check(
            "playwright chromium",
            _has_chromium(),
            "found" if _has_chromium() else "not found",
            "cd web && npx playwright install chromium",
            required=False,
        )
    )
    return out


def _has_chromium() -> bool:
    candidates = [Path(os.environ["PLAYWRIGHT_BROWSERS_PATH"])] if os.environ.get("PLAYWRIGHT_BROWSERS_PATH") else []
    home = Path.home()
    candidates += [
        home / "AppData" / "Local" / "ms-playwright",
        home / ".cache" / "ms-playwright",
        home / "Library" / "Caches" / "ms-playwright",
        Path("/opt/pw-browsers"),
    ]
    return any(c.is_dir() and any(p.name.startswith("chromium") for p in c.iterdir()) for c in candidates)


def check_disk(min_gb: float = 8.0) -> Check:
    free = shutil.disk_usage(ML_ROOT).free / 2**30
    return Check(
        "disk",
        free >= min_gb,
        f"{free:.0f} GiB free",
        f"Free at least {min_gb:.0f} GiB (dataset ~0.5 GB, cache ~3.5 GB, runs)",
    )


def check_datasets() -> list[Check]:
    from .datasets import status

    st = status("hass-mendeley")
    return [
        Check(
            "hass-mendeley",
            st["imported"],
            ("imported" if st["imported"] else "fetched, not imported" if st["fetched"] else "not downloaded"),
            "uv run ripecheck-ml datasets fetch hass-mendeley --accept-license && "
            "uv run ripecheck-ml datasets import hass-mendeley",
            required=False,
        )
    ]


def load_approvals(path: Path | None = None) -> dict:
    return tomllib.loads((path or CONFIG_DIR / "owner-approvals.toml").read_text(encoding="utf-8"))


def check_approvals() -> list[Check]:
    a = load_approvals()
    return [
        Check(
            f"approval: {k}",
            bool(a.get(k)),
            str(a.get(k)),
            "Owner decision — edit ml/configs/owner-approvals.toml (agents must ask, not flip it)",
            required=False,
        )
        for k in ("hass_license_accepted", "ready_stage_mapping_approved", "gate_thresholds_approved")
    ]


def run_checks(want_gpu: bool = False) -> list[Check]:
    checks = [check_python(), check_uv(), *check_torch(want_gpu), *check_node(), check_disk()]
    checks += check_datasets() + check_approvals()
    return checks


def report(checks: list[Check]) -> tuple[str, bool]:
    lines, ok = [], True
    for c in checks:
        mark = "OK " if c.ok else ("FAIL" if c.required else "warn")
        lines.append(f"[{mark}] {c.name:<36} {c.detail}")
        if not c.ok and c.fix:
            lines.append(f"       fix: {c.fix}")
        ok = ok and (c.ok or not c.required)
    lines.append("ready" if ok else "NOT READY — fix the FAIL lines above")
    return "\n".join(lines), ok
