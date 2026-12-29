"""Dec 23: a small model of Streamlit 1.57 for the browser tests: sessions, partial runs (fragments), the stop / rerun checks
inside a run, the queue of messages to the browser and what the browser page does with them (elements of a finished run that
were not drawn are removed). It runs the REAL streamlit_app.py for every run, exactly as Streamlit does, so dropped connections
can be tested: tests/live_sessions.js.

    python3 tests/streamlit_model.py <app folder> <port>
      RECONNECT=fragments (default) | never | always : when the browser asks for a whole-page run after a reconnect
      WORK=0.25 : seconds the server needs to answer a message (the moment a connection can drop in)
      LAG=0 : seconds a message waits before the browser gets it (a busy server, a slow line)
      NOKEEP=1 : without the app's change to the queue (streamlit_app.py, keep_whole_run), to see what it prevents

Only the parts the app uses are here; names and order follow Streamlit's script_runner.py, script_requests.py,
app_session.py, fragment.py, forward_msg_queue.py, websocket_session_manager.py and App.tsx."""
import copy
import functools
import json
import os
import sys
import threading
import time
import types
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.abspath(sys.argv[1]) if __name__ == "__main__" and len(sys.argv) > 1 else os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WORK = float(os.environ.get("WORK", "0.25"))
RECONNECT = os.environ.get("RECONNECT", "fragments")
LAG = float(os.environ.get("LAG", "0"))
LOG = []


def slog(t):
    print(t, flush=True)


class _Tee:
    """What the app prints ([PAT] lines) is kept too, so a test can read the log."""

    def __init__(self, out):
        self.out = out

    def write(self, s):
        LOG.extend(x for x in s.split("\n") if x.strip())
        return self.out.write(s)

    def flush(self):
        self.out.flush()


class ScriptControlException(BaseException):
    pass


class StopException(ScriptControlException):
    pass


class RerunException(ScriptControlException):
    def __init__(self, data):
        self.rerun_data = data


class StreamlitAPIException(Exception):
    pass


class RerunData:
    def __init__(self, states=None, queue=(), scoped=False):
        self.widget_states, self.fragment_id_queue, self.scoped = states, list(queue), scoped


class ScriptRequests:
    def __init__(self):
        self._lock, self._state, self._data = threading.Lock(), "CONTINUE", RerunData()

    def request_stop(self):
        with self._lock:
            self._state = "STOP"

    def request_rerun(self, d):
        with self._lock:
            if self._state == "STOP":
                return False
            if self._state == "CONTINUE":
                self._state, self._data = "RERUN", d
                return True
            q = list(self._data.fragment_id_queue)                  # both waiting: one run for both (a whole-page run wins)
            if d.fragment_id_queue and q:
                q += [f for f in d.fragment_id_queue if f not in q]
            else:
                q = []
            self._data = RerunData(d.widget_states if d.widget_states is not None else self._data.widget_states, q, d.scoped)
            return True

    def on_scriptrunner_yield(self):
        with self._lock:
            if self._state == "CONTINUE":
                return None
            if self._state == "RERUN":
                if self._data.fragment_id_queue and not self._data.scoped:
                    return None                                     # a partial run never cuts off a running one
                self._state = "CONTINUE"
                return ("RERUN", self._data)
            return ("STOP", None)

    def on_scriptrunner_ready(self):
        with self._lock:
            if self._state == "RERUN":
                self._state = "CONTINUE"
                return ("RERUN", self._data)
            self._state = "STOP"
            return ("STOP", None)


class _Proto:
    def __init__(self, json_value):
        self.json_value = json_value


class _Serialized:
    def __init__(self, v):
        self.value = _Proto(json.dumps(v))


class _WStates:
    def __init__(self):
        self.states = {}


class _InnerState:
    def __init__(self):
        self._new_widget_state = _WStates()


class SessionState(dict):
    """st.session_state: a widget's value is found under its key only after the widget was drawn in this session."""

    def __init__(self):
        super().__init__()
        self._state = _InnerState()
        self.keymap, self.values = {}, {}

    def get(self, k, d=None):
        if k in self.keymap:
            return copy.deepcopy(self.values.get(self.keymap[k], d))
        return super().get(k, d)


class Ctx:
    def __init__(self, runner, sess):
        self._enqueue, self.script_requests, self.session_state, self.sess = runner._enqueue_forward_msg, runner._requests, sess.state, sess
        self.fragment_ids_this_run, self.current_fragment_id, self.path, self.cursor = [], None, [0], {}
        self.new_fragment_ids = set()


_CTX = threading.local()


def get_script_run_ctx(suppress_warning=False):
    return getattr(_CTX, "ctx", None)


class ScriptRunner:
    def __init__(self, sess, data):
        self.sess, self._requests, self._execing = sess, ScriptRequests(), False
        self._requests.request_rerun(data)
        self._script_thread = threading.Thread(target=self._thread, daemon=True)

    def start(self):
        self._script_thread.start()

    def request_stop(self):
        self._requests.request_stop()

    def request_rerun(self, d):
        return self._requests.request_rerun(d)

    def _enqueue_forward_msg(self, msg):
        self._maybe_handle_execution_control_request()
        self.sess.enqueue(self, msg)

    def _maybe_handle_execution_control_request(self):
        if threading.current_thread() is not self._script_thread or not self._execing:
            return
        r = self._requests.on_scriptrunner_yield()
        if r is None:
            return
        if r[0] == "RERUN":
            raise RerunException(r[1])
        raise StopException()

    def _thread(self):
        r = self._requests.on_scriptrunner_ready()
        while r[0] == "RERUN":
            self._run_script(r[1])
            r = self._requests.on_scriptrunner_ready()
        self.sess.runner_done(self)

    def _run_script(self, data):
        while True:
            ctx = _CTX.ctx = Ctx(self, self.sess)
            ctx.fragment_ids_this_run = list(data.fragment_id_queue)
            self.sess.enqueue(self, {"t": "new_session", "run": uuid.uuid4().hex[:8], "frags": list(data.fragment_id_queue)}, start=True)
            st = self.sess.state
            if data.widget_states is not None:
                st._state._new_widget_state.states = {w: _Serialized(v) for w, v in data.widget_states.items()}
                st.values.update(data.widget_states)
            again, err = None, None
            self._execing = True
            try:
                if data.fragment_id_queue:
                    for f in data.fragment_id_queue:
                        w = self.sess.frags.get(f)
                        if w is None:
                            continue
                        w()
                else:
                    mod = types.ModuleType("__main__")
                    mod.__dict__["__file__"] = os.path.join(ROOT, "streamlit_app.py")
                    exec(_code(), mod.__dict__)
                    for f in [f for f in self.sess.frags if f not in ctx.new_fragment_ids]:
                        self.sess.frags.pop(f)
                self._maybe_handle_execution_control_request()
            except RerunException as ex:
                again = ex.rerun_data
            except StopException:
                pass
            except Exception as ex:  # noqa: BLE001
                err = ex
                slog("[model] error in the app: %s: %s" % (ex.__class__.__name__, ex))
                import traceback
                traceback.print_exc()
            finally:
                self._execing = False
            status = "FINISHED_EARLY_FOR_RERUN" if again else "FINISHED_FRAGMENT_RUN_SUCCESSFULLY" if data.fragment_id_queue else "FINISHED_SUCCESSFULLY"
            self.sess.enqueue(self, {"t": "finished", "status": status, "error": bool(err)})
            if again is None:
                return
            data = again


_CODE = {}


def _code():
    p = os.path.join(ROOT, "streamlit_app.py")
    if "c" not in _CODE:
        _CODE["c"] = compile(open(p, encoding="utf-8").read(), p, "exec")
    return _CODE["c"]


class Msg(dict):
    """A message for the browser; type and end of run can be read the way Streamlit's own messages are."""

    def WhichOneof(self, _name):
        return {"finished": "script_finished"}.get(self["t"], self["t"])

    @property
    def script_finished(self):
        return {"FINISHED_SUCCESSFULLY": 0, "FINISHED_EARLY_FOR_RERUN": 2, "FINISHED_FRAGMENT_RUN_SUCCESSFULLY": 3}[self["status"]]


class ForwardMsgQueue:
    """What waits for the browser (forward_msg_queue.py)."""

    def __init__(self):
        self._queue, self._delta_index_map = [], {}

    def __iter__(self):
        return iter(self._queue)

    def __len__(self):
        return len(self._queue)

    def enqueue(self, msg):
        if msg["t"] == "delta":
            k = tuple(msg["path"])
            i = self._delta_index_map.get(k)
            if i is not None and self._queue[i]["kind"] != "block":          # the same place drawn again: only the newer one is sent
                self._queue[i] = msg
                return
            self._delta_index_map[k] = len(self._queue)
        self._queue.append(msg)

    def clear(self, retain_lifecycle_msgs=False, fragment_ids_this_run=None):
        """A new run: what still waits of the same part is dropped, and a finished run nobody has seen counts as interrupted.
        (Before a partial run a finished WHOLE-page run keeps its status, although parts of it are dropped.)"""
        fr, keep = fragment_ids_this_run, []
        for m in self._queue if retain_lifecycle_msgs else []:
            if m["t"] == "finished":
                if fr is None or m["status"] != "FINISHED_SUCCESSFULLY":
                    m["status"] = "FINISHED_EARLY_FOR_RERUN"
                keep.append(m)
            elif m["t"] != "delta" or (fr is not None and m.get("frag") not in fr):
                keep.append(m)
        self._queue, self._delta_index_map = keep, {}

    def flush(self):
        q = self._queue
        self.clear()
        return q


class AppSession:
    def __init__(self):
        self.id = uuid.uuid4().hex[:12]
        self.state, self.frags, self.queue, self.runner = SessionState(), {}, ForwardMsgQueue(), None
        self.lock, self.conn, self.cv = threading.RLock(), None, threading.Condition()

    def enqueue(self, runner, msg, start=False):
        with self.lock:
            if runner is not self.runner:
                return
        with self.cv:
            if start:
                self.queue.clear(retain_lifecycle_msgs=True, fragment_ids_this_run=msg["frags"] or None)
            self.queue.enqueue(Msg(msg))
            self.cv.notify_all()

    def runner_done(self, r):
        with self.lock:
            if self.runner is r:
                self.runner = None

    def request_rerun(self, data):
        with self.lock:
            r = self.runner
            if r is not None and r.request_rerun(data):
                return
            self.runner = ScriptRunner(self, data)
            self.runner.start()

    def back(self, states, frag):
        if frag and frag not in self.frags:
            slog("The fragment with id %s does not exist anymore - it might have been removed during a preceding full-app rerun." % frag)
            return
        self.request_rerun(RerunData(states, [frag] if frag else []))

    def stop_script(self):
        with self.lock:
            if self.runner is not None:
                self.runner.request_stop()


ACTIVE, STORED, MGR = {}, {}, threading.Lock()


def connect(existing):
    with MGR:
        s = None
        if existing in ACTIVE:
            slog("Session with id %s is already connected! Connecting to a new session." % existing)
        elif existing in STORED:
            s = STORED.pop(existing)
        if s is None:
            s = AppSession()
        s.conn = uuid.uuid4().hex[:8]
        ACTIVE[s.id] = s
        return s


def disconnect(sid):
    with MGR:
        s = ACTIVE.pop(sid, None)
        if s is None:
            return
        s.stop_script()
        s.conn = None
        STORED[sid] = s
    with s.cv:
        s.cv.notify_all()


# ------------------------------------------------------------------------------------------------ the `streamlit` module
def _ctx():
    return get_script_run_ctx()


def _next_path(ctx):
    k = tuple(ctx.path)
    i = ctx.cursor.get(k, 0)
    ctx.cursor[k] = i + 1
    return list(ctx.path) + [i]


def _delta(kind, **kw):
    ctx = _ctx()
    p = _next_path(ctx)
    ctx._enqueue(dict({"t": "delta", "kind": kind, "path": p, "frag": ctx.current_fragment_id}, **kw))
    return p


class _Block:
    def __init__(self, path):
        self.path = path

    def __enter__(self):
        c = _ctx()
        self.prev, c.path = c.path, self.path
        return self

    def __exit__(self, *a):
        _ctx().path = self.prev
        return False

    def __getattr__(self, name):
        def f(*a, **k):
            with self:
                return getattr(st, name)(*a, **k)
        return f


def _fragment(fn):
    @functools.wraps(fn)
    def outer(*a, **k):
        ctx = _ctx()
        path = list(ctx.path)
        cur = dict(ctx.cursor)
        fid = uuid.uuid5(uuid.NAMESPACE_URL, "%s|%s|%s" % (fn.__qualname__, path, cur.get(tuple(path), 0))).hex

        def wrapped():
            c = _ctx()
            if c.fragment_ids_this_run:
                c.path, c.cursor = list(path), dict(cur)
            c.new_fragment_ids.add(fid)
            prev, c.current_fragment_id = c.current_fragment_id, fid
            try:
                with st.container():
                    return fn(*a, **k)
            finally:
                c.current_fragment_id = prev
        ctx.sess.frags[fid] = wrapped
        return wrapped()
    return outer


_RES, _RES_LOCK = {}, threading.RLock()


def _cache_resource(f=None, show_spinner=True, **_k):
    def deco(fn):
        def call(*a):
            key = (fn.__qualname__, repr(a))
            with _RES_LOCK:
                if key not in _RES:
                    _RES[key] = fn(*a)
                return _RES[key]
        call.clear = lambda: [_RES.pop(k) for k in list(_RES) if k[0] == fn.__qualname__]
        return call
    return deco(f) if callable(f) else deco


def _rerun(scope="app"):
    ctx = _ctx()
    if scope == "fragment" and not ctx.fragment_ids_this_run:
        raise StreamlitAPIException("scope=\"fragment\" can only be specified from `@st.fragment`-decorated functions during fragment reruns.")
    ctx.script_requests.request_rerun(RerunData(None, ctx.fragment_ids_this_run if scope == "fragment" else [], scope == "fragment"))
    st.empty()


def _stop():
    _ctx().script_requests.request_stop()
    st.empty()


def _button(label, key=None, **_k):
    _delta("button", key=key or label, label=label)
    return False


def _declare(name, path=None, url=None):
    st._component_dir = path

    def comp(key=None, default=None, **args):
        ctx = _ctx()
        wid = "$$ID-0123456789-" + str(key)
        js = json.dumps(args, allow_nan=False)
        _delta("component", id=wid, name=name, args=js)
        ctx.session_state.keymap[key] = wid
        v = ctx.session_state.values.get(wid)
        return copy.deepcopy(v) if v is not None else default
    return comp


class _StateProxy:
    """st.session_state always means the running session's."""

    def __getattr__(self, n):
        return getattr(_ctx().sess.state, n)

    def __getitem__(self, k):
        return _ctx().sess.state[k]

    def __setitem__(self, k, v):
        _ctx().sess.state[k] = v

    def __contains__(self, k):
        return k in _ctx().sess.state


st = types.ModuleType("streamlit")


def _install():
    comps, v1 = types.ModuleType("streamlit.components"), types.ModuleType("streamlit.components.v1")
    rt, sr = types.ModuleType("streamlit.runtime"), types.ModuleType("streamlit.runtime.scriptrunner")
    fq = types.ModuleType("streamlit.runtime.forward_msg_queue")
    fq.ForwardMsgQueue = ForwardMsgQueue
    plain = lambda kind: (lambda *a, **k: _delta(kind, html=str(a[0])[:20] if a else ""))   # noqa: E731
    for n in ("markdown", "subheader", "success", "error", "info", "warning", "caption"):
        setattr(st, n, plain(n))
    st.set_page_config = lambda **k: None
    st.empty = lambda: _delta("empty")
    st.container = lambda **k: _Block(_delta("block"))
    st.text_input = lambda *a, **k: (_delta("text"), os.environ.get("MODEL_TYPED", ""))[1]
    st.button, st.stop, st.rerun, st.fragment, st.cache_resource = _button, _stop, _rerun, _fragment, _cache_resource
    st.session_state = _StateProxy()
    st.secrets = json.loads(os.environ.get("MODEL_SECRETS", "{}"))
    st.sidebar = _Block([1])
    st._component_dir = None
    v1.declare_component = _declare
    sr.get_script_run_ctx = get_script_run_ctx
    st.components, comps.v1, st.runtime, rt.scriptrunner = comps, v1, rt, sr
    sys.modules.update({"streamlit": st, "streamlit.components": comps, "streamlit.components.v1": v1, "streamlit.runtime": rt,
                        "streamlit.runtime.scriptrunner": sr, "streamlit.runtime.forward_msg_queue": fq})


HOST = """<!doctype html><html><body style="margin:0"><div data-testid="stApp" id="app" data-test-connection-state="INITIAL"></div><script>
const RECON=%s,$app=document.getElementById('app');let sid=null,conn=null,state='INITIAL',run=null,frags=[],running=false,states={},els=new Map(),ever=false;
const TT={white:[],how:[],trail:[],frames:0,runs:0,full:0,refused:0,recon:0,maxArgs:0};window.TT=TT;
const post=(p,b)=>fetch(p,{method:'POST',body:JSON.stringify(b)}).then(r=>r.json());
const setState=s=>{state=s;if(!window.HIDE_STATE)$app.setAttribute('data-test-connection-state',s);else $app.removeAttribute('data-test-connection-state')};
function rerun(frag){if(state!=='CONNECTED')return;trail('ask',frag?'part':'WHOLE');TT.runs++;if(!frag)TT.full++;post('/back',{sid,conn,states,frag:frag||null}).catch(()=>{})}
function remove(k){const e=els.get(k);els.delete(k);e.dom.remove();if(e.kind==='component'){TT.white.push(Date.now());TT.how.push(TT.trail.slice(-26))}}
const trail=(...a)=>{TT.trail.push([Date.now(),...a]);if(TT.trail.length>60)TT.trail.shift()};   // what happened just before a frame was removed (TT.how)
function handle(m){
 trail(m.t,m.run?'run '+String(m.run).slice(0,6):'',m.t==='new_session'?(m.frags&&m.frags.length?'part':'WHOLE'):'',m.path?m.path.join('.'):'',m.kind||'',m.status||'');
 if(m.t==='new_session'){run=m.run;frags=m.frags;running=true}
 else if(m.t==='delta'){const k=m.path.join('.')+(m.kind==='component'?'|'+m.id:'');let e=els.get(k);
  if(!e){for(const o of [...els.keys()])if(o.split('|')[0]===m.path.join('.'))remove(o);e={kind:m.kind,dom:document.createElement('div')};els.set(k,e);
   if(m.kind==='component'){TT.frames++;const f=document.createElement('iframe');f.title='streamlit_app.'+m.name;f.style.cssText='border:0;width:100vw;height:100vh';f.src='/component/index.html';e.dom.appendChild(f);e.f=f;e.ready=false}
   if(m.kind==='button'){e.dom.className='st-key-'+m.key;e.dom.style.display='none';const b=document.createElement('button');b.textContent=m.label;b.onclick=()=>{TT.clicks=(TT.clicks||0)+1;rerun(null)};e.dom.appendChild(b)}
   $app.appendChild(e.dom)}
  e.run=run;e.frag=m.frag;if(m.kind==='component'){e.id=m.id;e.args=m.args;TT.maxArgs=m.args.length;TT.lastArgs=m.args.length;if(e.ready)e.f.contentWindow.postMessage({type:'streamlit:render',args:JSON.parse(m.args)},'*')}}
 else if(m.t==='finished'){running=false;if(m.status!=='FINISHED_EARLY_FOR_RERUN')for(const k of [...els.keys()]){const e=els.get(k);if(e&&e.run!==run&&(!frags.length||frags.includes(e.frag)))remove(k)}}}
async function connect(){setState('CONNECTING');let r;try{r=await post('/connect',{existing:sid})}catch(e){return setTimeout(connect,1000)}
 const fresh=r.sid!==sid;sid=r.sid;conn=r.conn;setState('CONNECTED');trail('CONNECTED',fresh?'new session':'same session');if(ever)TT.recon++;
 const ask=!ever||running||RECON==='always'||(RECON==='fragments'&&frags.length>0);ever=true;poll(conn);if(ask)setTimeout(()=>rerun(null),fresh&&TT.recon===0?0:200)}   // the waiting messages of the session arrive first, the browser's request one round trip later
async function poll(c){while(c===conn){let r;try{r=await post('/poll',{sid,conn:c})}catch(e){r={closed:true}}if(c!==conn)return;if(r.closed)return;r.msgs.forEach(handle)}}
window.dropConn=(clean,ms)=>{trail('DROP',clean?'clean':'unnoticed',ms);const s=sid,c=conn;conn=null;setState('CONNECTING');if(clean)post('/drop',{sid:s,conn:c});setTimeout(connect,ms||1200)};
addEventListener('message',ev=>{const m=ev.data;if(!m||!m.isStreamlitMessage)return;const e=[...els.values()].find(x=>x.f&&x.f.contentWindow===ev.source);if(!e)return;
 if(m.type==='streamlit:componentReady'){e.ready=true;e.f.contentWindow.postMessage({type:'streamlit:render',args:JSON.parse(e.args)},'*')}
 else if(m.type==='streamlit:setComponentValue'){states[e.id]=m.value;rerun(e.frag)}});
// Dec 27: Streamlit clears the page and draws it again (e.g. a new server with another id): the app's frame is removed and rebuilt
window.rebuild=ms=>{for(const k of [...els.keys()])if(els.get(k).kind==='component')remove(k);const go=()=>state==='CONNECTED'?rerun(null):setTimeout(go,150);setTimeout(go,ms||300)};   // (the run that draws it again waits for the connection)
connect();</script></body></html>"""


class H(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *a):
        pass

    def _send(self, b, ct="application/json"):
        b = b if isinstance(b, bytes) else b.encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", ct)
        self.send_header("Content-Length", str(len(b)))
        self.end_headers()
        try:
            self.wfile.write(b)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def do_GET(self):
        p = self.path.split("?")[0]
        if p.startswith("/component/"):
            f = os.path.join(st._component_dir or "", os.path.basename(p) or "index.html")
            if os.path.exists(f):
                return self._send(open(f, "rb").read(), "text/html; charset=utf-8" if f.endswith(".html") else "application/octet-stream")
        if p == "/log":
            return self._send(json.dumps(LOG))
        self._send(HOST % json.dumps(RECONNECT), "text/html; charset=utf-8")

    def do_POST(self):
        m = json.loads(self.rfile.read(int(self.headers["Content-Length"])) or b"{}")
        if self.path == "/connect":
            s = connect(m.get("existing"))
            return self._send(json.dumps({"sid": s.id, "conn": s.conn}))
        s = ACTIVE.get(m.get("sid"))
        if self.path == "/drop":
            disconnect(m.get("sid"))
            return self._send("{}")
        if s is None or s.conn != m.get("conn"):
            return self._send(json.dumps({"closed": True}))
        if self.path == "/back":
            s.back(m.get("states"), m.get("frag"))
            return self._send("{}")
        if self.path == "/poll":
            with s.cv:
                if not s.queue:
                    s.cv.wait(8)
            if LAG:
                time.sleep(LAG)
            with s.cv:
                if s.conn != m.get("conn"):
                    return self._send(json.dumps({"closed": True}))
                out = s.queue.flush()
            return self._send(json.dumps({"msgs": out}))
        self._send("{}")


def slow_answers():
    """The time a real server needs for a message (database): added to the app's Bridge once it exists."""
    while True:
        time.sleep(0.05)
        for v in list(_RES.values()):
            br = v[1] if isinstance(v, tuple) and len(v) == 3 else None
            if br is not None and not getattr(br, "_slowed", False) and hasattr(br, "handle"):
                orig = br.handle

                def slow(msg, orig=orig):
                    time.sleep(WORK)
                    return orig(msg)
                br.handle, br._slowed = slow, True


if __name__ == "__main__":
    sys.path.insert(0, ROOT)
    sys.stdout = _Tee(sys.stdout)
    _install()
    ForwardMsgQueue._pat_keeps = os.environ.get("NOKEEP") == "1"
    if os.environ.get("MONGO") == "1":
        sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__))))
        import fake_mongo
        fake_mongo.install()
        os.environ.setdefault("MONGO_URI", "mongodb://fake")
        os.environ.setdefault("MONGO_DB", "pet")
    threading.Thread(target=slow_answers, daemon=True).start()
    ThreadingHTTPServer(("127.0.0.1", int(sys.argv[2])), H).serve_forever()
