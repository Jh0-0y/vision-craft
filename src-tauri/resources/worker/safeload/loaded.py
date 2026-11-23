"""Stage 6 (ADR-002 decision 8-5): after Ultralytics loaded a .pt, nothing in the model
runs code of the file's choosing. Call it right after the load, before any forward pass.

Stages 0-5 allow only listed classes, but a listed callable (an `nn.SiLU` instance, say) can
still be stored as a hook or as an instance `forward`. Those are refused here.
"""

from .check import MAX_NAMES, Rejected


def check_loaded(model) -> Rejected | None:
    """`model` is the loaded torch.nn.Module. Rejects hooks of any kind and instance
    attributes that shadow a method of the class (`forward`, `_call_impl`, ...)."""
    bad = []
    for path, m in model.named_modules():
        where = path or "model"
        for key, value in vars(m).items():
            if "hook" in key and value:
                bad.append(f"{key}:{where}")
            # Ultralytics stores a str in `type`, which shadows Module.type(); only a callable can run.
            elif callable(value) and callable(getattr(type(m), key, None)):
                bad.append(f"{key}:{where}")
    return Rejected(6, "unsafe", tuple(bad[:MAX_NAMES])) if bad else None
