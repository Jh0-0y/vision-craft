"""Model import check (`kind: inspect-model`, ADR-010 decision 4).

Stages 0-6, then task / class names / imgsz from the loaded dict, then Ultralytics must build
it. The file is only read: never scrubbed or rewritten (the copy keeps its bytes).
"""

import common


def run(start: dict, emit, stop) -> dict:
    common.need(start, ("weights",))
    _, info, load_secs = common.open_model({**start, "cleaned": True})  # cleaned: never write this file
    return {**info, "timing": {"load_secs": load_secs}}
