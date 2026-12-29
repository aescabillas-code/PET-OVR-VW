// Live (Dec 27): a case right after it was added. 1. The next changes go out as changes, not as the whole case again (that put back what a
// colleague or the automatic work had changed in the same second). 2. A case number that was deleted can be added again and is saved.
//   MONGO=1 python3 tests/live_host.py . 8791 &    node tests/live_new_case.js 8791
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await require('./_pw_quiet').launch(); let fails = 0; const errs = [], check = (n, ok, x) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  ' + String(JSON.stringify(x)).slice(0, 600))); if (!ok) fails++; };
  const P = process.argv[2], app = p => p.frames().find(x => x.url().includes('/app')), until = async (fn, n = 80, ms = 150) => { for (let i = 0; i < n; i++) { try { if (await fn()) return true } catch (e) {} await sleep(ms) } return false };
  const open = async () => { const c = await b.newContext({ viewport: { width: 1300, height: 850 } }), p = await c.newPage(); p.on('pageerror', e => errs.push(String(e).slice(0, 200))); await p.goto('http://127.0.0.1:' + P + '/'); await until(() => app(p) && app(p).evaluate(() => typeof STAFF !== 'undefined' && !!GOT.cases && !!GOT.staff && !!GOT.att), 200); return p };
  const me = n => { ME = { role: 'manager', name: n }; SIM_USER = n; applyMe(); lpHide(); try { hideWelcome() } catch (e) {} };
  const pa = await open(), A = app(pa); await A.evaluate(me, 'Jeff Bote');
  await A.evaluate(() => { const H = h => String((h + 24) % 24).padStart(2, '0') + ':00', h = wall(Date.now()).getHours(); STAFF = ['Nc Amy', 'Nc Ben'].map(n => ({ name: n, role: 'Support', shift: 'x', start: H(h - 1), end: H(h + 7), days: [1, 1, 1, 1, 1, 1, 1], status: 'available' })); STAFF.forEach(p => p.sch = mkSch(p)); ensureMgrs(STAFF); STAFFLOADED = true; saveStaff(false, true) });
  const pb = await open(), B = app(pb); await until(() => B.evaluate(() => STAFF.some(p => p.name === 'Nc Amy'))); await B.evaluate(me, 'Jeff Bote');
  const calls = await A.evaluate(async () => { window.__calls = []; const D = dbq.doc.bind(dbq); dbq = Object.assign({}, dbq, { doc: p => { const r = D(p); return p === 'cases/NC-1' ? Object.assign({}, r, { set: d => { __calls.push(['whole case']); return r.set(d) }, update: d => { __calls.push(['change', Object.keys(d).filter(k => k !== '__mb').sort().join()]); return r.update(d) } }) : r } });
    const c = mkCase('NC-1', 'Nc Amy', { account: 'New case store' }); CASES.unshift(c); queueSave(c); render(); saveNow(c.id, c); await new Promise(r => setTimeout(r, 5));
    c.items.push({ id: 'n1', text: 'Second change', done: false, rem: null, by: 'Jeff Bote', at: Date.now() }); queueSave(c); saveNow(c.id, c); c.sev = 'Sev 2'; queueSave(c); saveNow(c.id, c); return REALRAW['NC-1'] ? 'too late' : 'in time' });
  await until(() => A.evaluate(() => !!REALRAW['NC-1'] && !PEND.has('NC-1'))); const L = await A.evaluate(() => __calls);
  check('a new case is sent whole once; what follows goes out as changes', calls === 'in time' && L.filter(x => x[0] === 'whole case').length === 1 && L.some(x => x[0] === 'change' && /items/.test(x[1])) && L.some(x => x[0] === 'change' && /sev/.test(x[1])), { calls, L });
  const seen = await until(() => B.evaluate(() => { const c = getCase('NC-1'); return c && c.sev === 'Sev 2' && c.items.filter(i => i.id === 'n1').length === 1 })); check('... and all of it reaches the other screen, nothing twice', seen, await B.evaluate(() => { const c = getCase('NC-1'); return c && [c.sev, c.items.map(i => i.id)] }));
  // the same number again after it was deleted: on the screen that deleted it, and on another one
  for (const [who, F, O] of [['the screen that deleted it', A, B], ['another screen', B, A]]) {
    await A.evaluate(() => { const c = getCase('NC-1'); deleteCaseAct('NC-1', { textContent: '' }); deleteCaseAct('NC-1', { textContent: '' }) }); const gone = await until(() => O.evaluate(() => !getCase('NC-1')).then(async x => x && await F.evaluate(() => !getCase('NC-1')))); await sleep(700);
    await F.evaluate(w => { const c = mkCase('NC-1', 'Nc Ben', { account: 'Added again on ' + w }); CASES.unshift(c); queueSave(c); render() }, who);
    const ok = await until(() => O.evaluate(w => { const c = getCase('NC-1'); return !!c && c.account === 'Added again on ' + w }, who)); const db = await F.evaluate(async () => { const s = await dbq.doc('cases/NC-1').get(); return s.exists ? s.data().account : 'not in the database' });
    check('a deleted case number added again on ' + who + ' is saved and shows on the other screen', gone && ok && db === 'Added again on ' + who, { gone, ok, db }); await until(() => F.evaluate(() => !!REALRAW['NC-1'] && !PEND.has('NC-1'))); await until(() => A.evaluate(() => !!getCase('NC-1') && !!REALRAW['NC-1'])) }
  check('no error on the page', !errs.length, errs); await b.close(); console.log(fails ? 'RESULT: FAIL (' + fails + ')' : 'RESULT: PASS'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error('FAIL ' + String(e && e.stack || e).slice(0, 500)); process.exit(1) });
