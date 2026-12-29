"""Dec 23: an attendance record corrected or deleted in MongoDB itself (not through the app) is noticed: the change counter
moves, so every open page and the answers kept in memory read it again. A save made by the app itself is not mistaken for one."""
import os
import sys
import time

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import streamlit_app as app  # noqa: E402


def store():
    keep = sys.modules.get("pymongo")
    import tests.fake_mongo as fm
    fm.install()
    try:
        s = app.MongoStore("mongodb://fake", "pet")
    finally:
        if keep is not None:
            sys.modules["pymongo"] = keep
    fm.LAT = (0, 0)
    return s


def check(s):
    s._att_fp_at = -1e9
    s._att_watch()


def test_a_change_made_in_the_database_itself_reaches_the_pages():
    s, now = store(), app.now_ms()
    s.versions()
    s.put("att", "Amy_2026-12-22", {"n": "Amy", "d": "2026-12-22", "in": None, "absent": True, "ts": now - 3600000})
    s.put("att", "Ben_2026-12-22", {"n": "Ben", "d": "2026-12-22", "in": now - 7200000, "ts": now - 3600000})
    q = [("ts", ">=", now - 86400000)]
    assert len(s.list("att", None, False, 100, q)) == 2
    check(s)
    v = s.version("att")
    check(s)
    assert s.version("att") == v                              # nothing changed: the pages are left alone
    s._att_own.clear()                                        # (the saves above are older than one check)
    s.db["att"].delete_one({"_id": "Amy_2026-12-22"})         # deleted in the database itself
    assert len(s.list("att", None, False, 100, q)) == 2       # (the kept answer is still used ...)
    check(s)
    assert s.version("att") == v + 1                          # ... until the check: the counter moves
    assert [i for i, _ in s.list("att", None, False, 100, q)] == ["Ben_2026-12-22"]
    check(s)
    assert s.version("att") == v + 1
    s.db["att"].update_one({"_id": "Ben_2026-12-22"}, {"$set": {"in": now - 9000000}})      # corrected in the database itself
    check(s)
    assert s.version("att") == v + 2 and s.get("att", "Ben_2026-12-22")["in"] == now - 9000000


def marks(s):
    return (s.get("config", "attfix") or {}).get("marks") or {}


def test_a_deleted_absent_record_counts_as_corrected_and_is_not_tagged_again():
    s, now = store(), app.now_ms()
    s.versions()
    day = {"d": "2026-12-22", "en": now - 3600000, "ts": now - 3500000}
    s.put("config", "attfix", {"marks": {"Zed_2026-12-20": {"st": "present", "by": "Jeff Bote", "ts": 1}}})
    for n in ("Amy", "Cat", "Dan"):
        s.put("att", n + "_2026-12-22", dict(day, n=n, **{"in": None, "absent": True}))
    s.put("att", "Ben_2026-12-22", dict(day, n="Ben", **{"in": now - 7200000}))
    check(s)
    s._att_own.clear()                                        # (the saves above are older than one check)
    s.db["att"].delete_one({"_id": "Amy_2026-12-22"})         # the manager deletes a wrong Absent in MongoDB itself
    s.db["att"].delete_one({"_id": "Ben_2026-12-22"})         # a log-in that is deleted is not a correction
    s.put("att", "Eve_2026-12-23", {"n": "Eve", "in": now, "ts": now})      # someone signs in through PAT in the same two minutes
    check(s)
    m = marks(s)
    assert m["Amy_2026-12-22"]["st"] == "present" and m["Amy_2026-12-22"]["by"] == app.ATT_DB_BY
    assert "Ben_2026-12-22" not in m and "Cat_2026-12-22" not in m and m["Zed_2026-12-20"]["by"] == "Jeff Bote"
    s.db["att"].replace_one({"_id": "Amy_2026-12-22"}, dict(day, n="Amy", **{"in": None, "absent": True}))   # and puts it back
    check(s)
    assert "Amy_2026-12-22" not in marks(s) and "Zed_2026-12-20" in marks(s)


def test_a_database_that_stops_answering_in_the_middle_does_not_lose_the_deletion():
    s, now = store(), app.now_ms()
    s.versions()
    s.put("att", "Amy_2026-12-22", {"n": "Amy", "d": "2026-12-22", "in": None, "absent": True, "ts": now - 3600000, "en": now - 3700000})
    check(s)
    s._att_own.clear()
    s.db["att"].delete_one({"_id": "Amy_2026-12-22"})
    keep, s.fresh = s.fresh, lambda c, i: (_ for _ in ()).throw(app.DbDown("down"))
    try:
        check(s)
        raise AssertionError("the error must reach _vers_refresh")
    except app.DbDown:
        pass
    s.fresh = keep
    check(s)
    assert marks(s)["Amy_2026-12-22"]["st"] == "present"


def test_corrections_are_saved_one_by_one():
    for s in (app.MemStore(), store()):
        one = lambda i, v: app.execute(s, "patch", {"c": "config", "id": "attfix", "data": {"__marks": {i: v}}})  # noqa: E731,B023
        one("Ma._Reyes_2026-12-03", {"st": "present", "by": "Jeff Bote", "ts": 1})        # (a name with a dot is one key, not a path)
        one("Ben_2026-12-04", {"st": "absent", "by": "Jeff Bote", "ts": 2})
        assert sorted(marks(s)) == ["Ben_2026-12-04", "Ma._Reyes_2026-12-03"]             # the second screen did not wipe the first one's
        one("Ma._Reyes_2026-12-03", None)
        assert list(marks(s)) == ["Ben_2026-12-04"]


def test_the_days_without_the_end_of_shift_check_stay_with_the_start():
    s = app.MemStore()
    put = lambda d: app.execute(s, "put", {"c": "config", "id": "att", "data": d})        # noqa: E731
    put({"since": 1000, "gap": [500, 900]})
    put({"since": 5000})                                       # an older page saves a later start without the days
    assert {k: v for k, v in s.get("config", "att").items() if k != "_updated"} == {"since": 1000, "gap": [500, 900]}


def test_the_apps_own_saves_do_not_count_as_a_change_from_outside():
    s, now = store(), app.now_ms()
    s.versions()
    s.put("att", "Amy_2026-12-23", {"n": "Amy", "in": now, "ts": now})
    check(s)
    s.put("att", "Ben_2026-12-23", {"n": "Ben", "in": now, "ts": now})
    v = s.version("att")
    check(s)
    assert s.version("att") == v
    check(s)
    assert s.version("att") == v


def test_it_runs_by_itself_every_two_minutes_at_most():
    s = store()
    calls = []
    s._att_watch = lambda: calls.append(1)
    s.versions()
    s._vers_at = -1e9
    s.versions()
    for _ in range(40):
        if calls:
            break
        time.sleep(0.05)
    assert calls and app.ATT_WATCH_S >= 60
