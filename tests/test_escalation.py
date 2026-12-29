"""Dec 23: Vendor Escalation on the server: the imported workbook is kept privately, accounts only under their pseudonym, the
customer's name never in an answer (except Copy and a manager's download), and attempts recorded on two screens are both kept."""
import json
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import streamlit_app as app  # noqa: E402

PACK = {
    "vend": [{"vendor": "Barrister", "country": "All", "level": 1, "who": "Bar Dispatch", "phone": "+1 555 010 0101"},
             {"vendor": "Barrister", "country": "All", "level": 6, "who": "Bar Six", "email": "six@barrister.example"}],
    "vm": [{"vendor": "Barrister", "country": "United States", "region": "AMS", "p1": "Test Lucy", "boss": "Test Boss", "queue": "Test_SubK_US"}],
    "team": [{"n": "Test Lucy", "th": "AMS", "lv": "1st", "week": ["OFF", "23:00-08:00", "", "", "", "", ""]}],
    "months": {"2026-12": {"Test Lucy": {"24": "PTO", "x": "bad"}}, "bad": {}},
    "special": [{"region": "APJ", "country": "Japan", "scenario": "Returns", "path": "Parts center"},
                {"region": "EMEA", "country": "Denmark", "acct": "Nordfoss", "scenario": "Parts", "path": "Nordfoss FSL"}],
    "queues": [{"acct": "The Garden Barn", "region": "AMS", "pet": "The Garden Barn-PET-Team", "noc": "Test T2", "mail": "noc_gardenbarn@example.com"},
               {"acct": "Customer Without Pseudonym", "region": "AMS", "pet": "Secret-PET"}],
    "msmown": [{"acct": "Garden Barn (SD WAN Solution)", "cxm": "Test Matt (AMS)", "msm1": "Zach Tester, Test Other", "msm2": "Not Applicable", "tag": "SD WAN Solution"}],
    "msmdir": [{"pos": "CXM", "n": "Test Matt", "phone": "+1 555 010 0001"}, {"pos": "MSM", "n": "Zachary Tester", "email": "zach@example.com"}],
    "mcd": [{"acct": "The Garden Barn", "state": "Texas", "cpr": "111"}]}


def fresh(names=None):
    app.REAL_NAMES = app.load_real_names({"Northwind Retail": "The Garden Barn #1234", "Blue": "Nordfoss A/S"} if names is None else names)
    app._ESC_CACHE.clear()
    return app.MemStore()


def test_import_stores_accounts_only_under_their_pseudonym():
    st = fresh()
    r = app.execute(st, "esc_put", {"pack": PACK, "name": "book.xlsx", "by": "Jeff Bote"})
    assert r["skipped"] == ["Customer Without Pseudonym"] and r["n"]["vendors"] == 1 and r["n"]["levels"] == 6
    saved = json.dumps(st.private_get("esc"), ensure_ascii=False).lower()
    for word in ("garden barn", "gardenbarn", "nordfoss", "customer without", "secret-pet", "1234"):
        assert word not in saved, word                          # the database never holds the customer's name
    assert "northwind retail" in saved
    meta = st.get("config", "esc")
    assert meta["ts"] == r["ts"] and meta["n"]["months"] == ["2026-12"] and "Test Lucy" not in json.dumps(meta)
    try:
        app.execute(st, "get", {"c": "_private", "id": "esc"})
        raise AssertionError("the private document can be read by a page")
    except app.ApiError:
        pass
    assert "_private" not in json.dumps(list(st.snapshot().keys())) and "esc" not in st.snapshot()


def test_pages_get_the_contacts_without_any_account_row():
    st = fresh()
    app.execute(st, "esc_put", {"pack": PACK, "name": "book.xlsx", "by": "Jeff Bote"})
    g = app.execute(st, "esc_get", {})
    assert g["acct"] is True and len(g["pack"]["vend"]) == 2 and len(g["pack"]["vm"]) == 1 and g["pack"]["months"] == {"2026-12": {"Test Lucy": {"24": "PTO"}}}
    assert [x["country"] for x in g["pack"]["special"]] == ["Japan"]
    assert "queues" not in g["pack"] and "msmown" not in g["pack"] and "msmdir" not in g["pack"]
    assert "northwind" not in json.dumps(g).lower() and "\u27e6" not in json.dumps(g, ensure_ascii=False)


def test_account_rows_only_for_the_cases_account_and_with_the_name_hidden():
    st = fresh()
    app.execute(st, "esc_put", {"pack": PACK})
    a = app.execute(st, "esc_account", {"name": " northwind  retail "})
    txt = json.dumps(a, ensure_ascii=False).lower()
    assert "barn" not in txt and "\u27e6" not in txt and a["queues"][0]["pet"].endswith("-PET-Team") and "\u2022" in a["queues"][0]["pet"]
    assert a["queues"][0]["noc"] == "Test T2" and a["cpr"] == [{"state": "Texas", "cpr": "111"}]
    ppl = {(p["role"], p["n"]): p for p in a["people"]}
    assert ppl[("Primary CXM", "Test Matt (AMS)")]["phone"] == "+1 555 010 0001"
    assert ppl[("Primary MSM", "Zach Tester")]["email"] == "zach@example.com" and ("Secondary MSM", "Not Applicable") not in ppl
    assert app.execute(st, "esc_value", {"name": "Northwind Retail", "i": 0, "f": "pet"})["v"] == "The Garden Barn-PET-Team"   # Copy
    assert app.execute(st, "esc_value", {"name": "Northwind Retail", "i": 0, "f": "mail"})["v"] == "noc_gardenbarn@example.com"
    assert app.execute(st, "esc_value", {"name": "Northwind Retail", "i": 7, "f": "pet"})["v"] == ""
    other = app.execute(st, "esc_account", {"name": "Some other account"})
    assert not other["queues"] and not other["people"] and not other["cpr"] and not other["special"]
    assert app.execute(st, "esc_account", {"name": "Blue"})["special"][0]["path"].endswith("FSL")


def test_download_gives_a_manager_the_whole_workbook_back():
    st = fresh()
    app.execute(st, "esc_put", {"pack": PACK})
    p = app.execute(st, "esc_full", {})["pack"]
    assert p["queues"][0]["acct"] == "The Garden Barn #1234" and p["queues"][0]["pet"] == "The Garden Barn-PET-Team"
    assert p["special"][1]["acct"] == "Nordfoss A/S" and p["special"][1]["path"] == "Nordfoss FSL"
    r = app.execute(st, "esc_put", {"pack": p})                  # and it can be imported again
    assert r["skipped"] == [] and app.execute(st, "esc_full", {})["pack"]["queues"] == p["queues"]


def test_a_file_with_one_sheet_changes_only_that_part():
    st = fresh()
    app.execute(st, "esc_put", {"pack": PACK})
    app.execute(st, "esc_put", {"pack": {"vend": PACK["vend"][:1], "months": {"2027-01": {"Test Lucy": {"1": "OFF"}}}}})
    g = app.execute(st, "esc_get", {})
    assert len(g["pack"]["vend"]) == 1 and len(g["pack"]["vm"]) == 1 and len(g["pack"]["team"]) == 1 and sorted(g["pack"]["months"]) == ["2026-12", "2027-01"]
    assert g["rows"]["queues"] == 1


def test_without_account_names_in_secrets_the_account_sheets_are_not_stored():
    st = fresh({})
    r = app.execute(st, "esc_put", {"pack": PACK})
    assert r["names"] is False and "The Garden Barn" in r["skipped"] and app.execute(st, "esc_get", {})["rows"]["queues"] == 0
    try:
        app.execute(st, "esc_put", {"pack": {}})
        raise AssertionError("an empty file was accepted")
    except app.ApiError:
        pass


def test_attempts_recorded_on_two_screens_at_once_are_both_kept():
    st = fresh()
    st.put("cases", "C1", {"id": "C1", "ts": 1, "items": []})
    a, b = {"id": "e1", "o": "no", "who": "A"}, {"id": "e2", "o": "yes", "who": "B"}
    app.execute(st, "patch", {"c": "cases", "id": "C1", "data": {"esc": [a], "__mb": {"esc": []}}})
    app.execute(st, "patch", {"c": "cases", "id": "C1", "data": {"esc": [b], "__mb": {"esc": []}}})
    assert [x["id"] for x in st.get("cases", "C1")["esc"]] == ["e1", "e2"]
    app.execute(st, "patch", {"c": "cases", "id": "C1", "data": {"esc": [b], "__mb": {"esc": [a, b]}}})    # one entry undone
    assert [x["id"] for x in st.get("cases", "C1")["esc"]] == ["e2"]


def test_the_code_is_at_the_end_of_the_page_without_any_contact():
    page = open(app.build_frontend() + "/index.html", encoding="utf-8").read()
    i = page.find('<script id="ve-code">')
    assert i > page.find("function applyLanding()") and "window.__veReal" in page[i:]
    assert "@hpe.com" not in page[i:]


def test_a_short_form_of_the_customers_name_is_recognised_and_hidden_too():
    st = fresh({"Blue": "Montblanca Burgers"})
    app.execute(st, "esc_put", {"pack": {"queues": [{"acct": "MON", "pet": "MON-PET-Team", "noc": "Monday desk"}], "mcd": [{"acct": "Montblanca", "state": "Texas", "cpr": "1"}]}})
    a = app.execute(st, "esc_account", {"name": "Blue"})
    assert a["queues"][0]["pet"] == "\u2022\u2022\u2022-PET-Team" and a["queues"][0]["noc"] == "Monday desk" and a["cpr"][0]["cpr"] == "1"
    assert app.execute(st, "esc_value", {"name": "Blue", "i": 0, "f": "pet"})["v"] == "MON-PET-Team"
    assert not app._esc_same("Ace", "Acer Inc") and not app._esc_same("The", "Therapeutics Co")
