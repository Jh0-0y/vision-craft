"""Pre-load check (`resources/worker/safeload`). Run from src-tauri:
    python -I -B -m unittest discover -s tests/worker -t tests/worker
Large shared samples run only when VC_BAD_PT_DIR points at docs/heygent/shared/p3-bad-pt-samples;
before a PR run tests/worker/require_all.py, which fails if any test is skipped.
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

from safeload.check import (  # noqa: E402
    PKL_MAX_BYTES,
    PKL_MAX_GLOBALS,
    PKL_MAX_OPS,
    Rejected,
    check_checkpoint,
    reduce_allowlist,
    run_stages,
    stage3_names,
    stage5_model,
)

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


def full(path: Path) -> tuple[int, str] | None:
    r = check_checkpoint(path, max_bytes=CAP)
    return (r.stage, r.reason) if r else None


def obj(name: str) -> bytes:
    """Protocol-2 opcodes for `name.__new__(name)`; nothing is imported to write it."""
    module, _, attr = name.rpartition(".")
    return b"c" + f"{module}\n{attr}\n".encode() + b")\x81"


def ckpt(**items: bytes) -> bytes:
    """A protocol-2 dict pickle, values given as raw opcodes."""
    body = b"".join(b"X" + len(k).to_bytes(4, "little") + k.encode() + v + b"s" for k, v in items.items())
    return b"\x80\x02}" + body + b"."


DET = obj("ultralytics.nn.tasks.DetectionModel")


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

    @unittest.skipUnless(torch, "torch not installed")
    def test_entry_runs_all_stages(self):
        """A file that passes the P3 stages now goes through 3 and 5 too."""
        with tempfile.TemporaryDirectory() as d:
            ok = torch_zip(Path(d, "ok.pt"), ckpt(model=b"N", ema=DET))
            self.assertIsNone(full(ok))
            no_model = torch_zip(Path(d, "no.pt"), pickle.dumps(OrderedDict(a=1), protocol=2))
            self.assertIsNone(verdict(no_model))
            self.assertEqual(full(no_model), (5, "no_model"))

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

    @unittest.skipUnless(os.environ.get("VC_BAD_PT_DIR") and torch, "VC_BAD_PT_DIR not set or no torch")
    def test_shared_samples_all_stages(self):
        """README: the stage each bad sample stops at, and the later stage when 4 is skipped."""
        root = Path(os.environ["VC_BAD_PT_DIR"])
        expected = {
            "empty.pt": (1, "corrupt"),
            "image_renamed.pt": (1, "corrupt"),
            "truncated.pt": (1, "corrupt"),
            "evil_plain.pt": (4, "unsafe"),
            "evil_in_ckpt.pt": (4, "unsafe"),
            "state_dict_only.pt": (5, "no_model"),
            "poc/reduce_conv2d.pt": (4, "unsafe"),
            "poc/reduce_conv2d_big.pt": (4, "unsafe"),
            "poc/reduce_detmodel.pt": (4, "unsafe"),
            "poc/reduce_hidden_in_ckpt.pt": (4, "unsafe"),
        }
        for name, want in expected.items():
            with self.subTest(name):
                self.assertEqual(full(root / name), want)
        self.assertEqual(full(SAMPLES / "poc/reduce_torch_default.pt"), (4, "unsafe"))
        for name in ("evil_plain.pt", "evil_in_ckpt.pt"):
            with self.subTest(f"{name} without stage 4"), zipfile.ZipFile(root / name) as z:
                pkl = next(n for n in z.namelist() if n.endswith("/data.pkl"))
                r = stage3_names(z, pkl)
                self.assertEqual((r.stage, r.reason), (3, "unsafe"))
                self.assertIn("_io.open", r.names)


@unittest.skipUnless(torch, "torch not installed")
class Stage3(unittest.TestCase):
    def names(self, pkl: bytes):
        with tempfile.TemporaryDirectory() as d:
            p = torch_zip(Path(d, "x.pt"), pkl)
            with zipfile.ZipFile(p) as z:
                return stage3_names(z, "archive/data.pkl")

    def test_listed_names_pass(self):
        self.assertIsNone(self.names(ckpt(model=b"N", ema=DET)))

    def test_py2_names_are_mapped_like_torch(self):
        """protocol 2 writes `__builtin__.set`; torch's loader reads it as `builtins.set`."""
        self.assertIsNone(self.names(pickle.dumps({1, 2}, protocol=2)))

    def test_other_task_model(self):
        r = self.names(ckpt(ema=obj("ultralytics.nn.tasks.SegmentationModel")))
        self.assertEqual((r.stage, r.reason, r.names), (3, "unsupported_kind", ("ultralytics.nn.tasks.SegmentationModel",)))

    def test_unlisted_name(self):
        r = self.names(ckpt(ema=obj("ultralytics.nn.modules.head.Segment")))
        self.assertEqual((r.stage, r.reason, r.names), (3, "unsafe", ("ultralytics.nn.modules.head.Segment",)))

    def test_stack_global_is_refused(self):
        """torch's weights_only loader can't run it, so neither do we look up its name."""
        r = self.names(pickle.dumps(OrderedDict(a=1), protocol=4))
        self.assertEqual((r.stage, r.reason, r.names), (3, "unsafe", ("STACK_GLOBAL",)))

    def test_unreadable(self):
        self.assertEqual(self.names(b"\x80\x02garbage").reason, "corrupt")

    def test_reduce_list_adds_nothing(self):
        """The REDUCE list is not part of the stage-3 set: every name on it is already allowed there."""
        from safeload.check import load_allowlist

        mapped = {"__builtin__.set": "builtins.set"}
        self.assertLessEqual({mapped.get(n, n) for n in reduce_allowlist()}, load_allowlist())

    def test_registered_globals_dont_widen_it(self):
        """What the process registered with add_safe_globals is not read; only the files are."""
        from safeload.check import load_allowlist

        before = load_allowlist()
        with torch.serialization.safe_globals([unittest.TestCase]):
            self.assertEqual(load_allowlist(), before)


class Stage5(unittest.TestCase):
    def model(self, pkl: bytes):
        with tempfile.TemporaryDirectory() as d:
            p = torch_zip(Path(d, "x.pt"), pkl)
            with zipfile.ZipFile(p) as z:
                r = stage5_model(z, "archive/data.pkl")
                return (r.stage, r.reason, r.names) if r else None

    def test_ema_or_model_like_ultralytics(self):
        self.assertIsNone(self.model(ckpt(model=b"N", ema=DET)))  # last.pt while training
        self.assertIsNone(self.model(ckpt(model=DET, ema=b"N")))  # after strip_optimizer
        # Ultralytics takes ema first; a detection `model` beside some other `ema` is not it.
        self.assertEqual(self.model(ckpt(model=DET, ema=obj("collections.Counter"))),
                         (5, "no_model", ("collections.Counter",)))

    def test_no_model(self):
        self.assertEqual(self.model(ckpt(model=b"N", ema=b"N")), (5, "no_model", ("NoneType",)))
        self.assertEqual(self.model(pickle.dumps([1], protocol=2)), (5, "no_model", ("list",)))


@unittest.skipUnless(torch, "torch not installed")
class Stage5Tensors(unittest.TestCase):
    """S8 (security recheck 2026-11-23): a tensor may only view what its storage holds."""

    def saved(self, obj):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        p = Path(d.name, "x.pt")
        torch.save(obj, p)
        with zipfile.ZipFile(p) as z:
            pkl = next(n for n in z.namelist() if n.endswith("data.pkl"))
            r = stage5_model(z, pkl, CAP)
        return (r.stage, r.reason, r.names) if r else None

    def test_stride_zero_view_is_refused(self):
        self.assertEqual(self.saved({"model": torch.zeros(1).expand(1000)}), (5, "bad_tensor", ("stride0:0",)))

    def test_normal_tensors_and_split_storage_pass_to_the_model_check(self):
        base = torch.arange(12.0)
        r = self.saved({"model": [base[:6], base[6:].view(2, 3).t(), torch.zeros(0), torch.ones(3)]})
        self.assertEqual(r[:2], (5, "no_model"))  # tensors fine; no detection model

    def test_views_adding_up_to_more_than_their_storage_are_refused(self):
        # S8 rest: 366 parameters on one 1M-element storage grew `.float()` by 1.4 GiB.
        base = torch.zeros(1000, dtype=torch.half)
        self.assertEqual(self.saved({"model": [base, base[1:]]}), (5, "bad_tensor", ("shared",)))

    def test_tensor_problem(self):
        from safeload.check import tensor_problem
        from safeload.reduce import Storage

        st = Storage("torch.FloatStorage", 10)
        ok = lambda *a, cap=None: tensor_problem((st, *a), cap, [0])  # noqa: E731
        self.assertIsNone(ok(0, (2, 5), (5, 1)))
        self.assertIsNone(ok(9, (1, 1), (0, 0)))  # stride 0 on a size-1 axis is how torch writes it
        self.assertEqual(ok(0, (2, 5), (0, 1)), "stride0")
        self.assertEqual(ok(0, (11,), (1,)), "out_of_storage")
        self.assertEqual(ok(6, (5,), (1,)), "out_of_storage")
        self.assertEqual(ok(0, (5,), (-1,)), "shape")
        self.assertEqual(ok(0, (5,), (1,), cap=19), "too_big")  # 5 floats = 20 bytes
        self.assertEqual(tensor_problem((None, 0, (1,), (1,)), None, [0]), "args")
        self.assertEqual(tensor_problem((Storage("torch.Foo", 1), 0, (1,), (1,)), None, [0]), "storage")
        total = [0]  # the byte cap is over all tensors, not each
        self.assertIsNone(tensor_problem((st, 0, (5,), (1,)), 39, total))
        self.assertEqual(tensor_problem((st, 0, (5,), (1,)), 39, total), "too_big")

    def test_newobj_with_arguments_stays_refused(self):
        """Security note: torch.Tensor(65536, 65536) via NEWOBJ args fails stage 4's stub today."""
        with tempfile.TemporaryDirectory() as d:
            p = torch_zip(Path(d, "x.pt"), ckpt(model=b"ctorch\nTensor\nM\x00\x01M\x00\x01\x86\x81"))
            r = run_stages(p, CAP)
            self.assertIsNotNone(r)
            self.assertEqual(r.stage, 4)


class Stages(unittest.TestCase):
    def test_s9_big_data_pkl_is_refused_at_stage_1(self):
        with tempfile.TemporaryDirectory() as d:
            p = torch_zip(Path(d, "a.pt"), b"\x80\x04" + b"N" * PKL_MAX_BYTES + b".")
            self.assertEqual(run_stages(p, CAP, upto=P3).names, ("data.pkl too large",))

    def test_s9_many_ops_are_refused_before_stage_4(self):
        """Security S9 repro shape: millions of EMPTY_SET in a small file; stage 4 never runs."""
        with tempfile.TemporaryDirectory() as d:
            p = torch_zip(Path(d, "a.pt"), b"\x80\x04]" + b"\x8f" * PKL_MAX_OPS + b".")
            boom = mock.Mock(side_effect=AssertionError("stage 4 ran"))
            with mock.patch("safeload.check.reduce_targets", boom):
                r = run_stages(p, CAP, upto=P3)
            self.assertEqual((r.stage, r.reason, r.names), (1, "corrupt", ("data.pkl too many ops",)))
            ok = torch_zip(Path(d, "b.pt"), b"\x80\x04]" + b"\x8f" * 1000 + b"0" * 1000 + b".")
            self.assertIsNone(run_stages(ok, CAP, upto=P3))

    def test_s14_many_globals_are_refused_before_stage_4(self):
        """Security S14 repro shape: `GLOBAL 'a b'` (5 bytes) over and over in a list."""
        many = b"\x80\x04]" + b"(" + b"ca\nb\n" * (PKL_MAX_GLOBALS + 1) + b"e."
        few = b"\x80\x04]" + b"(" + b"ca\nb\n" * 31 + b"e."
        with tempfile.TemporaryDirectory() as d:
            boom = mock.Mock(side_effect=AssertionError("stage 4 ran"))
            with mock.patch("safeload.check.reduce_targets", boom):
                r = run_stages(torch_zip(Path(d, "a.pt"), many), CAP, upto=P3)
            self.assertEqual((r.stage, r.reason, r.names), (1, "corrupt", ("data.pkl too many globals",)))
            # Under the cap stage 1 lets it by (named, never called: stage 3 is the one to refuse it).
            self.assertIsNone(run_stages(torch_zip(Path(d, "b.pt"), few), CAP, upto=P3))

    def test_s14_stage_4_builds_one_stub_per_name(self):
        import io

        from safeload.reduce import scan

        root, _ = scan(io.BytesIO(b"\x80\x04]" + b"(" + b"ca\nb\n" * 3 + b"e."))
        self.assertEqual(len(root), 3)
        self.assertEqual(len({id(x) for x in root}), 1)

    @unittest.skipUnless(os.environ.get("VC_GOOD_PT_DIR"), "VC_GOOD_PT_DIR not set")
    def test_s9_normal_checkpoints_pass(self):
        """VC_GOOD_PT_DIR: a folder of normal .pt files (yolo26 n-x, trained best/last, yolo11n, yolov8n)."""
        good = sorted(Path(os.environ["VC_GOOD_PT_DIR"]).glob("*.pt"))
        self.assertTrue(good)
        for p in good:
            with self.subTest(p.name):
                self.assertIsNone(run_stages(p, CAP, upto=P3))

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
