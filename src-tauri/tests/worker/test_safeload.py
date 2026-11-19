"""Pre-load check (`resources/worker/safeload`). Run from src-tauri:
    python -I -B -m unittest discover -s tests/worker -t tests/worker
Large shared samples run only when VC_BAD_PT_DIR points at docs/heygent/shared/p3-bad-pt-samples.
Tests that build files with torch run only when torch imports (the engine's Python).
"""

import builtins
import io
import os
import pickle
import sys
import tempfile
import unittest
import zipfile
from collections import OrderedDict
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1] / "resources" / "worker"))

from safeload.check import Rejected, check_checkpoint, reduce_allowlist, run_stages  # noqa: E402

CAP = 805_306_368
SAMPLES = HERE / "samples"
P3 = 4  # stages desktop owns in P3

try:
    import torch
except ImportError:
    torch = None


def verdict(path: Path) -> tuple[int, str] | None:
    r = run_stages(path, CAP, upto=P3)
    return (r.stage, r.reason) if r else None


def torch_zip(path: Path, pkl: bytes, extra: dict[str, bytes] | None = None) -> Path:
    """The torch.save layout: `<root>/data.pkl` plus whatever else."""
    with zipfile.ZipFile(path, "w", zipfile.ZIP_STORED) as z:
        z.writestr("archive/data.pkl", pkl)
        for name, data in (extra or {}).items():
            z.writestr(f"archive/{name}", data)
    return path


class Samples(unittest.TestCase):
    """Expected results: docs/heygent/shared/p3-bad-pt-samples/README.md."""

    def test_small_samples(self):
        expected = {
            "empty.pt": (1, "corrupt"),
            "image_renamed.pt": (1, "corrupt"),
            "evil_plain.pt": (4, "unsafe"),
            "poc/reduce_conv2d.pt": (4, "unsafe"),
            "poc/reduce_conv2d_big.pt": (4, "unsafe"),
            "poc/reduce_detmodel.pt": (4, "unsafe"),
            "poc/reduce_torch_default.pt": (4, "unsafe"),
        }
        for name, want in expected.items():
            with self.subTest(name):
                self.assertEqual(verdict(SAMPLES / name), want)

    def test_names_that_tripped(self):
        names = lambda n: run_stages(SAMPLES / n, CAP, upto=P3).names  # noqa: E731
        self.assertEqual(names("evil_plain.pt"), ("_io.open",))
        self.assertEqual(names("poc/reduce_conv2d.pt"), ("torch.nn.modules.conv.Conv2d",))
        self.assertEqual(names("poc/reduce_detmodel.pt"), ("ultralytics.nn.tasks.DetectionModel",))
        self.assertEqual(names("poc/reduce_torch_default.pt"), ("_codecs.encode",))

    def test_big_conv2d_is_never_loaded(self):
        """Opening it would allocate ~64 GB; only the scanner may touch it."""
        boom = mock.Mock(side_effect=AssertionError("torch.load called"))
        patches = [mock.patch.object(pickle, "load", boom), mock.patch.object(pickle, "loads", boom)]
        if torch:
            patches += [
                mock.patch.object(torch, "load", boom),
                mock.patch.object(torch.serialization, "load", boom),
            ]
        for p in patches:
            p.start()
        try:
            self.assertEqual(verdict(SAMPLES / "poc/reduce_conv2d_big.pt"), (4, "unsafe"))
        finally:
            mock.patch.stopall()

    def test_truncated_zip(self):
        with tempfile.TemporaryDirectory() as d:
            data = (SAMPLES / "poc/reduce_conv2d.pt").read_bytes()
            cut = Path(d, "truncated.pt")
            cut.write_bytes(data[: len(data) // 2])
            self.assertEqual(verdict(cut), (1, "corrupt"))

    def test_p3_entry_refuses_to_finish(self):
        """Stages 3 and 5 are ai's; until they land, a file that passes P3 stages is not opened."""
        with tempfile.TemporaryDirectory() as d:
            ok = torch_zip(Path(d, "ok.pt"), pickle.dumps(OrderedDict(a=1), protocol=2))
            self.assertIsNone(verdict(ok))
            with self.assertRaises(NotImplementedError):
                check_checkpoint(ok, max_bytes=CAP)

    @unittest.skipUnless(os.environ.get("VC_BAD_PT_DIR"), "VC_BAD_PT_DIR not set")
    def test_shared_samples(self):
        root = Path(os.environ["VC_BAD_PT_DIR"])
        expected = {
            "truncated.pt": (1, "corrupt"),
            "evil_in_ckpt.pt": (4, "unsafe"),
            "state_dict_only.pt": None,  # stage 5 (ai) rejects it
            "poc/reduce_hidden_in_ckpt.pt": (4, "unsafe"),
        }
        for name, want in expected.items():
            with self.subTest(name):
                self.assertEqual(verdict(root / name), want)


class Stages(unittest.TestCase):
    def test_too_large_is_never_read(self):
        with tempfile.TemporaryDirectory() as d:
            big = Path(d, "big.pt")
            with open(big, "wb") as f:
                f.truncate(CAP + 1)  # sparse
            refuse = mock.Mock(side_effect=AssertionError("file opened"))
            with mock.patch.object(builtins, "open", refuse), mock.patch.object(io, "open", refuse):
                with mock.patch.object(zipfile, "ZipFile", refuse):
                    r = run_stages(big, CAP, upto=P3)
            self.assertEqual((r.stage, r.reason), (0, "too_large"))

    def test_at_cap_is_not_too_large(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d, "x.pt")
            with open(p, "wb") as f:
                f.truncate(CAP)
            self.assertNotEqual(run_stages(p, CAP, upto=P3).reason, "too_large")

    def test_torchscript_layout(self):
        with tempfile.TemporaryDirectory() as d:
            pkl = pickle.dumps({}, protocol=2)
            code = torch_zip(Path(d, "a.pt"), pkl, {"code/__torch__.py": b""})
            consts = torch_zip(Path(d, "b.pt"), pkl, {"constants.pkl": b""})
            self.assertEqual(verdict(code), (2, "torchscript"))
            self.assertEqual(verdict(consts), (2, "torchscript"))

    @unittest.skipUnless(torch, "torch not installed")
    def test_real_torchscript(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d, "ts.pt")
            torch.jit.save(torch.jit.script(torch.nn.Linear(2, 2)), str(p))
            self.assertEqual(verdict(p), (2, "torchscript"))

    @unittest.skipUnless(torch, "torch not installed")
    def test_real_state_dict_passes_p3_stages(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d, "sd.pt")
            torch.save(torch.nn.Linear(2, 2).state_dict(), p)
            self.assertIsNone(verdict(p))

    def test_names_compared_as_written(self):
        """protocol 2 writes `__builtin__.set`; the list has it, the scanner must not rename it."""
        with tempfile.TemporaryDirectory() as d:
            p = torch_zip(Path(d, "s.pt"), pickle.dumps({1, 2}, protocol=2))
            self.assertIsNone(verdict(p))
            self.assertIsNone(run_stages(p, CAP, upto=P3, allow=frozenset({"__builtin__.set"})))
            r = run_stages(p, CAP, upto=P3, allow=frozenset({"builtins.set"}))
            self.assertEqual(r.names, ("__builtin__.set",))

    def test_unscannable_pickle_is_refused(self):
        with tempfile.TemporaryDirectory() as d:
            p = torch_zip(Path(d, "x.pt"), b"\x80\x02garbage")
            self.assertEqual(verdict(p)[0], 4)

    def test_two_data_pkls(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d, "x.pt")
            with zipfile.ZipFile(p, "w") as z:
                z.writestr("a/data.pkl", b"")
                z.writestr("b/data.pkl", b"")
            self.assertEqual(verdict(p), (1, "corrupt"))

    def test_compressed_entry(self):
        """Security S1: torch.save stores entries; a compressed one could unpack to anything."""
        with tempfile.TemporaryDirectory() as d:
            p = Path(d, "x.pt")
            with zipfile.ZipFile(p, "w") as z:
                z.writestr("archive/data.pkl", pickle.dumps({}, protocol=2))
                z.writestr("archive/data/0", b"\0" * 4096, compress_type=zipfile.ZIP_DEFLATED)
            r = run_stages(p, CAP, upto=P3)
            self.assertEqual((r.stage, r.reason, r.names), (1, "corrupt", ("compressed", "archive/data/0")))

    def test_entry_sizes_over_cap(self):
        """Security S1: a small file whose directory claims more than the cap unpacked."""
        with tempfile.TemporaryDirectory() as d:
            p = torch_zip(Path(d, "x.pt"), pickle.dumps({}, protocol=2), {"data/0": b"\0" * 16})
            raw = bytearray(p.read_bytes())
            cd = raw.rindex(b"PK\x01\x02")  # central directory record of the last entry
            raw[cd + 24 : cd + 28] = (CAP).to_bytes(4, "little")  # its uncompressed size
            p.write_bytes(bytes(raw))
            self.assertLess(p.stat().st_size, 1000)
            r = run_stages(p, CAP, upto=P3)
            self.assertEqual((r.stage, r.reason, r.names), (1, "corrupt", ("entries too large",)))

    def test_allowlist_is_read_from_resources(self):
        allow = reduce_allowlist()
        self.assertIn("collections.OrderedDict", allow)
        self.assertIn("__builtin__.set", allow)
        self.assertNotIn("_codecs.encode", allow)


class Rejection(unittest.TestCase):
    def test_shape(self):
        self.assertEqual(Rejected(4, "unsafe", ("x",)).names, ("x",))


if __name__ == "__main__":
    unittest.main()
