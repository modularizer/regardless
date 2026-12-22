"""One-shot PTY transport. The caller must supply a separately confined CLI.

A trusted adapter, not screen text, must attest readiness and supply the final
result. This transport never acknowledges a terminal prompt or returns a screen.
"""
import errno
import fcntl
import json
import os
import pty
import select
import signal
import stat
import struct
import sys
import termios
import time
import unicodedata

MAX_EVENT = 24_576
MAX_INPUT = 10_240


def safe_input(prompt):
    if not isinstance(prompt, str):
        raise ValueError("bad prompt")
    # Never allow pasted text to invoke a terminal key or become a slash command.
    line = " ".join(prompt.splitlines())
    if any(unicodedata.category(char) in ("Cc", "Cs") for char in line):
        raise ValueError("terminal control characters in prompt")
    if not line.startswith("Choose a read-only weather view. ") or len(line.encode()) > MAX_INPUT:
        raise ValueError("bad prompt")
    return line.encode()


def read_event(directory, name, nonce):
    try:
        fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
    except FileNotFoundError:
        return None
    try:
        meta = os.fstat(fd)
        if not stat.S_ISREG(meta.st_mode) or meta.st_size > MAX_EVENT or meta.st_uid != os.getuid():
            raise ValueError("bad event")
        data = os.read(fd, MAX_EVENT + 1)
        if len(data) > MAX_EVENT:
            raise ValueError("oversized event")
        event = json.loads(data)
        if not isinstance(event, dict) or event.get("nonce") != nonce:
            raise ValueError("wrong session")
        return event
    finally:
        os.close(fd)


def drain(fd, duration):
    if fd not in select.select([fd], [], [], duration)[0]:
        return True
    try:
        return bool(os.read(fd, 32_768))
    except BlockingIOError:
        return True
    except OSError as exc:
        if exc.errno == errno.EIO:
            return False
        raise


def stop(pid):
    try:
        os.killpg(pid, signal.SIGTERM)
    except ProcessLookupError:
        pass
    deadline = time.monotonic() + 0.4
    while time.monotonic() < deadline:
        try:
            if os.waitpid(pid, os.WNOHANG)[0]:
                break
        except ChildProcessError:
            break
        time.sleep(0.02)
    try:
        os.killpg(pid, signal.SIGKILL)
    except ProcessLookupError:
        pass
    try:
        os.waitpid(pid, 0)
    except ChildProcessError:
        pass


def run(request):
    cwd, events, argv, nonce = (request[key] for key in ("cwd", "events", "argv", "nonce"))
    if not (os.path.isabs(cwd) and os.path.isabs(events) and isinstance(argv, list) and argv
            and len(argv) <= 32 and all(isinstance(arg, str) for arg in argv)
            and os.path.isabs(argv[0]) and isinstance(nonce, str) and len(nonce) == 32):
        raise ValueError("bad terminal specification")
    prompt = safe_input(request["prompt"]) if "prompt" in request else None
    environment = dict(os.environ, REGARDLESS_PTY_EVENTS=events, REGARDLESS_PTY_NONCE=nonce,
                       TERM="xterm-256color")
    event_dir = os.open(events, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    if os.listdir(event_dir):
        os.close(event_dir)
        raise ValueError("terminal needs a fresh event directory")
    try:
        child, master = pty.fork()
    except BaseException:
        os.close(event_dir)
        raise
    if child == 0:
        try:
            os.chdir(cwd)
            fcntl.ioctl(0, termios.TIOCSWINSZ, struct.pack("HHHH", 40, 120, 0, 0))
            os.execve(argv[0], argv, environment)
        finally:
            os._exit(126)
    try:
        os.set_blocking(master, False)
        deadline = time.monotonic() + (12 if prompt is None else 28)
        submitted = False
        while time.monotonic() < deadline:
            ready = read_event(event_dir, "ready.json", nonce)
            if ready is not None and not submitted:
                if ready.get("toolsDisabled") is not True:
                    return {"status": "guard-missing"}
                if prompt is None:
                    return {"status": "ready", "models": ready.get("models", [])}
                # Submit exactly one plain-text question after the adapter's ready event.
                pending = memoryview(b"\x1b[200~" + prompt + b"\x1b[201~\r")
                while pending:
                    if time.monotonic() >= deadline:
                        return {"status": "no-result"}
                    if master in select.select([], [master], [], 0.08)[1]:
                        try:
                            pending = pending[os.write(master, pending):]
                        except BlockingIOError:
                            pass
                submitted = True
            if submitted:
                result = read_event(event_dir, "result.json", nonce)
                if result is not None:
                    return {"status": "done", "result": result.get("result")}
            if not drain(master, 0.04):
                if submitted:
                    final = read_event(event_dir, "result.json", nonce)
                    if final is not None:
                        return {"status": "done", "result": final.get("result")}
                break
        return {"status": "no-result" if submitted else "not-ready"}
    finally:
        os.close(master)
        os.close(event_dir)
        stop(child)


def interrupted(_signum, _frame):
    raise InterruptedError("terminal bridge stopped")


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, interrupted)
    signal.signal(signal.SIGINT, interrupted)
    signal.signal(signal.SIGHUP, interrupted)
    try:
        source = sys.stdin.buffer.read(2 * MAX_INPUT + 1)
        if len(source) > 2 * MAX_INPUT:
            raise ValueError("oversized terminal specification")
        print(json.dumps(run(json.loads(source))))
    except (OSError, ValueError, KeyError, TypeError):
        print(json.dumps({"status": "unavailable"}))
