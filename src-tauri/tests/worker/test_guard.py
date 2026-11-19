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


if __name__ == "__main__":
    unittest.main()
