"""Cleaning a training checkpoint (ADR-002 decision 8-7, 8-8).

Ultralytics writes the home folder into path-type args and a git origin (which can carry a
token) into every .pt. `scrub` empties them; `verify_final` checks a finished run's file.
"""

import os
from pathlib import Path

from .check import Rejected, check_checkpoint
from .loaded import check_loaded
from .setstate import guard

# Path-type training args. `model` keeps only its file name (an app-chosen name).
PATH_KEYS = ("data", "project", "name", "save_dir", "cfg", "source", "tracker", "distill_model", "resume")
NAME_KEYS = ("model",)


def _load(path: Path):
    import torch

    guard()
    return torch.load(path, map_location="cpu", weights_only=True)


def _clean_args(args) -> object:
    """Train args as a dict or an Ultralytics namespace; same type back."""
    if args is None:
        return None
    d = dict(args) if not isinstance(args, dict) else args
    for k in PATH_KEYS:
        if k in d:
            d[k] = None
    if isinstance(d.get("pretrained"), str):
        d["pretrained"] = None
    for k in NAME_KEYS:
        if isinstance(d.get(k), str):
            d[k] = Path(d[k]).name
    if isinstance(args, dict):
        return d
    for k, v in d.items():  # IterableSimpleNamespace
        setattr(args, k, v)
    return args


def _models(ckpt: dict):
    return [ckpt[k] for k in ("ema", "model") if ckpt.get(k) is not None]


def leftovers(ckpt: dict) -> list[str]:
    """Where a path-type value or git info is still set."""
    left = [f"train_args.{k}" for k in PATH_KEYS if (ckpt.get("train_args") or {}).get(k) is not None]
    if ckpt.get("git") is not None:
        left.append("git")
    home = str(Path.home())
    for i, m in enumerate(_models(ckpt)):
        args = getattr(m, "args", None)
        if args is not None:
            left += [f"model{i}.args.{k}" for k, v in dict(args).items() if isinstance(v, str) and home in v]
        yaml_file = (getattr(m, "yaml", None) or {}).get("yaml_file")
        if isinstance(yaml_file, str) and home in yaml_file:
            left.append(f"model{i}.yaml.yaml_file")
    left += [f"train_args.{k}" for k, v in (ckpt.get("train_args") or {}).items() if isinstance(v, str) and home in v]
    return sorted(set(left))


def scrub(path: Path, max_bytes: int) -> Rejected | None:
    """Check (stages 0-6), empty path-type args and git, write back atomically, check again.
    A rejection leaves the file as it was."""
    path = Path(path)
    if r := check_checkpoint(path, max_bytes=max_bytes):
        return r
    import torch

    ckpt = _load(path)
    if r := check_loaded(ckpt):
        return r
    if "train_args" in ckpt:
        ckpt["train_args"] = _clean_args(ckpt["train_args"])
    for m in _models(ckpt):
        if getattr(m, "args", None) is not None:
            m.args = _clean_args(m.args)
        if isinstance(getattr(m, "yaml", None), dict) and isinstance(m.yaml.get("yaml_file"), str):
            m.yaml["yaml_file"] = Path(m.yaml["yaml_file"]).name
    if "git" in ckpt:
        ckpt["git"] = None
    tmp = path.with_name(path.name + ".scrub.tmp")
    try:
        torch.save(ckpt, tmp)
        if left := leftovers(_load(tmp)):
            raise RuntimeError(f"scrub left {left}")
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)
    return None


def verify_final(path: Path) -> bool:
    """A finished run's .pt went through Ultralytics' strip_optimizer: epoch -1, no optimizer."""
    ckpt = _load(Path(path))
    return ckpt.get("epoch") == -1 and ckpt.get("optimizer") is None
