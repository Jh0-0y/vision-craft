"""The one entry point that decides whether a .pt may be opened at all.

P3 fills stages 0, 1, 2 and 4 (desktop). Stages 3, 5 and the after-load checks are ai's,
added under this same entry before P4/P5 opens a user .pt. Until then `check_checkpoint`
raises after the P3 stages, so nothing is opened by mistake.
"""

import zipfile
from dataclasses import dataclass
from pathlib import Path

from .reduce import read_allowlist, reduce_targets

ENGINE_RESOURCES = Path(__file__).resolve().parents[2] / "engine"
MAX_NAMES = 20


@dataclass(frozen=True)
class Rejected:
    stage: int  # 0-6, security review 3-2
    reason: str  # too_large | corrupt | torchscript | unsafe | unsupported_kind | no_model | unknown
    names: tuple[str, ...] = ()  # what tripped it (up to 20), for the log


def reduce_allowlist(resources: Path = ENGINE_RESOURCES) -> frozenset[str]:
    return read_allowlist(
        resources / "allowlist-reduce.txt", resources / "allowlist-reduce-extra.txt"
    )


def stage0_size(path: Path, max_bytes: int) -> Rejected | None:
    """Size only, from stat: a huge file is never read."""
    size = path.stat().st_size
    return Rejected(0, "too_large", (str(size),)) if size > max_bytes else None


def stage1_open(path: Path, max_bytes: int) -> tuple[zipfile.ZipFile, str] | Rejected:
    """A torch zip with exactly one `<root>/data.pkl`."""
    try:
        z = zipfile.ZipFile(path)
        pkls = [i for i in z.infolist() if i.filename.count("/") == 1 and i.filename.endswith("/data.pkl")]
        if len(pkls) != 1:
            z.close()
            return Rejected(1, "corrupt", (f"data.pkl x{len(pkls)}",))
        if pkls[0].file_size > max_bytes:
            z.close()
            return Rejected(1, "corrupt", ("data.pkl too large",))
        return z, pkls[0].filename
    except (zipfile.BadZipFile, OSError, EOFError) as e:
        return Rejected(1, "corrupt", (type(e).__name__,))


def stage1_entries(z: zipfile.ZipFile, max_bytes: int) -> Rejected | None:
    """Security S1: every entry stored (torch.save never compresses) and the entries' sizes
    adding up to at most `max_bytes`. Runs after stage 2, which reads only names, so a
    TorchScript archive (it deflates `code/`) is still reported as TorchScript."""
    infos = z.infolist()
    packed = [i.filename for i in infos if i.compress_type != zipfile.ZIP_STORED]
    if packed:
        return Rejected(1, "corrupt", ("compressed", *packed[: MAX_NAMES - 1]))
    if sum(i.file_size for i in infos) > max_bytes:
        return Rejected(1, "corrupt", ("entries too large",))
    return None


def stage2_torchscript(z: zipfile.ZipFile) -> Rejected | None:
    """TorchScript archives carry `code/` or `constants.pkl`; they run code on load."""
    hits = [n for n in z.namelist() if n.split("/")[1:2] in (["code"], ["constants.pkl"])]
    return Rejected(2, "torchscript", tuple(hits[:MAX_NAMES])) if hits else None


def stage4_reduce(z: zipfile.ZipFile, pkl: str, allow: frozenset[str]) -> Rejected | None:
    try:
        with z.open(pkl) as f:
            called = reduce_targets(f)
    except Exception as e:  # noqa: BLE001  any pickle the scanner can't walk is refused
        return Rejected(4, "corrupt", (type(e).__name__,))
    bad = sorted(called - allow)
    return Rejected(4, "unsafe", tuple(bad[:MAX_NAMES])) if bad else None


def stage3_names(z: zipfile.ZipFile, pkl: str) -> Rejected | None:
    """ai: every global is on the load allowlist."""
    raise NotImplementedError("stage 3 is not in yet (ai, before P4)")


def stage5_model(z: zipfile.ZipFile, pkl: str) -> Rejected | None:
    """ai: a detection model object is there."""
    raise NotImplementedError("stage 5 is not in yet (ai, before P4)")


def run_stages(
    path: Path, max_bytes: int, *, upto: int = 5, allow: frozenset[str] | None = None
) -> Rejected | None:
    """Stages 0..`upto` in order; the first rejection wins. Never calls torch.load."""
    if r := stage0_size(path, max_bytes):
        return r
    opened = stage1_open(path, max_bytes)
    if isinstance(opened, Rejected):
        return opened
    z, pkl = opened
    with z:
        if r := stage2_torchscript(z):
            return r
        if r := stage1_entries(z, max_bytes):
            return r
        # Stage 4 runs before 3: it is the one that stops code paths in torch's own loader.
        if r := stage4_reduce(z, pkl, reduce_allowlist() if allow is None else allow):
            return r
        if upto < 5:
            return None
        return stage3_names(z, pkl) or stage5_model(z, pkl)


def check_checkpoint(path: Path, *, max_bytes: int) -> Rejected | None:
    """Pre-load check. None means stages 0-5 all passed. torch.load is never called."""
    return run_stages(path, max_bytes)
