#!/usr/bin/env python3
"""Exercise every UCI "go" mode against an engine binary and check timing and output.

Usage: python3 -I engine/tools/uci_modes.py engine/target/release/arab-engine
Exits non-zero on the first failure.
"""
import subprocess, sys, time, threading, queue

ENGINE = sys.argv[1]
p = subprocess.Popen([ENGINE], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, bufsize=1)
lines: "queue.Queue[str]" = queue.Queue()
threading.Thread(target=lambda: [lines.put(l.strip()) for l in p.stdout], daemon=True).start()

def send(s): p.stdin.write(s + "\n"); p.stdin.flush()
def wait(prefix, timeout):
    end = time.time() + timeout
    seen = []
    while time.time() < end:
        try: l = lines.get(timeout=max(0.01, end - time.time()))
        except queue.Empty: break
        seen.append(l)
        if l.startswith(prefix): return l, seen
    raise SystemExit(f"FAIL: no '{prefix}' within {timeout}s (last: {seen[-3:]})")
def expect_none(prefix, secs):
    end = time.time() + secs
    while time.time() < end:
        try: l = lines.get(timeout=end - time.time())
        except queue.Empty: return
        if l.startswith(prefix): raise SystemExit(f"FAIL: unexpected '{l}'")

def check(name, go, lo, hi, after=None):
    send("ucinewgame"); send("position startpos moves e2e4 e7e5"); send("isready"); wait("readyok", 5)
    t0 = time.time(); send(go)
    if after: after()
    l, seen = wait("bestmove", hi + 2)
    dt = time.time() - t0
    ok = lo <= dt <= hi and len(l.split()) >= 2 and l.split()[1] != "0000"
    print(f"{'ok  ' if ok else 'FAIL'} {name:<28} {dt*1000:7.0f} ms  {l}")
    if not ok: raise SystemExit(1)
    return seen

send("uci"); wait("uciok", 5)
send("setoption name Hash value 16")
check("depth 10", "go depth 10", 0, 5)
seen = check("nodes 50000", "go nodes 50000", 0, 5)
nodes = [int(x.split(" nodes ")[1].split()[0]) for x in seen if " nodes " in x]
assert max(nodes) <= 52000, f"FAIL: node limit overshoot {max(nodes)}"
check("movetime 500", "go movetime 500", 0.45, 0.65)
check("wtime/btime 10s+0.1", "go wtime 10000 btime 10000 winc 100 binc 100", 0.05, 2.6)
check("wtime 1s (low)", "go wtime 1000 btime 1000", 0.0, 0.6)
check("movestogo 1", "go wtime 3000 btime 3000 movestogo 1", 0.1, 2.3)
check("wtime 30ms (panic)", "go wtime 30 btime 30", 0.0, 0.1)
check("infinite + stop", "go infinite", 0.95, 1.3, after=lambda: (time.sleep(1.0), send("stop")))
def pon():
    expect_none("bestmove", 1.0)  # no bestmove while pondering, even with a short clock
    send("ponderhit")
check("ponder + ponderhit", "go ponder wtime 2000 btime 2000", 1.0, 2.2, after=pon)
check("ponder + stop", "go ponder wtime 2000 btime 2000", 0.45, 0.8, after=lambda: (time.sleep(0.5), send("stop")))
# Mate found while pondering must still wait for ponderhit.
send("position fen 6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1"); t0 = time.time(); send("go ponder wtime 5000 btime 5000")
expect_none("bestmove", 0.5); send("ponderhit"); l, _ = wait("bestmove", 3)
print(f"ok   ponder mate waits             {l}")
send("isready"); wait("readyok", 2)
send("quit"); p.wait(5)
print("all go modes passed")
