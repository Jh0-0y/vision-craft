"""The one entry point that decides whether a .pt may be opened at all.

Stages 0, 1, 2 and 4 are desktop's (P3), 3 and 5 ai's (P4). None of them runs the pickle or
calls torch.load. Stage 6 looks at the model after Ultralytics loaded it: `loaded.check_loaded`.
"""

import pickletools
import zipfile
from dataclasses import dataclass
from pathlib import Path

from .reduce import Storage, read_allowlist, reduce_targets, scan

ENGINE_RESOURCES = Path(__file__).resolve().parents[2] / "engine"
MAX_NAMES = 20
# Security S9: stage 4's stub unpickler builds one object per opcode, so a small data.pkl can
# take a lot of memory before it is refused. Normal checkpoints: data.pkl 94-274 KiB, 39k-113k ops.
PKL_MAX_BYTES = 8 * 1024 * 1024
PKL_MAX_OPS = 500_000
# Security S14: each global name costs stage 4 a stub class. Normal checkpoints name 23-31.
PKL_MAX_GLOBALS = 1000
_GLOBAL_OPS = frozenset({"GLOBAL", "INST", "STACK_GLOBAL"})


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
        if pkls[0].file_size > min(max_bytes, PKL_MAX_BYTES):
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


def stage1_ops(z: zipfile.ZipFile, pkl: str) -> Rejected | None:
    """Security S9: count opcodes without building anything, before stage 4 builds stubs."""
    try:
        with z.open(pkl) as f:
            globs = 0
            for n, (op, _, _) in enumerate(pickletools.genops(f), 1):
                if n > PKL_MAX_OPS:
                    return Rejected(1, "corrupt", ("data.pkl too many ops",))
                if op.name in _GLOBAL_OPS:
                    globs += 1
                    if globs > PKL_MAX_GLOBALS:
                        return Rejected(1, "corrupt", ("data.pkl too many globals",))
    except Exception:  # noqa: BLE001  a pickle genops can't walk is stage 4's to report, as before
        pass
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


def load_allowlist(resources: Path = ENGINE_RESOURCES) -> frozenset[str]:
    """What the real load allows: torch's weights_only defaults plus what main.py registers.
    The REDUCE list is not added: once py2 names are mapped it is already inside this set."""
    from torch._weights_only_unpickler import _get_allowed_globals  # stage 3 needs the engine

    ours = read_allowlist(resources / "allowlist-load.txt", resources / "allowlist-load-extra.txt")
    return frozenset(_get_allowed_globals()) | ours


def pickle_globals(pkl) -> set[str]:
    """GLOBAL and INST names, renamed as torch's loader renames them (`__builtin__` -> `builtins`).
    Static: reads opcodes only. STACK_GLOBAL is returned as itself: torch's weights_only
    loader can't run it, and its name lives on the stack, not in the opcode."""
    from torch._utils import IMPORT_MAPPING, NAME_MAPPING

    names = set()
    for op, arg, _ in pickletools.genops(pkl):
        if op.name == "STACK_GLOBAL":
            names.add("STACK_GLOBAL")
        elif op.name in ("GLOBAL", "INST"):
            module, name = arg.split(" ", 1)
            module, name = NAME_MAPPING.get((module, name), (IMPORT_MAPPING.get(module, module), name))
            names.add(f"{module}.{name}")
    return names


def stage3_names(z: zipfile.ZipFile, pkl: str, allow: frozenset[str] | None = None) -> Rejected | None:
    """Every global is one the real load would allow."""
    try:
        with z.open(pkl) as f:
            found = pickle_globals(f)
    except ImportError:
        raise
    except Exception as e:  # noqa: BLE001  any pickle the scanner can't walk is refused
        return Rejected(3, "corrupt", (type(e).__name__,))
    bad = sorted(found - (load_allowlist() if allow is None else allow))
    if not bad:
        return None
    # Another task's model (segment, pose, ...): a clearer message than "unsafe".
    kind = [n for n in bad if n.startswith("ultralytics.nn.tasks.") and n.endswith("Model")]
    return Rejected(3, "unsupported_kind" if kind else "unsafe", tuple(bad[:MAX_NAMES]))


# Bytes per element by storage type (torch.save writes the legacy typed-storage names).
ITEMSIZE = {
    "torch.FloatStorage": 4, "torch.DoubleStorage": 8, "torch.HalfStorage": 2, "torch.BFloat16Storage": 2,
    "torch.LongStorage": 8, "torch.IntStorage": 4, "torch.ShortStorage": 2, "torch.CharStorage": 1,
    "torch.ByteStorage": 1, "torch.BoolStorage": 1, "torch.ComplexFloatStorage": 8, "torch.ComplexDoubleStorage": 16,
}


def _ints(v) -> tuple[int, ...] | None:
    if type(v).__name__ == "torch.Size":  # a stub called with one tuple
        v = (getattr(v, "_args", None) or (None,))[0]
    if isinstance(v, tuple) and all(type(i) is int and i >= 0 for i in v):
        return v
    return None


def tensor_problem(args, max_bytes: int | None, total: list[int]) -> str | None:
    """A rebuilt tensor may only view elements its storage holds, once (S8: stride 0 or a big
    size on a tiny storage makes the later `.float()` allocate gigabytes)."""
    if len(args) < 4 or not isinstance(args[0], Storage):
        return "args"
    storage, offset, size, stride = args[0], args[1], _ints(args[2]), _ints(args[3])
    if storage.kind not in ITEMSIZE or type(storage.numel) is not int or storage.numel < 0:
        return "storage"
    if type(offset) is not int or offset < 0 or size is None or stride is None or len(size) != len(stride):
        return "shape"
    numel = 1
    for n in size:
        numel *= n
    if numel == 0:
        return None
    if any(n > 1 and st == 0 for n, st in zip(size, stride)):
        return "stride0"
    if numel > storage.numel or offset + sum((n - 1) * st for n, st in zip(size, stride)) >= storage.numel:
        return "out_of_storage"
    total[0] += numel * ITEMSIZE[storage.kind]
    if max_bytes is not None and total[0] > max_bytes:
        return "too_big"
    return None


def stage5_model(z: zipfile.ZipFile, pkl: str, max_bytes: int | None = None) -> Rejected | None:
    """The object Ultralytics will use (`ema or model`) is a detection model, and every tensor
    fits its storage."""
    tensors: list = []
    try:
        with z.open(pkl) as f:
            root = scan(f, tensors)[0]
    except Exception as e:  # noqa: BLE001
        return Rejected(5, "corrupt", (type(e).__name__,))
    total = [0]
    bad = sorted({f"{why}:{i}" for i, a in enumerate(tensors) if (why := tensor_problem(a, max_bytes, total))})
    if bad:
        return Rejected(5, "bad_tensor", tuple(bad[:MAX_NAMES]))
    # S8 rest: many tensors viewing one small storage pass the per-tensor rule but `.float()` copies
    # each view. Saved models keep one storage per tensor, so the views may not add up to more.
    stored = {a[0].key: a[0].numel * ITEMSIZE[a[0].kind] for a in tensors}
    if total[0] > sum(stored.values()):
        return Rejected(5, "bad_tensor", ("shared",))
    if not isinstance(root, dict):
        return Rejected(5, "no_model", (type(root).__name__,))
    model = root.get("ema") or root.get("model")
    if type(model).__name__ != "ultralytics.nn.tasks.DetectionModel":
        return Rejected(5, "no_model", (type(model).__name__,))
    return None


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
        if r := stage1_entries(z, max_bytes) or stage1_ops(z, pkl):
            return r
        # Stage 4 runs before 3: it is the one that stops code paths in torch's own loader.
        if r := stage4_reduce(z, pkl, reduce_allowlist() if allow is None else allow):
            return r
        if upto < 5:
            return None
        return stage3_names(z, pkl) or stage5_model(z, pkl, max_bytes)


def check_checkpoint(path: Path, *, max_bytes: int) -> Rejected | None:
    """Pre-load check. None means stages 0-5 all passed. torch.load is never called."""
    return run_stages(path, max_bytes)
