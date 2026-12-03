"""Dec 3: pages on an older version are counted (with the names signed in there) for the managers' notice, and the page
address carries the version so a refresh after an update always loads the new page."""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import tests.test_mongo_cache  # noqa: F401,E402
import streamlit_app as app  # noqa: E402


class OldPages(unittest.TestCase):
    def test_old_pages_counted_with_names(self):
        b = app.Bridge(app.MemStore())
        b.build = "new123"
        b.handle({"cid": "a", "tick": 1, "reqs": [], "b": "new123", "u": "Ana Cruz"})
        b.handle({"cid": "b", "tick": 1, "reqs": [], "b": "old999", "u": "Ben Lim"})
        b.handle({"cid": "c", "tick": 1, "reqs": [], "b": "old999"})          # an older page sends no name
        o = b.old_pages()
        self.assertEqual(o["n"], 2)
        self.assertEqual(o["of"], 3)
        self.assertEqual(o["names"], ["Ben Lim"])
        r = b.reply({"cid": "a", "tick": 2, "reqs": [], "b": "new123"})
        self.assertEqual(r["oldp"]["n"], 2)
        rl = b.reply({"cid": "a", "tick": 3, "reqs": [], "b": "new123"}, light=True)
        self.assertIn("oldp", rl)

    def test_saves_from_older_pages_are_still_kept(self):
        s = app.MemStore()
        b = app.Bridge(s)
        b.build = "new123"
        b.handle({"cid": "b", "tick": 1, "b": "old999", "reqs": [{"id": "r1", "op": "put", "a": {"c": "cases", "id": "X1", "data": {"owner": "Ana"}}}]})
        self.assertEqual((s.get("cases", "X1") or {}).get("owner"), "Ana")

    def test_frame_name_is_fixed_so_open_pages_never_reload_by_themselves(self):
        # Dec 4: a version in the frame's name changed its address at every update / reboot, and every open page reloaded
        # (white screen) while people worked. The name is fixed again; an outdated browser copy is replaced by the page itself
        # right after opening, before anyone uses it (web/shim.js freshCopy).
        here = os.path.dirname(__file__)
        src = open(os.path.join(here, "..", "streamlit_app.py"), encoding="utf-8").read()
        self.assertIn('components.declare_component("pet_station", path=fe_dir)', src)
        self.assertNotIn('declare_component("pet_station_" +', src)
        self.assertIn('key="pet_station"', src)
        shim = open(os.path.join(here, "..", "web", "shim.js"), encoding="utf-8").read()
        self.assertIn("if (TOUCHED || !(window.performance && performance.now() < 30000)) return false;", shim)


if __name__ == "__main__":
    unittest.main()
