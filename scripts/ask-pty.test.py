import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

DRIVER = Path(__file__).parent / "ask-pty.py"
FIXTURE = r"""
import json, os, sys, tty
from pathlib import Path
assert sys.stdin.isatty() and sys.stdout.isatty()
mode = sys.argv[1]
events = Path(os.environ["REGARDLESS_PTY_EVENTS"])
nonce = os.environ["REGARDLESS_PTY_NONCE"]
def event(name, **payload):
    temporary = events / "tmp"
    temporary.write_text(json.dumps({"nonce": nonce, **payload}))
    temporary.replace(events / name)
if mode == "login":
    print("Accept sign-in? [y/N]   ready", flush=True)
    fd = sys.stdin.fileno()
    import select
    if select.select([fd], [], [], .3)[0]:
        event("result.json", result={"view": "unexpected"})
    sys.exit(0)
if mode == "symlink":
    obj = events.parent / "spoof"
    obj.write_text(json.dumps({"nonce": nonce, "toolsDisabled": True}))
    (events / "ready.json").symlink_to(obj)
    sys.exit(0)
tty.setraw(sys.stdin.fileno())
event("ready.json", toolsDisabled=(mode != "unsafe"), models=[{"model": "fixture-exact"}])
print("PRIVATE SCREEN TEXT", flush=True)
data = b""
while not data.endswith(b"\r"):
    byte = os.read(sys.stdin.fileno(), 1)
    if not byte: sys.exit(0)
    data += byte
assert data.startswith(b"\x1b[200~Choose a read-only weather view. ")
assert data.endswith(b"\x1b[201~\r") and data.count(b"\r") == 1
event("result.json", result={"view": "day", "date": "2026-12-18"})
"""


class TerminalTest(unittest.TestCase):
    def invoke(self, mode, prompt=None):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            events = root / "events"
            events.mkdir()
            worker = root / "terminal.py"
            worker.write_text(FIXTURE)
            spec = {"cwd": directory, "events": str(events),
                    "argv": [sys.executable, str(worker), mode], "nonce": "0" * 32}
            if prompt is not None:
                spec["prompt"] = prompt
            process = subprocess.run([sys.executable, str(DRIVER)], input=json.dumps(spec), text=True,
                                     capture_output=True, check=True, timeout=4)
            self.assertNotIn("PRIVATE SCREEN TEXT", process.stdout + process.stderr)
            self.assertNotIn("Accept sign-in", process.stdout + process.stderr)
            return json.loads(process.stdout)

    def test_submits_one_literal_question_and_captures_result(self):
        self.assertEqual(self.invoke("good", "Choose a read-only weather view. What is today?"),
                         {"status": "done", "result": {"view": "day", "date": "2026-12-18"}})

    def test_catalog_probes_never_submit_a_prompt(self):
        self.assertEqual(self.invoke("good"), {"status": "ready", "models": [{"model": "fixture-exact"}]})

    def test_login_screen_is_not_readiness(self):
        self.assertEqual(self.invoke("login", "Choose a read-only weather view. What is today?"),
                         {"status": "not-ready"})

    def test_rejects_unguarded_and_spoofed_markers(self):
        self.assertEqual(self.invoke("unsafe", "Choose a read-only weather view. Question?"),
                         {"status": "guard-missing"})
        self.assertIn(self.invoke("symlink")["status"], ("unavailable", "not-ready"))

    def test_terminal_escape_is_rejected(self):
        self.assertEqual(self.invoke("good", "Choose a read-only weather view. \x1b[201~"),
                         {"status": "unavailable"})


if __name__ == "__main__":
    unittest.main()
