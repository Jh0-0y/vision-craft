"""Worker process guards (`resources/worker/guard.py`), each in a fresh interpreter."""

import subprocess
import sys
import unittest
from pathlib import Path

WORKER = Path(__file__).resolve().parents[2] / "resources" / "worker"


def run(code: str) -> subprocess.CompletedProcess:
    prelude = f"import sys; sys.path.insert(0, {str(WORKER)!r}); import guard\n"
    return subprocess.run(
        [sys.executable, "-I", "-B", "-c", prelude + code], capture_output=True, text=True, timeout=30
    )


CHILD_PROBE = (
    "import os, socket, subprocess\n"
    "def probe(i):\n"
    "    out = []\n"
    "    try:\n"
    "        socket.create_connection(('192.0.2.1', 80), timeout=1); out.append('connect ran')\n"
    "    except OSError as e:\n"
    "        out.append('connect blocked' if 'network is off' in str(e) else f'connect {e}')\n"
    "    try:\n"
    "        subprocess.run(['/usr/bin/true']); out.append('Popen ran')\n"
    "    except PermissionError:\n"
    "        out.append('Popen blocked')\n"
    "    return ' | '.join(out)\n"
)


class Guard(unittest.TestCase):
    def test_protocol_fd_is_separate(self):
        r = run(
            "import os\n"
            "proto = guard.split_stdout()\n"
            "print('library chatter')\n"
            "os.write(1, b'C chatter\\n')\n"
            "proto.write('{\"type\":\"hello\"}\\n')\n"
        )
        self.assertEqual(r.stdout, '{"type":"hello"}\n')
        self.assertIn("library chatter", r.stderr)
        self.assertIn("C chatter", r.stderr)

    def test_network_is_blocked_and_logged(self):
        r = run(
            "import socket\n"
            "guard.block_network()\n"
            "for f in (lambda: socket.getaddrinfo('github.com', 443),\n"
            "          lambda: socket.socket().connect(('140.82.112.3', 443))):\n"
            "    try:\n"
            "        f(); print('CONNECTED')\n"
            "    except OSError as e:\n"
            "        print('blocked', e)\n"
        )
        self.assertEqual(r.stdout.count("blocked"), 2, r.stdout + r.stderr)
        self.assertNotIn("CONNECTED", r.stdout)
        self.assertIn("[guard] blocked network socket.getaddrinfo github.com:443", r.stderr)
        self.assertIn("[guard] blocked network socket.connect 140.82.112.3:443", r.stderr)

    def test_local_sockets_still_work(self):
        r = run(
            "import socket\n"
            "guard.block_network()\n"
            "a, b = socket.socketpair(); a.sendall(b'x'); print(b.recv(1))\n"
        )
        self.assertIn("b'x'", r.stdout, r.stderr)

    def test_sends_binds_and_lookups_are_blocked(self):
        r = run(
            "import socket\n"
            "guard.block_network()\n"
            "u = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)\n"
            "for f in (lambda: u.sendto(b'x', ('8.8.8.8', 53)),\n"
            "          lambda: socket.socket().bind(('0.0.0.0', 0)),\n"
            "          lambda: socket.socket().bind(('', 0)),\n"
            "          lambda: socket.gethostbyname('example.com'),\n"
            "          lambda: socket.gethostbyname_ex('example.com'),\n"
            "          lambda: socket.gethostbyaddr('8.8.8.8'),\n"
            "          lambda: socket.getnameinfo(('8.8.8.8', 53), 0)):\n"
            "    try:\n"
            "        f(); print('PASSED')\n"
            "    except OSError as e:\n"
            "        print('blocked', type(e).__name__)\n"
        )
        self.assertEqual(r.stdout.count("blocked OSError"), 7, r.stdout + r.stderr)
        for event in ("sendto 8.8.8.8:53", "bind '0.0.0.0':0", "bind '':0", "gethostbyname example.com",
                      "gethostbyaddr 8.8.8.8", "getnameinfo"):
            self.assertIn(f"[guard] blocked network socket.{event}", r.stderr)

    def test_loopback_send_and_bind_still_work(self):
        r = run(
            "import socket\n"
            "guard.block_network()\n"
            "s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.bind(('127.0.0.1', 0))\n"
            "c = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); c.sendto(b'x', s.getsockname())\n"
            "print(s.recv(1))\n"
        )
        self.assertIn("b'x'", r.stdout, r.stderr)

    def test_processes_are_blocked_and_logged(self):
        r = run(
            "import os, subprocess\n"
            "guard.block_network()\n"
            "for f in (lambda: subprocess.run(['/bin/echo', 'hi']),\n"
            "          lambda: os.system('true'),\n"
            "          lambda: os.posix_spawn('/bin/echo', ['echo'], os.environ),\n"
            "          lambda: os.fork(),\n"
            "          lambda: os.execv('/bin/echo', ['echo'])):\n"
            "    try:\n"
            "        f(); print('STARTED')\n"
            "    except PermissionError as e:\n"
            "        print('blocked')\n"
        )
        self.assertEqual(r.stdout.count("blocked"), 5, r.stdout + r.stderr)
        self.assertNotIn("STARTED", r.stdout)
        for event in ("subprocess.Popen /bin/echo", "os.system None", "os.posix_spawn /bin/echo", "os.fork None",
                      "os.exec /bin/echo"):
            self.assertIn(f"[guard] blocked process {event}", r.stderr)

    def test_allowed_program_is_judged_by_path(self):
        import os
        import shutil
        import tempfile

        sys.path.insert(0, str(WORKER))
        import guard

        with tempfile.TemporaryDirectory() as a, tempfile.TemporaryDirectory() as b:
            exes = []
            for d in (a, b):
                exe = os.path.join(d, "nvidia-smi")
                Path(exe).write_text("")
                os.chmod(exe, 0o755)
                exes.append(exe)
            allowed = {os.path.normcase(os.path.realpath(exes[0]))}
            self.assertTrue(guard.exe_allowed(exes[0], allowed))
            self.assertFalse(guard.exe_allowed(exes[1], allowed))  # same name, other folder
            self.assertFalse(guard.exe_allowed(None, allowed))
            self.assertFalse(guard.exe_allowed(exes[0], set()))
            old = os.environ["PATH"]
            try:
                os.environ["PATH"] = b
                self.assertFalse(guard.exe_allowed("nvidia-smi", allowed))  # bare name found elsewhere
                os.environ["PATH"] = a
                self.assertTrue(guard.exe_allowed("nvidia-smi", allowed))
            finally:
                os.environ["PATH"] = old
            self.assertIsNotNone(shutil.which(exes[0]))

    def test_multiprocessing_and_dataloader_workers_still_work(self):
        # Ultralytics' label cache uses a ThreadPool (SemLock + resource_tracker); on a CUDA PC the DataLoader
        # also starts worker processes. Mac forces workers=0 in training, so this checks the workers>0 path here.
        r = run(
            "guard.block_network()\n"
            "from multiprocessing.pool import ThreadPool\n"
            "with ThreadPool(2) as p: print('pool', sum(p.map(abs, [-1, -2])))\n"
            "try:\n"
            "    import torch\n"
            "except ImportError:\n"
            "    print('no torch'); raise SystemExit\n"
            "from torch.utils.data import DataLoader\n"
            "if __name__ == '__main__':\n"
            "    print('loader', sum(int(x.sum()) for x in DataLoader(list(range(8)), batch_size=4, num_workers=2)))\n"
        )
        self.assertIn("pool 3", r.stdout, r.stderr)
        if "no torch" in r.stdout:
            self.skipTest("needs the engine Python (torch)")
        self.assertIn("loader 28", r.stdout, r.stderr)

    def test_windows_launches(self):
        """Security S10, the decision only (fired with sys.audit; Windows itself is not checked here)."""
        r = run(
            "import os\n"
            "guard.block_network()\n"
            "base = getattr(sys, '_base_executable', sys.executable)\n"
            "def q(*a): return ' '.join(f'\"{x}\"' for x in a)\n"
            "code = 'from multiprocessing.spawn import spawn_main; spawn_main(parent_pid=1, pipe_handle=2)'\n"
            "tail = ('-c', code, '--multiprocessing-fork')\n"
            "cases = [(sys.executable, q(sys.executable, *tail)), (None, q(sys.executable, '-B', '-I', *tail)),\n"
            "         (base, q(base, *tail)),\n"
            # Security review of P5: the whole shape must match, not two substrings.
            "         (None, q(sys.executable, '-c', 'import os  # ' + code, '--multiprocessing-fork')),\n"
            "         (None, q(sys.executable, '-c', 'pass', *tail)), (None, q(sys.executable, 'evil.py', *tail)),\n"
            # Security P6 check: flags that run other code.
            "         (None, q(sys.executable, '-ic', *tail)), (None, q(sys.executable, '-B', '-m', *tail)),\n"
            "         (None, q('/bin/sh', *tail)), (None, f'{sys.executable} -c \"{code}\" --multiprocessing-fork'),\n"
            "         (None, q(sys.executable, *tail) + ' x'),\n"
            "         ('/bin/sh', 'x'), (None, 'cmd.exe /c calc'),\n"
            "         (None, '\"C:/Program Files/x.exe\" a'), (None, ''),\n"
            "         (sys.executable, 'x -c pass'), (None, f'\"{sys.executable}\" -c pass'),\n"
            "         (None, 'python.exe ' + q(*tail)), (os.path.basename(sys.executable), q(sys.executable, *tail)),\n"
            "         (None, 'nvidia-smi')]\n"
            "for app, cmd in cases:\n"
            "    try:\n"
            "        sys.audit('_winapi.CreateProcess', app, cmd, None); print('ran')\n"
            "    except PermissionError:\n"
            "        print('blocked')\n"
            "for ev, a in (('os.startfile', ('a.txt', None)), ('os.startfile/2', ('a.txt', None, '', None, 1))):\n"
            "    try:\n"
            "        sys.audit(ev, *a); print('ran')\n"
            "    except PermissionError:\n"
            "        print('blocked')\n"
        )
        # This Python only as a spawn child, only by an absolute name (security S10 rest); nvidia-smi never by bare name.
        self.assertEqual(r.stdout.split(), ["ran"] * 3 + ["blocked"] * 19, r.stderr)
        self.assertIn("allowed process _winapi.CreateProcess", r.stderr)
        self.assertIn("blocked process _winapi.CreateProcess cmd.exe", r.stderr)
        self.assertIn("blocked process os.startfile a.txt", r.stderr)

    def test_main_guards_its_spawn_children(self):
        """Security S11: a spawn child re-imports main.py as __mp_main__; the guard must come with it."""
        r = run(
            f"import runpy; runpy.run_path({str(WORKER / 'main.py')!r}, run_name='__mp_main__')\n"
            + CHILD_PROBE
            + "print(probe(0))\n"
        )
        self.assertIn("connect blocked | Popen blocked", r.stderr, r.stderr)

    def test_spawn_dataloader_child_is_guarded(self):
        """Security S11, the real path: DataLoader workers started by spawn under main.py."""
        import tempfile

        try:
            import torch  # noqa: F401
        except ImportError:
            self.skipTest("needs the engine Python (torch)")
        with tempfile.TemporaryDirectory() as d:
            Path(d, "probe_ds.py").write_text(
                "import torch.utils.data\n" + CHILD_PROBE
                + "class D(torch.utils.data.Dataset):\n"
                "    def __len__(self): return 1\n"
                "    def __getitem__(self, i): return probe(i)\n"
            )
            r = run(
                f"sys.path.insert(0, {d!r})\n"
                # spawn children run the parent's __main__ file; make it main.py, as in the app.
                f"sys.modules['__main__'].__file__ = {str(WORKER / 'main.py')!r}\n"
                "import probe_ds\n"
                "from torch.utils.data import DataLoader\n"
                "for b in DataLoader(probe_ds.D(), num_workers=1, batch_size=None, multiprocessing_context='spawn'):\n"
                "    print('child:', b)\n"
            )
        self.assertIn("child: connect blocked | Popen blocked", r.stdout, r.stderr)

    def test_one_epoch_trains_with_the_guard_on(self):
        # On a Mac Ultralytics forces workers=0 even though we ask for 2, so this run has no DataLoader workers;
        # the workers>0 path is the DataLoader test above. CUDA is not checked here.
        try:
            import torch  # noqa: F401
            import ultralytics  # noqa: F401
        except ImportError:
            self.skipTest("needs the engine Python (torch, ultralytics)")
        import os
        import tempfile

        with tempfile.TemporaryDirectory() as d:
            code = (
                "import os, sys\n"
                "d = sys.argv[1]\n"
                "os.environ.update(YOLO_CONFIG_DIR=os.path.join(d, 'cfg'), YOLO_OFFLINE='true', YOLO_AUTOINSTALL='false')\n"
                "guard.block_network()\n"
                "import cv2, numpy as np, torch\n"
                "for split in ('train', 'val'):\n"
                "    os.makedirs(f'{d}/images/{split}'); os.makedirs(f'{d}/labels/{split}')\n"
                "    for i in range(4):\n"
                "        img = np.zeros((64, 64, 3), np.uint8); img[16:48, 16:48] = 255\n"
                "        cv2.imwrite(f'{d}/images/{split}/{i}.png', img)\n"
                "        open(f'{d}/labels/{split}/{i}.txt', 'w').write('0 0.5 0.5 0.5 0.5\\n')\n"
                "open(f'{d}/data.yaml', 'w').write(f'path: {d}\\ntrain: images/train\\nval: images/val\\nnames: {{0: box}}\\n')\n"
                "from ultralytics import YOLO\n"
                "dev = 'mps' if torch.backends.mps.is_available() else 'cpu'\n"
                "YOLO('yolo11n.yaml').train(data=f'{d}/data.yaml', epochs=1, imgsz=64, batch=4, workers=2, device=dev,\n"
                "    plots=False, project=f'{d}/runs', name='r', exist_ok=True, verbose=False)\n"
                "print('TRAINED', os.path.exists(f'{d}/runs/r/weights/last.pt'))\n"
            )
            prelude = f"import sys; sys.path.insert(0, {str(WORKER)!r}); import guard\n"
            r = subprocess.run([sys.executable, "-I", "-B", "-c", prelude + code, d],
                               capture_output=True, text=True, timeout=600)
        self.assertIn("TRAINED True", r.stdout, r.stdout + r.stderr[-3000:])
        # Only uuid.getnode() (Ultralytics settings) tries ifconfig/netstat; it swallows the error.
        for block in r.stderr.split("[guard] blocked process")[1:]:
            self.assertIn("uuid.py", block.split("[guard]")[0])


if __name__ == "__main__":
    unittest.main()
