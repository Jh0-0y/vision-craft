"""Pre-PR run of every worker test: any skipped test fails the run. Run from src-tauri:
    <engine python> -I -B tests/worker/require_all.py
Needs VC_FFMPEG, VC_FFPROBE, VC_BAD_PT_DIR and VC_GOOD_PT_DIR (see docs/agents/build-run.md).
"""

import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent

suite = unittest.defaultTestLoader.discover(str(HERE), top_level_dir=str(HERE))
result = unittest.TextTestRunner(verbosity=1).run(suite)
for test, reason in result.skipped:
    print(f"SKIPPED (not allowed before a PR): {test.id()}: {reason}", file=sys.stderr)
sys.exit(0 if result.wasSuccessful() and not result.skipped else 1)
