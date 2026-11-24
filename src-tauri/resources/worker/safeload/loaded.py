"""Stage 6 (ADR-002 decision 8-5): after a .pt is loaded, nothing in it runs code of the
file's choosing. Call it right after the load, before any forward pass.

Stages 0-5 allow only listed classes, but a listed callable (an `nn.SiLU` instance, say) can
still be stored as a hook, as an instance attribute Ultralytics calls (`forward`,
`criterion`, ...), as a class or function inside a list/tuple/dict (security V7 W2), or as a
module hidden outside `_modules`. Those are refused here, and so is an oversized container.
The ten normal checkpoints (official yolo26 n-x, yolo11n, yolov8n, trained best/last, a
stopped last) have none of them: no hooks, no callable instance attribute, every module
inside `ema`/`model` (measured 2026-11-23).
"""

from .check import MAX_NAMES, Rejected

# W2: per container. Normal checkpoints hold at most 600 (yolo11, measured 2026-11-24).
MAX_ITEMS = 100_000


def _module_type():
    from torch.nn import Module

    return Module


def check_loaded(obj) -> Rejected | None:
    """`obj` is the loaded checkpoint dict (every module in it is checked, `ema` and `model`
    both) or one `torch.nn.Module`. Rejects hooks of any kind, callable instance attributes,
    and modules reachable only outside the `_modules` tree of `ema`/`model`."""
    Module = _module_type()
    if isinstance(obj, Module):
        roots = {"model": obj}
    elif isinstance(obj, dict):
        roots = {k: obj[k] for k in ("ema", "model") if isinstance(obj.get(k), Module)}
    else:
        roots = {}
    named = {}  # id -> path, for modules where Ultralytics expects them
    for top, root in roots.items():
        for path, m in root.named_modules():
            named.setdefault(id(m), f"{top}.{path}" if path and len(roots) > 1 else (path or top))

    bad, seen, todo = [], set(), [(obj, "ckpt" if isinstance(obj, dict) else "model")]
    while todo:
        o, where = todo.pop()
        if id(o) in seen:
            continue
        seen.add(id(o))
        if isinstance(o, Module):
            if id(o) not in named:
                bad.append(f"outside:{where}")
            where = named.get(id(o), where)
            for key, value in vars(o).items():
                if "hook" in key and value:
                    bad.append(f"{key}:{where}")
                    continue  # reported once, not again for each hook inside
                elif callable(value):
                    bad.append(f"{key}:{where}")
                todo.append((value, f"{where}.{key}"))
        elif isinstance(o, (dict, list, tuple, set, frozenset)):
            if len(o) > MAX_ITEMS:
                bad.append(f"items:{where}")
                continue
            pairs = ([(k, f"{where}[key]") for k in o] + [(v, f"{where}[{k!r}]") for k, v in o.items()]
                     if isinstance(o, dict) else [(v, f"{where}[{i}]") for i, v in enumerate(o)])
            for v, at in pairs:
                # W2: a class or function inside a container (Ultralytics calls `self.m[i](x)`).
                if isinstance(v, type) or (callable(v) and not isinstance(v, Module)):
                    bad.append(f"callable:{at}")
            todo += pairs
        elif hasattr(o, "__dict__") and not isinstance(o, type):
            todo += [(v, f"{where}.{k}") for k, v in vars(o).items()]
    bad.sort()
    return Rejected(6, "unsafe", tuple(bad[:MAX_NAMES])) if bad else None
