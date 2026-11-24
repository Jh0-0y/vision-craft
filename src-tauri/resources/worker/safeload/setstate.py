"""Checks that run inside torch's weights_only load (security V7 W1, W3).

The weights_only loader calls a listed class's own `__setstate__`. Ultralytics' `AAttn`
(yolo12) multiplies `head_dim * num_heads` there, so a file with `head_dim=[0]` and a big
`num_heads` builds a huge list during the load, before stage 6 can look. `guard()` wraps
it: the ints must be ints in range before the original runs. Official yolo12 n-x use
head_dim 32, num_heads 2-12, area 1 or 4, all_head_dim 64-384 (measured 2026-11-24).
"""

AATTN_INTS = ("head_dim", "num_heads", "area")
AATTN_MAX = 4096


class BadState(ValueError):
    """Raised inside the load; `opener` reports it as stage 6 unsafe."""


def _check_aattn(state) -> None:
    if not isinstance(state, dict):
        raise BadState("AAttn state")
    keys = AATTN_INTS + (("all_head_dim",) if "all_head_dim" in state else ())
    for k in keys:
        v = state.get(k)
        if type(v) is not int or not 1 <= v <= AATTN_MAX:
            raise BadState(f"AAttn.{k}")


def guard() -> None:
    """Wrap `AAttn.__setstate__` once per process. No Ultralytics: nothing to wrap."""
    try:
        from ultralytics.nn.modules.block import AAttn
    except ImportError:
        return
    original = AAttn.__setstate__
    if getattr(original, "vc_guard", False):
        return

    def __setstate__(self, state):
        _check_aattn(state)
        original(self, state)

    __setstate__.vc_guard = True
    AAttn.__setstate__ = __setstate__
