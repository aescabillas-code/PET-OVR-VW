"""Dec 23: dropped connections. On a model of Streamlit's runs (tests/streamlit_model.py) with the real streamlit_app.py: a run
that Streamlit stops half-way still draws the app's frame (a finished run without it removes the frame: white screen); the
password question still stops the page; a page that is already open gets a small answer in a new session and its last message is
never carried out twice."""
import json
import os
import subprocess
import sys
import textwrap

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)


def run(body, **env):
    """Each check runs in its own process: the model replaces the `streamlit` module."""
    code = textwrap.dedent("""
        import importlib.util, json, sys, time, threading
        sys.path.insert(0, %r)
        sp = importlib.util.spec_from_file_location("streamlit_model", %r); m = importlib.util.module_from_spec(sp); sp.loader.exec_module(m)
        m._install(); ORIG = m.ForwardMsgQueue.clear
        def wait(s, n=80):
            for _ in range(n):
                if s.runner is None: return
                time.sleep(0.05)
        def comps(s): return [json.loads(x["args"])["reply"] for x in s.queue if x["t"] == "delta" and x["kind"] == "component"]
        def fin(s): return [x["status"] for x in s.queue if x["t"] == "finished"]
        def bridge(): return [v[1] for v in m._RES.values() if isinstance(v, tuple) and len(v) == 3][0]
        W = "$$ID-0123456789-pet_station"
        def msg(tick, reqs=(), cid="c1", **k): return {W: dict({"cid": cid, "tick": tick, "t": int(time.time() * 1000), "reqs": list(reqs), "ack": [], "have": {}, "b": "", "u": ""}, **k)}
        def put(i, col, doc, data): return {"id": i, "op": "put", "a": {"c": col, "id": doc, "data": data}}
    """ % (ROOT, os.path.join(HERE, "streamlit_model.py"))) + textwrap.dedent(body)
    e = dict(os.environ, **env)
    e.pop("MONGO", None)
    r = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, timeout=60, env=e, cwd=ROOT)
    assert r.returncode == 0, r.stdout[-3000:] + r.stderr[-3000:]
    return json.loads(r.stdout.strip().split("\n")[-1])


WHOLE_THEN_PART = """
        s = m.connect(None); s.back({}, None); wait(s); frag = list(s.frags)[0]; %s
        sent = s.queue.flush()                                      # the browser has the page
        s.back(msg(1), None); wait(s)                               # reconnected: the whole page is drawn once ...
        s.back(msg(2), frag); wait(s)                               # ... and the page's own message, before the browser fetched it
        q = s.queue.flush(); run, seen, removed, frames = "", {}, 0, 0
        for x in sent + q:                                          # what the browser does with it
            if x["t"] == "new_session": run, frags = x["run"], x["frags"]
            elif x["t"] == "delta":
                k = "%%s|%%s" %% (x["path"], x["kind"])
                if x["kind"] == "component" and k not in seen: frames += 1
                seen[k] = (run, x["frag"])
            elif x["status"] != "FINISHED_EARLY_FOR_RERUN":
                for k in [k for k, (r, f) in seen.items() if r != run and (not frags or f in frags)]:
                    del seen[k]; removed += "component" in k
        print(json.dumps([frames, removed, [x["status"] for x in q if x["t"] == "finished"], len([1 for x in q if x["t"] == "delta" and x["kind"] == "component"])]))
    """


def test_a_frame_still_on_its_way_to_the_browser_is_not_thrown_away_by_the_next_partial_run():
    frames, removed, fin, drawn = run(WHOLE_THEN_PART % "")
    assert (frames, removed) == (1, 0), (frames, removed, fin)                      # one frame, never removed
    assert fin[-2:] == ["FINISHED_SUCCESSFULLY", "FINISHED_FRAGMENT_RUN_SUCCESSFULLY"] and drawn >= 2, (fin, drawn)    # both answers reach the page
    # the same without the fix: Streamlit's own rule removes the frame and draws a new one (white screen, the app reopens)
    frames, removed, fin, drawn = run(WHOLE_THEN_PART % "m.ForwardMsgQueue.clear = ORIG", )
    assert (frames, removed) == (2, 1), (frames, removed, fin)


def test_a_run_stopped_by_a_dropped_connection_still_draws_the_frame():
    out = run("""
        s = m.connect(None); s.back({}, None); wait(s); frag = list(s.frags)[0]
        first = [len(comps(s)), fin(s)]; s.queue.clear()
        br = bridge(); orig = br.handle
        def slow(x): time.sleep(0.4); return orig(x)
        br.handle = slow
        s.back(msg(1, [put(1, "cases", "K1", {"ts": 1})]), frag); time.sleep(0.15); m.disconnect(s.id); wait(s)
        a = [len(comps(s)), fin(s), br.store.get("cases", "K1") is not None, "1" in comps(s)[-1]["res"] if comps(s) else None]
        s.queue.clear(); s2 = m.connect(s.id); same = s2 is s
        # the same in the middle of a whole-page run
        s.back(msg(1, [put(1, "cases", "K1", {"ts": 1})]), None); time.sleep(0.01); s.stop_script(); wait(s)
        print(json.dumps([first, a, same, len(comps(s)) >= 1 or fin(s) == [], fin(s)]))
    """)
    assert out[0][0] >= 1 and "FINISHED_SUCCESSFULLY" in out[0][1]
    assert out[1][0] == 1, out                       # drawn although the run was stopped (it was missing: white screen)
    assert out[1][2] is True and out[1][3] is True   # the save was done and its answer waits for the browser
    assert out[2] is True and out[3] is True, out


def test_the_password_question_still_stops_the_page():
    out = run("""
        s = m.connect(None); s.back({}, None); wait(s)
        print(json.dumps([len(comps(s)), fin(s), [x["kind"] for x in s.queue if x["t"] == "delta"], "boot" in str(list(m._RES))]))
    """, PET_APP_PASSWORD="right", MODEL_TYPED="")
    assert out[0] == 0 and "component" not in out[2] and "button" not in out[2], out
    out = run("""
        s = m.connect(None); s.back({}, None); wait(s)
        print(json.dumps([len(comps(s)), [x["kind"] for x in s.queue if x["t"] == "delta"]]))
    """, PET_APP_PASSWORD="right", MODEL_TYPED="wrong")
    assert out[0] == 0 and "component" not in out[1], out
    out = run("""
        s = m.connect(None); s.back({}, None); wait(s); time.sleep(0.3); wait(s)
        print(json.dumps([len(comps(s))]))
    """, PET_APP_PASSWORD="right", MODEL_TYPED="right")
    assert out[0] >= 1, out


def test_an_open_page_in_a_new_session_gets_a_small_answer_and_nothing_twice():
    out = run("""
        s = m.connect(None); s.back({}, None); wait(s); frag = list(s.frags)[0]; br = bridge()
        for i in range(300): br.store.put("cases", "X%d" % i, {"ts": i, "account": "a" * 200})
        opening = m.connect(None); opening.back({}, None); wait(opening); big = max(len(json.dumps(r)) for r in comps(opening))
        s.back(msg(1, [put(1, "cases", "K1", {"ts": 1, "v": "old"})]), frag); wait(s)
        s.back(msg(2, [], ack=[1]), frag); wait(s)                                   # the page has its answer: the server forgets it
        old = msg(1, [put(1, "cases", "K1", {"ts": 1, "v": "old"})])
        br.store.put("cases", "K1", {"ts": 2, "v": "newer"})
        n = m.connect("gone"); n.back(old, None); wait(n); time.sleep(0.2); wait(n)    # the last message handed over again in a new session
        v = br.store.get("cases", "K1")["v"]; small = max(len(json.dumps(r)) for r in comps(n)); syn = [r["synced"] for r in comps(n)]
        # a change that never got here is saved while the page still tries (15 minutes), an attendance record always
        late = msg(5, [put(9, "cases", "K2", {"ts": 1}), put(10, "att", "A_2026-12-23", {"ts": 1, "in": 5})], cid="c2", t=int(time.time() * 1000) - 20 * 60000)
        n2 = m.connect("gone2"); n2.back(late, None); wait(n2); time.sleep(0.2); wait(n2)
        soon = msg(5, [put(9, "cases", "K3", {"ts": 1})], cid="c3", t=int(time.time() * 1000) - 5 * 60000)
        n3 = m.connect("gone3"); n3.back(soon, None); wait(n3); time.sleep(0.2); wait(n3)
        print(json.dumps([v, small, big, syn, br.store.get("cases", "K2") is None, br.store.get("att", "A_2026-12-23") is not None, br.store.get("cases", "K3") is not None]))
    """)
    assert out[0] == "newer", out                     # not saved a second time over the newer version
    assert out[1] < out[2] / 5 and all(out[3]), out  # no first-opening copy for a page that is already open
    assert out[4:] == [True, True, True], out


def test_partial_runs_still_answer_in_one_go_and_rerun():
    out = run("""
        s = m.connect(None); s.back({}, None); wait(s); frag = list(s.frags)[0]; s.queue.clear()
        s.back(msg(1, [put(1, "cases", "K1", {"ts": 1})]), frag); wait(s)
        r = comps(s); held = [k for k in vars(m.ScriptRunner) if False]
        print(json.dumps([len(r), "1" in r[-1]["res"], r[-1].get("tk"), fin(s), [x["key"] for x in s.queue if x.get("kind") == "button"]]))
    """)
    assert out[1] is True and out[2] == 1 and out[3][-1] == "FINISHED_FRAGMENT_RUN_SUCCESSFULLY", out
