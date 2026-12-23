#!/usr/bin/env python3
"""اختبارات وحدة محلية: سياسة القبول وبروتوكول UCI بمحرك تجريبي صريح."""
import os, stat, sys, tempfile
sys.path.insert(0, os.path.dirname(__file__))
from arab_lichess_bot import accept_policy, UciEngine

assert accept_policy({"variant": {"key": "standard"}, "speed": "blitz",
                      "timeControl": {"type": "clock", "limit": 180}})[0]
assert not accept_policy({"variant": {"key": "chess960"}, "speed": "blitz"})[0]
assert not accept_policy({"variant": {"key": "standard"}, "speed": "ultraBullet"})[0]
assert not accept_policy({"variant": {"key": "standard"}, "speed": "bullet",
                          "timeControl": {"type": "clock", "limit": 15}})[0]

fake = """#!/usr/bin/env python3
import sys
for line in sys.stdin:
    c = line.strip()
    if c == 'uci': print('id name FakeTest\\nuciok', flush=True)
    elif c == 'isready': print('readyok', flush=True)
    elif c.startswith('go'): print('bestmove e2e4', flush=True)
    elif c == 'quit': break
"""
with tempfile.NamedTemporaryFile("w", suffix=".py", delete=False) as f:
    f.write(fake); path = f.name
os.chmod(path, os.stat(path).st_mode | stat.S_IEXEC)
e = UciEngine(f"{sys.executable} {path}")
assert e.bestmove("startpos", [], 60000, 60000, 0, 0) == "e2e4"
e.close(); os.unlink(path)
print("OK: policy + UCI")
