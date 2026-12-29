"""PAT (PET Automation Tool): Streamlit + MongoDB (Atlas) in a single Python file.

The HTML app (web/pet_station.html) runs inside a bidirectional Streamlit component. Everything entered in it is
sent to this process, written to MongoDB, and pushed to every other open screen. There is no separate API server.

    pip install -r requirements.txt
    cp .env.example .env            # set MONGODB_PASSWORD
    streamlit run streamlit_app.py

Environment (or .env, or Streamlit secrets):
  MONGO_URI / MONGODB_URI        connection string, e.g. mongodb+srv://user:<db_password>@cluster.mongodb.net/
  MONGODB_PASSWORD               replaces <db_password> in the URI (URL-encoded for you)
  MONGO_DB / MONGODB_DB          database name (default "pet_station")
  PET_APP_PASSWORD               optional password asked before the app is shown

If MongoDB drops out the app keeps running and reconnects by itself; the browser keeps unsaved changes and resends them.
Only a configuration problem (wrong password, bad URI) falls back to memory only (nothing is saved).
"""
import base64
import concurrent.futures
import collections
import copy
import gzip
import hashlib
import hmac
import json
import os
import pathlib
import re
import tempfile
import threading
import time
import uuid
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import quote_plus

ROOT = pathlib.Path(__file__).resolve().parent
SECRET_KEYS = ("MONGO_URI", "MONGODB_URI", "MONGODB_PASSWORD", "MONGO_PASSWORD", "MONGO_DB", "MONGODB_DB", "PET_APP_PASSWORD",
               "PET_FRAGMENTS")


def use_fragments() -> bool:
    """Quick partial runs (only the app's own part of the page runs for each message) are on. PET_FRAGMENTS = "0" in the app's
    Secrets turns them off: every message then runs the whole page, a little more work on the server. (Dec 17: a reboot with a
    newer Streamlit refused messages with "The fragment with id ... does not exist anymore"; the versions are pinned since.)"""
    return str(os.environ.get("PET_FRAGMENTS", "")).strip().lower() not in ("0", "off", "false", "no")
BOOT_WAIT_S = 2.0                       # Dec 2: the first answer waits at most this long for the packed first-answer data
BOOT_STALE_S = 600                      # ... and uses a packed copy up to this old (the page fetches what changed at once)
BOOT_LIMIT = 3000                       # documents per collection sent with the first render
BOOT_TOP = {"act": 1000, "cases": 1000}  # growing collections: only the newest N (by ts) go with the first render — what the page shows
VERS_TTL = 2.0                          # seconds the change counters are served from memory before MongoDB is asked again
READ_CACHE_MAX = 200                    # cached read results (each is dropped as soon as its collection changes)
READ_CACHE_TOTAL = 30000                # documents kept in all cached answers together (Nov 25)
READ_CACHE_DOCS = 3000                  # results bigger than this are never cached (a month of history for a report)
PUSH_MAX_DOCS = 1500                    # a changed collection up to this size is sent along with the change signal
PUSH_MAX_BYTES = 1_500_000              # ... and only if it is this small as JSON (big answers made slow connections drop)
PUSH_TOTAL_BYTES = 3_000_000            # all collections sent along with one answer together
ATT_DB_BY = "a change in the database"   # Dec 23: "by" of a correction made by deleting an Absent record in MongoDB itself
ATT_WATCH_S = 120.0                     # Dec 23: seconds between two checks for attendance changed in the database itself
MSG_OLD_MS = 15 * 60_000                # Dec 23: a change older than this is not saved any more (the page gives up after 15 min too)
NO_MIRROR = {"att", "vsite", "auxlog"}  # read by the page only with a filter (always from the server): not sent with the page
                                        # (vsite, Dec 19: the Vendor Selector's saved sites, read only for the open case's account;
                                        # auxlog, Dec 29: Lunch and Break times, read only by the reports)
DOWN_GRACE = 8.0                        # seconds MongoDB may be unreachable before the page is told (short hiccups stay silent)
CHANGE_LOG = 2000                       # recent changes remembered per collection: browsers get only the changed documents
MAX_ASSET_CHARS = 14_000_000            # ~10 MB file as a base64 data URL (a MongoDB document holds 16 MB)
# Connection resilience: a dropped or briefly unreachable MongoDB connection is retried quietly instead of failing.
RETRY_BUDGET = 6.0                      # seconds one database call keeps retrying a dropped connection before reporting it
# Dec 17 (13:01, data not loading): the log showed every big read timing out after 30 s on the same Atlas node while pings
# still answered, and each "connection is back" then dropped everything already read and started all the big reads again.
# Now reads come in small batches (each round trip is quick even on a slow link), the traffic is compressed, a slow batch
# may take up to 90 s, and coming back keeps what was read (it is kept per change counter, so nothing stale is shown).
FIND_BATCH = 200
PROBE_GAP = 2.0                         # while MongoDB is unreachable, at most one reconnect attempt per this many seconds
KEEPALIVE_EVERY = 25.0                  # seconds between the background pings that keep the connection warm and detect outages
TRANSIENT_NAMES = {"AutoReconnect", "NetworkTimeout", "ConnectionFailure", "ServerSelectionTimeoutError", "NotPrimaryError",
                   "NotMasterError", "WaitQueueTimeoutError", "ExecutionTimeout", "WTimeoutError", "ConnectionResetError",
                   "ConnectionRefusedError", "BrokenPipeError", "TimeoutError", "socket.timeout"}
TRANSIENT_CODES = {6, 7, 89, 91, 189, 262, 9001, 10107, 11600, 11602, 13435, 13436, 50, 64}


def is_transient(ex: BaseException) -> bool:
    """True for errors that mean "the connection dropped / the server is switching over": safe to retry."""
    if any(c.__name__ in TRANSIENT_NAMES for c in type(ex).__mro__):
        return True
    try:
        if ex.has_error_label("RetryableWriteError") or ex.has_error_label("TransientTransactionError"):  # type: ignore[attr-defined]
            return True
    except Exception:  # noqa: BLE001
        pass
    code = getattr(ex, "code", None)
    return isinstance(code, int) and code in TRANSIENT_CODES


class DbDown(Exception):
    """MongoDB is unreachable right now; the browser keeps the change and sends it again."""

COLL_RE = re.compile(r"^[A-Za-z0-9_\-]{1,100}$")
DOCID_RE = re.compile(r"^[A-Za-z0-9_.\-~:@+]{1,200}$")
FIELD_RE = re.compile(r"^[A-Za-z0-9_.]{1,100}$")


# Pseudonym -> real account name. The app and the database only ever hold pseudonyms; the real names come from
# Streamlit secrets (ACCOUNT_REAL_NAMES, a table or a JSON string) or the environment, and are handed to the browser
# only for the accounts in a report that is being extracted.
REAL_NAMES: Dict[str, str] = {}


def _acct_key(v: Any) -> str:
    return re.sub(r"\s+", " ", str(v or "")).strip().lower()


def load_real_names(raw: Any) -> Dict[str, str]:
    """Accept a mapping, a JSON object string, or lines of `pseudonym = real name` / `pseudonym,real name`."""
    import json

    if raw is None or raw == "":
        return {}
    if isinstance(raw, str):
        txt = raw.strip()
        try:
            raw = json.loads(txt)
        except ValueError:
            raw = {}
            for line in txt.splitlines():
                m = re.split(r"\s*[=,\t]\s*", line.strip(), maxsplit=1)
                if len(m) == 2 and m[0] and m[1]:
                    raw[m[0]] = m[1]
    try:
        items = dict(raw).items()
    except (TypeError, ValueError):
        return {}
    return {_acct_key(k): str(v).strip() for k, v in items if _acct_key(k) and str(v).strip()}


def real_names_for(names: Any) -> Dict[str, Any]:
    names = [str(n) for n in names][:2000] if isinstance(names, list) else []
    out, missing = {}, []
    for n in names:
        r = REAL_NAMES.get(_acct_key(n))
        if r:
            out[n] = r
        else:
            missing.append(n)
    return {"configured": bool(REAL_NAMES), "map": out, "missing": missing}


# Downloadable templates live in the repo (templates/). The Template button reads the file from here every time,
# so replacing the file on GitHub and redeploying is all that is needed to change the template.
TEMPLATE_FILES = {"shift": "PET_Shift_Schedule_Template.xlsx"}


def read_template(name: Any) -> Dict[str, Any]:
    fn = TEMPLATE_FILES.get(str(name or "shift"))
    if not fn:
        return {"missing": True}
    p = pathlib.Path(__file__).resolve().parent / "templates" / fn
    try:
        return {"name": fn, "b64": base64.b64encode(p.read_bytes()).decode("ascii")}
    except OSError:
        return {"missing": True}


# Dec 19: Vendor Selector. The rate card that comes with PAT (data/vendor_rate_card.json.gz, made from the FY27 rate card
# workbook) is handed to the pop-up only when someone opens it; a rate card a manager imports is kept in the database
# instead (asset + config/vendorRates). Exchange rates come from the European Central Bank's daily reference rates, read
# in the background every few hours (a page asking for them never waits for the internet). Account-only contracts are
# checked here against the real account names (secrets): the page only ever gets yes / no.
VENDOR_FILE = pathlib.Path(__file__).resolve().parent / "data" / "vendor_rate_card.json.gz"
_VENDOR_B64: Dict[str, Any] = {}
FX_URL = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml"
FX_TTL = 6 * 3600
FX_STATE: Dict[str, Any] = {"rates": {}, "date": "", "at": 0.0, "busy": False, "tried": 0.0, "err": ""}
_FX_LOCK = threading.Lock()


VENDOR_JS = pathlib.Path(__file__).resolve().parent / "web" / "vendor_selector.js"
ESC_JS = pathlib.Path(__file__).resolve().parent / "web" / "escalation.js"      # Dec 23: Vendor Escalation (code only, no contacts)
_VENDOR_JS: Dict[str, Any] = {}


def vendor_code() -> Dict[str, Any]:
    """The Vendor Selector's code, fetched by the page the first time someone opens it (the page itself stays small)."""
    try:
        st = VENDOR_JS.stat()
        key = (st.st_mtime, st.st_size)
        if _VENDOR_JS.get("key") != key:
            _VENDOR_JS.update(key=key, js=VENDOR_JS.read_text(encoding="utf-8"))
        return {"js": _VENDOR_JS["js"]}
    except OSError:
        return {"missing": True}


def vendor_rates() -> Dict[str, Any]:
    try:
        st = VENDOR_FILE.stat()
        key = (st.st_mtime, st.st_size)
        if _VENDOR_B64.get("key") != key:
            _VENDOR_B64.update(key=key, b64=base64.b64encode(VENDOR_FILE.read_bytes()).decode("ascii"))
        return {"b64": _VENDOR_B64["b64"], "name": VENDOR_FILE.name}
    except OSError:
        return {"missing": True}


def parse_ecb(xml_bytes: bytes) -> Tuple[str, Dict[str, float]]:
    """ECB daily XML (1 EUR = x currency) -> (date, {currency: USD per 1 unit})."""
    import xml.etree.ElementTree as ET
    root = ET.fromstring(xml_bytes)
    date, per_eur = "", {}
    for el in root.iter():
        if el.get("time"):
            date = el.get("time") or date
        cur, rate = el.get("currency"), el.get("rate")
        if cur and rate:
            try:
                per_eur[cur.upper()] = float(rate)
            except ValueError:
                pass
    usd = per_eur.get("USD")
    if not usd:
        return date, {}
    out = {k: round(usd / v, 8) for k, v in per_eur.items() if k != "USD" and v > 0}
    out["EUR"] = round(usd, 8)
    return date, out


def _fx_fetch() -> None:
    try:
        import ssl
        import urllib.request
        try:
            import certifi
            ctx = ssl.create_default_context(cafile=certifi.where())
        except Exception:  # noqa: BLE001
            ctx = ssl.create_default_context()
        req = urllib.request.Request(FX_URL, headers={"User-Agent": "PAT vendor selector"})
        with urllib.request.urlopen(req, timeout=12, context=ctx) as r:
            date, rates = parse_ecb(r.read(2_000_000))
        if not rates:
            raise ValueError("no rates in the answer")
        with _FX_LOCK:
            FX_STATE.update(rates=rates, date=date, at=time.time(), err="")
        log_line(f"Exchange rates updated (ECB {date}, {len(rates)} currencies)")
    except Exception as ex:  # noqa: BLE001  the page keeps the last rates it has (or the ones in the rate card file)
        with _FX_LOCK:
            FX_STATE["err"] = str(ex)[:200]
        log_line(f"Exchange rates could not be read: {mask_secrets(str(ex))[:200]}")
    finally:
        with _FX_LOCK:
            FX_STATE["busy"] = False


def fx_rates() -> Dict[str, Any]:
    now = time.time()
    with _FX_LOCK:
        stale = now - FX_STATE["at"] > FX_TTL
        start = stale and not FX_STATE["busy"] and now - FX_STATE["tried"] > 300
        if start:
            FX_STATE["busy"] = True
            FX_STATE["tried"] = now
        out = {"rates": dict(FX_STATE["rates"]), "date": FX_STATE["date"], "busy": FX_STATE["busy"],
               "source": "European Central Bank reference rates", "fetched": int(FX_STATE["at"] * 1000)}
    if start:
        threading.Thread(target=_fx_fetch, name="pet-fx", daemon=True).start()
    return out


def _norm_name(s: Any) -> str:
    t = re.sub(r"[^a-z0-9]+", " ", str(s or "").lower()).strip()
    return re.sub(r"^the ", "", t)


def acct_match(name: Any, pats: Any) -> Dict[str, Any]:
    real = REAL_NAMES.get(_acct_key(name), "")
    hay = [_norm_name(real), _norm_name(name)]
    out = {}
    for p in (pats if isinstance(pats, list) else [])[:50]:
        k = _norm_name(p)
        out[str(p)] = bool(k) and any(k in h for h in hay if h)
    return {"configured": bool(REAL_NAMES), "m": out}


def esc_code() -> Dict[str, Any]:
    """The Vendor Escalation pop-up's code (normally already at the end of the page)."""
    try:
        return {"js": ESC_JS.read_text(encoding="utf-8")}
    except OSError:
        return {"missing": True}


# Dec 23: Vendor Escalation. The contacts (each vendor's own people, Vendor Management team and its schedule, supply chain, order
# management, after-hours ...) come from the workbook a manager imports in Settings -> Timezone and Data. They are kept in the
# database only (private document "esc"), never in the repo or in the page's code; a page gets them when the pop-up is opened.
# Account sheets: the app and the database only ever hold pseudonyms. A row is stored under the pseudonym(s) of its account
# (Streamlit secret ACCOUNT_REAL_NAMES); a row whose account is not there is not stored. Where a queue or an address contains the
# customer's name, that part is stored encrypted with the real name from the secret, shown as "•••", and put back only when
# someone copies it or a manager downloads the workbook.
ESC_SHEETS = ("vend", "vm", "team", "sc", "om", "flows", "apjooh", "emeaooh", "apjc", "carriers", "special", "msmdir")
ESC_ACCT = ("queues", "msmown", "mcd")
_ESC_CACHE: Dict[str, Any] = {}
_ESC_GEN = {"the", "and", "of", "for", "inc", "llc", "ltd", "corp", "corporation", "company", "co", "group", "services", "service",
            "lp", "plc", "sa", "ag", "gmbh", "insurance", "investors", "industries", "account", "holdings", "international",
            "global", "state", "government", "office", "planning", "research", "only", "io", "solution", "support", "store"}


def _esc_row(r: Dict[str, Any]) -> Dict[str, Any]:
    out: Dict[str, Any] = {}
    for k, v in list(r.items())[:40]:
        k = str(k)
        if not re.match(r"^[a-z0-9_]{1,14}$", k) or v is None or v == "":
            continue
        if isinstance(v, bool) or isinstance(v, (int, float)):
            out[k] = v
        elif isinstance(v, list):
            out[k] = [str(x)[:120] for x in v[:31]]
        else:
            out[k] = str(v)[:900]
    return out


def _esc_words(s: Any) -> List[str]:
    """The words that identify an account: 'The Garden Barn #1234' -> ['garden', 'barn']."""
    t = re.sub(r"['\u2019]", "", str(s or "").lower())
    return [w for w in re.findall(r"[a-z0-9&]+", t) if not w.isdigit() and w not in _ESC_GEN and len(w) > 1]


def _esc_same(sheet: str, real: str) -> bool:
    b = "".join(_esc_words(real))
    if not b:
        return False
    parts = [re.sub(r"\([^)]*\)", " ", sheet)] + re.split(r"[/\n]", re.sub(r"\([^)]*\)", " ", sheet)) + re.findall(r"\(([^)]*)\)", sheet)
    for p in parts:
        a = "".join(_esc_words(p))                     # (three letters: a short form, the first three of a longer name, or "A&B")
        if a and (a == b or (len(a) >= 4 and a in b) or (len(b) >= 4 and b in a) or (len(a) == 3 and b.startswith(a) and ("&" in a or len(b) >= 8))):
            return True
    return False


def _esc_keys(sheet: Any) -> List[str]:
    """The pseudonyms of an account named in the workbook (the workbook may also use the pseudonym itself)."""
    k = _acct_key(sheet)
    if k in REAL_NAMES:
        return [k]
    return [p for p, real in REAL_NAMES.items() if _esc_same(str(sheet or ""), real)][:60]


def _esc_xor(data: bytes, real: str) -> bytes:
    out, n = bytearray(), 0
    while len(out) < len(data):
        out += hmac.new(("pat-esc|" + real).encode("utf-8"), str(n).encode("ascii"), "sha256").digest()
        n += 1
    return bytes(a ^ b for a, b in zip(data, out))


def _esc_hide(v: Any, words: List[str], real: str) -> Any:
    if not isinstance(v, str):
        return v
    for w in sorted(set(words), key=len, reverse=True):
        body = "['\u2019]?".join(re.escape(c) for c in w)
        rx = re.compile(body if len(w) >= 5 else r"(?<![A-Za-z0-9])" + body + r"(?![A-Za-z0-9])", re.I)
        v = "".join(p if p.startswith("\u27e6") else rx.sub(
            lambda m: "\u27e6" + base64.urlsafe_b64encode(_esc_xor(m.group(0).encode("utf-8"), real)).decode("ascii") + "\u27e7", p)
            for p in re.split("(\u27e6[^\u27e7]*\u27e7)", v))
    return v


def _esc_open(v: Any, real: str) -> Any:
    if not isinstance(v, str) or "\u27e6" not in v:
        return v

    def back(m):
        try:
            return _esc_xor(base64.urlsafe_b64decode(m.group(1)), real).decode("utf-8")
        except Exception:  # noqa: BLE001
            return "\u2022\u2022\u2022"
    return re.sub("\u27e6([^\u27e7]*)\u27e7", back, v)


def _esc_veil(v: Any) -> Any:
    if not isinstance(v, str) or "\u27e6" not in v:
        return v
    return re.sub("(?:\u27e6[^\u27e7]*\u27e7[ _-]?)+(?=\u27e6)|\u27e6[^\u27e7]*\u27e7", lambda m: "" if m.group(0)[-1] != "\u27e7" or m.string[m.end():m.end() + 1] == "\u27e6" else "\u2022\u2022\u2022", v)


def esc_load(store: Any) -> Dict[str, Any]:
    ts = (store.get("config", "esc") or {}).get("ts") or 0
    if ts and _ESC_CACHE.get("ts") == ts and _ESC_CACHE.get("store") is store:
        return _ESC_CACHE["doc"]
    doc = store.private_get("esc") or {}
    if ts and doc.get("ts") == ts:
        _ESC_CACHE.update(ts=ts, store=store, doc=doc)
    return doc


def esc_put(store: Any, a: Dict[str, Any]) -> Dict[str, Any]:
    pack = a.get("pack")
    if not isinstance(pack, dict) or not pack:
        raise ApiError("invalid_argument", "The workbook has no sheets PAT can use")
    if len(json.dumps(pack, default=str)) > 3_000_000:
        raise ApiError("too_large", "The workbook is too large")
    skipped: List[str] = []
    with _doc_lock("_private", "esc"):
        new = dict((store.private_get("esc") or {}).get("pack") or {})
        for k in ESC_SHEETS + ESC_ACCT:
            if not isinstance(pack.get(k), list):
                continue                                            # a sheet that is not in the file stays as it is
            rows = []
            for r in pack[k][:5000]:
                if not isinstance(r, dict):
                    continue
                r = _esc_row(r)
                who = r.pop("acct", "")
                if who or k in ESC_ACCT:
                    keys = _esc_keys(who)
                    if not keys:
                        if who and who not in skipped:
                            skipped.append(who)
                        continue
                    real = REAL_NAMES[keys[0]]
                    words = _esc_words(real) + [w for w in _esc_words(who) if len(w) >= 3]
                    words += [w[:3] for w in words if len(w) >= 8 and w[:3] not in _ESC_GEN]      # the short form in a queue's name
                    r = {f: _esc_hide(v, words, real) for f, v in r.items()}
                    r["acct"] = keys
                rows.append(r)
            new[k] = rows
        if isinstance(pack.get("months"), dict):                    # a month in the file replaces that month; the others stay
            months = dict(new.get("months") or {})
            for ym, m in pack["months"].items():
                if re.match(r"^20\d\d-(0[1-9]|1[0-2])$", str(ym)) and isinstance(m, dict):
                    months[str(ym)] = {str(n)[:80]: {str(d): str(v)[:20] for d, v in x.items() if str(d).isdigit() and v}
                                       for n, x in list(m.items())[:200] if isinstance(x, dict)}
            new["months"] = {ym: months[ym] for ym in sorted(months)[-24:]}
        ts = now_ms()
        doc = {"v": 1, "ts": ts, "by": str(a.get("by") or "")[:80], "name": str(a.get("name") or "")[:200], "pack": new}
        store.private_put("esc", doc)
        mx = new.get("vend") or []                                   # each vendor's own contacts
        n = {"rows": len(mx), "vendors": len({str(r.get("vendor", "")).lower() for r in mx}),
             "levels": max([int(r.get("level") or 0) for r in mx] or [0]), "team": len(new.get("team") or []),
             "months": sorted((new.get("months") or {}).keys())}
        store.put("config", "esc", {"ts": ts, "by": doc["by"], "name": doc["name"], "n": n})     # every open page notices it
    log_line(f"Vendor escalation workbook imported: {n['rows']} contacts of {n['vendors']} vendor(s), {n['team']} people in the Vendor Management team"
             + (f", {len(skipped)} account(s) without a pseudonym not stored" if skipped else ""))
    return {"ts": ts, "n": n, "skipped": skipped, "names": bool(REAL_NAMES)}


def esc_get(store: Any) -> Dict[str, Any]:
    doc = esc_load(store)
    p = doc.get("pack") or {}
    pub = {k: [r for r in p.get(k) or [] if not r.get("acct")] for k in ESC_SHEETS if k != "msmdir"}
    pub["months"] = p.get("months") or {}
    acct = any(p.get(k) for k in ESC_ACCT) or any(r.get("acct") for r in p.get("special") or [])
    return {"ts": doc.get("ts") or 0, "by": doc.get("by") or "", "name": doc.get("name") or "", "acct": acct, "pack": pub,
            "rows": {k: len(p.get(k) or []) for k in ESC_SHEETS + ESC_ACCT}}


def _person(s: Any) -> List[str]:
    return re.findall(r"[a-z]+", re.sub(r"\([^)]*\)", " ", str(s or "")).replace(".", "").lower())


def _same_person(a: List[str], b: List[str]) -> bool:
    if not a or not b:
        return False
    if "".join(sorted(a)) == "".join(sorted(b)):
        return True
    return a[-1] == b[-1] and len(a[-1]) > 2 and a[0][:3] == b[0][:3]      # Zach Zahler / Zachary Zahler


def _esc_acct_rows(store: Any, name: Any) -> Dict[str, List[Dict[str, Any]]]:
    p, key = esc_load(store).get("pack") or {}, _acct_key(name)
    return {k: [r for r in p.get(k) or [] if key and key in (r.get("acct") or [])] for k in ESC_ACCT + ("special",)}


def esc_account(store: Any, name: Any) -> Dict[str, Any]:
    """What the workbook says about the open case's account, by its pseudonym; the customer's name is never in the answer."""
    rows = _esc_acct_rows(store, name)
    book = [(_person(d.get("n")), d) for d in (esc_load(store).get("pack") or {}).get("msmdir") or []]
    people = []
    for r in rows["msmown"]:
        for f, label in (("cxm", "Primary CXM"), ("msm1", "Primary MSM"), ("msm2", "Secondary MSM"), ("sme1", "Primary SME (MCS)"),
                         ("sme2", "Secondary SME (MCS)"), ("cp", "CP Lead (MPS)")):
            for one in re.split(r",|/", str(r.get(f) or "")):
                one = one.strip()
                if not one or re.match(r"^(not (applicable|assigned)|n/?a|tbd)\b", one, re.I):
                    continue
                d = next((x for k, x in book if _same_person(k, _person(one))), {})
                x = {"role": label, "n": one, "phone": d.get("phone", ""), "email": d.get("email", ""), "tag": _esc_veil(r.get("tag") or "")}
                if x not in people:
                    people.append(x)
    shown = lambda r: {k: _esc_veil(v) for k, v in r.items() if k != "acct"}  # noqa: E731
    hid = lambda r: [k for k, v in r.items() if isinstance(v, str) and "\u27e6" in v]  # noqa: E731
    return {"names": bool(REAL_NAMES), "queues": [dict(shown(r), hid=hid(r)) for r in rows["queues"]], "people": people,
            "cpr": [{"state": r.get("state"), "cpr": r.get("cpr")} for r in rows["mcd"]], "special": [shown(r) for r in rows["special"]]}


def esc_value(store: Any, name: Any, i: Any, f: Any) -> Dict[str, Any]:
    """One queue name or address in full, only when someone presses Copy."""
    try:
        r = _esc_acct_rows(store, name)["queues"][int(i)]
        return {"v": _esc_open(r.get(str(f)) or "", REAL_NAMES.get(r["acct"][0], ""))}
    except (IndexError, TypeError, ValueError, KeyError):
        return {"v": ""}


def esc_full(store: Any) -> Dict[str, Any]:
    """The whole workbook for a manager's "Download current": account rows with the real names, like an extracted report."""
    p, out = esc_load(store).get("pack") or {}, {}
    for k in ESC_SHEETS + ESC_ACCT:
        rows = []
        for r in p.get(k) or []:
            if r.get("acct"):
                real = REAL_NAMES.get(r["acct"][0], "")
                r = {**{f: _esc_open(v, real) for f, v in r.items() if f != "acct"}, "acct": real or r["acct"][0]}
            rows.append(r)
        out[k] = rows
    out["months"] = p.get("months") or {}
    return {"pack": out}


def json_safe(o: Any) -> Any:
    """Nov 20: the answer handed to the app's frame must be valid JSON. A value that is not (a date object or "not a
    number" in a stored document) made Streamlit fail while drawing the frame: the frame disappeared (white screen) and
    came back reloaded, showing an older copy. Valid answers pass through untouched; others are cleaned."""
    try:
        json.dumps(o, allow_nan=False, separators=(",", ":"))
        return o
    except (TypeError, ValueError, OverflowError):
        return _json_clean(o)


def _json_clean(o: Any) -> Any:
    import math
    if o is None or isinstance(o, (str, bool, int)):
        return o
    if isinstance(o, float):
        return o if math.isfinite(o) else None
    if isinstance(o, dict):
        return {str(k): _json_clean(v) for k, v in o.items()}
    if isinstance(o, (list, tuple, set)):
        return [_json_clean(v) for v in o]
    ts = getattr(o, "timestamp", None)
    if callable(ts):
        try:
            return int(ts() * 1000)
        except Exception:  # noqa: BLE001
            pass
    return str(o)


def now_ms() -> int:
    return int(time.time() * 1000)


# ============================================================================= configuration
def load_env_file() -> None:
    """Read ROOT/.env (KEY=VALUE lines) without overriding variables that are already set."""
    try:
        from dotenv import load_dotenv
        load_dotenv(ROOT / ".env")
        return
    except ImportError:
        pass
    f = ROOT / ".env"
    if f.exists():
        for line in f.read_text(encoding="utf-8").splitlines():
            line = line.split("#", 1)[0].strip() if not line.lstrip().startswith("#") else ""
            if "=" in line:
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


def mongo_settings() -> Tuple[str, str, Optional[str]]:
    """Return (uri, database, problem). `<db_password>` in the URI is filled from MONGODB_PASSWORD."""
    def env(*names: str) -> str:
        for n in names:
            v = os.environ.get(n, "").strip()
            if v:
                return v
        return ""

    uri = env("MONGO_URI", "MONGODB_URI") or "mongodb://localhost:27017"
    db = env("MONGO_DB", "MONGODB_DB") or "pet_station"
    problem = None
    if "<db_password>" in uri:
        pw = env("MONGODB_PASSWORD", "MONGO_PASSWORD")
        if pw:
            uri = uri.replace("<db_password>", quote_plus(pw))
        else:
            problem = "MONGODB_PASSWORD is not set: the connection string still contains <db_password>."
    return uri, db, problem


# ============================================================================= storage
WHERE_OPS = {"==", ">=", "<=", ">", "<"}


def _where(raw: Any) -> Optional[List[Tuple[str, str, Any]]]:
    """Simple filters from the browser: [[field, op, value], ...] with == >= <= > < (e.g. one case's history)."""
    if not raw:
        return None
    out = []
    for w in raw if isinstance(raw, list) else []:
        if not isinstance(w, (list, tuple)) or len(w) != 3 or w[1] not in WHERE_OPS or not FIELD_RE.match(str(w[0])):
            raise ApiError("invalid_argument", "Invalid filter")
        if not isinstance(w[2], (str, int, float, bool)) and w[2] is not None:
            raise ApiError("invalid_argument", "Invalid filter value")
        out.append((str(w[0]), w[1], w[2]))
    return out[:5] or None


def _match(d: Dict[str, Any], where: Optional[List[Any]]) -> bool:
    for f, op, v in where or []:
        x = d.get(f)
        try:
            if op == "==" and x != v or op == ">=" and not (x is not None and x >= v) or op == "<=" and not (x is not None and x <= v) \
                    or op == ">" and not (x is not None and x > v) or op == "<" and not (x is not None and x < v):
                return False
        except TypeError:
            return False
    return True


class MemStore:
    """Process-local store (lost on restart). Used only when MongoDB cannot be reached."""

    kind = "memory"

    def __init__(self) -> None:
        self.lock = threading.RLock()
        self.docs: Dict[str, Dict[str, Dict[str, Any]]] = {}
        self.ver: Dict[str, int] = {}
        self.assets: Dict[str, Dict[str, Any]] = {}
        self.changes: Dict[str, Any] = {}        # collection -> deque of (version, document id): what each change touched

    def _log_change(self, c: str, v: int, i: Optional[str]) -> None:
        dq = self.changes.get(c)
        if dq is None:
            dq = self.changes[c] = collections.deque(maxlen=CHANGE_LOG)
        dq.append((int(v), i))

    def changed_since(self, c: str, v: int, cur: int) -> Optional[List[str]]:
        """Ids of the documents changed after version v up to cur, or None if that is not fully known (send it all)."""
        if cur <= v:
            return []
        dq = self.changes.get(c)
        if not dq:
            return None
        with self.lock:
            items = [x for x in list(dq) if v < x[0] <= cur]
        got = {x[0] for x in items}
        if any(n not in got for n in range(v + 1, cur + 1)) or any(x[1] is None for x in items):
            return None
        return list(dict.fromkeys(x[1] for x in items))

    def describe(self) -> str:
        return "in-memory (NOT persistent)"

    def versions(self) -> Dict[str, int]:
        with self.lock:
            return dict(self.ver)

    def version(self, c: str) -> int:
        return self.ver.get(c, 0)

    def _bump(self, c: str, i: Optional[str] = None) -> None:
        self.ver[c] = self.ver.get(c, 0) + 1
        self._log_change(c, self.ver[c], i)

    def get(self, c: str, i: str) -> Optional[Dict[str, Any]]:
        with self.lock:
            d = self.docs.get(c, {}).get(i)
            return copy.deepcopy(d) if d is not None else None

    def fresh(self, c: str, i: str) -> Optional[Dict[str, Any]]:
        return self.get(c, i)

    def get_many(self, c: str, ids: List[str]) -> Dict[str, Optional[Dict[str, Any]]]:
        """Several documents of one collection by id (None for a deleted one)."""
        return {i: self.get(c, i) for i in ids}

    def put(self, c: str, i: str, doc: Dict[str, Any]) -> None:
        with self.lock:
            self.docs.setdefault(c, {})[i] = dict(doc, _updated=now_ms())
            self._bump(c, i)

    def patch(self, c: str, i: str, fields: Dict[str, Any]) -> bool:
        with self.lock:
            d = self.docs.get(c, {}).get(i)
            if d is None:
                return False
            for k, v in fields.items():          # dotted keys are paths, like MongoDB $set
                t = d
                keys = k.split(".")
                for p in keys[:-1]:
                    if not isinstance(t.get(p), dict):
                        t[p] = {}
                    t = t[p]
                t[keys[-1]] = v
            d["_updated"] = now_ms()
            self._bump(c, i)
            return True

    def delete(self, c: str, i: str) -> None:
        with self.lock:
            if self.docs.get(c, {}).pop(i, None) is not None:
                self._bump(c, i)

    def list(self, c: str, order_by: Optional[str], desc: bool, limit: int, where: Optional[List[Any]] = None) -> List[Tuple[str, Dict[str, Any]]]:
        with self.lock:
            rows = [(i, copy.deepcopy(d)) for i, d in self.docs.get(c, {}).items() if _match(d, where)]
        if order_by:
            def key(r):
                v = r[1].get(order_by)
                return (v is None, v if isinstance(v, (int, float)) else str(v))
            try:
                rows.sort(key=key, reverse=desc)
            except TypeError:
                rows.sort(key=lambda r: str(r[1].get(order_by)), reverse=desc)
        return rows[:limit] if limit else rows

    def private_get(self, i: str) -> Optional[Dict[str, Any]]:
        with self.lock:
            d = getattr(self, "_private", {}).get(i)
            return copy.deepcopy(d) if d is not None else None

    def private_put(self, i: str, doc: Dict[str, Any]) -> None:
        with self.lock:
            if not hasattr(self, "_private"):
                self._private: Dict[str, Dict[str, Any]] = {}
            self._private[i] = copy.deepcopy(doc)

    def asset_put(self, name: str, ctype: str, data: str) -> Dict[str, Any]:
        with self.lock:
            aid = uuid.uuid4().hex
            self.assets[aid] = {"name": name, "type": ctype, "data": data}
            return {"id": aid, "filename": name, "contentType": ctype, "sizeBytes": len(data)}

    def asset_get(self, aid: str) -> Optional[Dict[str, Any]]:
        a = self.assets.get(aid)
        return dict(a, id=aid) if a else None

    def counts(self) -> Dict[str, int]:
        return {c: len(d) for c, d in self.docs.items()}

    def snapshot(self) -> Dict[str, Any]:
        """Everything saved so far, sent with the first page render so the dashboard fills instantly."""
        with self.lock:
            out = {}
            for c, docs in self.docs.items():
                items = list(docs.items())
                top = BOOT_TOP.get(c)
                if top and len(items) > top:
                    items = sorted(items, key=lambda kv: (kv[1].get("ts") or 0) if isinstance(kv[1].get("ts"), (int, float)) else 0, reverse=True)[:top]
                out[c] = {"version": self.version(c), "docs": {i: {k: v for k, v in d.items() if k != "_updated"} for i, d in items}}
                if top and len(docs) > top:
                    out[c]["top"] = {"ob": "ts", "n": top}
            return out


    def snapshot_one(self, c: str) -> Dict[str, Any]:
        """One collection, in the same shape as snapshot(): sent to browsers that hold an older version of it."""
        with self.lock:
            docs = self.docs.get(c, {})
            return {"version": self.version(c), "docs": {i: {k: v for k, v in d.items() if k != "_updated"} for i, d in docs.items()}}


class MongoStore(MemStore):
    """MongoDB / Atlas store. One MongoDB collection per app collection, plus `_meta` (change counters) and `_assets`."""

    kind = "mongodb"

    def __init__(self, uri: str, dbname: str) -> None:
        from pymongo import MongoClient

        # Connection hardening: automatic retry of reads/writes after a dropped connection, idle sockets recycled before
        # Atlas closes them, bounded timeouts so nothing hangs, a small always-open pool so the first call never waits.
        opts: Dict[str, Any] = {}
        defaults = {"serverSelectionTimeoutMS": 5000, "connectTimeoutMS": 8000, "socketTimeoutMS": 90000,
                    "maxIdleTimeMS": 60000, "compressors": "zlib", "retryWrites": True, "retryReads": True, "maxPoolSize": 50, "minPoolSize": 1,
                    "heartbeatFrequencyMS": 10000, "waitQueueTimeoutMS": 20000, "appname": "pet-station"}
        low = uri.lower()
        for k, v in defaults.items():                # options written in the connection string win
            if k.lower() + "=" not in low:
                opts[k] = v
        if uri.startswith("mongodb+srv://") or "mongodb.net" in uri:
            try:                                  # Atlas needs TLS; certifi avoids CERTIFICATE_VERIFY_FAILED on some machines
                import certifi
                opts["tlsCAFile"] = certifi.where()
            except ImportError:
                pass
        self.lock = threading.RLock()
        self.uri, self.dbname = uri, dbname
        try:
            self.client = MongoClient(uri, **opts)
        except Exception as ex:  # noqa: BLE001
            # Dec 17: a newer pymongo can refuse a tuning option (the Dec 17 restart installed pymongo 4.20 on Python 3.14);
            # then connect with only what is needed (timeouts and Atlas TLS) instead of falling back to memory (no data)
            log_line(f"MongoDB client options refused ({ex.__class__.__name__}: {mask_secrets(str(ex))[:200]}) - retrying with basic options")
            basic = {k: v for k, v in opts.items() if k in ("serverSelectionTimeoutMS", "connectTimeoutMS", "tlsCAFile")}
            self.client = MongoClient(uri, **basic)
        self.down_since: Optional[float] = None   # set while MongoDB is unreachable; cleared by the first success
        self.last_error: Optional[str] = None
        self._probe_at = 0.0
        self.recovered = 0                        # number of times the connection came back by itself
        self.db = self.client[dbname]
        self.meta, self.c_assets = self.db["_meta"], self.db["_assets"]
        self._indexed: set = set()
        # Speed: the change counters and the last read of each collection are kept in memory, so the quiet check every
        # browser makes about once a second and a re-read of unchanged data never wait for MongoDB. Every write made
        # through this app updates the counters at once; they are also re-read from MongoDB every VERS_TTL seconds.
        self._vers: Optional[Dict[str, int]] = None
        self._vers_at = 0.0
        self._vers_busy = False
        self._reads: Dict[Any, Tuple[int, Any]] = {}
        self._snap: Optional[Tuple[Any, Any]] = None
        self.changes: Dict[str, Any] = {}        # collection -> recent (version, document id) changes made through this app
        self._vpend: Dict[str, int] = {}          # Dec 3: counters still to be saved to MongoDB (background)
        self._att_own: Dict[str, float] = {}      # Dec 23: attendance records the app wrote itself since the last check
        self._vev = threading.Event()
        self._first_ping()
        threading.Thread(target=self._vers_saver, name="pet-mongo-counters", daemon=True).start()
        self._keepalive = threading.Thread(target=self._keepalive_loop, name="pet-mongo-keepalive", daemon=True)
        self._keepalive.start()

    # ---------------------------------------------------------------- connection resilience
    def _first_ping(self) -> None:
        """Check the connection at start. A wrong password raises (nothing to retry); a network problem does not:
        the store starts in "reconnecting" mode and recovers by itself as soon as MongoDB answers."""
        for delay in (0.0, 0.5, 1.5):
            if delay:
                time.sleep(delay)
            try:
                self.client.admin.command("ping")
                self._ok()
                return
            except Exception as ex:  # noqa: BLE001
                if not is_transient(ex):
                    raise
                self._fail(ex)

    def _ok(self) -> None:
        if self.down_since is not None:
            self.recovered += 1
            log_line("MongoDB connection is back")
            with self.lock:                        # data may have changed meanwhile: the change counters are read again at once
                self._vers_at = 0.0                # (Dec 17: what was already read is kept; it is tied to its counter, so a
                                                   # changed collection is read again, an unchanged one is not)
        self.down_since, self.last_error = None, None

    def _fail(self, ex: BaseException) -> None:
        if self.down_since is None:
            self.down_since = time.monotonic()
            log_line(f"MongoDB not answering: {ex.__class__.__name__}: {mask_secrets(str(ex))[:200]}")   # Dec 17: in the app's log
        self.last_error = f"{ex.__class__.__name__}: {str(ex)[:160]}"

    def _run(self, fn):
        """Run one database call. A dropped connection is retried with a short back-off (all writes here are
        idempotent: replace/$set/delete by id). While MongoDB is down, calls fail fast (one probe every PROBE_GAP s)
        so the page never stalls; the browser keeps unsaved changes and sends them again."""
        now = time.monotonic()
        if self.down_since is not None:
            if now - self._probe_at < PROBE_GAP:
                raise DbDown(self.last_error or "MongoDB unreachable")
            self._probe_at = now
            budget = 0.0                           # a single attempt while down
        else:
            budget = RETRY_BUDGET
        t0, delay = now, 0.15
        while True:
            try:
                out = fn()
                self._ok()
                return out
            except Exception as ex:  # noqa: BLE001
                if not is_transient(ex):
                    raise
                self._fail(ex)
                if time.monotonic() - t0 + delay > budget:
                    self._probe_at = time.monotonic()
                    raise DbDown(self.last_error or "MongoDB unreachable") from ex
                time.sleep(delay)
                delay = min(delay * 2, 1.5)

    def _keepalive_loop(self) -> None:
        while True:
            time.sleep(KEEPALIVE_EVERY if self.down_since is None else PROBE_GAP)
            try:
                self.client.admin.command("ping")
                self._ok()
            except Exception as ex:  # noqa: BLE001
                if is_transient(ex):
                    self._fail(ex)

    def is_down(self) -> bool:
        """True once MongoDB has been unreachable for longer than DOWN_GRACE (a short hiccup is retried quietly)."""
        ds = self.down_since
        return ds is not None and time.monotonic() - ds > DOWN_GRACE

    def problem(self) -> Optional[str]:
        if not self.is_down():
            return None
        return ("MongoDB is not answering right now — reconnecting automatically. Changes are kept in the browser and "
                f"saved as soon as the connection is back. ({self.last_error or ''})")

    def describe(self) -> str:
        host = self.uri.split("@")[-1].split("?")[0].rstrip("/")
        return f"MongoDB · {host} · db '{self.dbname}'"

    def versions(self) -> Dict[str, int]:
        # Dec 6 (speed): once known, the counters are always answered from memory at once. Our own saves move them in memory
        # straight away (Dec 3); MongoDB is asked again every VERS_TTL only to notice writes made outside this app (the
        # IM•LOGIC bridge), and that is done by ONE background refresh while requests keep going. Before, every request
        # after the 2 s had passed waited for its own database round trip first (several at once on a busy moment).
        with self.lock:
            if self._vers is not None:
                if time.monotonic() - self._vers_at >= VERS_TTL and not self._vers_busy:
                    self._vers_busy = True
                    threading.Thread(target=self._vers_refresh, daemon=True).start()
                return dict(self._vers)
        return self._vers_load()

    def _vers_refresh(self) -> None:
        try:
            self._vers_load()
            self._att_watch()
        except Exception:  # noqa: BLE001  the counters in memory stay in use; tried again after VERS_TTL
            with self.lock:
                self._vers_at = time.monotonic()
        finally:
            with self.lock:
                self._vers_busy = False

    _att_rows: Optional[Dict[str, Tuple[str, bool, float, float]]] = None   # record -> (fingerprint, tagged Absent, ts, end of shift)
    _att_fp_at = 0.0

    def _att_watch(self) -> None:
        """Dec 23 (attendance not showing correctly): an attendance record corrected or deleted in MongoDB itself does not
        move the change counter, so open pages and the answers kept in memory went on showing the old record. Every
        ATT_WATCH_S seconds the records of the last 45 days are compared with the previous check (one small read for the
        whole app, in the background). If one changed without a save from the app, the counter moves and every page reads
        them again. An Absent record that was deleted is also noted as a correction (config/attfix, the same as Mark
        present): without it, the end-of-shift check of an open screen would tag that shift Absent again."""
        now = time.monotonic()
        if now - self._att_fp_at < ATT_WATCH_S or self.down_since is not None:
            return
        self._att_fp_at = now
        cut = now_ms() - 45 * 86400000
        cur: Dict[str, Tuple[str, bool, float, float]] = {}
        for d in self._run(lambda: list(self.db["att"].find({"ts": {"$gte": cut}}).batch_size(FIND_BATCH))):
            x = {k: v for k, v in d.items() if k not in ("_id", "_updated")}
            fp = hashlib.sha1(json.dumps(x, default=str, sort_keys=True).encode("utf-8")).hexdigest()
            cur[str(d.get("_id"))] = (fp, bool(x.get("absent")) and not x.get("in"), _num(x.get("ts")), _num(x.get("en")))
        with self.lock:
            own, old = self._att_own, self._att_rows
            self._att_own = {i: at for i, at in own.items() if at >= now - 10}      # saved while this check was reading
            self._att_rows = cur
        if old is None:
            return
        diff = [i for i in set(old) | set(cur) if i not in own and (old.get(i) or ("",))[0] != (cur.get(i) or ("",))[0]
                and not (i not in cur and old[i][2] < cut + 86400000)]              # (a record older than 45 days just leaves the list)
        if not diff:
            return
        try:
            self._att_changed(old, cur, diff)
        except Exception:                                  # database not answering: compared again at the next check
            with self.lock:
                self._att_rows, self._att_own = old, {**own, **self._att_own}
            raise

    def _att_changed(self, old: Dict[str, Any], cur: Dict[str, Any], diff: List[str]) -> None:
        gone = [i for i in diff if i not in cur and old[i][1] and old[i][3] <= now_ms()]
        back = [i for i in diff if i in cur and cur[i][1] and i not in old]
        if gone and len(gone) <= 60:                       # more at once is a clean-up of old data, not corrections
            left = self._run(lambda: {str(d["_id"]) for d in self.db["att"].find({"_id": {"$in": gone}})})
            gone = [i for i in gone if i not in left]
        else:
            gone = []
        ch: Dict[str, Any] = {i: {"st": "present", "by": ATT_DB_BY, "ts": now_ms()} for i in gone}
        if back:                                           # put back by hand: the note above goes away again
            m = (self.fresh("config", "attfix") or {}).get("marks") or {}
            ch.update({i: None for i in back if isinstance(m.get(i), dict) and m[i].get("by") == ATT_DB_BY})
        att_marks_save(self, ch, keep=True, stamp=True)    # stamp: open pages read the older days again too
        log_line(f"Attendance was changed in the database itself ({len(diff)} record(s)"
                 + (f", {len(gone)} Absent record(s) deleted" if gone else "") + "): every open page reads it again")
        self._bump("att")

    def _vers_load(self) -> Dict[str, int]:
        try:
            fresh = self._run(lambda: {r["_id"]: int(r["v"]) for r in self.meta.find({})})
        except DbDown:
            with self.lock:                        # keep serving the last known counters: nothing on screen flickers
                if self._vers is not None:
                    self._vers_at = time.monotonic() - VERS_TTL + PROBE_GAP
                    return dict(self._vers)
            raise
        with self.lock:
            cur = self._vers or {}
            for k, v in cur.items():                # a counter never goes backwards (a write may have finished meanwhile)
                if v > fresh.get(k, 0):
                    fresh[k] = v
            self._vers, self._vers_at = fresh, time.monotonic()
            return dict(fresh)

    def version(self, c: str) -> int:
        return int(self.versions().get(c, 0))

    def _vers_saver(self) -> None:
        """Dec 3: saves the change counters moved in memory ($max: a counter in MongoDB never goes backwards)."""
        while True:
            self._vev.wait(5.0)
            self._vev.clear()
            with self.lock:
                todo, self._vpend = dict(self._vpend), {}
            for c, v in todo.items():
                try:
                    self._run(lambda c=c, v=v: self.meta.update_one({"_id": c}, {"$max": {"v": v}}, upsert=True))
                except Exception:  # noqa: BLE001  kept for the next round
                    with self.lock:
                        self._vpend[c] = max(v, self._vpend.get(c, 0))
            time.sleep(0.2)

    def cached_versions(self) -> Optional[Dict[str, int]]:
        """The change counters already in memory (Dec 2: never waits for the database); None before the first read."""
        with self.lock:
            return dict(self._vers) if self._vers is not None else None

    def _bump(self, c: str, i: Optional[str] = None) -> None:
        if c == "att" and i is not None:
            with self.lock:
                self._att_own[i] = time.monotonic()        # Dec 23: written by the app itself (see _att_watch)
        # Dec 3 (speed): the change counter moves in memory at once and is saved to MongoDB in the background (it used to be
        # one more database round trip for every single save, while every other screen waited — see Bridge.handle).
        with self.lock:
            if self._vers is not None:
                nv = self._vers.get(c, 0) + 1
                self._vers[c] = nv
                self._log_change(c, nv, i)
                for k in [k for k in self._reads if k[1] == c]:
                    self._reads.pop(k, None)
                self._snap = None
                self._vpend[c] = nv
                self._vev.set()
                return
        from pymongo import ReturnDocument

        r = self._run(lambda: self.meta.find_one_and_update({"_id": c}, {"$inc": {"v": 1}}, upsert=True,
                                                            return_document=ReturnDocument.AFTER))
        with self.lock:
            if self._vers is not None:
                nv = int(r["v"]) if r and "v" in r else self._vers.get(c, 0) + 1
                self._vers[c] = max(nv, self._vers.get(c, 0) + 1)
            if r and "v" in r:
                self._log_change(c, int(r["v"]), i)
            for k in [k for k in self._reads if k[1] == c]:
                self._reads.pop(k, None)
            self._snap = None

    def _cached(self, key, load):
        """Result of `load()` for one collection, reused until that collection's change counter moves."""
        v = self.version(key[1])
        with self.lock:
            hit = self._reads.get(key)
            if hit is not None and hit[0] == v:
                return hit[1]
        val = self._run(load)
        # Nov 18 (18:35): memory. Results of an older version used to stay in memory until 400 had piled up, and very
        # large results (a whole week of history for a report: up to 20,000 entries each) were kept too. Several people
        # opening reports could fill the app's memory, and Streamlit Cloud then restarts the app: every open page
        # reloads, shows its older kept copy and closes the case being worked on, until the app is back minutes later.
        try:
            n = len(val) if isinstance(val, (list, dict)) else 0
        except Exception:  # noqa: BLE001
            n = 0
        with self.lock:
            stale = [k for k, h in self._reads.items() if k[1] == key[1] and h[0] != v]
            for k in stale:                                      # older copies of this collection are dropped at once
                self._reads.pop(k, None)
            if len(self._reads) >= READ_CACHE_MAX:
                self._reads.clear()
            # Nov 25: a cap on everything kept together (not only per answer), so kept answers can never fill the app's memory
            total = sum(h[2] for h in self._reads.values() if len(h) > 2)
            if total + n > READ_CACHE_TOTAL:
                self._reads.clear()
            if n <= READ_CACHE_DOCS and int((self._vers or {}).get(key[1], 0)) == v:   # small and not changed while reading
                self._reads[key] = (v, val, n)
        return val

    def get(self, c, i):
        def load():
            d = self.db[c].find_one({"_id": i})
            return {k: v for k, v in d.items() if k != "_id"} if d else None
        d = self._cached(("get", c, i), load)
        return dict(d) if d is not None else None

    def fresh(self, c, i):
        """Dec 23: a document as it is in MongoDB right now (never the copy kept in memory)."""
        d = self._run(lambda: self.db[c].find_one({"_id": i}))
        return {k: v for k, v in d.items() if k != "_id"} if d else None

    def prime(self, c, ids):
        """Dec 6 (speed): several single-document reads of one collection, fetched in ONE database call and put in the read
        cache, so each of them is answered at once (a page asks for up to 25 at a time; read one after another they took
        25 round trips — over 4 s on a slow moment, which made Streamlit drop the answer and the page ask again)."""
        v = self.version(c)
        with self.lock:
            ids = [i for i in dict.fromkeys(str(x) for x in ids) if (self._reads.get(("get", c, i)) or (None,))[0] != v]
        if len(ids) < 2:
            return
        docs = self._run(lambda: {d["_id"]: {k: x for k, x in d.items() if k != "_id"} for d in self.db[c].find({"_id": {"$in": ids}}).batch_size(FIND_BATCH)})
        with self.lock:
            if int((self._vers or {}).get(c, 0)) != v:           # changed while reading: let each read go to the database
                return
            if len(self._reads) + len(ids) >= READ_CACHE_MAX:
                self._reads.clear()
            for i in ids:
                self._reads[("get", c, i)] = (v, docs.get(i), 1)

    def get_many(self, c, ids):
        """Dec 2 (speed): the documents that changed since a page's copy, read in ONE database call (before: one call per
        document, one after another — 100 changed cases meant 100 round trips to Atlas before the answer could go out).
        Shared by every open page asking for the same changes (cached by the collection's change counter)."""
        ids = list(dict.fromkeys(str(i) for i in ids))
        if not ids:
            return {}

        def load():
            got = {d["_id"]: {k: v for k, v in d.items() if k != "_id"} for d in self.db[c].find({"_id": {"$in": ids}}).batch_size(FIND_BATCH)}
            return {i: got.get(i) for i in ids}
        res = self._cached(("many", c, tuple(sorted(ids))), load)
        return {i: (dict(d) if d is not None else None) for i, d in res.items()}

    def put(self, c, i, doc):
        self._run(lambda: self.db[c].replace_one({"_id": i}, dict(doc, _updated=now_ms()), upsert=True))
        self._bump(c, i)

    def patch(self, c, i, fields):
        r = self._run(lambda: self.db[c].update_one({"_id": i}, {"$set": dict(fields, _updated=now_ms())}))
        if r.matched_count == 0:
            return False
        self._bump(c, i)
        return True

    def delete(self, c, i):
        if self._run(lambda: self.db[c].delete_one({"_id": i})).deleted_count:
            self._bump(c, i)

    def list(self, c, order_by, desc, limit, where=None):
        from pymongo import ASCENDING, DESCENDING
        q: Dict[str, Any] = {}
        for f, op, v in where or []:
            q.setdefault(f, {})["$" + {"==": "eq", ">=": "gte", "<=": "lte", ">": "gt", "<": "lt"}[op]] = v

        def load():
            for f, _, _ in where or []:
                if (c, f) not in self._indexed:          # e.g. the case history: one index on "case" keeps it instant
                    self.db[c].create_index(f)
                    self._indexed.add((c, f))
            cur = self.db[c].find(q).batch_size(FIND_BATCH)
            if order_by:
                if (c, order_by) not in self._indexed:
                    self.db[c].create_index([(order_by, DESCENDING)])
                    self._indexed.add((c, order_by))
                cur = cur.sort(order_by, DESCENDING if desc else ASCENDING)
            if limit:
                cur = cur.limit(limit)
            return [(d["_id"], {k: v for k, v in d.items() if k != "_id"}) for d in cur]
        return [*self._cached(("list", c, order_by, bool(desc), int(limit or 0), repr(where or None)), load)]

    def private_get(self, i):
        d = self._run(lambda: self.db["_private"].find_one({"_id": i}))
        return {k: v for k, v in d.items() if k != "_id"} if d else None

    def private_put(self, i, doc):
        self._run(lambda: self.db["_private"].replace_one({"_id": i}, dict(doc, _updated=now_ms()), upsert=True))

    def asset_put(self, name, ctype, data):
        aid = uuid.uuid4().hex
        self._run(lambda: self.c_assets.replace_one({"_id": aid}, {"_id": aid, "name": name, "type": ctype, "data": data,
                                                                   "_ts": now_ms()}, upsert=True))
        return {"id": aid, "filename": name, "contentType": ctype, "sizeBytes": len(data)}

    def asset_get(self, aid):
        d = self._run(lambda: self.c_assets.find_one({"_id": aid}))
        return {"id": aid, "name": d["name"], "type": d["type"], "data": d["data"]} if d else None

    def counts(self):
        return self._run(lambda: {c: self.db[c].estimated_document_count() for c in self.db.list_collection_names()
                                  if not c.startswith("_")})

    def snapshot_one(self, c: str) -> Dict[str, Any]:
        v = self.version(c)

        def load():
            docs = {d["_id"]: {k: x for k, x in d.items() if k not in ("_id", "_updated")} for d in self.db[c].find({}).batch_size(FIND_BATCH).limit(PUSH_MAX_DOCS + 1)}
            return docs
        docs = self._cached(("snap", c), load)
        return {"version": v, "docs": dict(docs)}

    def snapshot(self):
        vers = self.versions()                      # versions first: a newer document only causes one extra refresh
        key = tuple(sorted(vers.items()))
        with self.lock:
            if self._snap is not None and self._snap[0] == key:
                return self._snap[1]                # nothing changed since the last page load: no database round trips
        # Faster opening (Nov 18): each collection is cached by its own change counter, so only the collections that
        # changed are read again (in parallel), not all of them.
        names = [n for n in self._run(lambda: self.db.list_collection_names()) if not n.startswith("_") and n not in NO_MIRROR]

        def one(name):
            top = BOOT_TOP.get(name)

            def load():
                # Dec 2 (slow opening): "newest first" needs the index on ts — without it MongoDB sorts the whole, ever
                # growing collection in memory on every read (slow, and refused past its sort-memory limit)
                if top and (name, "ts") not in self._indexed:
                    try:
                        self.db[name].create_index([("ts", -1)])
                        self._indexed.add((name, "ts"))
                    except Exception:  # noqa: BLE001
                        pass
                cur = (self.db[name].find({}).sort("ts", -1).limit(top) if top else self.db[name].find({}).limit(BOOT_LIMIT)).batch_size(FIND_BATCH)
                return {d["_id"]: {k: v for k, v in d.items() if k not in ("_id", "_updated")} for d in cur}
            docs = self._cached(("boot", name), load)
            o = {"version": int(vers.get(name, 0)), "docs": dict(docs)}
            if top and len(docs) >= top:
                o["top"] = {"ob": "ts", "n": top}   # the newest N only: good for "newest first" views
            elif len(docs) >= BOOT_LIMIT:
                o["partial"] = True                 # too big to mirror: the browser asks the server for this one
            return name, o
        out = dict(one(n) for n in names)          # Nov 19: one after another (no extra threads); unchanged collections come from memory
        with self.lock:
            if tuple(sorted((self._vers or {}).items())) == key:
                self._snap = (key, out)
        return out


def mask_secrets(msg: str) -> str:
    for secret in {os.environ.get("MONGODB_PASSWORD", ""), os.environ.get("MONGO_PASSWORD", "")} - {""}:
        msg = msg.replace(secret, "***").replace(quote_plus(secret), "***")
    return re.sub(r"(mongodb(?:\+srv)?://[^:/@\s]+):[^@\s]+@", r"\1:***@", msg)


def log_line(text: str) -> None:
    """Dec 17: one line in the app's log (Streamlit Cloud > Manage app > logs), so database problems can be seen there."""
    try:
        print(f"[PAT] {text}", flush=True)
    except Exception:  # noqa: BLE001
        pass


def make_store() -> Tuple[MemStore, Optional[str]]:
    """Return (store, error). A network problem does not fall back to memory any more: MongoStore starts in
    "reconnecting" mode and recovers by itself. Only a configuration problem (wrong password, bad connection string,
    pymongo missing) falls back to MemStore."""
    uri, dbname, problem = mongo_settings()
    if problem:
        log_line("Storage: NOT connected - " + problem)
        return MemStore(), problem + " Data will NOT be saved."
    try:
        st0 = MongoStore(uri, dbname)
        try:
            import pymongo
            pv = pymongo.version
        except Exception:  # noqa: BLE001
            pv = "?"
        log_line(f"Storage: MongoDB database '{dbname}' (pymongo {pv})" + (f" - not answering yet: {st0.last_error}" if st0.down_since is not None else " - connected"))
        return st0, None
    except Exception as ex:  # noqa: BLE001
        msg = mask_secrets(f"{ex.__class__.__name__}: {str(ex)}")
        log_line("Storage: NOT connected - " + msg[:300])
        return MemStore(), (f"MongoDB not reachable ({msg[:200]}). Check the password and that your IP address is allowed in "
                            "Atlas > Network Access. Data will NOT be saved.")


# ============================================================================= request execution
class ApiError(Exception):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code, self.message = code, message


def _coll(name: Any) -> str:
    if not isinstance(name, str) or not COLL_RE.match(name) or name.startswith("_"):
        raise ApiError("invalid_argument", "Invalid collection name")
    return name


def _id(doc_id: Any) -> str:
    if not isinstance(doc_id, str) or not DOCID_RE.match(doc_id):
        raise ApiError("invalid_argument", "Invalid document id")
    return doc_id


def _body(data: Any) -> Dict[str, Any]:
    if not isinstance(data, dict):
        raise ApiError("invalid_argument", "Body must be an object")
    out = {k: v for k, v in data.items() if k not in ("_id", "_updated")}
    for k in out:
        if not k or k.startswith("$"):
            raise ApiError("invalid_argument", f"Invalid field name: {k!r}")
    return out


def _bridge_db(store: Any) -> Any:   # IM•LOGIC bridge: the thread lives in PET's own database
    fake = os.environ.get("BRIDGE_FAKE_FILE")   # tests only: a file shared with an IM•LOGIC test server
    if fake:
        import im_pet_bridge
        return im_pet_bridge.FakeDB(fake)
    db = getattr(store, "db", None)
    if db is not None and not getattr(store, "_bridge_idx", False):
        store._bridge_idx = True   # once per server: the message checks every few seconds stay quick as the thread grows
        try:
            for coll, keys in (("bridge_msgs", ("ts", "pet")), ("bridge_links", ("ts",))):
                for k in keys:
                    db[coll].create_index(k)
        except Exception:  # noqa: BLE001
            store._bridge_idx = False
    return db


_PENDING = {"pending": True}          # Dec 3: a request being run right now (never sent to the browser)
_POOL = concurrent.futures.ThreadPoolExecutor(max_workers=8, thread_name_prefix="pet-save")
_MERGE_LOCK = threading.Lock()          # guards _DOC_LOCKS
_DOC_LOCKS: Dict[Any, Any] = {}


def _doc_lock(c: str, i: str) -> Any:
    """Dec 3: one lock per document for the checklist merge (it was one lock for every document: all screens waited)."""
    with _MERGE_LOCK:
        lk = _DOC_LOCKS.get((c, i))
        if lk is None:
            if len(_DOC_LOCKS) > 5000:
                _DOC_LOCKS.clear()
            lk = _DOC_LOCKS[(c, i)] = threading.Lock()
        return lk


def _hstr(t: str) -> str:
    """The same short code as hstr() in the page (djb2 over UTF-16 code units, unsigned, base 36)."""
    h = 5381
    b = str(t).encode("utf-16-le")
    for k in range(0, len(b), 2):
        h = ((h << 5) + h + (b[k] | (b[k + 1] << 8))) & 0xFFFFFFFF
    digits, out = "0123456789abcdefghijklmnopqrstuvwxyz", ""
    while True:
        h, m = divmod(h, 36)
        out = digits[m] + out
        if not h:
            return out


def _with_ids(items: List[Any]) -> List[Any]:
    """Older checklist items saved without an id get the same id the page gives them ('i' + code of 'index|text')."""
    for ix, x in enumerate(items):
        if isinstance(x, dict) and not x.get("id"):
            t = x.get("text")
            t = t if isinstance(t, str) else ("" if t is None else str(t))
            x["id"] = "i" + _hstr(f"{ix}|{t}")
    return items


def merge_item(b: Dict[str, Any], s: Dict[str, Any], l: Dict[str, Any]) -> Dict[str, Any]:
    """Dec 3: one checklist item changed on two screens at once (e.g. a reminder set here while another screen ticked it or
    acknowledged its alarm): each field takes the side that changed it, so neither change is lost. A reminder replaced by a
    new one on this screen is kept whole (the other screen's flags belonged to the old reminder); otherwise its fields are
    merged the same way."""
    out: Dict[str, Any] = {}
    for f in list(dict.fromkeys(list(s.keys()) + list(l.keys()) + list(b.keys()))):
        bv, sv, lv = b.get(f), s.get(f), l.get(f)
        if lv == bv:
            v = sv
        elif sv == bv:
            v = lv
        elif f == "rem" and isinstance(bv, dict) and isinstance(sv, dict) and isinstance(lv, dict) and bv.get("at") == sv.get("at") == lv.get("at"):
            v = merge_item(bv, sv, lv)
        else:
            v = lv
        if v is not None or f in s or f in l:
            out[f] = v
    if "rem" in l and l.get("rem") != b.get("rem") and isinstance(l.get("rem"), dict) and not l.get("done"):
        out["done"] = l.get("done", False)      # a reminder set here keeps the item open (as setting one does), so it rings
    return out


def merge_by_id(base: List[Any], srv: List[Any], loc: List[Any]) -> List[Any]:
    """Three-way merge of a list of {id: ...} entries: changes made on this screen (loc vs base) applied to the saved copy (srv)."""
    key = lambda x: x.get("id") if isinstance(x, dict) else None  # noqa: E731
    B = {key(x): x for x in base if key(x)}
    L = {key(x): x for x in loc if key(x)}
    S = {key(x): x for x in srv if key(x)}
    out: List[Any] = []
    for x in srv:
        k = key(x)
        if not k:
            out.append(x)
            continue
        if k in L:
            if k in B and L[k] == B[k]:
                out.append(x)
            elif k in B and x != B[k] and isinstance(x, dict) and isinstance(L[k], dict) and isinstance(B[k], dict):
                out.append(merge_item(B[k], x, L[k]))   # Dec 3: both screens changed this item: keep both changes
            elif k not in B:
                # Dec 27 (alarms and ticks lost): saved already, and the sender's base does not know it: an "item added" that is
                # sent again after a reload, or an item of another screen that a page passed on in its list. The saved one can
                # only be newer (it may have got an alarm or a tick meanwhile): it stays.
                out.append(x)
            else:
                out.append(L[k])
        elif k not in B:
            out.append(x)                       # added on another screen
    for x in loc:
        k = key(x)
        if not k or k in S:
            continue
        if k not in B or x != B[k]:
            out.append(x)                       # added here
    return out


# Dec 3 (23:39): deleting a case removes it from the database for good: the case document, its case history and the
# notices/mentions about it (one "Case deleted" history record is kept as the audit trail). The deletion time is remembered
# (config/deleted_cases), so a stale screen or a queued offline save of the old case can never put it back; a case created
# again later with the same number (a newer "ts") is saved normally.
_DEL_LOCK = threading.Lock()
DEL_KEEP_MS = 30 * 86400000


def _deleted_cases(store: Any) -> Dict[str, int]:
    with _DEL_LOCK:
        d = getattr(store, "_del_cases", None)
        if d is None:
            try:
                doc = store.get("config", "deleted_cases") or {}
            except Exception:  # noqa: BLE001  database down: nothing known yet, try again next time
                return {}
            ids = doc.get("ids") if isinstance(doc.get("ids"), dict) else {}
            d = {str(k): int(v) for k, v in ids.items() if isinstance(v, (int, float))}
            store._del_cases = d
        return d


def case_is_deleted(store: Any, i: str, data: Any) -> bool:
    t = _deleted_cases(store).get(i)
    if not t:
        return False
    ts = data.get("ts") if isinstance(data, dict) else None
    return not (isinstance(ts, (int, float)) and ts > t)


def delete_case(store: Any, i: str) -> Dict[str, int]:
    now = now_ms()
    with _doc_lock("cases", i):
        dels = _deleted_cases(store)
        with _DEL_LOCK:
            dels[i] = now
            for k in [k for k, v in dels.items() if now - v > DEL_KEEP_MS]:
                dels.pop(k, None)
            snap = dict(dels)
        store.put("config", "deleted_cases", {"ids": snap, "ts": now})
        store.delete("cases", i)
    n_act = n_men = 0
    for _ in range(5):                              # big histories: list / delete in chunks
        rows = [r for r in store.list("act", None, False, 5000, [("case", "==", i)]) if (r[1] or {}).get("action") != "Case deleted"]
        if not rows:
            break
        for aid, _d in rows:
            store.delete("act", aid)
            n_act += 1
    for coll in ("mentions",):
        for mid, _d in store.list(coll, None, False, 5000, [("caseId", "==", i)]):
            store.delete(coll, mid)
            n_men += 1
    return {"history": n_act, "notices": n_men}


# Dec 4: attendance records ("att") are written by several screens, each after reading the record first (agent sign-in,
# end-of-shift check, case activity, a manager's "+ Log-in"); two of them at the same moment could overwrite each other
# (e.g. an "Absent" record written over a log-in saved a second earlier). The server now decides, one write at a time per
# record: a saved log-in is never replaced by a record without one (Absent) nor by a later log-in time; an earlier log-in,
# or any record over a stale "no shift" one (ns), is written. The answer says when the saved record was kept.
def _att_real(d: Any) -> bool:
    return isinstance(d, dict) and isinstance(d.get("in"), (int, float)) and d.get("in", 0) > 0 and not d.get("ns")


def att_since_keep(store: Any, body: Dict[str, Any]) -> Dict[str, Any]:
    """Dec 23 fix: the day attendance tracking started (config/att since) can only move EARLIER.

    A screen that could not read config/att (database not answering, or a page started from an incomplete copy) took it as
    "never set" and saved the current time as the start. The month tracking starts in is a grace month (every shift counts
    as present), so that moved the grace month to the current month: absences already tagged this month showed as Present
    in Attendance details and disappeared from the schedule. A later start is now never saved over an earlier one."""
    if not isinstance(body, dict) or "since" not in body:
        return body
    try:
        cur = store.get("config", "att") or {}
        if cur.get("gap") and body.get("gap") != cur.get("gap"):       # the first one saved is the right one
            body = dict(body, gap=cur["gap"])
        old, new = float(cur.get("since") or 0), float(body.get("since") or 0)
    except (TypeError, ValueError):
        return body
    if old > 0 and (new <= 0 or new > old):
        body = dict(body, since=cur.get("since"))
        log_line("Attendance start kept at its first date (a later start was not saved)")
    return body


def _num(v: Any) -> float:
    try:
        return float(v or 0)
    except (TypeError, ValueError):
        return 0.0


def att_marks_save(store: Any, ch: Dict[str, Any], keep: bool = False, stamp: bool = False) -> None:
    """Dec 23: attendance corrections (config/attfix marks) are saved one by one. A page used to send the whole list from its
    own copy; a page whose copy was old (one that had stopped getting updates) removed the corrections made since.
    ch: {attendance id: {st, by, ts} or None to take it back}; keep: a correction that is already there stays; stamp: records
    were changed in the database itself (every open page reads the older days again)."""
    with _doc_lock("config", "attfix"):
        cur = {k: v for k, v in (store.fresh("config", "attfix") or {}).items() if k != "_updated"}
        marks = dict(cur["marks"]) if isinstance(cur.get("marks"), dict) else {}
        for i, v in list(ch.items())[:500]:
            if not isinstance(v, dict):
                marks.pop(str(i), None)
            elif not (keep and marks.get(str(i))):
                marks[str(i)] = v
        store.put("config", "attfix", dict(cur, marks=marks, **({"db": now_ms()} if stamp else {})))


def att_put(store: Any, i: str, body: Dict[str, Any]) -> Dict[str, Any]:
    with _doc_lock("att", i):
        cur = store.get("att", i)
        if _att_real(cur) and not (_att_real(body) and body["in"] < cur["in"]):
            return {"id": i, "version": store.version("att"), "kept": True,
                    "data": {k: v for k, v in cur.items() if k != "_updated"}}
        store.put("att", i, body)
        return {"id": i, "version": store.version("att")}


def execute(store: MemStore, op: str, a: Dict[str, Any]) -> Any:
    """Run one request from the browser. Same semantics as the original REST API."""
    a = a or {}
    if isinstance(op, str) and op.startswith("bridge_"):   # IM•LOGIC bridge (pet_bridge/apply_to_pet.py)
        import im_pet_bridge
        try:
            run = getattr(store, "_run", None)   # MongoDB: same quick failure while it is unreachable (the page never stalls)
            if callable(run) and not os.environ.get("BRIDGE_FAKE_FILE"):
                return run(lambda: im_pet_bridge.execute(_bridge_db(store), op, a, "PET"))
            return im_pet_bridge.execute(_bridge_db(store), op, a, "PET")
        except im_pet_bridge.BridgeError as ex:
            raise ApiError(ex.code, str(ex))
    if op == "versions":
        return store.versions()
    if op == "get":
        c, i = _coll(a.get("c")), _id(a.get("id"))
        v = store.version(c)
        d = store.get(c, i)
        if d is None:
            return {"version": v, "id": i, "exists": False, "data": None}
        d.pop("_updated", None)
        return {"version": v, "id": i, "exists": True, "data": d}
    if op == "list":
        c = _coll(a.get("c"))
        ob = a.get("ob") or None
        if ob and not FIELD_RE.match(str(ob)):
            raise ApiError("invalid_argument", "Invalid orderBy field")
        where = _where(a.get("w"))
        lim = max(0, min(int(a.get("lim") or 0), 20000 if where else 5000)) or (10000 if where else 1000)
        v = store.version(c)
        rows = store.list(c, ob, a.get("dir") == "desc", lim, where) if where else store.list(c, ob, a.get("dir") == "desc", lim)
        items = [{"id": i, "data": {k: x for k, x in d.items() if k != "_updated"}} for i, d in rows]
        return {"version": v, "count": len(items), "items": items}
    if op == "put":
        c, i = _coll(a.get("c")), _id(a.get("id"))
        body = _body(a.get("data"))
        if c == "cases" and case_is_deleted(store, i, body):
            return {"id": i, "version": store.version(c), "deleted": True}   # a deleted case is never written back
        if c == "att":
            return att_put(store, i, body)
        if c == "config" and i == "att":
            body = att_since_keep(store, body)
        store.put(c, i, body)
        return {"id": i, "version": store.version(c)}
    if op == "patch":
        c, i = _coll(a.get("c")), _id(a.get("id"))
        data = _body(a.get("data"))
        mb = data.pop("__mb", None) if isinstance(data, dict) else None
        if c == "config" and i == "att":
            data = att_since_keep(store, data)
        if c == "config" and i == "attfix" and isinstance(data, dict) and isinstance(data.get("__marks"), dict):
            att_marks_save(store, data["__marks"])
            return {"id": i, "version": store.version(c)}
        if isinstance(mb, dict) and mb:
            # Nov 25: checklist items / orders changed on a screen are merged item by item with the copy saved right now, in one
            # step, so two screens saving at the same moment can never wipe each other's items or alarms.
            with _doc_lock(c, i):
                cur = store.get(c, i) or {}
                for f, base in mb.items():
                    if f in data and isinstance(data[f], list) and isinstance(base, list) and isinstance(cur.get(f), list):
                        data[f] = merge_by_id(base, _with_ids(copy.deepcopy(cur[f])) if f != "esc" else copy.deepcopy(cur[f]), data[f])
                ok = store.patch(c, i, data)
        else:
            ok = store.patch(c, i, data)
        if not ok:
            raise ApiError("not_found", "Document not found")
        return {"id": i, "version": store.version(c)}
    if op == "delete":
        c, i = _coll(a.get("c")), _id(a.get("id"))
        if c == "cases":
            return dict(delete_case(store, i), id=i)
        store.delete(c, i)
        return {"id": i}
    if op == "asset_put":
        data = a.get("data")
        if not isinstance(data, str) or not data:
            raise ApiError("invalid_argument", "Missing file data")
        if len(data) > MAX_ASSET_CHARS:
            raise ApiError("too_large", "File is larger than 10 MB")
        return store.asset_put(str(a.get("name") or "upload")[:200], str(a.get("type") or "application/octet-stream")[:100], data)
    if op == "asset_get":
        d = store.asset_get(str(a.get("id") or ""))
        if not d:
            raise ApiError("not_found", "Asset not found")
        return d
    if op == "real_names":
        return real_names_for(a.get("names"))
    if op == "template":
        return read_template(a.get("name"))
    if op == "vendor_code":
        return vendor_code()
    if op == "vendor_rates":
        return vendor_rates()
    if op == "fx_rates":
        return fx_rates()
    if op == "acct_match":
        return acct_match(a.get("name"), a.get("pats"))
    if op == "esc_code":
        return esc_code()
    if op == "esc_get":
        return esc_get(store)
    if op == "esc_put":
        return esc_put(store, a)
    if op == "esc_account":
        return esc_account(store, a.get("name"))
    if op == "esc_value":
        return esc_value(store, a.get("name"), a.get("i"), a.get("f"))
    if op == "esc_full":
        return esc_full(store)
    raise ApiError("invalid_argument", f"Unknown operation: {op}")


# ============================================================================= browser <-> server protocol
class Bridge:
    """Server side of the component protocol (see web/shim.js). Framework independent, so it can be tested."""

    def __init__(self, store: MemStore) -> None:
        self.store = store
        self.done: Dict[str, Dict[str, Any]] = {}       # cid -> {request id: result}, kept until the browser acknowledges
        self.seen: Dict[str, float] = {}
        self.have: Dict[str, Dict[str, int]] = {}       # cid -> {collection: version the browser holds}
        self.ticks: Dict[str, Tuple[int, float]] = {}   # cid -> (last message handled, when), kept for a day (Dec 23)
        self.err: Optional[str] = None
        self.lock = threading.Lock()
        self._sizes: Dict[Tuple[str, int], int] = {}     # (collection, version) -> JSON size of the whole collection
        self._bootz: Optional[Tuple[Any, str]] = None    # (snapshot, its compressed text): packed once per snapshot
        self._bootz_at = 0.0                             # when that packed copy was made (Dec 2: first answer never waits long)
        self._warm_t: Optional[threading.Thread] = None
        self._pack_lock = threading.Lock()
        self._big: Dict[str, float] = {}                 # collection -> when it was found too big to send along (Dec 2)

    def set_names(self, names: Dict[str, str]) -> None:
        global REAL_NAMES
        REAL_NAMES = dict(names or {})

    # Faster opening (Nov 26): the data a page gets with its first answer is read and packed in the background once, when
    # the server starts, so the first page does not wait for it. Nov 27: no longer repeated every minute — re-reading and
    # re-packing everything while people worked added memory peaks on the server (the app crashed and restarted, which
    # reloaded every open page). Later pages pack it when they open, one at a time (pack_boot), exactly as before.
    def warm(self) -> None:
        try:
            if getattr(self.store, "kind", "") == "mongodb" and getattr(self.store, "down_since", None) is not None:
                return                                  # reconnecting: nothing to read now
            self.pack_boot(self.store.snapshot())
        except Exception:  # noqa: BLE001  the page then reads the data itself, as before
            pass

    def start_warm(self, every: float = 0.0) -> None:  # noqa: ARG002  (kept for older callers; runs once)
        if self._warm_t is not None:
            return
        self._warm_t = threading.Thread(target=self.warm, name="pet-boot-warm", daemon=True)
        self._warm_t.start()

    def _rewarm(self) -> Optional[threading.Thread]:
        """Read and pack the first-answer data again in the background (one at a time)."""
        with self.lock:
            t = self._warm_t
            if t is not None and t.is_alive():
                return t
            t = threading.Thread(target=self.warm, name="pet-boot-warm", daemon=True)
            self._warm_t = t
        t.start()
        return t

    def _light(self, msg: Optional[Dict[str, Any]]) -> Dict[str, Any]:
        cv = getattr(self.store, "cached_versions", None)
        try:
            vers = cv() if callable(cv) else self.store.versions()
        except Exception:  # noqa: BLE001
            vers = None
        isd = getattr(self.store, "is_down", None)
        try:
            down = bool(isd()) if callable(isd) else False
        except Exception:  # noqa: BLE001
            down = False
        base = {"now": now_ms(), "ok": self.err is None and not down, "err": self.err, "store": self.store.kind,
                "vers": vers, "down": down, "build": getattr(self, "build", "") or APP_BUILD, "oldp": self.old_pages()}
        if not msg:
            if isinstance(self.store, MemStore) and not hasattr(self.store, "db"):
                return self.reply(None)            # memory store: everything is instant anyway
            with self.lock:
                cur = self._bootz
            if cur is not None and time.time() - self._bootz_at < BOOT_STALE_S:
                bv = self.boot_vers()
                if bv:
                    base = {**base, "vers": {**(vers or {}), **bv}}
                return {**base, "synced": False, "res": {}, "boot": None, "bootz": cur[1]}
            try:
                self._rewarm()                     # the next page gets it; this one reads its data itself
            except Exception:  # noqa: BLE001
                pass
            return {**base, "synced": False, "res": {}, "boot": None}
        cid = str(msg.get("cid") or "?")
        with self.lock:
            res = {k: x for k, x in self.done.get(cid, {}).items() if x is not _PENDING}
        return {**base, "synced": True, "res": res, "cid": cid}

    def boot_vers(self) -> Dict[str, int]:
        """The change counter of each collection in the packed first-answer copy."""
        with self.lock:
            cur = self._bootz
        out: Dict[str, int] = {}
        try:
            for c, v in ((cur[0] or {}).items() if cur is not None else []):
                if isinstance(v, dict) and isinstance(v.get("version"), int):
                    out[c] = v["version"]
        except Exception:  # noqa: BLE001
            return {}
        return out

    def fast_boot(self, wait: float = BOOT_WAIT_S) -> Optional[str]:
        """Dec 2 (white screen): the app's frame is only drawn once the first answer is ready, and building that answer used
        to read every collection from the database first — with a slow database (or a lot of data) the page stayed white
        for a long time, or did not open at all. Now the first answer uses the packed copy made in the background (it may
        be a little older: the page then fetches what changed right away, as it always does), waits at most `wait`
        seconds for one, and otherwise goes without it (the page then reads the data itself, as it did before Nov 24)."""
        with self.lock:
            cur, at = self._bootz, self._bootz_at
        if cur is not None and time.time() - at < BOOT_STALE_S:
            if time.time() - at > 20:
                try:
                    self._rewarm()
                except Exception:  # noqa: BLE001
                    pass
            return cur[1]
        try:
            t = self._rewarm()
            if t is not None:
                t.join(max(0.0, wait))
        except Exception:  # noqa: BLE001
            pass
        with self.lock:
            cur = self._bootz
        return cur[1] if cur is not None else None

    def _size(self, c: str, one: Dict[str, Any]) -> int:
        key = (c, int(one.get("version") or 0))
        n = self._sizes.get(key)
        if n is None:
            try:                                   # an estimate from a sample (serialising every document each time was heavy)
                docs = one["docs"]
                vals = list(docs.values()) if isinstance(docs, dict) else list(docs)
                smp = vals[:: max(1, len(vals) // 40)][:40]
                n = int(len(json.dumps(smp, default=str)) * (len(vals) / max(1, len(smp)))) if vals else 2
            except Exception:  # noqa: BLE001
                n = PUSH_MAX_BYTES + 1
            if len(self._sizes) > 500:
                self._sizes.clear()
            self._sizes[key] = n
        return n

    def old_pages(self) -> Dict[str, Any]:
        """Dec 3: open pages (seen in the last 2 minutes) still running an older version: how many, and the names signed in."""
        cur = getattr(self, "build", "") or APP_BUILD
        pg = getattr(self, "pages", None) or {}
        now = time.time()
        try:
            old = [v for v in list(pg.values()) if now - v[0] <= 120 and cur and v[1] != cur]
            cnt = sum(1 for v in list(pg.values()) if now - v[0] <= 120)
        except Exception:  # noqa: BLE001
            return {"n": 0, "of": 0, "names": []}
        return {"n": len(old), "of": cnt, "names": sorted({v[2] for v in old if v[2]})[:30]}

    def handle(self, msg: Dict[str, Any]) -> None:
        cid = str(msg.get("cid") or "?")
        with self.lock:
            now = time.time()
            self.seen[cid] = now
            for old in [k for k, t in self.seen.items() if now - t > 900]:      # forget browsers that went away
                self.seen.pop(old, None)
                self.done.pop(old, None)
                self.have.pop(old, None)
            # Dec 23 (reconnecting): when a dropped connection comes back in a new Streamlit session, the browser hands over
            # the page's last message once more, possibly much later. Changes in it that were already saved must not be
            # saved again (they could overwrite newer data), and one that never got here is still saved for as long as the
            # page itself keeps trying (15 minutes; case history and attendance always).
            try:
                tick = int(msg.get("tick") or 0)
            except (TypeError, ValueError):
                tick = 0
            last = self.ticks.get(cid)
            again = tick > 0 and last is not None and tick <= last[0]
            sent = msg.get("t")
            age = now * 1000 - float(sent) if isinstance(sent, (int, float)) and not isinstance(sent, bool) else 0.0
            self.ticks[cid] = (max(tick, last[0] if last else 0), now)
            if len(self.ticks) > 300:
                for old in [k for k, v in self.ticks.items() if now - v[1] > 86400]:
                    self.ticks.pop(old, None)
            if not again:
                self._page_notes(msg, last is None)
            have = msg.get("have")
            if isinstance(have, dict):
                self.have[cid] = {str(k)[:80]: int(v) for k, v in list(have.items())[:60] if isinstance(v, (int, float))}
            bucket = self.done.setdefault(cid, {})
            # Dec 2: a page still open with an older version of the app (opened before an update, not refreshed) may not
            # hold the lease of the screen that runs the automatic ownership work. Old versions handed cases over at EOS and
            # one of them kept renewing the lease, so the new screens never ran the new ownership rules (the one-time equal
            # distribution looked ignored). Such a page gets the red "please refresh" message; everything else it saves is
            # kept as usual.
            cur_build = getattr(self, "build", "") or APP_BUILD
            stale = bool(cur_build) and str(msg.get("b") or "") != cur_build
            # Dec 3: which open pages run an older version (and who is signed in there), for the managers' notice
            pg = getattr(self, "pages", None)
            if pg is None:
                pg = self.pages = {}
            pg[cid] = (now, str(msg.get("b") or "")[:20], str(msg.get("u") or "")[:60])
            for old in [k for k, v in pg.items() if now - v[0] > 120]:
                pg.pop(old, None)
            for rid in msg.get("ack") or []:
                bucket.pop(str(rid), None)
            todo = []
            for r in msg.get("reqs") or []:
                rid = str(r.get("id"))
                if rid in bucket or again:
                    continue
                ra = r.get("a") or {}
                if age > MSG_OLD_MS and str(r.get("op")) in ("put", "patch", "delete", "asset_put") and not (
                        isinstance(ra, dict) and ra.get("c") in ("act", "att")):
                    continue
                if stale and str(r.get("op")) in ("put", "patch") and isinstance(ra, dict) and ra.get("c") == "config" and ra.get("id") == "eoslease":
                    bucket[rid] = {"err": {"code": "failed_precondition", "message": "Older version of the app: refresh the page"}}
                    continue
                bucket[rid] = _PENDING                 # a copy of this message sent again does not run it twice
                todo.append((rid, str(r.get("op")), ra))
        # Dec 3 (speed and saving): the database work runs OUTSIDE the shared lock. It used to run inside it, so every open
        # screen waited for every other screen's saves: with MongoDB each save is a round trip over the network, and at busy
        # times saves, alarms and log-ins were seconds late or timed out. Saves of different documents in one message also
        # run side by side; saves of the same document keep their order.
        out = self._run_reqs(todo)
        with self.lock:
            for rid, res in out:
                if bucket.get(rid) is _PENDING:
                    bucket[rid] = res

    def _page_notes(self, msg: Dict[str, Any], first: bool) -> None:
        """Dec 23: one line in the app's log when a page opened again right after it was in use (what the person sees as a
        white screen), with what happened, and when a page that got no answers any more recovered by itself."""
        try:
            hi, wk = msg.get("hi"), msg.get("wk")
            if first and isinstance(hi, dict) and isinstance(hi.get("g"), (int, float)) and (0 <= hi["g"] <= 900 or hi.get("d")):
                how = ("the browser had put the tab to sleep to save memory and loaded it again" if hi.get("d")
                       else "the app's frame was rebuilt inside the open page" if hi.get("f")
                       else "the page was refreshed or reopened")
                log_line(f"A page opened again {int(hi['g'])} s after its last sign of life: {how}")
            if isinstance(wk, dict) and isinstance(wk.get("s"), (int, float)):
                log_line(f"A page without answers for {int(wk['s'])} s after a dropped connection works again "
                         f"(it asked for a whole-page run {int(wk.get('n') or 0)}x)")
        except Exception:  # noqa: BLE001  only a log line
            pass

    def _run_one(self, op: str, ra: Any) -> Dict[str, Any]:
        try:
            r = {"ok": execute(self.store, op, ra)}
            self.err = None
            return r
        except ApiError as ex:
            return {"err": {"code": ex.code, "message": ex.message}}
        except Exception as ex:  # noqa: BLE001  database errors: report to the browser, keep going
            self.err = f"{ex.__class__.__name__}: {str(ex)[:200]}"
            retry = isinstance(ex, DbDown) or is_transient(ex)
            return {"err": {"code": "unavailable", "message": "Database unavailable", "retry": retry}}

    def _run_reqs(self, todo: List[Tuple[str, str, Any]]) -> List[Tuple[str, Dict[str, Any]]]:
        out: List[Tuple[str, Dict[str, Any]]] = []
        par = isinstance(self.store, MongoStore)       # in memory everything is instant: no threads needed
        k = 0
        while k < len(todo):
            rid, op, ra = todo[k]
            key = (ra.get("c"), ra.get("id")) if isinstance(ra, dict) else None
            if par and op not in ("put", "patch", "delete") and not str(op).startswith("bridge_"):
                # Dec 6 (speed): consecutive reads are independent of each other: single-document reads of one collection
                # are fetched together in one database call, and the rest run at the same time (before: one after another,
                # e.g. 25 reads = 25 round trips to the database before the answer could go out)
                reads = []
                while k < len(todo) and todo[k][1] not in ("put", "patch", "delete") and not str(todo[k][1]).startswith("bridge_"):
                    reads.append(todo[k])
                    k += 1
                by_c: Dict[str, List[str]] = {}
                for _r, op2, ra2 in reads:
                    if op2 == "get" and isinstance(ra2, dict) and ra2.get("c") and ra2.get("id") is not None:
                        by_c.setdefault(str(ra2.get("c")), []).append(str(ra2.get("id")))
                for c2, ids in by_c.items():
                    try:
                        self.store.prime(_coll(c2), ids)
                    except Exception:  # noqa: BLE001  each read then goes on its own, as before
                        pass
                if len(reads) == 1:
                    out.append((reads[0][0], self._run_one(reads[0][1], reads[0][2])))
                else:
                    futs = [(r2[0], _POOL.submit(self._run_one, r2[1], r2[2])) for r2 in reads]
                    for rid2, f in futs:
                        try:
                            out.append((rid2, f.result()))
                        except Exception as ex:  # noqa: BLE001
                            out.append((rid2, {"err": {"code": "unavailable", "message": f"{ex.__class__.__name__}", "retry": True}}))
                continue
            if not par or op not in ("put", "patch", "delete") or not key or key[1] is None:
                out.append((rid, self._run_one(op, ra)))
                k += 1
                continue
            wave, keys = [], set()                     # consecutive saves of different documents
            while k < len(todo):
                rid2, op2, ra2 = todo[k]
                key2 = (ra2.get("c"), ra2.get("id")) if isinstance(ra2, dict) else None
                if op2 not in ("put", "patch", "delete") or not key2 or key2[1] is None or key2 in keys:
                    break
                keys.add(key2)
                wave.append((rid2, op2, ra2))
                k += 1
            if len(wave) == 1:
                out.append((wave[0][0], self._run_one(wave[0][1], wave[0][2])))
            else:
                futs = [(w[0], _POOL.submit(self._run_one, w[1], w[2])) for w in wave]
                for rid2, f in futs:
                    try:
                        out.append((rid2, f.result()))
                    except Exception as ex:  # noqa: BLE001
                        out.append((rid2, {"err": {"code": "unavailable", "message": str(ex)[:200], "retry": True}}))
        return out

    def pack_boot(self, boot: Any) -> Optional[str]:
        """The data sent with a page's first answer, as gzip + base64 text. The same snapshot is packed only once."""
        if not boot:
            return None
        with self.lock:
            if self._bootz is not None and self._bootz[0] is boot:
                return self._bootz[1]
        # Nov 27 (memory): one packing at a time — when several pages open together (a shift start) they wait for the
        # first one and reuse its result instead of each building its own copy; the previous packed copy is let go first.
        with self._pack_lock:
            with self.lock:
                if self._bootz is not None and self._bootz[0] is boot:
                    return self._bootz[1]
                self._bootz = None
            try:
                raw = json.dumps(json_safe(boot), allow_nan=False, separators=(",", ":")).encode("utf-8")
                bz = base64.b64encode(gzip.compress(raw, 5)).decode("ascii")
                del raw
            except Exception:  # noqa: BLE001  the uncompressed copy is sent instead
                return None
            with self.lock:
                self._bootz = (boot, bz)
                self._bootz_at = time.time()
            return bz

    def reply(self, msg: Optional[Dict[str, Any]], light: bool = False) -> Dict[str, Any]:
        """light (Dec 2): only what is already in memory — no database call and no waiting — for the whole-page runs that
        must draw the app's frame at once."""
        vers: Optional[Dict[str, int]]
        if light:
            return self._light(msg)
        try:
            vers = self.store.versions()
        except Exception as ex:  # noqa: BLE001  None: the browser keeps the counters it has (no refresh storm)
            vers = None
            self.err = f"{ex.__class__.__name__}: {str(ex)[:200]}"
        isd = getattr(self.store, "is_down", None)
        down = bool(isd()) if callable(isd) else getattr(self.store, "down_since", None) is not None
        if not down and isinstance(self.err, str) and ("DbDown" in self.err or "AutoReconnect" in self.err):
            self.err = None                        # the connection is back: clear the old notice
        base = {"now": now_ms(), "ok": self.err is None and not down, "err": self.err, "store": self.store.kind,
                "vers": vers, "down": down, "build": getattr(self, "build", "") or APP_BUILD, "oldp": self.old_pages()}
        if not msg:
            if isinstance(self.store, MemStore) and not hasattr(self.store, "db"):
                # memory store (tests / no database): reading it is instant
                boot = None
                try:
                    boot = self.store.snapshot()
                except Exception as ex:  # noqa: BLE001
                    self.err = f"{ex.__class__.__name__}: {str(ex)[:200]}"
                bz = self.pack_boot(boot)
                if bz:   # Faster opening (Nov 24): sent compressed (about 8x smaller); the browser unpacks it (web/shim.js)
                    return {**base, "synced": False, "res": {}, "boot": None, "bootz": bz}
                return {**base, "synced": False, "res": {}, "boot": boot}
            bz = self.fast_boot()
            if bz:
                # Dec 2 (realtime): the packed copy can be a few minutes old. The answer then carries the change counters of
                # that copy (not today's), so the page asks for — and gets — everything that changed since, right away.
                # With today's counters the page took the older copy as up to date and kept showing old owners / data.
                bv = self.boot_vers()
                if bv and isinstance(vers, dict):
                    base = {**base, "vers": {**vers, **bv}}
                return {**base, "synced": False, "res": {}, "boot": None, "bootz": bz}
            return {**base, "synced": False, "res": {}, "boot": None}
        cid = str(msg.get("cid") or "?")
        with self.lock:
            res = {k: x for k, x in self.done.get(cid, {}).items() if x is not _PENDING}
            have = dict(self.have.get(cid) or {})
        # Dec 1: tk = the browser message this answer is for. Dec 27: cid = the page it is for: when Streamlit rebuilds the frame, the
        # new page first gets the last answer of the page before it, and must not take its results for its own requests
        out = {**base, "synced": True, "res": res, "tk": msg.get("tick"), "cid": cid}
        # Speed: a collection that changed since the browser last read it is sent right here, so the browser does not
        # have to ask for it (one round trip less before another person's change shows up on screen).
        # Faster still: when the server knows exactly which documents changed since the browser's copy, only those are
        # sent ("delta": one case instead of the whole collection). Otherwise the whole collection, as before.
        fresh: Dict[str, Any] = {}
        delta: Dict[str, Any] = {}
        total = 0
        for c, v in (vers or {}).items():
            if c in have and int(have[c]) != int(v) and not str(c).startswith("_") and c not in NO_MIRROR:
                hv, cv = int(have[c]), int(v)
                ids = None
                if 0 < hv < cv and hasattr(self.store, "changed_since"):
                    try:
                        ids = self.store.changed_since(c, hv, cv)
                    except Exception:  # noqa: BLE001
                        ids = None
                if ids is not None and len(ids) <= 200:
                    try:
                        docs = {}
                        gm = getattr(self.store, "get_many", None)
                        got = gm(c, ids) if callable(gm) else {i: self.store.get(c, i) for i in ids}
                        for i in ids:
                            d = got.get(i)
                            docs[i] = {k: x for k, x in d.items() if k != "_updated"} if d is not None else None
                        delta[c] = {"from": hv, "version": cv, "docs": docs}
                        continue
                    except Exception:  # noqa: BLE001  fall back to the whole collection
                        pass
                # Dec 2 (speed): a collection too big to send along (the case history, a large case list) was read in full
                # again after every change only to find it too big; it is now remembered as too big for 10 minutes and the
                # page reads what it needs itself (as it already did)
                if time.time() - self._big.get(c, 0.0) < 600:
                    continue
                try:
                    one = self.store.snapshot_one(c)
                except Exception:  # noqa: BLE001  the browser then asks for it the normal way
                    continue
                if len(one["docs"]) > PUSH_MAX_DOCS:
                    self._big[c] = time.time()
                if len(one["docs"]) <= PUSH_MAX_DOCS:
                    size = self._size(c, one)
                    if size <= PUSH_MAX_BYTES and total + size <= PUSH_TOTAL_BYTES:
                        fresh[c] = one
                        total += size
        if fresh:
            out["fresh"] = fresh
        if delta:
            out["delta"] = delta
        return out


def absorb(bridge: Bridge, prev: Optional[Dict[str, Any]], value: Optional[Dict[str, Any]],
           reply: Dict[str, Any]) -> Tuple[Optional[Dict[str, Any]], bool]:
    """Process the component value of one script run. Returns (new prev, rerun needed to deliver results)."""
    if value is None or (prev is not None and value.get("tick") == prev.get("tick") and value.get("cid") == prev.get("cid")):
        return prev, False
    bridge.handle(value)
    fresh = bridge.reply(value)
    strip = lambda r: {k: v for k, v in r.items() if k != "now"}  # noqa: E731
    return value, strip(fresh) != strip(reply)


# ============================================================================= Streamlit UI
APP_BUILD = ""   # Nov 24: a fingerprint of the page this server hands out; a page left open with an older one reloads quietly


_NOTE_RE = re.compile(r"(^|[\s;{}(),])/\*[\s\S]*?\*/")
_BLOCK_RE = re.compile(r"(<(script|style)\b[^>]*>)([\s\S]*?)(</\2>)", re.I)


def _strip_notes(html: str) -> str:
    """Nov 27: the explanation notes (/* ... */) inside the page's code and styles are left out of the page that is sent to
    the browser (about 90 KB less to download and read, so it opens faster). The file in the repo keeps them."""
    def _blk(m):
        body = m.group(3)
        if "/*" not in body:
            return m.group(0)
        return m.group(1) + _NOTE_RE.sub(lambda x: x.group(1), body) + m.group(4)
    try:
        return _BLOCK_RE.sub(_blk, html)
    except Exception:
        return html


def late_images(page: str) -> str:
    """Dec 18 (slow loading after the Dec 17 login-photo fix): with the two login pictures inside the page (about 0.75 MB of
    text near its top), the browser had to download them before it could start the app, so the data came much later.
    The pictures now go at the very end of the page: the app starts and asks for its data first, the pictures arrive
    right after and are put in place (the login screen then draws them and the faces as before)."""
    pics = {}

    def _take(m):
        tag, url = m.group(1), m.group(2)
        idm = re.search(r'id="([\w-]+)"', tag)
        if idm:
            pics[idm.group(1)] = url
        return tag.rstrip()
    out = re.sub(r'(<img id="landing-img(?:-m)?"[^>]*?)\s*src="(data:image/[a-z+]+;base64,[A-Za-z0-9+/=]+)"', _take, page)
    if not pics or "</body>" not in out:
        return page
    js = ("<script>(function(){var P=" + json.dumps(pics) + ";var b={w:P['landing-img']||'',m:P['landing-img-m']||''};"
          "for(var k in P){var e=document.getElementById(k);if(e&&!e.getAttribute('src'))e.src=P[k]}"
          "try{LP_BSRC=b;LAND_SIG=''}catch(e){}try{applyLanding()}catch(e){}})()</script>")
    i = out.rfind("</body>")
    return out[:i] + js + out[i:]


def late_vendor(page: str) -> str:
    """Dec 19 (speed): the Vendor Selector used to fetch its code (110 KB) and the rate card (250 KB) through the app's data
    connection the first time it was opened. On Streamlit that answer rides on the same channel as every save and update,
    so opening it slowed the whole app. Both now come at the very end of the page, after the app's own script (the app
    starts and asks for its data first): the code only defines the pop-up, and the rate card (compact form, about 130 KB)
    is plain text that is read only when the selector is first used."""
    if "</body>" not in page:
        return page
    try:
        js = VENDOR_JS.read_text(encoding="utf-8")
        rc = base64.b64encode(VENDOR_FILE.read_bytes()).decode("ascii")
    except OSError:
        return page
    add = ('<script type="text/plain" id="vs-rc">' + rc + '</script><script id="vs-code">'
           + js.replace("</script", "<\\/script") + "</script>")
    try:                                   # Dec 23: Vendor Escalation (code only: the contacts are asked for when it is opened)
        add += '<script id="ve-code">' + ESC_JS.read_text(encoding="utf-8").replace("</script", "<\\/script") + "</script>"
    except OSError:
        pass
    i = page.rfind("</body>")
    return page[:i] + add + page[i:]


def build_frontend() -> str:
    """Write the component page (the app HTML with the shim injected) and return its directory."""
    global APP_BUILD
    html = (ROOT / "web" / "pet_station.html").read_text(encoding="utf-8")
    shim = (ROOT / "web" / "shim.js").read_text(encoding="utf-8")
    # Dec 23: also the files added at the end of the page (the Vendor Selector's code and the rate card). After an update of only
    # those, open pages kept the old code without the red "please refresh" bar.
    fp = hashlib.sha1((html + shim).encode("utf-8"))
    for extra in (VENDOR_JS, VENDOR_FILE, ESC_JS):
        try:
            fp.update(extra.read_bytes())
        except OSError:
            pass
    APP_BUILD = fp.hexdigest()[:12]
    html = _strip_notes(html)
    page = html.replace("<head>", "<head><script>window.__PET_BUILD=" + json.dumps(APP_BUILD) + ";" + shim.replace("</script", "<\\/script") + "</script>", 1)
    d = pathlib.Path(tempfile.gettempdir()) / "pet_station_component"
    d.mkdir(parents=True, exist_ok=True)
    page = late_images(page)
    page = late_vendor(page)
    f = d / "index.html"
    if not f.exists() or f.read_text(encoding="utf-8") != page:
        f.write_text(page, encoding="utf-8")
    return str(d)


def files_key() -> Tuple[Any, ...]:
    """Dec 23: size and time of the files the page is made of. When they are replaced while the server keeps running, the page
    is built again at once (before: only after a restart of the app)."""
    out = []
    for p in (ROOT / "web" / "pet_station.html", ROOT / "web" / "shim.js", VENDOR_JS, VENDOR_FILE, ESC_JS):
        try:
            s = p.stat()
            out.append((p.name, s.st_mtime_ns, s.st_size))
        except OSError:
            out.append((p.name, 0, 0))
    return tuple(out)


def frontend_info(key: Any = None) -> Tuple[str, str]:  # noqa: ARG001  (key: see files_key)
    """The page's directory and its fingerprint (built once per server start, and again when its files change)."""
    d = build_frontend()
    return d, APP_BUILD


# Dec 23 (white screen from time to time, and pages that stopped getting answers). What the log and Streamlit's own rules show:
#  1. A connection that drops while the server is answering STOPS that run (Streamlit) before the app's frame is drawn. The
#     run still counts as finished, so when the browser is back Streamlit removes the frame ("not drawn this time") — a white
#     screen — and the next run draws a new one: the app reopens. Now a run that has started always draws the frame first and
#     only then stops (frame_hold).
#  2. After some drops Streamlit opens a NEW session that has never run the page. Every message of the open page is then
#     refused ("The fragment with id ... does not exist anymore"): nothing is saved, no alarm, no log-in, no update, until
#     someone refreshes (over an hour in the Dec 20-23 log). Now the page notices it gets no answers and presses a hidden
#     button outside the partial run (wake_button), which makes Streamlit run the whole page once; everything waiting in the
#     page is then saved and it catches up (web/shim.js).
#  3. A page that comes back that way is already open: it gets a small answer with today's change counters instead of the
#     whole first-opening copy of the data (_open_page_msg).
#  4. After a reconnect Streamlit runs the whole page once, and the page's own message right after it (a partial run). When
#     that second run starts, Streamlit throws away what is still waiting for the browser and belongs to the partial run: also
#     the app's frame drawn by the whole-page run a moment earlier. The message "page finished" stays. If the browser had not
#     fetched the frame yet (a few hundredths of a second), it was told that the page finished without a frame and removed
#     it: a white screen again, although 1. worked. Now nothing is thrown away while a finished whole-page run is still
#     waiting for the browser (keep_whole_run).
HOLD_FN = "_maybe_handle_execution_control_request"


def keep_whole_run() -> bool:
    """See 4. above. Set once per server; if Streamlit's queue is not the one expected, everything stays as it is."""
    try:
        from streamlit.runtime.forward_msg_queue import ForwardMsgQueue as Queue
    except Exception:  # noqa: BLE001
        return False
    if getattr(Queue, "_pat_keeps", False):
        return True
    was = getattr(Queue, "clear", None)
    if not callable(was):
        return False

    def clear(self, *a, **k):
        try:
            frags = k.get("fragment_ids_this_run", a[1] if len(a) > 1 else None)
            q = self._queue
            if frags and len(q) < 400 and hasattr(self, "_delta_index_map") and any(
                    m.WhichOneof("type") == "script_finished" and int(m.script_finished) == 0 for m in q):    # 0: a whole-page run
                self._delta_index_map = {}         # what the partial run draws comes after it, not in its place
                return None
        except Exception:  # noqa: BLE001
            pass
        return was(self, *a, **k)

    Queue.clear = clear
    Queue._pat_keeps = True
    return True


def _runner() -> Any:
    """Streamlit's runner of this run, or None if it cannot be reached (everything then works as it did before)."""
    try:
        from streamlit.runtime.scriptrunner import get_script_run_ctx
        r = getattr(getattr(get_script_run_ctx(suppress_warning=True), "_enqueue", None), "__self__", None)
        return r if callable(getattr(r, HOLD_FN, None)) else None
    except Exception:  # noqa: BLE001
        return None


def frame_hold(on: bool) -> bool:
    """on: a stop or a newer run asked for by Streamlit waits until frame_hold(False); it is then handled as usual. Returns
    whether it was already on. Only for the few steps that draw the frame, and never around the password question: st.stop()
    needs that same check to stop the page."""
    r = _runner()
    if r is None:
        return False
    try:
        was = HOLD_FN in vars(r)
        if on and not was:
            setattr(r, HOLD_FN, lambda *a, **k: None)
        elif not on and was:
            delattr(r, HOLD_FN)
        return was
    except Exception:  # noqa: BLE001
        return False


def _open_page_msg() -> Optional[Dict[str, Any]]:
    """In the first run of a new session: the last message of a page that is already open, or None (a page just opening)."""
    try:
        from streamlit.runtime.scriptrunner import get_script_run_ctx
        states = get_script_run_ctx(suppress_warning=True).session_state._state._new_widget_state.states
        for wid, w in list(states.items()):
            if not str(wid).endswith("pet_station"):
                continue
            raw = getattr(getattr(w, "value", None), "json_value", None)
            v = json.loads(raw) if isinstance(raw, str) and raw else None
            if isinstance(v, dict) and v.get("cid") and v.get("tick") is not None:
                return v
    except Exception:  # noqa: BLE001  the answer for a page that opens is used then (the page takes only what it needs)
        pass
    return None


def wake_button(st) -> None:
    """A button nobody sees, outside the partial run: pressing it runs the whole page (see 2. above). It comes after the
    app's frame, so the frame's place on the page is the same as before."""
    try:
        st.button("Reconnect", key="pet_wake")
    except Exception as ex:  # noqa: BLE001
        if "Rerun" in ex.__class__.__name__ or ex.__class__.__name__ == "StopException":
            raise


def main() -> None:
    import streamlit as st
    import streamlit.components.v1 as components

    st.set_page_config(page_title="PAT (PET Automation Tool)", page_icon="🛠️", layout="wide", initial_sidebar_state="collapsed")
    st.markdown("""<style>
      #MainMenu, header[data-testid="stHeader"], footer {visibility: hidden; height: 0;}
      .block-container {padding: 0 !important; max-width: 100% !important;}
      iframe {border: 0;}
      /* Nov 19: while the page (re)loads, its frame shows the app's background colour, not a white flash */
      iframe, .stApp, [data-testid="stAppViewContainer"], .block-container {background: #f4f7f9 !important;}
      /* the page re-runs quietly in the background: never dim it or show the "running" indicator */
      [data-stale="true"], .stale-element, div[data-testid="stAppViewContainer"] * {transition: none !important;}
      [data-stale="true"], .stale-element {opacity: 1 !important;}
      [data-testid="stStatusWidget"], [data-testid="stToolbar"], [data-testid="stDecoration"] {display: none !important;}
      /* Dec 23: the button the page presses by itself after a dropped connection (never seen), and a line instead of an empty
         screen for the moment the page is loading */
      .st-key-pet_wake {display: none !important;}
      iframe[title*="pet_station"] {background: #f4f7f9 url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='360' height='60'%3E%3Ctext x='180' y='34' text-anchor='middle' font-family='Segoe UI,Arial,sans-serif' font-size='17' font-weight='700' fill='%23607080'%3EPAT is opening...%3C/text%3E%3C/svg%3E") center 40% no-repeat !important;}
    </style>""", unsafe_allow_html=True)

    load_env_file()
    try:                                  # Streamlit secrets (Community Cloud: App settings > Secrets) -> environment
        for k in SECRET_KEYS:
            if not os.environ.get(k) and k in st.secrets:
                os.environ[k] = str(st.secrets[k])
    except Exception:  # noqa: BLE001  no secrets file
        pass

    global REAL_NAMES
    try:
        raw_names = st.secrets["ACCOUNT_REAL_NAMES"] if "ACCOUNT_REAL_NAMES" in st.secrets else os.environ.get("ACCOUNT_REAL_NAMES", "")
    except Exception:  # noqa: BLE001
        raw_names = os.environ.get("ACCOUNT_REAL_NAMES", "")
    REAL_NAMES = load_real_names(raw_names)

    app_password = os.environ.get("PET_APP_PASSWORD", "")
    if app_password and not st.session_state.get("pet_ok"):
        st.markdown("### PAT (PET Automation Tool)")
        pw = st.text_input("Password", type="password")
        if pw and hmac.compare_digest(pw, app_password):
            st.session_state["pet_ok"] = True
            st.rerun()
        elif pw:
            st.error("Incorrect password")
        st.stop()

    keep_whole_run()                       # Dec 23: a frame that is still on its way to the browser is never thrown away
    frame_hold(True)                       # Dec 23: from here to the app's frame nothing may cut the run off
    try:
        _page(st, components)
    finally:
        frame_hold(False)


def _page(st, components) -> None:
    """Everything after the password question: storage, sidebar and the app's frame."""
    @st.cache_resource(show_spinner=False)             # no spinner above the app: it would move the app and reload it (white screen)
    def boot():
        store, err = make_store()
        br = Bridge(store)
        br.start_warm()                                 # faster opening: the first page's data is ready before it asks
        return store, br, err

    store, bridge, store_err = boot()
    try:
        bridge.set_names(REAL_NAMES)       # Dec 23: names changed in Secrets are used at once (the bridge lives as long as the server)
    except Exception:  # noqa: BLE001
        pass
    try:
        live_problem = store.problem() if hasattr(store, "problem") else None
    except Exception:  # noqa: BLE001
        live_problem = None

    try:
        _sidebar(st, store, live_problem, store_err, boot)
    except Exception as ex:  # noqa: BLE001  the sidebar must never stop the run before the app's frame is drawn
        if "Rerun" in ex.__class__.__name__ or ex.__class__.__name__ == "StopException":
            raise

    # Steady page (Nov 17): Streamlit keeps the app's frame only while it stays at the same place on the page. A message that
    # appears above it (an error, a spinner) moves it, and Streamlit then rebuilds the frame: a white screen and anything
    # being typed is lost. The slot below is always there, so a message inside it never moves the app.
    slot = st.container()
    if store_err:
        slot.error(store_err)

    fe_dir, fe_build = st.cache_resource(show_spinner=False)(frontend_info)(files_key())
    # Dec 4: the frame's name is fixed again ("pet_station"). Dec 3 had put the version in it, but a new name changes the
    # frame's address, so after every update / reboot each open page reloaded by itself (white screen) while people were
    # working. Now an open page keeps running and shows the red "please refresh" bar (Nov 25); a page that was just opened
    # from an older copy kept by the browser fetches the new one by itself before anyone uses it (web/shim.js).
    component = components.declare_component("pet_station", path=fe_dir)
    bridge.build = fe_build   # answers carry the page fingerprint (an older open page reloads quietly when idle)

    # Speed: the browser talks to the server about once a second. Inside a fragment, each of those messages re-runs only
    # this small part of the page (not the whole script, sidebar and styles), so answers come back faster and nothing on the
    # page is redrawn. Older Streamlit versions without fragments simply run the whole script, exactly as before.
    frag = (getattr(st, "fragment", None) or getattr(st, "experimental_fragment", None)) if use_fragments() else None
    if frag is not None:
        st.session_state["_pet_full"] = True       # Dec 2: this is a whole-page run (opening, reconnecting, sidebar button)
        frag(lambda: _bridge_run(st, component, bridge))()
    else:
        _bridge_run(st, component, bridge, in_fragment=False)
    wake_button(st)


def _sidebar(st, store, live_problem, store_err, boot) -> None:
    with st.sidebar:
        st.subheader("Storage")
        (st.success if store.kind == "mongodb" and not live_problem else st.error)(store.describe())
        if live_problem:
            st.info(live_problem)
        if store_err:
            st.warning(store_err)
            if st.button("Retry connection"):
                boot.clear()
                st.rerun()
        if st.button("Show document counts"):        # not on every run: each count is a database round trip
            try:
                st.caption(f"Documents: {store.counts()}")
            except Exception as ex:  # noqa: BLE001
                st.caption(f"Could not count: {ex.__class__.__name__}")


def _bridge_run(st, component, bridge: "Bridge", in_fragment: bool = True) -> None:
    prev = st.session_state.get("last_msg")
    # Dec 2 (white screen, slow database): in a whole-page run (the page opening or reconnecting) nothing is drawn until the
    # app's frame is. Anything slow before it — answering a waiting message, reading what changed from the database, waiting
    # for the first-answer data — kept the screen completely white. In such a run the frame is now drawn at once with what
    # is already in memory; the page's next message (about a second later, in the quick partial runs) gets the rest.
    # Dec 17: without partial runs only the page's first run of a session is the quick "frame first" run; the next runs
    # answer and read the database as usual (before, every whole-page run was a light one and the data never came)
    full = bool(st.session_state.get("_pet_full")) or (not in_fragment and not st.session_state.get("_pet_open"))
    st.session_state["_pet_full"] = False
    if not in_fragment:
        st.session_state["_pet_open"] = True
    # Speed: the message the browser just sent is already in the session state when this run starts. Handling it before
    # the page is drawn puts the answer into this same run (one run per request instead of two). If it is not there,
    # the lines below still handle it exactly as before.
    try:
        early = None if full else st.session_state.get("pet_station")
        if isinstance(early, dict) and early.get("cid") and early.get("tick") is not None:
            if not (prev is not None and early.get("tick") == prev.get("tick") and early.get("cid") == prev.get("cid")):
                bridge.handle(early)
                prev = early
                st.session_state["last_msg"] = prev
    except Exception:  # noqa: BLE001
        pass
    # Steady page (Nov 17): whatever goes wrong on the server, the app's frame is always drawn (an error here would replace
    # the frame with an error box, and the browser would reload the app when it comes back).
    back = _open_page_msg() if full and prev is None else None     # Dec 23: the page is already open (connection came back)
    try:
        reply = bridge.reply(prev or back, light=full)
    except Exception as ex:  # noqa: BLE001
        reply = {"now": now_ms(), "ok": False, "err": f"{ex.__class__.__name__}", "store": getattr(bridge.store, "kind", "?"),
                 "vers": None, "down": True, "synced": (prev or back) is not None, "res": {}}
    held = frame_hold(True)                # Dec 23: the frame is drawn even if the connection dropped while answering
    try:
        try:
            value = component(reply=json_safe(reply), key="pet_station", default=None)
        except Exception as ex:  # noqa: BLE001  never let the frame be replaced by an error box (white screen + reload)
            if "Rerun" in ex.__class__.__name__ or ex.__class__.__name__ == "StopException":
                raise
            reply = {"now": now_ms(), "ok": True, "store": getattr(bridge.store, "kind", "?"), "vers": None, "down": False,
                     "synced": (prev or back) is not None, "res": {}}
            value = component(reply=reply, key="pet_station", default=None)
    finally:
        if not held:
            frame_hold(False)
    try:
        prev, rerun = absorb(bridge, prev, value, reply)
    except Exception:  # noqa: BLE001
        rerun = False
    if full and prev is not None and st.session_state.get("last_msg") is not prev:
        rerun = True                            # the message was handled after the frame was drawn: answer it now
    st.session_state["last_msg"] = prev
    if rerun:
        # Dec 1 fix (saves late, the page flashing): st.rerun(scope="fragment") is refused while the whole page is being run
        # (opening, reconnecting). That used to fall back to re-running the whole page, again and again while messages kept
        # coming; every whole-page run also made Streamlit drop the browser's messages that arrived meanwhile ("The fragment
        # ... does not exist anymore"), so saves waited to be sent again. Now nothing more is done then: the browser sends
        # its next message within a second or two and gets the answer with it (requests are never run twice).
        try:
            st.rerun(scope="fragment")         # only this part again (Streamlit 1.37+)
        except Exception as ex:  # noqa: BLE001
            if ex.__class__.__name__ in ("RerunException", "StopException") or "Rerun" in ex.__class__.__name__:
                raise
            # Dec 2 (slow opening): while the page opens, its first message may arrive during that whole-page run; a
            # whole-page rerun then answers it at once (as before Dec 1) — but at most once every 5 seconds, so it can
            # never turn into the loop of whole-page runs that dropped messages.
            last = st.session_state.get("_full_rr") or 0
            if not in_fragment or getattr(st, "fragment", None) is None or time.time() - float(last) > 5:
                st.session_state["_full_rr"] = time.time()
                st.rerun()


if __name__ == "__main__":
    main()
