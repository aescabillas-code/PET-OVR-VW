// Live (Dec 8): a POC who holds temporarily reassigned cases and is still not logged in (absent in Agent Status) 5 minutes
// after the start of their shift: ALL those cases go to the current POC on duty, with no approval. The POC on duty's screen
// gets the notice, the move reaches the other screens at once, and a POC absent for less than 5 minutes keeps theirs.
//   python3 tests/live_host.py . 8851 &   node tests/live_poc_absent.js 8851      (also with MONGO=1)
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await require('./_pw_quiet').launch(); let fails = 0; const errs = []; const check = (n, ok, x) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  ' + String(JSON.stringify(x)).slice(0, 600))); if (!ok) fails++; };
  const open = async () => { const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await ctx.newPage(); p.on('pageerror', e => errs.push(String(e).slice(0, 200))); await p.goto('http://127.0.0.1:' + process.argv[2] + '/'); await sleep(3500); return [p, p.frames().find(x => x.url().includes('/app'))]; };
  const until = async (F, fn, arg, n = 200) => { const t0 = Date.now(); for (let i = 0; i < n; i++) { try { if (await F.evaluate(fn, arg)) return Date.now() - t0 } catch (e) {} await sleep(250) } return -1 };
  const [pm, M] = await open();
  await M.evaluate(() => { const T = m => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0') }, nm = minOf(simNow()), n = Date.now();
    const pto = {}; pto[dkey(wall(n))] = 'PTO'; pto[dkey(wall(n + 864e5))] = 'PTO';
    ME = { role: 'manager', name: 'Jeff Bote' }; applyMe(); lpHide(); try { hideWelcome() } catch (e) {}
    STAFF = [{ name: 'Pa Owner', role: 'Support', start: T(nm - 60), end: T(nm + 300), msch: pto },
      { name: 'Pa Abs', role: 'Coordinator', start: T(nm - 10), end: T(nm + 400) },     /* POC, shift started 10 minutes ago, not logged in */
      { name: 'Pa New', role: 'Coordinator', start: T(nm - 1), end: T(nm + 400) },      /* POC, shift started 1 minute ago, not logged in (the run takes well under 4 minutes) */
      { name: 'Pa Cod', role: 'Coordinator', start: T(nm - 120), end: T(nm + 400) }];  /* POC on duty */
    STAFF.forEach(p => { p.days = [1, 1, 1, 1, 1, 1, 1]; p.sch = mkSch(p) }); ensureMgrs(STAFF); STAFFLOADED = true; saveStaff(true, true); COORDS = ['Pa Abs', 'Pa New', 'Pa Cod']; dbq.doc('config/coordinators').set({ list: COORDS, ts: Date.now() });
    COD = { cur: { n: 'Pa Cod', from: Date.now() - 36e5 }, hist: [] }; try { dbq.doc('config/cod').set(COD) } catch (e) {}
    render() });
  await sleep(2000);
  const [pc, C] = await open();
  await until(C, () => (COORDS || []).includes('Pa Cod') && STAFF.some(p => p.name === 'Pa Cod') && !!getCase('PA-1'));
  await C.evaluate(() => { const i = STAFF.findIndex(p => p.name === 'Pa Cod'); pickAgent(i); try { hideWelcome() } catch (e) {} });
  const li = await until(M, () => { const p = pers('Pa Cod'); return !!p && !isAbsentNow(p, Date.now()) && isAbsentNow(pers('Pa Abs'), Date.now()) }, null, 120);
  check('the POC on duty is logged in (seen on the manager\'s screen); the others are not', li >= 0, li);
  await M.evaluate(() => { const n = Date.now();
    const mk = (id, hold, alarmAt) => { const c = mkCase(id, 'Pa Owner', { account: id + ' store' }); c.items = [{ id: 'ra', text: 'Call the site', done: false, rem: { at: alarmAt, text: 'Call the site', by: 'Pa Owner', setAt: n - 5 * 36e5 } }];
      c.tmp = { n: hold, from: 'Pa Owner', at: n - 3 * 36e5, due: n - 2 * 36e5, kind: 'alarm', st: 'ok' }; CASES.unshift(c); queueSave(c) };
    mk('PA-1', 'Pa Abs', n - 2 * 36e5);       /* alarm still open */
    mk('PA-2', 'Pa Abs', n + 3 * 36e5);       /* nothing open: the next alarm is already set */
    mk('PA-3', 'Pa New', n - 2 * 36e5);       /* holder absent for only 1 minute */
    mk('PA-4', 'Pa Cod', n - 2 * 36e5);       /* held by the POC on duty, present */
    render() });
  const t1 = await until(C, () => ['PA-1', 'PA-2'].every(id => { const c = getCase(id); return c && c.tmp && c.tmp.n === 'Pa Cod' }));
  check('all the cases of the absent POC (5 minutes after the start of the shift) go to the POC on duty, whether their alarm is open or not', t1 >= 0, await C.evaluate(() => ['PA-1', 'PA-2', 'PA-3', 'PA-4'].map(id => getCase(id).tmp)));
  check('... taken at once (no approval), logged with the reason', await C.evaluate(() => ['PA-1', 'PA-2'].every(id => { const c = getCase(id); return c.tmp.st === 'ok' && c.tmp.prev === 'Pa Abs' && c.log.some(l => l.action === 'Temporary ownership moved' && /Pa Abs is absent \(not logged in 5 minutes after the start of the shift\)/.test(l.details) && /Pa Cod \(POC on duty\)/.test(l.details)) })));
  check('... the POC absent for less than 5 minutes and the POC on duty keep theirs', await C.evaluate(() => getCase('PA-3').tmp.n === 'Pa New' && getCase('PA-4').tmp.n === 'Pa Cod' && !getCase('PA-4').tmp.prev));
  const t2 = await until(M, () => ['PA-1', 'PA-2'].every(id => { const c = getCase(id); return c && c.tmp && c.tmp.n === 'Pa Cod' }));
  check('the move is on the manager\'s screen too', t2 >= 0, t2);
  check('... and the POC on duty gets the notice (information, no Approve)', (await until(C, () => { const h = document.getElementById('tmp-pop').innerHTML; return !document.getElementById('tmp-pop').classList.contains('hidden') && /have this case temporarily/.test(h) && h.includes('PA-1') && !h.includes('Approve') }, null, 60)) >= 0);
  check('no browser errors', !errs.length, errs);
  await b.close(); console.log(fails ? 'RESULT: FAIL (' + fails + ')' : 'RESULT: PASS'); process.exit(fails ? 1 : 0);
})();
