// Live (Dec 2, 21:50): coordinators' log-ins are recorded and saved (also a coordinator signed in with manager access); the
// manager's screen sees each log-in within seconds, also while the coordinator's screen keeps saving (typing); a reminder and
// a case change from a busy screen still reach the other screen quickly.
//   python3 tests/live_host.py . 8846 &   node tests/live_coord_login.js 8846      (also with LIGHT=1)
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await require('./_pw_quiet').launch(); let fails = 0; const errs = []; const check = (n, ok, x) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  ' + String(JSON.stringify(x)).slice(0, 500))); if (!ok) fails++; };
  const open = async () => { const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await ctx.newPage(); p.on('pageerror', e => errs.push(String(e).slice(0, 200))); await p.goto('http://127.0.0.1:' + process.argv[2] + '/'); await sleep(3500); return [p, p.frames().find(x => x.url().includes('/app'))]; };
  const until = async (F, fn, arg, n = 80) => { const t0 = Date.now(); for (let i = 0; i < n; i++) { try { if (await F.evaluate(fn, arg)) return Date.now() - t0 } catch (e) {} await sleep(250) } return -1 };
  const staff = () => { const T = m => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0') }, nm = minOf(simNow()); return [{ name: 'Lc Coord', role: 'Coordinator', start: T(nm - 15), end: T(nm + 400) }, { name: 'Lc Mgrcoord', role: 'Coordinator', start: T(nm - 15), end: T(nm + 400) }, { name: 'Lc Agent', role: 'Support', start: T(nm - 15), end: T(nm + 400) }] };
  const [pm, M] = await open();
  await M.evaluate(st => { STAFF = st; STAFF.forEach(p => { if (!p.days) { p.days = [1, 1, 1, 1, 1, 1, 1]; p.sch = mkSch(p) } }); ensureMgrs(STAFF); STAFFLOADED = true; saveStaff(true, true); COORDS = ['Lc Coord', 'Lc Mgrcoord']; try { dbq.doc('config/coords').set({ list: COORDS }) } catch (e) {} ME = { role: 'manager', name: 'Jeff Bote' }; applyMe(); lpHide(); try { hideWelcome() } catch (e) {} }, await M.evaluate(staff));
  await sleep(2000);
  const absent = n => M.evaluate(n => { const p = pers(n), sh = p && shiftAt(p, Date.now()); return !!(sh && !(attGet(p.name, sh.k, sh.st, sh.en) || {}).in) }, n);
  check('before signing in, the coordinators show no log-in (Absent)', await absent('Lc Coord') && await absent('Lc Mgrcoord'));
  const [pc, C] = await open(); await C.evaluate(() => { const i = STAFF.findIndex(p => p.name === 'Lc Coord'); pickAgent(i); try { hideWelcome() } catch (e) {} });
  const [pd, D] = await open(); await D.evaluate(() => { ME = { role: 'manager', name: 'Lc Mgrcoord' }; afterSignIn(); try { hideWelcome() } catch (e) {} });
  const t1 = await until(M, n => { const p = pers(n), sh = shiftAt(p, Date.now()); return !!(attGet(p.name, sh.k, sh.st, sh.en) || {}).in }, 'Lc Coord');
  const t2 = await until(M, n => { const p = pers(n), sh = shiftAt(p, Date.now()); return !!(attGet(p.name, sh.k, sh.st, sh.en) || {}).in }, 'Lc Mgrcoord');
  check('a coordinator\'s log-in is saved and shows on the manager\'s screen within seconds', t1 >= 0 && t1 < 8000, t1);
  check('a coordinator signed in with manager access too (it was never recorded before)', t2 >= 0 && t2 < 8000, t2);
  console.log('  (seen after ' + t1 + ' ms and ' + t2 + ' ms)');
  // a busy screen: the agent keeps saving (typing) while signing in and setting a reminder
  const [pa, A] = await open(); await A.evaluate(() => { const i = STAFF.findIndex(p => p.name === 'Lc Agent'); const c = mkCase('LC-1', 'Lc Agent', { account: 'Busy store' }); CASES.unshift(c); queueSave(c); window.__ty = setInterval(() => { const c = getCase('LC-1'); if (c) { c.account = 'Busy store ' + Date.now(); queueSave(c) } }, 200); pickAgent(i); try { hideWelcome() } catch (e) {} });
  const t3 = await until(M, n => { const p = pers(n), sh = shiftAt(p, Date.now()); return !!(attGet(p.name, sh.k, sh.st, sh.en) || {}).in }, 'Lc Agent');
  check('while the agent\'s screen keeps saving, the log-in still reaches the manager within seconds', t3 >= 0 && t3 < 8000, t3);
  await A.evaluate(() => { const c = getCase('LC-1'); c.items.push({ id: 'lr', text: 'Call back', done: false, rem: { at: Date.now() + 36e5, text: 'Call back', by: 'Lc Agent', setAt: Date.now() } }); queueSave(c) });
  const t4 = await until(M, () => { const c = getCase('LC-1'); return !!(c && c.items.some(i => i.id === 'lr' && i.rem)) });
  check('... a reminder set on that busy screen reaches the manager within seconds', t4 >= 0 && t4 < 6000, t4);
  console.log('  (busy screen: log-in after ' + t3 + ' ms, reminder after ' + t4 + ' ms)');
  await A.evaluate(() => clearInterval(window.__ty)); await sleep(1500);
  const acc = await A.evaluate(() => getCase('LC-1').account); const tm = await until(M, a => (getCase('LC-1') || {}).account === a, acc);
  check('... and the last typed value is saved and shown on the other screen', tm >= 0, tm);
  check('no browser errors', !errs.length, errs);
  await b.close(); console.log(fails ? 'RESULT: FAIL (' + fails + ')' : 'RESULT: PASS'); process.exit(fails ? 1 : 0);
})();
