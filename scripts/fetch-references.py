"""Clone the prior-art repositories listed in references/repos.toml for local reading.

Cross-platform (needs git). Each repo is fetched at its pinned commit with depth 1 and a
partial-clone blob filter (files over 2 MB, such as weights and datasets, are not downloaded).
Output goes to references/_src/<name>/tree/, which is git-ignored. Treat the contents as
untrusted: read them, do not execute them, and never copy them into this repository.

    python scripts/fetch-references.py            # fetch all
    python scripts/fetch-references.py NAME ...   # fetch some
"""

import os
import subprocess
import sys
import tomllib
from pathlib import Path

MAX_BLOB = 2 * 1024 * 1024
# Data, media, weights and archives are recorded but not written: we read code and docs.
SKIP_EXT = {
    ".jpg", ".jpeg", ".png", ".bmp", ".gif", ".webp", ".heic", ".tif", ".tiff", ".mp4", ".mov",
    ".npy", ".npz", ".h5", ".hdf5", ".pt", ".pth", ".ckpt", ".onnx", ".tflite", ".pb", ".pkl",
    ".joblib", ".bin", ".safetensors", ".zip", ".tar", ".gz", ".7z", ".rar", ".mat", ".raw", ".hdr",
}

ROOT = Path(__file__).resolve().parent.parent
MANIFEST = ROOT / "references" / "repos.toml"
DEST = ROOT / "references" / "_src"


def git(*args: str, cwd: Path) -> None:
    subprocess.run(["git", *args], cwd=cwd, check=True, stdout=subprocess.DEVNULL)


def git_out(*args: str, cwd: Path) -> bytes:
    env = {**os.environ, "GIT_NO_LAZY_FETCH": "1"}
    return subprocess.run(["git", *args], cwd=cwd, check=True, capture_output=True, env=env).stdout


def fetch(repo: dict) -> None:
    target = DEST / repo["name"]
    target.mkdir(parents=True, exist_ok=True)
    if not (target / ".git").exists():
        git("init", "-q", cwd=target)
        git("remote", "add", "origin", repo["url"], cwd=target)
    git("-c", "protocol.version=2", "fetch", "-q", "--depth", "1", "--filter=blob:limit=2m", "origin", repo["commit"], cwd=target)
    # Write files ourselves instead of `git checkout`, which would lazily download every
    # filtered-out large blob. Files over MAX_BLOB get a small `.omitted` placeholder.
    tree = git_out("ls-tree", "-r", "-z", repo["commit"], cwd=target).split(b"\0")
    kept = omitted = 0
    for entry in filter(None, tree):
        info, path = entry.split(b"\t", 1)
        _mode, kind, sha = info.split()
        if kind != b"blob":
            continue
        rel = Path(os.fsdecode(path))
        if rel.is_absolute() or ".." in rel.parts:
            continue  # never write outside the target directory
        out = target / "tree" / rel
        out.parent.mkdir(parents=True, exist_ok=True)
        try:
            size = int(git_out("cat-file", "-s", sha.decode(), cwd=target))
        except subprocess.CalledProcessError:
            size = -1  # filtered out by the partial clone: larger than 2 MB
        if size < 0 or size > MAX_BLOB or rel.suffix.lower() in SKIP_EXT:
            note = f"omitted: {size if size >= 0 else '>2MB'} bytes, blob {sha.decode()}\n"
            out.with_name(out.name + ".omitted").write_text(note, encoding="utf-8")
            omitted += 1
        else:
            out.write_bytes(git_out("cat-file", "blob", sha.decode(), cwd=target))
            kept += 1
    print(f"{repo['name']:<45} {repo['commit'][:10]}  licence={repo['license']:<12} files={kept} omitted={omitted}")


def main(argv: list[str]) -> int:
    repos = tomllib.loads(MANIFEST.read_text(encoding="utf-8"))["repo"]
    wanted = set(argv)
    failures = 0
    for repo in repos:
        if wanted and repo["name"] not in wanted:
            continue
        try:
            fetch(repo)
        except subprocess.CalledProcessError as err:
            failures += 1
            print(f"FAILED {repo['name']}: {err}", file=sys.stderr)
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
