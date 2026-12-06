"""Dec 6: reads that waited on each other. A page asks for up to 25 single documents at a time; they are now fetched in one
database call. The change counters are always answered from memory once known (one background refresh every VERS_TTL).
And Streamlit no longer starts a second run for the same page while the first is still working (runner.fastReruns)."""
import os
import sys
import time
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import tests.test_mongo_cache as fake  # noqa: E402  (fake pymongo that counts round trips)
import streamlit_app as app  # noqa: E402


class SpeedReads(unittest.TestCase):
    def setUp(self):
        self.s = app.MongoStore("mongodb://localhost:27017", "t_speed")
        for i in range(25):
            self.s.put("config", f"k{i}", {"v": i})
        self.b = app.Bridge(self.s)

    def test_many_single_reads_are_one_database_call(self):
        self.s.versions()
        self.s._reads.clear()
        n0 = fake.CALLS["n"]
        out = self.b._run_reqs([(str(i), "get", {"c": "config", "id": f"k{i}"}) for i in range(25)])
        calls = fake.CALLS["n"] - n0
        self.assertEqual(len(out), 25)
        self.assertTrue(all(r["ok"]["exists"] and r["ok"]["data"]["v"] == int(rid) for rid, r in out))
        self.assertLessEqual(calls, 2, calls)              # before: 25 round trips one after another

    def test_read_after_a_change_is_fresh(self):
        self.b._run_reqs([("1", "get", {"c": "config", "id": "k1"})])
        self.s.put("config", "k1", {"v": 100})
        out = self.b._run_reqs([("2", "get", {"c": "config", "id": "k1"}), ("3", "get", {"c": "config", "id": "k2"})])
        self.assertEqual(dict(out)["2"]["ok"]["data"]["v"], 100)

    def test_counters_answered_from_memory_refreshed_in_the_background(self):
        self.s.versions()
        self.s._vers_at = time.monotonic() - app.VERS_TTL - 1   # expired
        n0 = fake.CALLS["n"]
        t0 = time.monotonic()
        v = self.s.versions()
        self.assertLess(time.monotonic() - t0, 0.05)
        self.assertIn("config", v)
        for _ in range(50):                                   # one background refresh happens
            if not self.s._vers_busy:
                break
            time.sleep(0.02)
        self.assertLessEqual(fake.CALLS["n"] - n0, 1)

    def test_streamlit_does_not_run_two_answers_for_one_page_at_once(self):
        cfg = open(os.path.join(os.path.dirname(__file__), "..", ".streamlit", "config.toml"), encoding="utf-8").read()
        self.assertIn("fastReruns = false", cfg)
        self.assertNotIn("fastReruns = true", cfg)


if __name__ == "__main__":
    unittest.main()
