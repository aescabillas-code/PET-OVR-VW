"""Dec 3: saving fixes — one checklist item changed on two screens keeps both changes; the database work of a message no
longer blocks the other screens; the change counter moves at once (saved to MongoDB in the background)."""
import os
import sys
import threading
import time
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import tests.test_mongo_cache  # noqa: F401,E402  (fake pymongo)
import streamlit_app as app  # noqa: E402


class Merge(unittest.TestCase):
    def test_reminder_here_and_tick_there_both_kept_and_item_stays_open(self):
        b = [{"id": "a", "text": "Call", "done": False}]
        s = [{"id": "a", "text": "Call", "done": True, "doneBy": "Ben"}]
        l = [{"id": "a", "text": "Call", "done": False, "rem": {"at": 5, "text": "Call back"}}]
        out = app.merge_by_id(b, s, l)[0]
        self.assertEqual(out["rem"]["text"], "Call back")
        self.assertEqual(out["doneBy"], "Ben")
        self.assertFalse(out["done"])

    def test_alarm_acknowledged_there_and_snoozed_here(self):
        out = app.merge_by_id([{"id": "a", "rem": {"at": 5}}], [{"id": "a", "rem": {"at": 5, "ack": 1}}], [{"id": "a", "rem": {"at": 5, "snz": 2}}])[0]
        self.assertEqual(out["rem"], {"at": 5, "ack": 1, "snz": 2})

    def test_new_reminder_here_is_kept_whole(self):
        out = app.merge_by_id([{"id": "a", "rem": {"at": 5, "fired": False}}], [{"id": "a", "rem": {"at": 5, "fired": True}}], [{"id": "a", "rem": {"at": 9, "fired": False}}])[0]
        self.assertEqual(out["rem"], {"at": 9, "fired": False})

    def test_items_added_on_both_screens_kept(self):
        out = app.merge_by_id([{"id": "a"}], [{"id": "a"}, {"id": "s"}], [{"id": "a"}, {"id": "l"}])
        self.assertEqual([x["id"] for x in out], ["a", "s", "l"])

    def test_a_saved_item_the_sender_did_not_know_of_is_never_put_back(self):
        # Dec 27: an item another screen had just added was passed on in the list, without its new alarm or tick, and replaced the saved one
        saved = [{"id": "a", "done": False}, {"id": "x", "text": "Call", "done": False, "rem": {"at": 9, "text": "Call back"}}, {"id": "y", "done": True}]
        out = app.merge_by_id([{"id": "a", "done": False}], saved, [{"id": "a", "done": True}, {"id": "x", "text": "Call", "done": False, "rem": None}, {"id": "y", "done": False}])
        self.assertEqual(out, [{"id": "a", "done": True}, saved[1], saved[2]])

    def test_an_added_item_sent_again_after_a_reload_changes_nothing(self):
        saved = [{"id": "x", "text": "Call the store", "done": True, "doneBy": "Ben"}]
        self.assertEqual(app.merge_by_id([], saved, [{"id": "x", "text": "Call", "done": False, "rem": None}]), saved)


class Concurrency(unittest.TestCase):
    def test_a_slow_message_does_not_block_another_screen(self):
        st = app.MemStore()
        br = app.Bridge(st)
        orig = app.execute
        def slow(store, op, a):
            if (a or {}).get("id") == "slow":
                time.sleep(0.6)
            return orig(store, op, a)
        app.execute = slow
        try:
            t = threading.Thread(target=br.handle, args=({"cid": "A", "tick": 1, "reqs": [{"id": "1", "op": "put", "a": {"c": "cases", "id": "slow", "data": {"x": 1}}}]},))
            t.start()
            time.sleep(0.05)
            t0 = time.time()
            br.handle({"cid": "B", "tick": 1, "reqs": [{"id": "2", "op": "put", "a": {"c": "cases", "id": "fast", "data": {"x": 2}}}]})
            fast = time.time() - t0
            r = br.reply({"cid": "A", "tick": 1})
            self.assertNotIn("1", r["res"])          # still running: never sent as a result
            t.join()
        finally:
            app.execute = orig
        self.assertLess(fast, 0.3)
        self.assertIn("1", br.reply({"cid": "A", "tick": 1})["res"])

    def test_resent_message_runs_once(self):
        st = app.MemStore()
        br = app.Bridge(st)
        msg = {"cid": "A", "tick": 1, "reqs": [{"id": "9", "op": "put", "a": {"c": "act", "id": "e1", "data": {"x": 1}}}]}
        br.handle(msg)
        v = st.version("act")
        br.handle(msg)
        self.assertEqual(st.version("act"), v)

    def test_mongo_counter_moves_at_once_and_is_saved_later(self):
        s = app.MongoStore("mongodb://localhost:27017", "t2")
        v0 = s.versions().get("cases", 0)
        app.execute(s, "put", {"c": "cases", "id": "a", "data": {"x": 1}})
        app.execute(s, "patch", {"c": "cases", "id": "a", "data": {"x": 2}})
        self.assertEqual(s.version("cases"), v0 + 2)
        self.assertEqual(s.changed_since("cases", v0, v0 + 2), ["a"])
        for _ in range(50):
            m = s.meta.d.get("cases") if hasattr(s.meta, "d") else None
            if m and m.get("v", 0) >= v0 + 2:
                break
            time.sleep(0.1)
        self.assertGreaterEqual((s.meta.d.get("cases") or {}).get("v", 0), v0 + 2)


if __name__ == "__main__":
    unittest.main()
