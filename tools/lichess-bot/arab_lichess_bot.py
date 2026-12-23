#!/usr/bin/env python3
"""جسر محرك العرب (UCI) إلى Lichess Bot API الرسمي.

لا مفاتيح داخل الملف: التوكن من متغير البيئة LICHESS_TOKEN فقط،
ومسار المحرك من ARAB_ENGINE_CMD. مكتبة بايثون القياسية فقط.
"""
import argparse, json, os, shlex, subprocess, sys, threading, time
import urllib.request, urllib.parse, urllib.error

BASE = "https://lichess.org"
UA = "arab-chess-engine-bridge/1.0 (+https://arab-chess.pages.dev)"

class Lichess:
    def __init__(self, token):
        self.token = token
    def req(self, method, path, data=None, stream=False):
        url = BASE + path
        body = None
        headers = {"Authorization": f"Bearer {self.token}", "User-Agent": UA}
        if data is not None:
            body = urllib.parse.urlencode(data).encode()
            headers["Content-Type"] = "application/x-www-form-urlencoded"
        r = urllib.request.Request(url, data=body, headers=headers, method=method)
        resp = urllib.request.urlopen(r, timeout=120 if stream else 30)
        return resp if stream else json.loads(resp.read().decode() or "{}")
    def account(self): return self.req("GET", "/api/account")
    def upgrade(self): return self.req("POST", "/api/bot/account/upgrade", data={})
    def accept(self, cid): return self.req("POST", f"/api/challenge/{cid}/accept", data={})
    def decline(self, cid, reason="generic"):
        return self.req("POST", f"/api/challenge/{cid}/decline", data={"reason": reason})
    def move(self, gid, uci): return self.req("POST", f"/api/bot/game/{gid}/move/{uci}", data={})
    def resign(self, gid): return self.req("POST", f"/api/bot/game/{gid}/resign", data={})
    def challenge_ai(self, level, limit, inc, color="random"):
        return self.req("POST", "/api/challenge/ai",
                        data={"level": level, "clock.limit": limit, "clock.increment": inc, "color": color})
    def challenge_user(self, user, limit, inc, rated=False, color="random"):
        return self.req("POST", f"/api/challenge/{urllib.parse.quote(user)}",
                        data={"clock.limit": limit, "clock.increment": inc,
                              "rated": str(rated).lower(), "color": color, "variant": "standard"})

def ndjson(resp):
    for raw in resp:
        line = raw.decode(errors="ignore").strip()
        if line:
            try: yield json.loads(line)
            except json.JSONDecodeError: pass

class UciEngine:
    def __init__(self, cmd):
        self.p = subprocess.Popen(shlex.split(cmd), stdin=subprocess.PIPE,
                                  stdout=subprocess.PIPE, text=True, bufsize=1)
        self.lock = threading.Lock()
        self.send("uci"); self.wait("uciok")
        self.send("isready"); self.wait("readyok")
    def send(self, s):
        self.p.stdin.write(s + "\n"); self.p.stdin.flush()
    def wait(self, token):
        for line in self.p.stdout:
            if line.strip().startswith(token): return line.strip()
        raise RuntimeError(f"engine stopped before {token}")
    def bestmove(self, fen, moves, wtime, btime, winc, binc, cap_ms=2500):
        with self.lock:
            pos = "position startpos" if fen in (None, "startpos") else f"position fen {fen}"
            if moves: pos += " moves " + " ".join(moves)
            self.send(pos)
            if wtime is not None:
                self.send(f"go wtime {wtime} btime {btime} winc {winc} binc {binc}")
            else:
                self.send(f"go movetime {cap_ms}")
            line = self.wait("bestmove")
            parts = line.split()
            return parts[1] if len(parts) > 1 else None
    def close(self):
        try: self.send("quit"); self.p.wait(timeout=3)
        except Exception: self.p.kill()

def accept_policy(ch, allow_rated=True):
    """سياسة قبول: شطرنج قياسي فقط، بلا ألترا بوليت، وقت معقول."""
    if ch.get("variant", {}).get("key", "standard") != "standard": return False, "variant"
    if ch.get("speed") == "ultraBullet": return False, "timeControl"
    if ch.get("rated") and not allow_rated: return False, "rated"
    tc = ch.get("timeControl", {})
    if tc.get("type") == "clock" and tc.get("limit", 0) < 30: return False, "timeControl"
    return True, None

def play_game(api, engine_cmd, gid, my_id):
    print(f"[game] https://lichess.org/{gid}", flush=True)
    engine = UciEngine(engine_cmd)
    fen, my_color = "startpos", None
    try:
        for ev in ndjson(api.req("GET", f"/api/bot/game/stream/{gid}", stream=True)):
            t = ev.get("type")
            if t == "gameFull":
                fen = ev.get("initialFen", "startpos")
                my_color = "white" if ev.get("white", {}).get("id") == my_id else "black"
                state = ev.get("state", {})
            elif t == "gameState":
                state = ev
            else:
                continue
            if state.get("status") not in ("started", "created", None):
                print(f"[game] انتهت: {state.get('status')} winner={state.get('winner')}", flush=True)
                return
            moves = state.get("moves", "").split() if state.get("moves") else []
            turn = "white" if len(moves) % 2 == 0 else "black"
            if my_color and turn == my_color:
                mv = engine.bestmove(fen, moves, state.get("wtime"), state.get("btime"),
                                     state.get("winc", 0), state.get("binc", 0))
                if not mv or mv == "(none)":
                    api.resign(gid); return
                print(f"[move] {mv}", flush=True)
                api.move(gid, mv)
    finally:
        engine.close()

def run(api, engine_cmd, allow_rated=True):
    me = api.account()
    if me.get("title") != "BOT":
        sys.exit("الحساب ليس BOT بعد. أنشئ حساباً جديداً بلا أي مباراة ثم شغّل --upgrade مرة واحدة (لا رجعة).")
    print(f"[bot] {me.get('username')} جاهز. المشاهدة: https://lichess.org/@/{me.get('username')}", flush=True)
    while True:
        try:
            for ev in ndjson(api.req("GET", "/api/stream/event", stream=True)):
                t = ev.get("type")
                if t == "challenge":
                    ch = ev["challenge"]; ok, why = accept_policy(ch, allow_rated)
                    print(f"[challenge] {ch.get('id')} من {ch.get('challenger',{}).get('name')} قبول={ok}", flush=True)
                    try:
                        api.accept(ch["id"]) if ok else api.decline(ch["id"], why or "generic")
                    except urllib.error.HTTPError as e:
                        print(f"[challenge] خطأ {e.code}", flush=True)
                elif t == "gameStart":
                    gid = ev["game"]["id"]
                    threading.Thread(target=play_game, args=(api, engine_cmd, gid, me.get("id")),
                                     daemon=True).start()
        except Exception as e:
            print(f"[stream] انقطع ({e})، إعادة بعد 5 ثوانٍ", flush=True); time.sleep(5)

def main():
    ap = argparse.ArgumentParser(description="Arab engine -> Lichess Bot API")
    ap.add_argument("--check", action="store_true", help="فحص الحساب فقط")
    ap.add_argument("--upgrade", action="store_true", help="ترقية الحساب إلى BOT (نهائية، حساب بلا مباريات)")
    ap.add_argument("--challenge-ai", type=int, metavar="LEVEL", help="تحدي ذكاء Lichess 1-8")
    ap.add_argument("--challenge", metavar="USER", help="تحدي بوت/مستخدم بالاسم")
    ap.add_argument("--limit", type=int, default=180); ap.add_argument("--inc", type=int, default=2)
    ap.add_argument("--rated", action="store_true"); ap.add_argument("--casual-only", action="store_true")
    a = ap.parse_args()
    token = os.environ.get("LICHESS_TOKEN", "")
    if not token: sys.exit("ضع التوكن في LICHESS_TOKEN (لا تلصقه بالمحادثة).")
    api = Lichess(token)
    if a.check:
        me = api.account(); print(json.dumps({"username": me.get("username"), "title": me.get("title")}, ensure_ascii=False)); return
    if a.upgrade:
        print("تحذير: الترقية نهائية ولا رجعة، والحساب يجب ألا يكون لعب أي مباراة.")
        print(api.upgrade()); return
    if a.challenge_ai:
        print(api.challenge_ai(a.challenge_ai, a.limit, a.inc)); return
    if a.challenge:
        print(api.challenge_user(a.challenge, a.limit, a.inc, a.rated)); return
    cmd = os.environ.get("ARAB_ENGINE_CMD", "")
    if not cmd: sys.exit("ضع أمر المحرك في ARAB_ENGINE_CMD مثل: ./arab-engine")
    run(api, cmd, allow_rated=not a.casual_only)

if __name__ == "__main__":
    main()
