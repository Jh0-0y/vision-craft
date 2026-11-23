"""Process guards the worker installs before importing anything heavy.

- The protocol gets its own fd; fd 1 (and anything C code prints) goes to stderr (ADR-003 decision 2).
- Network: no internet connections, sends, binds or name lookups (ADR-002 decision 11). Attempts are logged.
- Processes: every launch is logged; only nvidia-smi by one of two absolute paths may run (security S2).
  On Windows `_winapi.CreateProcess` may also start Python itself (spawn workers), `os.startfile` never (S10).
"""

import os
import re
import shutil
import socket
import sys
import traceback
from typing import TextIO


def split_stdout() -> TextIO:
    """Returns the protocol stream; after this, fd 1 is stderr."""
    proto = os.fdopen(os.dup(1), "w", encoding="utf-8", newline="\n", buffering=1)
    os.dup2(2, 1)
    sys.stdout = sys.stderr
    return proto


_LOCAL = {None, "localhost", "127.0.0.1", "::1", ""}
_LOOPBACK = {"localhost", "127.0.0.1", "::1"}  # bind: "" and 0.0.0.0 mean every interface
_INET = (socket.AF_INET, socket.AF_INET6)
_LOOKUPS = {"socket.gethostbyname", "socket.gethostbyaddr", "socket.getnameinfo"}
_LAUNCHES = {"subprocess.Popen", "os.system", "os.posix_spawn", "os.exec", "os.spawn", "os.fork", "os.forkpty"}
_STARTFILE = {"os.startfile", "os.startfile/2"}


def _windows_allowed() -> set[str]:
    if os.name != "nt":
        return set()
    root = os.environ.get("SystemRoot", r"C:\Windows")
    progs = os.environ.get("ProgramFiles", r"C:\Program Files")
    paths = (os.path.join(root, "System32", "nvidia-smi.exe"),
             os.path.join(progs, "NVIDIA Corporation", "NVSMI", "nvidia-smi.exe"))
    return {os.path.normcase(os.path.realpath(p)) for p in paths}


ALLOWED_EXES = _windows_allowed()


def exe_allowed(name, allowed: set[str] = ALLOWED_EXES) -> bool:
    """Judged by the resolved file path, so another file named nvidia-smi is still refused."""
    if not name or not allowed:
        return False
    found = shutil.which(os.fsdecode(name))
    return found is not None and os.path.normcase(os.path.realpath(found)) in allowed


def _real(p) -> str:
    return os.path.normcase(os.path.realpath(os.fsdecode(p)))


# multiprocessing spawn on Windows starts sys._base_executable when running in a venv
# (popen_spawn_win32.py), so both count as "this Python".
PYTHONS = {_real(p) for p in (sys.executable, getattr(sys, "_base_executable", None)) if p}


def _first_arg(cmd) -> str | None:
    """The program in a Windows command line: a leading quoted string or the first word."""
    cmd = os.fsdecode(cmd or "").lstrip()
    if cmd.startswith('"'):
        return cmd[1:].split('"', 1)[0] or None
    return cmd.split(None, 1)[0] if cmd else None


def _absolute(exe) -> bool:
    return os.path.isabs(os.fsdecode(exe))


_SPAWN_CODE = re.compile(r"from multiprocessing\.spawn import spawn_main; spawn_main\(parent_pid=\d+, pipe_handle=\d+\)")
# Argument-free flags subprocess._args_from_interpreter_flags writes, verbatim. Never `-i`, `-m`, `-W`,
# `-X` or bundles like `-ic`: those run other code (security P6 check, S10 rest).
_FLAGS = {"-B", "-I", "-E", "-s", "-S", "-O", "-OO", "-u", "-b", "-bb", "-q", "-v", "-d", "-P"}


def _spawn_child(cmd) -> bool:
    """Security S10 rest: this Python only as a multiprocessing spawn child, matched whole against what
    popen_spawn_win32 builds: every part quoted, `"<python>" ["-B" "-I" …] "-c" "<spawn_main(…)>" "--multiprocessing-fork"`."""
    cmd = os.fsdecode(cmd or "")
    if not re.fullmatch(r'"[^"]*"(?: "[^"]*")*', cmd):
        return False
    parts = re.findall(r'"([^"]*)"', cmd)
    if len(parts) < 4 or parts[-1] != "--multiprocessing-fork" or parts[-3] != "-c":
        return False
    flags = parts[1:-3]
    return (_real(parts[0]) in PYTHONS and _SPAWN_CODE.fullmatch(parts[-2]) is not None
            and all(f in _FLAGS for f in flags))


def _launched(event: str, args: tuple):
    if event == "subprocess.Popen":
        exe, argv = args[0], args[1]
        if exe is None:
            exe = argv.split()[0] if isinstance(argv, (str, bytes)) else (argv[0] if argv else None)
        return exe
    if event in ("os.posix_spawn", "os.exec", "os.spawn"):
        return args[1] if event == "os.spawn" else args[0]
    return None  # os.system runs a shell; fork has no program


def _log(what: str) -> None:
    where = "".join(traceback.format_stack(limit=6)[:-2])
    print(f"[guard] {what}\n{where}", file=sys.stderr, flush=True)


def _audit(event: str, args: tuple) -> None:
    if event in _STARTFILE:
        _log(f"blocked process {event} {args[0]}")
        raise PermissionError(f"opening files with other programs is off in the VisionCraft worker ({args[0]})")
    if event == "_winapi.CreateProcess":
        # Every Windows launch, after subprocess.Popen's own event when it came from there.
        exe = args[0] or _first_arg(args[1])
        if exe and ((_absolute(exe) and _real(exe) in PYTHONS and _spawn_child(args[1]))
                    or (_absolute(exe) and exe_allowed(exe))):
            _log(f"allowed process {event} {exe}")
            return
        _log(f"blocked process {event} {exe}")
        raise PermissionError(f"starting programs is off in the VisionCraft worker ({event} {exe})")
    if event in _LAUNCHES:
        exe = _launched(event, args)
        if exe and _absolute(exe) and exe_allowed(exe):
            _log(f"allowed process {event} {exe}")
            return
        _log(f"blocked process {event} {exe}")
        raise PermissionError(f"starting programs is off in the VisionCraft worker ({event} {exe})")
    if event == "socket.connect":
        sock, address = args
        if sock.family not in _INET or address[0] in _LOCAL:
            return
        target = f"{address[0]}:{address[1]}"
    elif event in ("socket.sendto", "socket.sendmsg"):
        sock, address = args
        if address is None or sock.family not in _INET or address[0] in _LOCAL:
            return
        target = f"{address[0]}:{address[1]}"
    elif event == "socket.bind":
        sock, address = args
        if sock.family not in _INET or address[0] in _LOOPBACK:
            return
        target = f"{address[0]!r}:{address[1]}"
    elif event == "socket.getaddrinfo":
        if args[0] in _LOCAL:
            return
        target = f"{args[0]}:{args[1]}"
    elif event in _LOOKUPS:
        target = str(args[0])
        if target in _LOCAL:
            return
    else:
        return
    _log(f"blocked network {event} {target}")
    raise OSError(f"network is off in the VisionCraft worker ({target})")


def block_network() -> None:
    """Network and process guard. An audit hook can't be removed and sees C-level calls too."""
    sys.addaudithook(_audit)
