"""Dec 19: Vendor Selector server side — the rate card file, exchange rates, the account check, and nothing new in the boot data."""
import base64
import gzip
import json
import pathlib
import sys
import time

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import streamlit_app as app  # noqa: E402


def test_the_rate_card_file_comes_with_pat_and_is_handed_over_compressed():
    r = app.execute(app.MemStore(), "vendor_rates", {})
    m = json.loads(gzip.decompress(base64.b64decode(r["b64"])))
    assert m["pk"] == 2 and m["sheets"]["Rate_Card"]["n"] == 3807 and len(m["sheets"]["Vendor_Rules"]) == 27   # compact form (RC.unpackModel)
    assert m["fxAuto"]["rates"]["EUR"] > 0                       # market rates to fall back on before the server has read them
    assert len(r["b64"]) < 160_000                               # Dec 19 (17:59): compact form, about 130 KB


def test_the_selector_and_its_rate_card_come_at_the_end_of_the_page():
    page = app.late_vendor("<html><body><script>app()</script></body></html>")
    i_app, i_rc, i_code = page.index("app()"), page.index('id="vs-rc"'), page.index('id="vs-code"')
    assert i_app < i_rc < i_code < page.index("</body>")            # after the app's own script: the app starts first
    assert "root.RC=" in page and "window.__vsReal=vsOpen" in page
    i_esc = page.index('</script><script id="ve-code">')             # Dec 23: Vendor Escalation's code right after it
    assert "</script" not in page[i_code + len('id="vs-code">'):i_esc]
    assert "</script" not in page[i_esc + len('</script><script id="ve-code">'):page.rindex("</script>")]


def test_ecb_rates_are_turned_into_usd_per_unit():
    xml = b"""<?xml version="1.0"?><gesmes:Envelope xmlns:gesmes="http://www.gesmes.org/xml/2002-08-01" xmlns="http://www.ecb.int/vocabulary/2002-08-01/eurofxref">
    <Cube><Cube time="2026-12-18"><Cube currency="USD" rate="1.08"/><Cube currency="JPY" rate="172.8"/><Cube currency="CAD" rate="1.5"/></Cube></Cube></gesmes:Envelope>"""
    date, r = app.parse_ecb(xml)
    assert date == "2026-12-18" and r["EUR"] == 1.08 and abs(r["CAD"] - 0.72) < 1e-9 and abs(r["JPY"] - 1.08 / 172.8) < 1e-9 and "USD" not in r


def test_exchange_rates_never_make_the_page_wait(monkeypatch):
    calls = []
    monkeypatch.setattr(app, "_fx_fetch", lambda: (calls.append(1), time.sleep(0.5), app.FX_STATE.update(busy=False)))
    app.FX_STATE.update(rates={}, at=0.0, busy=False, tried=0.0)
    t = time.time()
    r = app.execute(app.MemStore(), "fx_rates", {})
    assert time.time() - t < 0.2 and r["busy"] is True and r["rates"] == {}      # answered at once; the read runs in the background
    app.execute(app.MemStore(), "fx_rates", {})
    time.sleep(0.7)
    assert len(calls) == 1                                                      # one read at a time, not one per page


def test_account_only_contracts_are_checked_without_handing_out_the_real_name(monkeypatch):
    monkeypatch.setattr(app, "REAL_NAMES", app.load_real_names('{"Northwind Retail": "The Home Depot #1234"}'))
    r = app.execute(app.MemStore(), "acct_match", {"name": "Northwind Retail", "pats": ["The Home Depot", "H&M"]})
    assert r["m"] == {"The Home Depot": True, "H&M": False} and "Home Depot #1234" not in json.dumps(r)
    r = app.execute(app.MemStore(), "acct_match", {"name": "Bluebird Motors", "pats": ["The Home Depot"]})
    assert r["m"] == {"The Home Depot": False}


def test_saved_sites_are_not_sent_with_every_page():
    assert "vsite" in app.NO_MIRROR
    s = app.MemStore()
    s.put("vsite", "s1", {"acct": "northwind retail", "store": "1234", "site": {"country": "United States"}})
    rows = app.execute(s, "list", {"c": "vsite", "w": [["acct", "==", "northwind retail"]]})
    assert rows["count"] == 1


def test_the_case_keeps_the_vendor_and_the_site():
    html = (ROOT / "web" / "pet_station.html").read_text(encoding="utf-8")
    assert "'tmp','slaNa','vendor','site','esc']" in html and "CXD={vendor:null,site:null,esc:null," in html
    assert "window.__petVendor" in (ROOT / "web" / "shim.js").read_text(encoding="utf-8")


def test_the_selector_code_is_fetched_only_when_opened_so_the_page_stays_small():
    r = app.execute(app.MemStore(), "vendor_code", {})
    assert "window.__vsReal" in r["js"] and "root.RC=" in r["js"]
    html = (ROOT / "web" / "pet_station.html").read_text(encoding="utf-8")
    assert "root.RC=" not in html and "window.__petVendor('vendor_code')" in html
