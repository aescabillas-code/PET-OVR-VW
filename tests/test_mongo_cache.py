"""MongoStore speed-ups (in-memory change counters + read cache), checked against a tiny fake pymongo that counts round trips."""
import os
import sys
import types
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

CALLS = {"n": 0}


def hit():
    CALLS["n"] += 1


class Cursor(list):
    def sort(self, f, d):
        return Cursor(sorted(self, key=lambda r: (r.get(f) is None, r.get(f)), reverse=d < 0))

    def limit(self, n):
        return Cursor(self[:n])

    def batch_size(self, n):          # Dec 17: like pymongo
        return self


class Coll:
    def __init__(self):
        self.d = {}

    def find(self, q=None, proj=None):
        hit()
        return Cursor(dict(v) for v in self.d.values())

    def find_one(self, q):
        hit()
        v = self.d.get(q["_id"])
        return dict(v) if v else None

    def replace_one(self, q, doc, upsert=False):
        hit()
        self.d[q["_id"]] = dict(doc, _id=q["_id"])

    def update_one(self, q, u, upsert=False):
        hit()
        v = self.d.get(q["_id"])
        if v is None:
            if not upsert:
                return types.SimpleNamespace(matched_count=0)
            v = self.d[q["_id"]] = {"_id": q["_id"]}
        for k, x in (u.get("$max") or {}).items():
            v[k] = max(v.get(k, x), x)
        v.update(u.get("$set", {}))
        return types.SimpleNamespace(matched_count=1)

    def find_one_and_update(self, q, u, upsert=False, return_document=None):
        hit()
        v = self.d.setdefault(q["_id"], {"_id": q["_id"], "v": 0})
        v["v"] = v.get("v", 0) + u["$inc"]["v"]
        return dict(v)

    def delete_one(self, q):
        hit()
        return types.SimpleNamespace(deleted_count=1 if self.d.pop(q["_id"], None) else 0)

    def create_index(self, *a, **k):
        hit()

    def estimated_document_count(self):
        return len(self.d)


class Db:
    def __init__(self):
        self.c = {}

    def __getitem__(self, n):
        return self.c.setdefault(n, Coll())

    def list_collection_names(self):
        hit()
        return list(self.c)


class Client:
    def __init__(self, uri, **kw):
        self.dbs = {}
        self.admin = types.SimpleNamespace(command=lambda *_: {"ok": 1})

    def __getitem__(self, n):
        return self.dbs.setdefault(n, Db())


fake = types.ModuleType("pymongo")
fake.MongoClient, fake.ASCENDING, fake.DESCENDING = Client, 1, -1
fake.ReturnDocument = types.SimpleNamespace(AFTER=True)
sys.modules["pymongo"] = fake

import streamlit_app as app  # noqa: E402


class MongoCache(unittest.TestCase):
    def setUp(self):
        self.s = app.MongoStore("mongodb://localhost:27017", "t")
        CALLS["n"] = 0

    def test_changed_documents_are_read_in_one_call(self):
        """Dec 2: 100 cases changed since a page's copy are read with one database call (before: 100, one after another)."""
        app.execute(self.s, "put", {"c": "cases", "id": "first", "data": {"ts": -1}})
        for i in range(100):
            app.execute(self.s, "put", {"c": "cases", "id": "k%d" % i, "data": {"ts": i}})
        br = app.Bridge(self.s)
        v = self.s.versions()["cases"]
        br.handle({"cid": "p", "tick": 1, "have": {"cases": v - 100}, "reqs": []})
        CALLS["n"] = 0
        out = br.reply({"cid": "p", "tick": 1})
        self.assertEqual(len(out["delta"]["cases"]["docs"]), 100)
        self.assertLessEqual(CALLS["n"], 2)
        self.assertEqual(out["delta"]["cases"]["docs"]["k7"]["ts"], 7)

    def test_heartbeat_needs_no_database_round_trip(self):
        self.s.versions()
        n = CALLS["n"]
        for _ in range(50):
            self.s.versions()
        self.assertEqual(CALLS["n"], n)

    def test_write_is_visible_at_once_and_counter_moves(self):
        v0 = self.s.versions().get("cases", 0)
        app.execute(self.s, "put", {"c": "cases", "id": "a", "data": {"ts": 1, "x": 1}})
        self.assertEqual(self.s.versions()["cases"], v0 + 1)
        r = app.execute(self.s, "list", {"c": "cases", "ob": "ts", "dir": "desc", "lim": 1000})
        self.assertEqual([i["id"] for i in r["items"]], ["a"])
        self.assertEqual(r["version"], v0 + 1)
        app.execute(self.s, "patch", {"c": "cases", "id": "a", "data": {"x": 2}})
        r = app.execute(self.s, "list", {"c": "cases", "ob": "ts", "dir": "desc", "lim": 1000})
        self.assertEqual(r["items"][0]["data"]["x"], 2)
        self.assertEqual(app.execute(self.s, "get", {"c": "cases", "id": "a"})["data"]["x"], 2)
        app.execute(self.s, "delete", {"c": "cases", "id": "a"})
        self.assertEqual(app.execute(self.s, "list", {"c": "cases"})["items"], [])
        self.assertFalse(app.execute(self.s, "get", {"c": "cases", "id": "a"})["exists"])

    def test_unchanged_data_is_read_once_for_many_screens(self):
        for i in range(5):
            app.execute(self.s, "put", {"c": "cases", "id": "c%d" % i, "data": {"ts": i}})
        a = {"c": "cases", "ob": "ts", "dir": "desc", "lim": 1000}
        first = app.execute(self.s, "list", a)
        n = CALLS["n"]
        for _ in range(20):
            self.assertEqual(app.execute(self.s, "list", a), first)
            app.execute(self.s, "get", {"c": "cases", "id": "c1"})
        self.assertLessEqual(CALLS["n"] - n, 1)         # only the first single-document read
        self.assertEqual([i["id"] for i in first["items"]], ["c4", "c3", "c2", "c1", "c0"])

    def test_cached_reads_cannot_be_changed_by_a_caller(self):
        app.execute(self.s, "put", {"c": "cfg", "id": "k", "data": {"a": 1}})
        d = app.execute(self.s, "get", {"c": "cfg", "id": "k"})
        d["data"]["a"] = 99
        d["data"]["new"] = 1
        self.assertNotIn("new", app.execute(self.s, "get", {"c": "cfg", "id": "k"})["data"])
        self.assertNotIn("_updated", app.execute(self.s, "get", {"c": "cfg", "id": "k"})["data"])

    def test_change_made_by_another_server_is_picked_up(self):
        app.execute(self.s, "put", {"c": "ann", "id": "a", "data": {"ts": 1}})
        self.s.versions()
        self.s.db["ann"].d["b"] = {"_id": "b", "ts": 2}          # written behind this server's back
        self.s.meta.d["ann"]["v"] += 1
        self.s._vers_at -= app.VERS_TTL + 1                      # the memory copy is older than its time limit
        ids = [i["id"] for i in app.execute(self.s, "list", {"c": "ann", "ob": "ts", "dir": "desc"})["items"]]
        self.assertEqual(ids, ["b", "a"])

    def test_page_load_snapshot_is_reused_until_something_changes(self):
        app.execute(self.s, "put", {"c": "cases", "id": "a", "data": {"ts": 1}})
        s1 = self.s.snapshot()
        n = CALLS["n"]
        self.assertEqual(self.s.snapshot(), s1)
        self.assertEqual(CALLS["n"], n)
        app.execute(self.s, "put", {"c": "cases", "id": "b", "data": {"ts": 2}})
        s2 = self.s.snapshot()
        self.assertEqual(sorted(s2["cases"]["docs"]), ["a", "b"])
        self.assertEqual(s2["cases"]["version"], self.s.versions()["cases"])

    def test_lunch_and_break_times_are_read_only_by_the_reports(self):
        """Dec 29: auxlog is not sent with the page, and a new record in it sends nothing to the open pages."""
        app.execute(self.s, "put", {"c": "cases", "id": "a", "data": {"ts": 1}})
        rec = {"n": "Test Amy", "r": "Lunch", "ts": 1000, "b": 90000}
        app.execute(self.s, "put", {"c": "auxlog", "id": "Test_Amy_1000", "data": rec})
        self.assertNotIn("auxlog", self.s.snapshot())
        have = {"cases": self.s.versions()["cases"], "auxlog": self.s.versions()["auxlog"]}
        app.execute(self.s, "put", {"c": "auxlog", "id": "Test_Amy_2000", "data": dict(rec, ts=2000)})
        br, m = app.Bridge(self.s), {"cid": "p", "tick": 1, "have": have, "reqs": []}
        br.handle(m)
        out = br.reply(m)
        self.assertFalse(out.get("fresh"))
        self.assertFalse(out.get("delta"))
        r = app.execute(self.s, "list", {"c": "auxlog", "w": [["ts", ">=", 0], ["ts", "<", 5000]]})
        self.assertEqual([i["data"] for i in r["items"]][0], rec)

    def test_opening_rereads_only_what_changed_and_skips_attendance(self):
        app.execute(self.s, "put", {"c": "cases", "id": "a", "data": {"ts": 1}})
        app.execute(self.s, "put", {"c": "ann", "id": "x", "data": {"ts": 1}})
        app.execute(self.s, "put", {"c": "att", "id": "t", "data": {"ts": 1}})
        s1 = self.s.snapshot()
        self.assertNotIn("att", s1)                       # read with a date filter only: never sent with the page
        app.execute(self.s, "put", {"c": "cases", "id": "b", "data": {"ts": 2}})
        n = CALLS["n"]
        s2 = self.s.snapshot()
        reads = CALLS["n"] - n
        self.assertEqual(sorted(s2["cases"]["docs"]), ["a", "b"])
        self.assertEqual(s2["ann"], s1["ann"])
        self.assertLessEqual(reads, 3)                    # versions + collection names + the one changed collection

    def test_memory_stays_bounded(self):
        # Nov 18 (18:35): big results are not kept and older versions are dropped at once (memory -> app restarts)
        for i in range(app.READ_CACHE_DOCS + 5):
            self.s.db["act"].d["a%05d" % i] = {"_id": "a%05d" % i, "ts": i}
        self.s._vers = None
        self.s.list("act", None, False, 0)
        self.assertFalse([k for k in self.s._reads if k[1] == "act"])
        app.execute(self.s, "put", {"c": "ann", "id": "x", "data": {"ts": 1}})
        self.s.list("ann", None, False, 0)
        app.execute(self.s, "put", {"c": "ann", "id": "y", "data": {"ts": 2}})
        self.s.list("ann", None, False, 0)
        self.assertEqual(len([k for k in self.s._reads if k[1] == "ann"]), 1)


if __name__ == "__main__":
    unittest.main()
