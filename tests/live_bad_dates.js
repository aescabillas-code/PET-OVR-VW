// Live (Dec 2, white screen): cases whose maintenance window date cannot be shown (a mistyped year, text, an empty or
// broken value), odd saved fields and bad alarm settings must not stop the page from drawing — since Nov 27 (23:25) one such
// date made every redraw fail ("Invalid time value"), which left a white / empty screen.
//   python3 tests/live_host.py . 8843 &   node tests/live_bad_dates.js 8843
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  let fails = 0; const check = (n, ok, x) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  ' + String(JSON.stringify(x)).slice(0, 400))); if (!ok) fails++; };
  const b = await require('./_pw_quiet').launch();
  const ctx = await b.newContext({ viewport: { width: 1400, height: 900 } }); let p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(String(e).slice(0, 300))); p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push('console: ' + m.text().slice(0, 300)) });
  await p.goto('http://127.0.0.1:' + process.argv[2] + '/'); await sleep(3500); let A = p.frames().find(x => x.url().includes('/app'));
  await A.evaluate(async () => {
    STAFF = J(DEMO_STAFF).map(p => { delete p.demo; return p }); ensureMgrs(STAFF); STAFFLOADED = true; saveStaff(true, true);
    const a = STAFF.find(p => !isMgr(p)).name, n = Date.now();
    const docs = [
      { id: 'PZ-1', owner: a, mw: { s: '2026-11-20T10:00', e: '' } },
      { id: 'PZ-2', owner: a, mw: '2026-11-20 10:00' },
      { id: 'PZ-3', owner: a, mw: { s: n - 36e5 }, mwUp: { s: n } },
      { id: 'PZ-4', owner: a, mw: { s: n + 36e5, tz: 'ET' }, mwAck: 'yes', mwLater: 5, tmp: 'x' },
      { id: 'PZ-5', owner: a, items: null, log: null },
      { id: 'PZ-6', owner: a, items: [{ id: 'i', text: 'x', rem: { at: 'tomorrow' } }, null] },
      { id: 'PZ-7', owner: null, mw: { s: null }, mwUp: [null] },
      { id: 'PZ-8', owner: a, mw: { s: 1e20 } },
      { id: 'PZ-9', owner: a, mw: { s: -5 }, ownh: 'bad' },
      { id: 'PZ-10', owner: a, mwUp: [{ s: n - 1e6 }, { s: 'abc' }], tmp: { n: 'Someone' } },
    ];
    for (const d of docs) { const c = Object.assign(mkCase(d.id, d.owner || a, {}), d); await dbq.collection('cases').doc(d.id).set(JSON.parse(JSON.stringify(c))) }
    await dbq.doc('config/alerts').set({ lead: 'x', snooze: null, mwLead: 'abc' });
    ME = { role: 'agent', name: a }; SIM_USER = a; applyMe(); saveMe(); lpHide();
  });
  await sleep(3000);
  for (const role of ['agent', 'manager']) {
    await p.reload(); await sleep(5000); A = p.frames().find(x => x.url().includes('/app'));
    if (role === 'manager') { await A.evaluate(() => { ME = { role: 'manager', name: 'Jeff Bote' }; applyMe(); saveMe(); lpHide(); render() }); await p.reload(); await sleep(5000); A = p.frames().find(x => x.url().includes('/app')) }
    const st = await A.evaluate(() => ({ tiles: document.querySelectorAll('#stats > div').length, rows: document.querySelectorAll('#rows tr').length, me: ME && ME.role, n: CASES.length, body: document.body.innerText.length }));
    await A.evaluate(() => { try { setDash('all'); mwTile(); setDash('all'); ['PZ-1','PZ-2','PZ-3','PZ-4','PZ-5','PZ-6','PZ-7','PZ-8','PZ-9','PZ-10'].forEach(id => { try { openCaseModal(id); hide('case-modal'); openId = null } catch (e) { console.error('open ' + id + ' ' + e) } }); openSettings(); setTabTo('reports'); rptView('trend'); setTabTo('alerts') } catch (e) { console.error('ui ' + e) } });
    await sleep(1500);
    check(role + ' screen opens and draws every case, including ones with broken maintenance window dates', st.tiles === 5 && st.rows === 10 && st.n === 10, st);
  }
  check('no errors while drawing (before the fix: "render RangeError: Invalid time value" on every refresh = white screen)', !errs.length, errs.slice(0, 3));
  await b.close(); console.log(fails ? 'RESULT: FAIL (' + fails + ')' : 'RESULT: PASS'); process.exit(fails ? 1 : 0);
})();
