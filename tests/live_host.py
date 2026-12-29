"""Live test host: serves the built component page and runs the real Bridge (in-memory store) like Streamlit would."""
import json, os, sys, time, threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
ROOT = sys.argv[1]; sys.path.insert(0, ROOT)
# Dec 3: MONGO=1 runs the real MongoStore (production's code paths) over tests/fake_mongo.py, with a network-like delay
MONGO = os.environ.get("MONGO", "0") == "1"
if MONGO:
    sys.path.insert(0, os.path.join(ROOT, "tests")); import fake_mongo; fake_mongo.install()
import streamlit_app as app
store = app.MongoStore("mongodb://fake", "pet") if MONGO else app.MemStore(); bridge = app.Bridge(store); prev, last = {}, {}
# Dec 19: REAL_NAMES_JSON='{"pseudonym": "real name"}' plays the Streamlit secret ACCOUNT_REAL_NAMES (Vendor Selector account check)
if os.environ.get("REAL_NAMES_JSON"):
    app.REAL_NAMES = app.load_real_names(os.environ["REAL_NAMES_JSON"])
# Dec 2: the one-time equal distribution of the active cases counts as already done on a test server (it would otherwise move
# the test cases between agents at an unpredictable moment); tests/live_ownership_cover.js starts it over on purpose.
store.put("config", "own2", {"done": True, "round": 99, "at": 1, "by": "live_host"})
# Dec 9: SEED=<file.json> preloads the store ({collection: {id: doc}}) — speed checks with a real-sized database
if os.environ.get("SEED"):
    _seed = json.load(open(os.environ["SEED"], encoding="utf-8"))
    _lat = fake_mongo.LAT if MONGO else None
    if MONGO: fake_mongo.LAT = (0, 0)   # no network delay while preloading
    for _c, _docs in _seed.items():
        for _i, _d in _docs.items():
            store.put(_c, _i, _d)
    if MONGO: fake_mongo.LAT = _lat
    del _seed
# Dec 23: with MONGO=1, POST /rawdb {"c", "del": [ids], "set": {id: doc}} makes a change in MongoDB itself, not through the app
# (someone corrects or deletes a record in Atlas); "watch": seconds between two checks of the app for such changes.
# Dec 2: LIGHT=1 makes the store behave like a freshly started MongoDB server (no change counters in memory yet, first answer
# from the packed copy) and answers whole-page runs the light way, as streamlit_app does when the page opens
LIGHT = os.environ.get("LIGHT", "0") == "1"
if LIGHT:
    store.db = None
    _cv = {"n": 0}
    def _cached_versions():
        _cv["n"] += 1
        return None if _cv["n"] < 3 else store.versions()
    store.cached_versions = _cached_versions
EARLY = os.environ.get("PET_EARLY", "1") != "0"; NOBOOT = os.environ.get("NOBOOT", "0") == "1"; DELAY = float(os.environ.get("DELAY", "0.05")); L = threading.Lock(); SL = {}
# STATS=<file>: count the requests each page sends (op + collection), written to the file every 5 s (speed checks)
if os.environ.get("STATS"):
    _tally = {}; _oh = bridge.handle
    def _h(msg):
        for r in (msg.get("reqs") or []):
            ra = r.get("a") or {}; k = str(r.get("op")) + ":" + str(ra.get("c") or "") + (":" + str(ra.get("id")) if ra.get("c") == "config" else "")
            _tally[k] = _tally.get(k, 0) + 1
        _tally["_msgs"] = _tally.get("_msgs", 0) + 1
        return _oh(msg)
    bridge.handle = _h
    def _dump():
        while True:
            time.sleep(5)
            try: open(os.environ["STATS"], "w").write(json.dumps(_tally, sort_keys=True))
            except Exception: pass
    threading.Thread(target=_dump, daemon=True).start()
# TIMING=1: print the server time of each message and answer that takes over 0.3 s (speed checks)
if os.environ.get("TIMING"):
    _oh2, _or2 = bridge.handle, bridge.reply
    def _th(msg):
        t = time.time(); r = _oh2(msg); d = time.time() - t
        if d > 0.3: print("handle %.2fs reqs=%s" % (d, [str(x.get('op'))+':'+str((x.get('a') or {}).get('c')) for x in (msg or {}).get('reqs') or []]), flush=True)
        return r
    def _tr(msg, light=False):
        t = time.time(); r = _or2(msg, light=light); d = time.time() - t
        if d > 0.3: print("reply %.2fs keys=%s" % (d, sorted((r or {}).keys())), flush=True)
        return r
    bridge.handle, bridge.reply = _th, _tr
FE = app.build_frontend()
PAGE = open(os.path.join(FE, "index.html"), encoding="utf-8").read()
HOST = """<!doctype html><html><body style="margin:0"><iframe id="f" src="/app" style="border:0;width:100vw;height:100vh"></iframe><script>
const sid='s'+Math.random().toString(36).slice(2),f=document.getElementById('f');let latest,seen,running=false,cut=false;window.RUNS=0;window.CUTS=0;
const post=(p,b)=>fetch(p,{method:'POST',body:JSON.stringify(b)}).then(r=>r.json());
async function loop(){if(running)return;running=true;for(;;){const value=latest;seen=value;cut=false;window.RUNS++;
 const pre=await post('/pre',{sid,value});if(cut){window.CUTS++;continue}
 f.contentWindow.postMessage({type:'streamlit:render',args:{reply:pre.reply}},'*');
 const po=await post('/post',{sid,value});if(po.rerun||latest!==seen)continue;break}running=false}
addEventListener('message',e=>{const m=e.data;if(!m||!m.isStreamlitMessage)return;if(m.type==='streamlit:componentReady')loop();else if(m.type==='streamlit:setComponentValue'){latest=m.value;if(running)cut=true;loop()}});
</script></body></html>"""
class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def _send(self, body, ct):
        b = body.encode("utf-8"); self.send_response(200); self.send_header("Content-Type", ct); self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)
    def do_GET(self):
        name = self.path.split("?")[0].lstrip("/")
        if name.endswith((".webp", ".png", ".jpg")) and "/" not in name and os.path.exists(os.path.join(FE, name)):   # files next to the page (login picture)
            data = open(os.path.join(FE, name), "rb").read()
            self.send_response(200); self.send_header("Content-Type", "image/" + name.rsplit(".", 1)[1]); self.send_header("Content-Length", str(len(data))); self.end_headers(); self.wfile.write(data)
            return
        self._send(PAGE if self.path.startswith("/app") else HOST, "text/html; charset=utf-8")
    def do_POST(self):
        m = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        if self.path == "/rawdb":
            if not MONGO: return self._send(json.dumps({"no": "needs MONGO=1"}), "application/json")
            if m.get("watch"): app.ATT_WATCH_S = float(m["watch"])
            col = store.db[m["c"]]
            for i in m.get("del") or []: col.d.pop(i, None)
            for i, d in (m.get("set") or {}).items(): col.d[i] = dict(d, _id=i)
            return self._send(json.dumps({"ids": sorted(col.d)}), "application/json")
        sid, value = m["sid"], m.get("value")
        time.sleep(DELAY)
        with (SL.setdefault(sid, threading.Lock()) if MONGO else L):   # MONGO=1: sessions run at the same time, like Streamlit
            if self.path == "/pre":
                pv = prev.get(sid)
                if EARLY and isinstance(value, dict) and not (pv is not None and value.get("tick") == pv.get("tick") and value.get("cid") == pv.get("cid")):
                    bridge.handle(value); prev[sid] = value
                last[sid] = bridge.reply(prev.get(sid), light=LIGHT and prev.get(sid) is None); out = {"reply": last[sid]}
                if NOBOOT and prev.get(sid) is None:   # Dec 2: a first answer without the data (slow database) must still open the app
                    out = {"reply": {**last[sid], "boot": None, "bootz": None}}
            else:
                prev[sid], rerun = app.absorb(bridge, prev.get(sid), value, last.get(sid) or {}); out = {"rerun": rerun}
        body = json.dumps(out)
        if os.environ.get("BYTES") and len(body) > 100000:   # Dec 9: report big answers (speed checks)
            print("answer %d KB (%s)" % (len(body) // 1024, self.path), flush=True)
        self._send(body, "application/json")
ThreadingHTTPServer(("127.0.0.1", int(sys.argv[2])), H).serve_forever()
