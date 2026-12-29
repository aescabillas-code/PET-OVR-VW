"""Realtime speed: a browser that holds a recent copy gets only the documents that changed, not the whole collection."""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import streamlit_app as app  # noqa: E402


class Delta(unittest.TestCase):
    def setUp(self):
        self.s = app.MemStore()
        for i in range(50):
            self.s.put("cases", f"c{i}", {"ts": i, "owner": "A"})
        self.b = app.Bridge(self.s)

    def test_only_changed_documents_are_sent(self):
        v = self.s.version("cases")
        self.b.handle({"cid": "B", "tick": 1, "have": {"cases": v}})
        self.s.patch("cases", "c7", {"owner": "Z"})
        self.s.delete("cases", "c9")
        r = self.b.reply({"cid": "B", "tick": 1})
        self.assertIn("delta", r)
        self.assertNotIn("cases", r.get("fresh", {}))
        d = r["delta"]["cases"]
        self.assertEqual(d["from"], v)
        self.assertEqual(d["version"], v + 2)
        self.assertEqual(set(d["docs"]), {"c7", "c9"})
        self.assertEqual(d["docs"]["c7"]["owner"], "Z")
        self.assertIsNone(d["docs"]["c9"])

    def test_unknown_history_falls_back_to_the_whole_collection(self):
        self.b.handle({"cid": "B", "tick": 1, "have": {"cases": 1}})
        self.s.changes["cases"].clear()          # e.g. after a restart: the server no longer knows what changed
        self.s.put("cases", "new", {"ts": 99})
        r = self.b.reply({"cid": "B", "tick": 1})
        self.assertIn("cases", r.get("fresh", {}))
        self.assertEqual(len(r["fresh"]["cases"]["docs"]), 51)

    def test_up_to_date_browser_gets_nothing_extra(self):
        v = self.s.version("cases")
        self.b.handle({"cid": "B", "tick": 1, "have": {"cases": v}})
        r = self.b.reply({"cid": "B", "tick": 1})
        self.assertNotIn("delta", r)
        self.assertNotIn("fresh", r)


if __name__ == "__main__":
    unittest.main()


class HistoryAndFirstLoad(unittest.TestCase):
    def test_one_case_history_by_filter(self):
        s = app.MemStore()
        for i in range(30):
            s.put("act", f"a{i}", {"ts": i, "case": "C1" if i % 3 == 0 else "C2", "action": "x"})
        r = app.execute(s, "list", {"c": "act", "ob": "ts", "dir": "desc", "w": [["case", "==", "C1"]]})
        self.assertEqual(r["count"], 10)
        self.assertTrue(all(it["data"]["case"] == "C1" for it in r["items"]))
        r = app.execute(s, "list", {"c": "act", "w": [["ts", ">=", 25]]})
        self.assertEqual(r["count"], 5)

    def test_bad_filter_is_refused(self):
        s = app.MemStore()
        with self.assertRaises(app.ApiError):
            app.execute(s, "list", {"c": "act", "w": [["case", "$where", "x"]]})

    def test_first_load_sends_only_the_newest_activity(self):
        s = app.MemStore()
        for i in range(1500):
            s.put("act", f"a{i}", {"ts": i})
        snap = s.snapshot()["act"]
        self.assertEqual(len(snap["docs"]), 1000)
        self.assertEqual(snap["top"], {"ob": "ts", "n": 1000})
        self.assertIn("a1499", snap["docs"])
        self.assertNotIn("a0", snap["docs"])


class FastOpening(unittest.TestCase):
    def test_the_page_stays_small_and_styles_are_prebuilt(self):
        import pathlib
        d = pathlib.Path(app.build_frontend())
        page = (d / "index.html").read_text(encoding="utf-8")
        late = page.find("<script>(function(){var P=")     # the login pictures: at the very end of the page
        page = page[:late] + page[page.index("</script>", late):]
        self.assertLess(len(page), 1_300_000)   # Dec 23: +100 KB at the very end of the page (Vendor Escalation's code; its contacts come from the database when it is opened); Dec 19 (17:59): +250 KB at the very END of the page, after the app's script (Vendor Selector code + its compact rate card; the app starts first); Dec 19: +4 KB (Vendor Selector tile, case Vendor / Site row and running estimate; the selector itself is loaded only when opened); Dec 7: +5 KB (time zones, absent cover); Dec 9–10: +15 KB (clickable Excel, case region, coverage, reason pop-up); Dec 14: +57 KB (a theme for every month drawn as SVG code, New Year countdown, coaching & role fit report)
        self.assertNotIn("cdn.tailwindcss.com", page)          # styles are pre-built, nothing compiles in the browser
        self.assertIn('<style id="tw-static">', page)
        self.assertNotIn('xlsx.full.min.js"></script>', page)  # Excel tools load only when needed

    def test_login_pictures_stay_inside_the_page_on_the_new_streamlit_server(self):
        """Dec 17: Streamlit's new server failed to send the separate picture files (blank team photo): there they stay in
        the page."""
        import pathlib
        d = pathlib.Path(app.build_frontend())
        page = (d / "index.html").read_text(encoding="utf-8")
        # Dec 18: they are at the very end of the page (after the app's script), so the app starts and asks for its data
        # first; a small script puts them in place
        self.assertIn('<img id="landing-img" alt="PAT, Partner Engagement Team" draggable="false">', page)
        self.assertNotIn('draggable="false" src="data:image/webp', page)
        late = page.find("<script>(function(){var P=")
        self.assertGreater(late, page.rfind("<script", 0, late) - 1)
        self.assertGreater(late, page.find("function applyLanding()"))
        self.assertIn('"landing-img": "data:image/webp;base64,', page[late:])
        self.assertIn('"landing-img-m": "data:image/webp;base64,', page[late:])
        self.assertIn("LP_BSRC=b;LAND_SIG=''", page[late:])


class AttendanceStartKeptTest(unittest.TestCase):
    """Dec 23: the day attendance tracking started (config/att since) can only move earlier."""

    def test_a_later_start_is_never_saved_over_an_earlier_one(self):
        st = app.MemStore()
        app.execute(st, "put", {"c": "config", "id": "att", "data": {"since": 1000}})
        app.execute(st, "put", {"c": "config", "id": "att", "data": {"since": 5000}})      # a screen that could not read it
        self.assertEqual(st.get("config", "att")["since"], 1000)
        app.execute(st, "patch", {"c": "config", "id": "att", "data": {"since": 9000}})
        self.assertEqual(st.get("config", "att")["since"], 1000)
        app.execute(st, "put", {"c": "config", "id": "att", "data": {"since": 500}})       # an earlier (corrected) start is saved
        self.assertEqual(st.get("config", "att")["since"], 500)
        fresh = app.MemStore()
        app.execute(fresh, "put", {"c": "config", "id": "att", "data": {"since": 5000}})   # first start: saved as given
        self.assertEqual(fresh.get("config", "att")["since"], 5000)
