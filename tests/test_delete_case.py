"""Dec 3 (23:39): deleting a case removes it from the database (case, its history, its notices) and it cannot come back."""
import streamlit_app as app


def _store():
    return app.MemStore() if hasattr(app, "MemStore") else app.make_store()


def test_delete_case_removes_case_history_and_notices():
    s = _store()
    s.put("cases", "DC-1", {"id": "DC-1", "ts": 1000, "owner": "Ana"})
    s.put("cases", "DC-2", {"id": "DC-2", "ts": 1000, "owner": "Ana"})
    for k in range(3):
        s.put("act", f"a{k}", {"case": "DC-1", "action": "Edit", "ts": k})
    s.put("act", "a9", {"case": "DC-1", "action": "Case deleted", "ts": 9})
    s.put("act", "b1", {"case": "DC-2", "action": "Edit", "ts": 1})
    s.put("mentions", "m1", {"caseId": "DC-1", "owner": "Ana"})
    s.put("mentions", "m2", {"caseId": "DC-2", "owner": "Ana"})
    r = app.execute(s, "delete", {"c": "cases", "id": "DC-1"})
    assert r["history"] == 3 and r["notices"] == 1
    assert s.get("cases", "DC-1") is None and s.get("cases", "DC-2") is not None
    assert [i for i, _ in s.list("act", None, False, 100)] and s.get("act", "a9") and s.get("act", "b1")
    assert all(s.get("act", f"a{k}") is None for k in range(3))
    assert s.get("mentions", "m1") is None and s.get("mentions", "m2") is not None


def test_deleted_case_is_not_written_back_but_a_new_one_is():
    s = _store()
    s.put("cases", "DC-3", {"id": "DC-3", "ts": 1000})
    app.execute(s, "delete", {"c": "cases", "id": "DC-3"})
    r = app.execute(s, "put", {"c": "cases", "id": "DC-3", "data": {"id": "DC-3", "ts": 1000, "owner": "stale screen"}})
    assert r.get("deleted") and s.get("cases", "DC-3") is None
    try:
        app.execute(s, "patch", {"c": "cases", "id": "DC-3", "data": {"owner": "x"}})
        assert False, "patch of a deleted case must fail"
    except app.ApiError as ex:
        assert ex.code == "not_found"
    app.execute(s, "put", {"c": "cases", "id": "DC-3", "data": {"id": "DC-3", "ts": app.now_ms() + 5, "owner": "new"}})
    assert s.get("cases", "DC-3")["owner"] == "new"


def test_deletion_is_remembered_after_a_restart():
    s = _store()
    s.put("cases", "DC-4", {"id": "DC-4", "ts": 1000})
    app.execute(s, "delete", {"c": "cases", "id": "DC-4"})
    del s._del_cases                                  # as after a server restart: read back from config/deleted_cases
    app.execute(s, "put", {"c": "cases", "id": "DC-4", "data": {"id": "DC-4", "ts": 1000}})
    assert s.get("cases", "DC-4") is None
