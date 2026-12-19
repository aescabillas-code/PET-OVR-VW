// Live (Dec 19): the Vendor Selector. A tile in "Tools for this case" opens it as a pop-up; it fills in from the case, ranks the
// top 3 vendors in US dollars, and the chosen vendor + site are saved on the case (logged, reach the other screen). The site is
// remembered per account + store; the rate card tab is for managers only; closing the pop-up leaves the case open.
//   REAL_NAMES_JSON='{"Northwind Retail":"The Home Depot #1234"}' python3 tests/live_host.py . 8830 &   node tests/live_vendor_selector.js 8830 [shots]
const MOCKXL = require('fs').readFileSync(require('path').join(__dirname, 'mock_exceljs.js'), 'utf8');   // the Excel writer comes from the internet; this test uses a stand-in
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await require('./_pw_quiet').launch(); let fails = 0; const errs = []; const check = (n, ok, x) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  ' + JSON.stringify(x))); if (!ok) fails++; };
  const shots = process.argv[3] || '';
  const open = async (vp) => { const ctx = await b.newContext({ viewport: vp || { width: 1400, height: 950 }, timezoneId: 'Asia/Manila' }); const p = await ctx.newPage(); p.on('pageerror', e => errs.push(String(e).slice(0, 200))); await p.goto('http://127.0.0.1:' + process.argv[2] + '/'); await sleep(3500); return [p, p.frames().find(x => x.url().includes('/app'))]; };
  const until = async (F, fn, arg, n) => { for (let i = 0; i < (n || 60); i++) { if (await F.evaluate(fn, arg)) return i * 250; await sleep(250) } return -1 };
  const [pa, A] = await open();
  const ids = await A.evaluate(() => { STAFF = J(DEMO_STAFF).map(p => { delete p.demo; return p }); ensureMgrs(STAFF); STAFFLOADED = true; saveStaff(true, true); ME = { role: 'manager', name: 'Jeff Bote' }; applyMe(); saveMe(); lpHide(); try { hideWelcome() } catch (e) {}
    const ag = STAFF.find(p => !isMgr(p)).name, s = Date.UTC(2027, 0, 12, 15), H = 36e5;
    const mk = (id, o) => Object.assign(mkCase(id, ag, { caseType: o.caseType, arubaNo: o.arubaNo || '', recv: Date.now() }), o);
    const a = mk('VS-1', { caseType: 'aruba', arubaNo: 'VS-1', account: 'Northwind Retail', store: 'Store 1234', model: 'AP-635', slaT: '4H' }); a.lift = true; a.liftT = 'thd'; a.mw = { s, e: s + 4 * H, tz: 'ET', z: 'America/New_York', by: 'Jeff Bote', ts: Date.now() };
    const b2 = mk('VS-2', { caseType: 'aruba', arubaNo: 'VS-2', account: 'Northwind Retail', store: '1234', model: 'JL659A', slaT: 'NBD' });
    const c = mk('VS-3', { caseType: 'foundation', account: 'Bluebird Motors', store: 'N/A', model: 'AP-505', slaT: 'NBD' });
    const d = mk('VS-4', { caseType: 'aruba', arubaNo: 'VS-4', account: 'Harbor Foods', store: '77', model: 'AP-505', slaT: 'NBD' }); d.csr = true;
    [a, b2, c, d].forEach(x => { CASES.unshift(x); logc(x, 'Case created', 'Jeff Bote', 't') }); render(); return [a.id, b2.id, c.id, d.id] });
  await sleep(2000);
  const [pb, B] = await open(); await B.evaluate(() => { ME = { role: 'agent', name: STAFF.find(p => !isMgr(p)).name }; applyMe(); lpHide(); try { hideWelcome() } catch (e) {} }); await sleep(1500);

  // the tile on the tool shelf (also when no link tools are set up), first, on every case (CSR too)
  await A.evaluate(() => { window.__vsOps = []; const f = window.__petVendor; window.__petVendor = function (op, a) { window.__vsOps.push(op); return f(op, a) } });
  await A.evaluate(id => openCaseModal(id), ids[0]); await sleep(800);
  check('the case shows a "Vendor Selector" tile in Tools for this case', await A.evaluate(() => { const t = document.querySelector('#case-body .tl-shelf .vs-tile'); return !!t && /Vendor Selector/.test(t.textContent) && !/cost/i.test(t.querySelector('.nm').textContent) }));
  check('... and a Vendor / Site line in the case details (not set yet)', await A.evaluate(() => { const r = document.getElementById('vs-row'); return !!r && /Vendor/.test(r.textContent) && /Not set/.test(r.textContent) }));
  check('... the tile is on a CSR case too, with its Vendor line', await A.evaluate(id => { const c = getCase(id); return toolShelf(c).includes('vs-tile') && /Vendor/.test(vsCaseRow(c)) }, ids[3]));
  check('... and it is the first tool, before the link tools', await A.evaluate(id => { const c = getCase(id), keep = TOOLS; TOOLS = [{ id: 'tx', name: 'Link tool', url: 'https://example.com/{id}', types: [ctype(c)] }]; const h = toolShelf(c); TOOLS = keep; const a = h.indexOf('vs-tile'), b = h.indexOf('Link tool'); return a >= 0 && b > a }, ids[0]));
  check('the selector and the rate card come with the page (after the app\'s script), not through the data connection', await A.evaluate(() => { const rc = document.getElementById('vs-rc'), code = document.getElementById('vs-code'); return !!rc && rc.textContent.length > 50000 && !!code && typeof window.__vsReal === 'function' && !!(rc.compareDocumentPosition(document.querySelector('script:not([src])')) & Node.DOCUMENT_POSITION_PRECEDING) }));
  // open the pop-up
  await A.click('#case-body .vs-tile');
  let w = await until(A, () => !!document.querySelector('#vs-modal #vs-sum') && document.getElementById('vs-modal').style.display === 'flex');
  check('clicking the tile opens the Vendor Selector pop-up (rate card from the page)', w >= 0, await A.evaluate(() => document.getElementById('vs-bd') && document.getElementById('vs-bd').textContent.slice(0, 200)));
  check('... no code or rate card fetched through the data connection', await A.evaluate(() => !__vsOps.includes('vendor_code') && !__vsOps.includes('vendor_rates')), await A.evaluate(() => __vsOps));
  check('... the text is the size of the case details (12-14 px), no Rate card tab in the pop-up', await A.evaluate(() => { const px = e => parseFloat(getComputedStyle(e).fontSize); const L = [document.querySelector('#vs-modal label'), $('vs-country'), document.querySelector('#vs-modal .vs-bd')]; return L.every(e => e && px(e) <= 14) && !document.querySelector('#vs-modal [data-tab]') }));
  check('... above the case window, which stays open behind it', await A.evaluate(() => !document.getElementById('case-modal').classList.contains('hidden') && +getComputedStyle(document.getElementById('vs-modal')).zIndex > 50));
  const f = await A.evaluate(() => ({ dev: $('vs-device').value, sla: $('vs-sla').value, lift: $('vs-lift').value, tz: $('vs-tz').value, ws: $('vs-ws').value, we: $('vs-we').value, country: $('vs-country').value }));
  check('filled in from the case: device from the model, SLA, lift, window start / end and its time zone', f.dev === 'Access Points' && f.sla === '4HR|REPAIR_TIME' && f.lift === "26' Scissor" && f.tz === 'America/New_York' && f.ws === '2027-01-12T10:00' && f.we === '2027-01-12T14:00' && f.country === '', f);
  check('... the first time for this store the site is asked for', await A.evaluate(() => /First time for store/.test($('vs-shint').textContent) && /Choose the site country/.test($('vs-sum').textContent)));
  // pick the site with the dropdowns
  await A.selectOption('#vs-country', 'United States'); await sleep(150);
  await A.selectOption('#vs-state', 'TX'); await sleep(150);
  await A.click('#vs-postal'); await A.type('#vs-postal', '7500', { delay: 20 }); await sleep(200);
  check('postal code dropdown lists the codes of the chosen state', await A.evaluate(() => { const l = [...document.querySelectorAll('#vs-postal-l [data-i]')].map(x => x.textContent); return l.length > 0 && l.every(x => x.startsWith('7500')) }));
  await pa.keyboard.press('ArrowDown'); await pa.keyboard.press('Enter'); await sleep(300);
  const top = await A.evaluate(() => [...document.querySelectorAll('#vs-pod .pc')].map(x => ({ v: x.querySelector('h4').textContent, usd: x.querySelector('.usd').textContent })));
  check('the top 3 vendors are shown, cheapest first, in US dollars', top.length === 3 && top.every(x => /^\$[\d,]+\.\d\dUSD$/.test(x.usd)) && top.map(x => +x.usd.replace(/[^\d.]/g, '')).every((x, i, a) => !i || a[i - 1] <= x), top);
  check('... the account-only contract counts for this account (checked on the server, the real name is never shown)', top.some(x => x.v === 'Hemmersbach US') && await A.evaluate(() => !document.getElementById('vs-modal').textContent.includes('#1234')), top);
  check('... every amount on the cards is in USD (no other currency shown)', await A.evaluate(() => !/\b(CAD|EUR|JPY|SGD|AUD|MXN|BRL)\b/.test(document.getElementById('vs-pod').textContent)));
  check('... the site local time is worked out from the window (ET 10:00 = 09:00 in Texas)', await A.evaluate(() => /09:00 - 13:00/.test($('vs-loc').textContent) && /CST/.test($('vs-loc').textContent)), await A.evaluate(() => $('vs-loc').textContent));
  if (shots) await pa.screenshot({ path: shots + '/vendor_selector.png' });
  // choose a vendor
  const first = top[0].v;
  await A.click('#vs-pod .pc:first-child .pk-b button'); await sleep(600);
  const rec = await A.evaluate(id => { const c = getCase(id); return { v: c.vendor, s: c.site, log: c.log.some(l => l.action === 'Vendor selected' && l.details.includes(c.vendor.name)) } }, ids[0]);
  check('Select records the vendor and the site on the case, with a history line', rec.v && rec.v.name === first && rec.v.by === 'Jeff Bote' && rec.s && rec.s.country === 'United States' && rec.s.state === 'TX' && /^7500/.test(rec.s.postal) && rec.log, rec);
  check('... the case details show it', await A.evaluate(() => { const r = document.getElementById('vs-row'); return !!r && r.textContent.includes(getCase(openId).vendor.name) && r.textContent.includes('TX') }));
  w = await until(B, (id) => { const c = getCase(id); return !!(c && c.vendor && c.site && c.site.state === 'TX') }, ids[0]);
  check('... and reaches the other screen within seconds (realtime)', w >= 0, w);
  // Escape closes the pop-up, the case stays open
  await pa.keyboard.press('Escape'); await sleep(300);
  check('Escape closes the pop-up and leaves the case window open', await A.evaluate(() => document.getElementById('vs-modal').style.display === 'none' && !document.getElementById('case-modal').classList.contains('hidden')));
  // revisits: every visit is priced and the case shows the running estimated cost
  const one = await A.evaluate(id => getCase(id).vendor.usd, ids[0]);
  await A.evaluate(id => { const c = getCase(id); c.revisit = { cause: 'DOA', causeOther: '', tid: 'TASK-RV1', doc: 'Part DOA', by: 'Jeff Bote', at: fmt12(simNow()) }; logc(c, 'Revisit tagged', 'Jeff Bote', 'DOA'); queueSave(c); caseRedraw() }, ids[0]); await sleep(500);
  check('a revisit added after the vendor was chosen shows in the running estimated cost at once (2 visits, first visit\'s estimate)', await A.evaluate(o => { const r = document.getElementById('vs-runc'); const R = vsRun(getCase(openId)); return !!r && /Running estimated cost/.test(r.textContent) && /2 visits/.test(r.textContent) && R.n === 2 && R.est === 1 && Math.abs(R.total - 2 * o) < 0.01 }, one), await A.evaluate(() => (document.getElementById('vs-runc') || {}).textContent));
  await A.click('#case-body .vs-tile'); await until(A, () => !!document.querySelector('#vs-run') && document.getElementById('vs-run').style.display !== 'none' && /Total for the case/.test(document.getElementById('vs-run').textContent));
  const rv = await A.evaluate(id => { const c = getCase(id); return { v: c.vendor, log: c.log.some(l => l.action === 'Running estimate updated'), cards: [...document.querySelectorAll('#vs-pod .pc .usd')].map(x => x.textContent), pv: (document.querySelector('#vs-pod .pc .pv') || {}).textContent || '', opts: [...document.querySelectorAll('#vs-visit option')].map(o => o.textContent), run: document.getElementById('vs-run').textContent } }, ids[0]);
  check('... opening the Vendor Selector prices the revisit with the case vendor and saves it (history line)', rv.v.visits && rv.v.visits.length === 2 && Math.abs(rv.v.total - rv.v.visits[0].usd - rv.v.visits[1].usd) < 0.01 && rv.log, rv.v);
  check('... the cards rank by the total for both visits and show what each visit adds', rv.cards.every(x => /2 visits/.test(x)) && /First visit \$[\d,.]+ · Revisit #1 \$[\d,.]+/.test(rv.pv) && rv.opts.length === 2 && /Revisit #1 · TASK-RV1/.test(rv.opts[1]), rv);
  check('... the running estimate panel (in the pop-up, above the cards) lists each visit and the total', await A.evaluate(() => { const r = document.querySelector('#vs-modal #vs-run'); return !!r && r.offsetHeight > 0 }) && /First visit/.test(rv.run) && /Revisit #1/.test(rv.run) && /Total for the case \(2 visits\)/.test(rv.run), rv.run);
  // a second revisit with its own (added) window at night: priced out of hours, appears while the pop-up is open
  await A.evaluate(id => { const c = getCase(id), s = Date.UTC(2027, 0, 14, 3), H = 36e5; c.mwUp = (c.mwUp || []).concat([{ s, e: s + 3 * H, tz: 'ET', z: 'America/New_York', by: 'Jeff Bote', ts: Date.now(), add: true, reason: 'Revisit', reasonNote: '' }]); c.rvMore = [{ id: 'rvT2', cause: 'Lift', causeOther: '', tid: 'TASK-RV2', doc: 'Wrong lift', by: 'Jeff Bote', at: fmt12(simNow()) }]; logc(c, 'Revisit added', 'Jeff Bote', 'Lift'); queueSave(c); caseRedraw() }, ids[0]);
  w = await until(A, id => { const c = getCase(id); return c.vendor.visits && c.vendor.visits.length === 3 && c.vendor.visits[1].usd > c.vendor.visits[0].usd && document.querySelectorAll('#vs-visit option').length === 3 }, ids[0]);
  const r3 = await A.evaluate(id => { const c = getCase(id); return { v: c.vendor, run: document.getElementById('vs-run').textContent } }, ids[0]);
  check('a window added for the revisit (at night) and a second revisit are picked up while the pop-up is open: Revisit #1 is priced again out of hours', w >= 0 && r3.v.visits[2].k === 'rvT2' && r3.v.visits[1].usd > r3.v.visits[0].usd && Math.abs(r3.v.visits[2].usd - r3.v.visits[0].usd) < 0.01 && /Total for the case \(3 visits\)/.test(r3.run), r3);
  await A.selectOption('#vs-visit', '1'); await sleep(200);
  if (shots) await pa.screenshot({ path: shots + '/vendor_selector_revisits.png' });
  check('... choosing that visit shows its window (09:00 PM ET = 21:00 in Texas, out of office hours)', await A.evaluate(() => $('vs-ws').value === '2027-01-13T22:00' && /20:00|21:00/.test($('vs-loc').textContent)), await A.evaluate(() => [$('vs-ws').value, $('vs-loc').textContent]));
  w = await until(B, id => { const c = getCase(id); return !!(c && c.vendor && c.vendor.visits && c.vendor.visits.length === 3) }, ids[0]);
  check('... the running estimate reaches the other screen (realtime)', w >= 0, w);
  await pa.keyboard.press('Escape'); await sleep(300);
  check('... and the case details show the 3-visit total', await A.evaluate(() => { const R = vsRun(getCase(openId)); return R.n === 3 && R.est === 0 && document.getElementById('vs-runc').textContent.includes(vsUsd(R.total)) }));
  // the next case of the same account + store (typed differently) fills the site in, on the other screen
  await B.evaluate(id => openCaseModal(id), ids[1]); await sleep(800);
  await B.evaluate(id => vsOpen(id), ids[1]);
  w = await until(B, () => !!document.querySelector('#vs-modal #vs-sum') && $('vs-country').value === 'United States');
  check('the next case of the same store ("1234" vs "Store 1234") gets the saved site', w >= 0 && await B.evaluate(() => $('vs-state').value === 'TX' && /^7500/.test($('vs-postal').value) && /Site saved for store/.test($('vs-shint').textContent)), await B.evaluate(() => [$('vs-country').value, $('vs-state').value, $('vs-postal').value, $('vs-shint').textContent]));
  check('... device from its model (JL659A → Routers/Switches) and NBD from the case', await B.evaluate(() => $('vs-device').value === 'Routers/Switches' && $('vs-sla').value === 'NBD|RESPONSE_TIME'));
  check('... an agent has no Rate card section (Settings → Timezone and Data is for managers)', await B.evaluate(() => vsRatesSection() === '' && !document.querySelector('#vs-modal [data-tab]')));
  await B.evaluate(() => vsClose());
  // a case with no store: nothing is guessed; the account's saved sites are offered by country
  await A.evaluate(id => { openCaseModal(id); vsOpen(id) }, ids[2]);
  w = await until(A, () => !!document.querySelector('#vs-modal #vs-sum') && /No store number/.test($('vs-shint').textContent));
  check('a case with no store number asks for the site (nothing guessed)', w >= 0 && await A.evaluate(() => $('vs-country').value === ''));
  // time zone: the window can be read in another zone
  await A.evaluate(() => { $('vs-country').value = 'Philippines'; $('vs-country').dispatchEvent(new Event('change', { bubbles: true })); $('vs-ws').value = '2027-01-14T09:00'; $('vs-we').value = '2027-01-14T13:00'; $('vs-tz').value = 'Asia/Manila'; $('vs-tz').dispatchEvent(new Event('change', { bubbles: true })) }); await sleep(300);
  check('changing the time zone of the window re-reads the times (Manila 09:00 = site 09:00, in office hours)', await A.evaluate(() => /09:00 - 13:00/.test($('vs-loc').textContent) && /In office hours/.test($('vs-sum').textContent)));
  // the rate card: Settings → Timezone and Data (manager)
  await A.evaluate(() => { vsClose(); openSettings(); setTabTo('tz') });
  w = await until(A, () => { const e = document.getElementById('vs-rates'); return !!e && /Import Excel/.test(e.textContent) });
  check('a manager has the Vendor rate card in Settings → Timezone and Data: import, download current, download template, exchange rates', w >= 0 && await A.evaluate(() => { const t = $('vs-rates').textContent; return !!document.querySelector('#set-body #vs-rates') && /Import Excel/.test(t) && /Download current rate card/.test(t) && /Download template/.test(t) && /Exchange rates to USD/.test(t) && /3,807/.test(t) }));
  // exchange-rate override saved for everyone
  await A.evaluate(() => { const i = document.querySelector('#vs-rates [data-fx="CAD"]'); i.value = '0.7'; }); await A.click('#vs-rates [data-act="fx"]'); await sleep(500);
  w = await until(B, () => { try { return !!(window.__VS && __VS.cfg === undefined) || true } catch (e) { return false } });
  check('an exchange-rate override is saved to config/vendorRates', await A.evaluate(() => !!(__VS.cfg && __VS.cfg.fx && __VS.cfg.fx.CAD === 0.7)));
  // import an Excel rate card (the Excel library comes from the internet: a stand-in reads the sheets here) and apply it for everyone
  await A.evaluate(() => { const m = __VS.m, hd = RC.SPEC.Rate_Card.cols.map(c => c.h), rows = m.sheets.Rate_Card.filter(r => r[1] === 'Barrister USA' && r[6] === 'Labor').slice(0, 3).map(r => { const x = r.slice(); x[10] = 199; return x });
    window.XLSX = { read: () => ({ SheetNames: ['Rate_Card'], Sheets: { Rate_Card: [['Rate Card'], [], [], hd].concat(rows) } }), utils: { sheet_to_json: ws => ws } } });
  await A.setInputFiles('#vs-file', { name: 'test_rates.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from('x') }); await sleep(800);
  check('importing an Excel file shows the check screen first (3 rates changed, rows not in the file kept)', await A.evaluate(() => { const t = $('vs-prev').textContent; return /Check before applying/.test(t) && /Changed/.test(t) && $('vs-m-ups').checked && __VS.pend && RC.diff(__VS.m, __VS.pend.next).Rate_Card.chg === 3 }), await A.evaluate(() => $('vs-prev') && $('vs-prev').textContent.slice(0, 300)));
  await A.click('#vs-rates [data-act="apply"]'); await sleep(1500);
  check('... Apply saves it for everyone (kept in the database)', await A.evaluate(() => /Applied for everyone/.test($('vs-msg').textContent) && !!__VS.cfg.asset), await A.evaluate(() => $('vs-msg').textContent));
  await B.evaluate(id => vsOpen(id), ids[1]);
  w = await until(B, () => !!(window.__VS && __VS.m && __VS.m.meta && __VS.m.meta.source === 'test_rates.xlsx'));
  check('... a screen opening the Vendor Selector afterwards uses the imported rate card', w >= 0, await B.evaluate(() => window.__VS && __VS.m && __VS.m.meta));
  await B.evaluate(() => vsClose());
  // downloads (the Excel writer comes from the internet: a stand-in records the sheets)
  await A.evaluate(MX => { eval(MX) }, MOCKXL); await A.evaluate(() => { window.__xl.sheets = [] });
  await A.click('#vs-rates [data-act="tpl"]'); await sleep(800);
  check('Download template builds the formatted workbook (all sheets)', await A.evaluate(() => /Downloaded Rate_Card_Template.xlsx/.test($('vs-msg').textContent) && ['Read_Me', 'Rate_Card', 'Vendor_Rules', 'Geography', 'FX', 'Lists'].every(n => __xl.sheets.includes(n))), await A.evaluate(() => [$('vs-msg').textContent, __xl.sheets]));
  await A.evaluate(() => { vsClose(); closeSettings() });
  // the rest of the case window still works: typing a field on A reaches B
  await A.evaluate(id => openCaseModal(id), ids[0]); await sleep(500);
  await A.fill('#cd-model', 'AP-655'); await A.evaluate(() => document.getElementById('cd-model').dispatchEvent(new Event('change', { bubbles: true }))); await sleep(200);
  w = await until(B, id => (getCase(id) || {}).model === 'AP-655', ids[0]);
  check('other case fields still save and reach the other screen (unchanged)', w >= 0, w);
  check('no page errors', !errs.length, errs);
  console.log(fails ? 'RESULT: FAIL (' + fails + ')' : 'RESULT: PASS'); await b.close(); process.exit(fails ? 1 : 0);
})().catch(e => { console.error('ERROR', e); process.exit(2); });
