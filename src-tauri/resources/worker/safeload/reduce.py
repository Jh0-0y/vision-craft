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


def reduce_targets(pkl: IO[bytes]) -> set[str]:
    """Names called by REDUCE (and INST/OBJ, which call the class the same way)."""
    return scan(pkl)[1]


def scan(pkl: IO[bytes]) -> tuple[object, set[str]]:
    """The stub skeleton of data.pkl and the names called while building it.
    Every stub's type `__name__` is its full global name, e.g. `ultralytics.nn.tasks.DetectionModel`."""
    called: set[str] = set()

    def stub(full: str) -> type:
        class Meta(type):
            # Calling the class is REDUCE/INST/OBJ; NEWOBJ only calls __new__ and skips this.
            def __call__(cls, *args, **kwargs):
                called.add(full)
                return object.__new__(cls)

        return Meta(full, (_Any,), {})

    class Scan(pickle.Unpickler):
        def find_class(self, module, name):
            return stub(f"{module}.{name}")

        def persistent_load(self, pid):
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
