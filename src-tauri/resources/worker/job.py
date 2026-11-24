"""What a job module (`train.py`, `tile.py`) gets from the worker skeleton (`main.py`).

A job module exposes `run(start: dict, emit, stop: threading.Event) -> dict`:
- `start`: the start message (`kind`, `max_bytes`, and the kind's own fields).
- `emit({"type": "progress", ...})`: sends progress; `batch_secs` feeds the stop deadline.
- `stop`: set when the app asks to stop; check it between batches and end early.
- the returned dict becomes `done.result`. Raise `JobFailed` for an expected failure.
"""


class JobFailed(Exception):
    """Ends the job with `failed` carrying `code` (plus `fields`) instead of `internal`."""

    def __init__(self, code: str, message: str = "", **fields):
        super().__init__(message or code)
        self.code = code
        self.message = message
        self.fields = fields


def write_png(path, img) -> bool:
    """`cv2.imwrite` with a path that works on Windows too: imwrite takes a narrow (ANSI) path
    there, so a non-ASCII folder fails. False when encoding or writing fails, like imwrite."""
    import cv2

    ok, png = cv2.imencode(".png", img)
    if not ok:
        return False
    try:
        with open(path, "wb") as f:
            f.write(png.tobytes())
    except OSError:
        return False
    return True
