"""Nov 20: the app's frame is always drawn, so Streamlit never replaces it with an error box (white screen + reload)."""
import datetime
import json
import math
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import tests.test_mongo_cache  # noqa: F401,E402  (installs the fake pymongo used by the other tests)
import streamlit_app as app  # noqa: E402


class FakeSt:
    def __init__(self):
        self.session_state = {}

    def rerun(self, scope=None):
        raise RuntimeError("RerunData")


class Frame(unittest.TestCase):
    def test_reply_is_always_valid_json(self):
        r = {"a": float("nan"), "b": [1, float("inf")], "c": datetime.datetime(2026, 11, 20, 1, 2, 3), "d": {1: "x"}, "e": b"x"}
        out = app.json_safe(r)
        json.dumps(out, allow_nan=False)
        self.assertIsNone(out["a"])
        self.assertEqual(out["b"], [1, None])
        self.assertIsInstance(out["c"], int)
        ok = {"x": 1, "y": [1, 2]}
        self.assertIs(app.json_safe(ok), ok)          # valid answers pass through untouched

    def test_frame_drawn_even_if_drawing_fails_once(self):
        s = app.MemStore()
        b = app.Bridge(s)
        calls = []

        def component(reply=None, key=None, default=None):
            calls.append(reply)
            if len(calls) == 1:
                raise ValueError("cannot draw")
            return None
        st = FakeSt()
        app._bridge_run(st, component, b)
        self.assertEqual(len(calls), 2)               # drawn again with a plain answer instead of an error box
        self.assertTrue(calls[1]["ok"])

    def test_answer_with_bad_values_still_draws(self):
        s = app.MemStore()
        b = app.Bridge(s)
        app.execute(s, "put", {"c": "cases", "id": "N1", "data": {"ts": 1, "x": float("nan")}})
        got = []

        def component(reply=None, key=None, default=None):
            json.dumps(reply, allow_nan=False)        # Streamlit needs valid JSON
            got.append(reply)
            return None
        app._bridge_run(FakeSt(), component, b)
        self.assertEqual(len(got), 1)


if __name__ == "__main__":
    unittest.main()


def test_answers_carry_the_page_fingerprint():
    """Nov 24: answers say which page version the server hands out, so an older open page reloads quietly when idle."""
    import streamlit_app as app
    d, build = app.frontend_info()
    assert len(build) == 12
    page = open(d + "/index.html", encoding="utf-8").read()
    assert "window.__PET_BUILD=" + '"' + build + '"' in page
    b = app.Bridge(app.MemStore()); b.build = build
    assert b.reply(None)["build"] == build


def test_checklist_is_merged_on_the_server():
    """Nov 25: two screens saving the same case's checklist at the same moment keep each other's items and alarms."""
    import streamlit_app as app
    st = app.MemStore()
    st.put("cases", "C1", {"items": [{"text": "old item"}, {"id": "a", "text": "A"}]})
    old_id = "i" + app._hstr("0|old item")
    base = [{"id": old_id, "text": "old item"}, {"id": "a", "text": "A"}]
    # screen 1 adds b (with an alarm); screen 2, which has not seen b yet, adds c and ticks A
    app.execute(st, "patch", {"c": "cases", "id": "C1", "data": {"items": base + [{"id": "b", "text": "B", "rem": {"at": 5}}], "__mb": {"items": base}}})
    app.execute(st, "patch", {"c": "cases", "id": "C1", "data": {"items": [base[0], {"id": "a", "text": "A", "done": True}, {"id": "c", "text": "C"}], "__mb": {"items": base}}})
    items = st.get("cases", "C1")["items"]
    assert [x["id"] for x in items] == [old_id, "a", "b", "c"]
    assert items[1].get("done") is True and items[2].get("rem") == {"at": 5}
    assert "__mb" not in st.get("cases", "C1")


def test_first_answer_data_is_ready_before_the_page_asks():
    """Nov 26 (faster opening): warm() reads and packs the first-answer data in the background; a page that opens then
    gets that same packed text without new reads or packing."""
    store = app.MemStore()
    store.put("cases", "C1", {"id": "C1", "owner": "Amy"})
    br = app.Bridge(store)
    br.warm()
    assert br._bootz is not None
    packed = br._bootz[1]
    calls = []
    orig = store.snapshot
    store.snapshot = lambda: (calls.append(1), orig())[1]
    r = br.reply(None)
    assert r["bootz"] == packed
    br.start_warm(every=3600)
    br.start_warm(every=3600)            # started only once
    assert br._warm_t is not None and br._warm_t.daemon


def test_no_whole_page_rerun_loop_when_fragment_rerun_is_refused():
    """Dec 1: st.rerun(scope="fragment") is refused while the whole page is being run. That used to fall back to a
    whole-page rerun (again and again while messages kept coming), and each whole-page run made Streamlit drop the
    browser's messages ("The fragment ... does not exist anymore"): saves arrived late and the page flashed."""
    class StreamlitAPIException(Exception):
        pass

    class St:
        def __init__(self):
            self.session_state = {}
            self.calls = []
            self.fragment = object()

        def rerun(self, scope=None):
            self.calls.append(scope)
            if scope == "fragment":
                raise StreamlitAPIException("scope='fragment' is not allowed during a full-app rerun")
            raise RuntimeError("RerunData")              # a whole-page rerun would end the run here

    b = app.Bridge(app.MemStore())
    st = St()
    msg = {"cid": "x", "tick": 5, "reqs": [{"id": 1, "op": "put", "a": {"c": "cases", "id": "R1", "data": {"ts": 1}}}]}
    st.session_state["_full_rr"] = __import__("time").time()   # a whole-page rerun was just done (Dec 2: at most one per 5 s)
    app._bridge_run(st, lambda reply=None, key=None, default=None: msg, b)   # a new message after the frame was drawn
    assert st.calls == ["fragment"]                       # no second whole-page rerun
    assert b.store.get("cases", "R1") is not None         # the save was still done
    r = b.reply(st.session_state["last_msg"])
    assert r["tk"] == 5 and "1" in r["res"]               # the next answer delivers it and says which message it is for


def test_one_whole_page_rerun_answers_the_first_message_at_once():
    """Dec 2 (slow opening): the first message that arrives during the whole-page run when the page opens is answered by
    one whole-page rerun (as before Dec 1), but not again within 5 seconds."""
    class StreamlitAPIException(Exception):
        pass

    class St:
        def __init__(self):
            self.session_state = {}
            self.calls = []
            self.fragment = object()

        def rerun(self, scope=None):
            self.calls.append(scope)
            if scope == "fragment":
                raise StreamlitAPIException("not allowed during a full-app rerun")
            raise RuntimeError("RerunData")

    b = app.Bridge(app.MemStore())
    st = St()
    msg = {"cid": "x", "tick": 1, "reqs": []}
    try:
        app._bridge_run(st, lambda reply=None, key=None, default=None: msg, b)
    except RuntimeError:
        pass
    assert st.calls == ["fragment", None] and st.session_state.get("_full_rr")


def test_first_answer_never_waits_long_for_a_slow_database():
    """Dec 2 (white screen): with a slow database the first answer used to wait for every collection to be read, and the
    app's frame (drawn with that answer) stayed white. Now it waits at most BOOT_WAIT_S, then goes without the data (the
    page reads it itself); the next page gets the packed copy made in the background at once."""
    import time as _t

    class SlowStore(app.MemStore):
        db = object()                     # looks like the MongoDB store

        def snapshot(self):
            _t.sleep(1.2)
            return super().snapshot()

    st = SlowStore()
    st.put("cases", "S1", {"id": "S1", "owner": "Amy"})
    br = app.Bridge(st)
    t0 = _t.time()
    br.fast_boot(wait=0.3)                                                # a very slow database: gives up after 0.3 s
    r = br.reply(None) if br._bootz else {"bootz": None}
    took = _t.time() - t0
    assert took < 1.0 and not r.get("bootz")                              # the frame is drawn without waiting for it
    br._warm_t.join(5)
    t1 = _t.time()
    r2 = br.reply(None)
    assert _t.time() - t1 < 0.5 and r2.get("bootz")                     # the next page: at once, with the data


def test_whole_page_run_draws_the_frame_without_waiting_for_the_database():
    """Dec 2 (white screen): in a whole-page run (the page opening / reconnecting) the frame is drawn with what is in memory
    only — no database call, no waiting for the first-answer data, no handling of a waiting message before it."""
    calls = []

    class SlowStore(app.MemStore):
        kind = "mongodb"
        db = object()

        def versions(self):
            calls.append("versions")
            raise AssertionError("no database call before the frame is drawn")

        def cached_versions(self):
            return {"cases": 3}

        def snapshot(self):
            calls.append("snapshot")
            return {}

    class St:
        def __init__(self):
            self.session_state = {"_pet_full": True, "pet_station": {"cid": "x", "tick": 9, "reqs": []}}
            self.fragment = object()
            self.drawn = None

        def rerun(self, scope=None):
            raise RuntimeError("RerunData")

    b = app.Bridge(SlowStore())
    b._rewarm = lambda: None
    st = St()
    seen = {}

    def component(reply=None, key=None, default=None):
        seen["reply"] = reply
        seen["calls_before"] = list(calls)
        return None                                        # the frame is new: no value yet

    app._bridge_run(st, component, b)
    r = seen["reply"]
    assert seen["calls_before"] == []                      # nothing slow before the frame
    assert r["vers"] == {"cases": 3} and r["synced"] is False and r.get("boot") is None
    assert st.session_state["_pet_full"] is False          # the next (partial) runs answer normally


def test_older_page_cannot_hold_the_ownership_lease():
    """Dec 2: a page still open with an older version may not take the lease of the screen that runs the automatic ownership
    work (an old one kept it and kept handing cases over); its other saves are kept as usual."""
    import streamlit_app as app
    st = app.MemStore()
    b = app.Bridge(st); b.build = "newbuild0001"
    lease = {"id": "config/eoslease", "op": "put", "a": {"c": "config", "id": "eoslease", "data": {"id": "old", "until": 1}}}
    case = {"id": "w1", "op": "put", "a": {"c": "cases", "id": "K1", "data": {"owner": "A"}}}
    b.handle({"cid": "old", "tick": 1, "reqs": [dict(lease, id="r1"), dict(case, id="r2")]})            # no build: older page
    res = b.reply({"cid": "old", "tick": 1})["res"]
    assert "err" in res["r1"] and st.get("config", "eoslease") is None
    assert "ok" in res["r2"] and st.get("cases", "K1")["owner"] == "A"
    b.handle({"cid": "new", "tick": 1, "b": "newbuild0001", "reqs": [dict(lease, id="r3", a={"c": "config", "id": "eoslease", "data": {"id": "new", "until": 1}})]})
    assert "ok" in b.reply({"cid": "new", "tick": 1})["res"]["r3"] and st.get("config", "eoslease")["id"] == "new"


def test_whole_page_runs_load_the_data_without_fragments():
    """Dec 17: with partial runs off (the default since the Dec 17 reboot on Streamlit 1.68), only the first run of a page is
    the quick in-memory one; the next runs answer the page's messages and read the database — the data reaches the page."""
    import os
    import streamlit_app as app
    os.environ.pop("PET_FRAGMENTS", None)
    assert app.use_fragments() is True                     # Dec 17 (12:26): partial runs stay on by default
    os.environ["PET_FRAGMENTS"] = "0"
    assert app.use_fragments() is False
    os.environ.pop("PET_FRAGMENTS", None)
    st0 = app.MemStore()
    st0.put("cases", "K1", {"owner": "A"})
    b = app.Bridge(st0)
    b._rewarm = lambda: None

    class St:
        def __init__(self):
            self.session_state = {}
            self.reruns = 0

        def rerun(self, scope=None):
            if scope == "fragment":
                raise RuntimeError("not in a fragment")
            self.reruns += 1
            raise type("RerunException", (Exception,), {})()

    st = St()
    seen = []

    def component(reply=None, key=None, default=None):
        seen.append(reply)
        return st.session_state.get("pet_station")

    app._bridge_run(st, component, b, in_fragment=False)          # opening: frame first
    assert st.session_state.get("_pet_open") is True
    get = {"id": "g1", "op": "get", "a": {"c": "cases", "id": "K1"}}
    st.session_state["pet_station"] = {"cid": "p1", "tick": 1, "reqs": [get]}
    try:
        app._bridge_run(st, component, b, in_fragment=False)      # the page's message: answered in this run
    except Exception as ex:  # noqa: BLE001
        assert "Rerun" in ex.__class__.__name__
    res = seen[-1].get("res") or {}
    assert "g1" in res and "err" not in res["g1"], seen[-1]



def test_mongodb_connects_when_a_client_option_is_refused(monkeypatch, capsys):
    """Dec 17: a newer pymongo refusing one of the tuning options must not leave the app without its database (memory
    store, no data): it connects again with the basic options, and the app's log says what happened."""
    import sys, types
    import streamlit_app as app
    seen = []

    class Admin:
        def command(self, *_a, **_k):
            return {"ok": 1}

    class Client:
        def __init__(self, uri, **opts):
            seen.append(dict(opts))
            if "waitQueueTimeoutMS" in opts:
                raise TypeError("unknown option waitQueueTimeoutMS")
            self.admin = Admin()

        def __getitem__(self, name):
            return types.SimpleNamespace(__getitem__=lambda self, n: None)

    class Db(dict):
        def __missing__(self, k):
            return types.SimpleNamespace(find=lambda *a, **k: [], find_one=lambda *a, **k: None)

    Client.__getitem__ = lambda self, name: Db()
    fake = types.ModuleType("pymongo"); fake.MongoClient = Client; fake.version = "4.20.3"
    monkeypatch.setitem(sys.modules, "pymongo", fake)
    monkeypatch.setenv("MONGO_URI", "mongodb+srv://user:secretpw@cluster0.example.mongodb.net/")
    monkeypatch.setattr(app.threading.Thread, "start", lambda self: None)
    store, err = app.make_store()
    assert err is None and store.kind == "mongodb"
    assert "waitQueueTimeoutMS" in seen[0] and "waitQueueTimeoutMS" not in seen[1] and "serverSelectionTimeoutMS" in seen[1]
    out = capsys.readouterr().out
    assert "[PAT] MongoDB client options refused" in out and "[PAT] Storage: MongoDB database" in out and "secretpw" not in out
