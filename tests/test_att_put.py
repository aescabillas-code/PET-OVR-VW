"""Dec 4: attendance writes are decided on the server, one at a time per record — a saved log-in is never lost."""
import threading

import streamlit_app as app


def put(s, i, d):
    return app.execute(s, "put", {"c": "att", "id": i, "data": d})


def test_absent_never_replaces_a_login_and_a_login_replaces_absent():
    s = app.MemStore()
    put(s, "a1", {"n": "Ana", "d": "2026-12-01", "in": None, "absent": True, "ts": 1})
    r = put(s, "a1", {"n": "Ana", "d": "2026-12-01", "in": 1000, "src": "manual", "ts": 2})   # manager's "+ Log-in"
    assert not r.get("kept") and s.get("att", "a1")["in"] == 1000
    r = put(s, "a1", {"n": "Ana", "d": "2026-12-01", "in": None, "absent": True, "ts": 3})     # end-of-shift check, late
    assert r["kept"] and r["data"]["in"] == 1000 and s.get("att", "a1")["src"] == "manual"


def test_earliest_login_wins_and_stale_no_shift_record_is_replaced():
    s = app.MemStore()
    put(s, "a2", {"n": "Ben", "in": 2000, "ts": 1})
    assert put(s, "a2", {"n": "Ben", "in": 3000, "ts": 2})["kept"] and s.get("att", "a2")["in"] == 2000
    assert not put(s, "a2", {"n": "Ben", "in": 1500, "ts": 3}).get("kept") and s.get("att", "a2")["in"] == 1500
    put(s, "a3", {"n": "Cy", "in": 100, "ns": True, "ts": 1})
    assert not put(s, "a3", {"n": "Cy", "in": None, "absent": True, "ts": 2}).get("kept")


def test_racing_absent_and_login_writes_keep_the_login():
    for _ in range(30):
        s = app.MemStore()
        put(s, "r", {"n": "Di", "in": None, "absent": True, "ts": 1})
        go = threading.Barrier(2)

        def w(d):
            go.wait()
            put(s, "r", d)
        t1 = threading.Thread(target=w, args=({"n": "Di", "in": 5000, "src": "manual", "ts": 2},))
        t2 = threading.Thread(target=w, args=({"n": "Di", "in": None, "absent": True, "ts": 3},))
        t1.start(); t2.start(); t1.join(); t2.join()
        assert s.get("att", "r")["in"] == 5000
