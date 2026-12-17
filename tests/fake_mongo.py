"""A small thread-safe stand-in for pymongo, with a delay on every call like a database over the network (MongoDB Atlas).
tests/live_host.py uses it with MONGO=1 so the browser tests run the real MongoStore code paths (change counters, read
cache, one-call reads, the checklist merge) — the paths production uses — instead of the in-memory store."""
import copy
import os
import random
import threading
import time
import types

LAT = (float(os.environ.get("MONGO_LAT_MIN", "0.02")), float(os.environ.get("MONGO_LAT_MAX", "0.09")))
_LOCK = threading.RLock()


def _lag():
    time.sleep(random.uniform(*LAT))


def _match(doc, q):
    for f, cond in (q or {}).items():
        v = doc.get(f)
        if isinstance(cond, dict) and any(k.startswith("$") for k in cond):
            for op, x in cond.items():
                if op == "$in" and v not in x:
                    return False
                if op == "$eq" and v != x:
                    return False
                if op in ("$gte", "$gt", "$lte", "$lt"):
                    if v is None:
                        return False
                    try:
                        if op == "$gte" and not v >= x: return False
                        if op == "$gt" and not v > x: return False
                        if op == "$lte" and not v <= x: return False
                        if op == "$lt" and not v < x: return False
                    except TypeError:
                        return False
        elif v != cond:
            return False
    return True


class Cursor(list):
    def sort(self, f, d=1):
        if isinstance(f, list):
            f, d = f[0]
        return Cursor(sorted(self, key=lambda r: (r.get(f) is None, r.get(f) if r.get(f) is not None else 0), reverse=d < 0))

    def batch_size(self, n):          # Dec 17: like pymongo (only how many documents come per round trip)
        return self

    def limit(self, n):
        return Cursor(self[:n]) if n else self


class Coll:
    def __init__(self):
        self.d = {}

    def find(self, q=None, proj=None):
        _lag()
        with _LOCK:
            return Cursor(copy.deepcopy(v) for v in self.d.values() if _match(v, q))

    def find_one(self, q):
        _lag()
        with _LOCK:
            for v in self.d.values():
                if _match(v, q):
                    return copy.deepcopy(v)
        return None

    def replace_one(self, q, doc, upsert=False):
        _lag()
        with _LOCK:
            self.d[q["_id"]] = copy.deepcopy(dict(doc, _id=q["_id"]))
        return types.SimpleNamespace(matched_count=1)

    def update_one(self, q, u, upsert=False):
        _lag()
        with _LOCK:
            v = self.d.get(q["_id"])
            if v is None:
                if not upsert:
                    return types.SimpleNamespace(matched_count=0)
                v = self.d[q["_id"]] = {"_id": q["_id"]}
            for k, x in (u.get("$max") or {}).items():
                v[k] = max(v.get(k, x), x)
            for k, x in (u.get("$set") or {}).items():
                t, keys = v, k.split(".")
                for p in keys[:-1]:
                    if not isinstance(t.get(p), dict):
                        t[p] = {}
                    t = t[p]
                t[keys[-1]] = copy.deepcopy(x)
            return types.SimpleNamespace(matched_count=1)

    def find_one_and_update(self, q, u, upsert=False, return_document=None):
        _lag()
        with _LOCK:
            v = self.d.setdefault(q["_id"], {"_id": q["_id"], "v": 0})
            for k, x in (u.get("$inc") or {}).items():
                v[k] = v.get(k, 0) + x
            return copy.deepcopy(v)

    def delete_one(self, q):
        _lag()
        with _LOCK:
            return types.SimpleNamespace(deleted_count=1 if self.d.pop(q["_id"], None) else 0)

    def create_index(self, *a, **k):
        return "ix"

    def estimated_document_count(self):
        with _LOCK:
            return len(self.d)


class Db:
    def __init__(self):
        self.c = {}

    def __getitem__(self, n):
        with _LOCK:
            return self.c.setdefault(n, Coll())

    def list_collection_names(self):
        _lag()
        with _LOCK:
            return list(self.c)


class Client:
    def __init__(self, uri, **kw):
        self.dbs = {}
        self.admin = types.SimpleNamespace(command=lambda *_: {"ok": 1})

    def __getitem__(self, n):
        with _LOCK:
            return self.dbs.setdefault(n, Db())


def install():
    import sys
    fake = types.ModuleType("pymongo")
    fake.MongoClient, fake.ASCENDING, fake.DESCENDING = Client, 1, -1
    fake.ReturnDocument = types.SimpleNamespace(AFTER=True)
    sys.modules["pymongo"] = fake
