"""Stage 4: every REDUCE target must be on the REDUCE allowlist.

A fake unpickler walks data.pkl without importing anything: `find_class` returns a stub
type, so no module code runs and no real object (a 64 GB Conv2d, say) is built.
Names are compared as written in the pickle (`__builtin__.set`, not `builtins.set`).
"""

import pickle
from pathlib import Path
from typing import IO


class _Any:
    """Stands in for every object, so APPENDS/SETITEMS/BUILD on it are no-ops."""

    def __setitem__(self, k, v):
        pass

    def append(self, v):
        pass

    def extend(self, v):
        pass

    def __setstate__(self, s):
        pass


class Storage:
    """What a persistent id says about a tensor storage: its type name, key and element count."""

    def __init__(self, kind: str, numel, key=None):
        self.kind, self.numel, self.key = kind, numel, key


def reduce_targets(pkl: IO[bytes]) -> set[str]:
    """Names called by REDUCE (and INST/OBJ, which call the class the same way)."""
    return scan(pkl)[1]


def scan(pkl: IO[bytes], tensors: list | None = None) -> tuple[object, set[str]]:
    """The stub skeleton of data.pkl and the names called while building it.
    Every stub's type `__name__` is its full global name, e.g. `ultralytics.nn.tasks.DetectionModel`.
    Called stubs keep their arguments in `_args`; `tensors` (if given) gets the argument tuple
    of every `_rebuild_tensor_v2` call, with persistent ids as `Storage`."""
    called: set[str] = set()
    stubs: dict[str, type] = {}  # security S14: one class per name, however often it is named

    def stub(full: str) -> type:
        if full in stubs:
            return stubs[full]

        class Meta(type):
            # Calling the class is REDUCE/INST/OBJ; NEWOBJ only calls __new__ and skips this.
            def __call__(cls, *args, **kwargs):
                called.add(full)
                if tensors is not None and full == "torch._utils._rebuild_tensor_v2":
                    tensors.append(args)
                obj = object.__new__(cls)
                obj._args = args
                return obj

        stubs[full] = Meta(full, (_Any,), {})
        return stubs[full]

    class Scan(pickle.Unpickler):
        def find_class(self, module, name):
            return stub(f"{module}.{name}")

        def persistent_load(self, pid):
            # torch zip format: ("storage", <storage type>, key, location, numel)
            if isinstance(pid, tuple) and len(pid) == 5 and pid[0] == "storage":
                return Storage(getattr(pid[1], "__name__", ""), pid[4], pid[2])
            return None

    # fix_imports=False keeps py2 names (`__builtin__`) as written.
    root = Scan(pkl, fix_imports=False).load()
    return root, called


def read_allowlist(*paths: Path) -> frozenset[str]:
    """One name per line; anything after a tab is a note."""
    names = set()
    for p in paths:
        for line in p.read_text(encoding="utf-8").splitlines():
            name = line.split("\t")[0].strip()
            if name and not name.startswith("#"):
                names.add(name)
    return frozenset(names)
