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
