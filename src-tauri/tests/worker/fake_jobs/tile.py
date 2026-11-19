"""Stand-in for the real `tile.py` (vc-ai) in skeleton tests."""


def run(start, emit, stop):
    emit({"type": "progress", "done": 1, "total": 1})
    return {"written": 1}
