// Live (Dec 2, 12:10; Dec 23: a day of the current month, with real records): an agent without a log-in on a day others logged in is
// Absent; a manager's correction (Mark present) is saved, reaches another manager's screen and survives a refresh.
//   python3 tests/live_host.py . 8845 &   node tests/live_att_fix.js 8845
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await require('./_pw_quiet').launch(); let fails = 0; const errs = []; const check = (n, ok, x) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  ' + String(JSON.stringify(x)).slice(0, 500))); if (!ok) fails++; };
  const open = async () => { const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await ctx.newPage(); p.on('pageerror', e => errs.push(String(e).slice(0, 200))); await p.goto('http://127.0.0.1:' + process.argv[2] + '/'); await sleep(3500); return [p, p.frames().find(x => x.url().includes('/app'))]; };
  const until = async (F, fn, arg) => { for (let i = 0; i < 80; i++) { try { if (await F.evaluate(fn, arg)) return i * 250 } catch (e) {} await sleep(250) } return -1 };
  const setup = () => { const ag = n => ({ name: n, role: 'Support', start: '09:00', end: '18:00', days: [1, 1, 1, 1, 1, 1, 1] }); STAFF = [ag('Roland De Juan'), ag('Fx Ana'), ag('Fx Ben')]; STAFF.forEach(p => p.sch = mkSch(p)); ensureMgrs(STAFF); STAFFLOADED = true; ME = { role: 'manager', name: 'Jeff Bote' }; applyMe(); lpHide(); try { hideWelcome() } catch (e) {} };
  const K = new Date(Date.now() + 8 * 36e5 - 5 * 864e5).toISOString().slice(0, 10), S0 = Date.parse(K + 'T09:00:00+08:00');   // five days ago in Manila
  const [pa, A] = await open(); await A.evaluate(setup); await A.evaluate(() => saveStaff(true, true)); await sleep(1500);
  // attendance is tracked since November; a colleague logged in that day
  await A.evaluate(async ([K, S0]) => { const O = Date.parse('2026-11-20T09:00:00+08:00'); await dbq.doc('att/Fx_Ben_2026-11-20').set({ n: 'Fx Ben', d: '2026-11-20', st: O, en: O + 324e5, in: O, late: 0, ts: O }); await dbq.doc('att/' + attId('Fx Ben', K)).set({ n: 'Fx Ben', d: K, sch: '09:00-18:00', st: S0, en: S0 + 324e5, in: S0, late: 0, ts: S0 }) }, [K, S0]);
  const [, B] = await open(); await B.evaluate(setup); await sleep(1200); for (const F of [A, B]) await F.evaluate(() => attHistLoad(true)); await sleep(800);
  const st = (F, n) => F.evaluate(([n, S0]) => (attOf(n, S0 - 1000, S0 + 324e5).list[0] || {}).st, [n || 'Fx Ana', S0]);
  check('an agent without a log-in on a day a colleague logged in is Absent, on both screens', await st(A) === 'Absent' && await st(B) === 'Absent' && await st(A, 'Fx Ben') === 'On time', [await st(A), await st(B), await st(A, 'Fx Ben')]);
  await A.evaluate(K => { RPT.from = K; RPT.to = K; openSettings(); setTabTo('reports'); rptView('perf') }, K); await sleep(800);
  await A.evaluate(() => { const d = document.querySelector('[data-lazy="att"]'); if (d && !d.closest('details').open) d.closest('details').querySelector('summary').click();   /* Dec 9: the Attendance list is built when opened */ }); await sleep(400);
  check('the manager sees "Mark present" on an Absent row', await A.evaluate(() => /Mark present/.test(document.getElementById('set-body').innerHTML)));
  await A.evaluate(K => attMark('Fx Ana', K, 'present'), K);
  const fixed = S0 => (attOf('Fx Ana', S0 - 1000, S0 + 324e5).list[0] || {}).st === 'Present (corrected)';
  check('the correction is saved and reaches the other manager\'s screen', (await until(B, fixed, S0)) >= 0, await st(B));
  await pa.reload(); await sleep(4500); const A2 = pa.frames().find(x => x.url().includes('/app')); await A2.evaluate(setup);
  check('... and is still there after a refresh', (await until(A2, fixed, S0)) >= 0, await st(A2));
  check('no browser errors', !errs.length, errs);
  await b.close(); console.log(fails ? 'RESULT: FAIL (' + fails + ')' : 'RESULT: PASS'); process.exit(fails ? 1 : 0);
})();
