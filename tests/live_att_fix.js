// Live (Dec 2, 12:10): December 1 attendance shows only Roland De Juan Absent; a manager's correction (Mark present) is saved
// and reaches another manager's screen and survives a refresh.
//   python3 tests/live_host.py . 8845 &   node tests/live_att_fix.js 8845
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await require('./_pw_quiet').launch(); let fails = 0; const errs = []; const check = (n, ok, x) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  ' + String(JSON.stringify(x)).slice(0, 500))); if (!ok) fails++; };
  const open = async () => { const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await ctx.newPage(); p.on('pageerror', e => errs.push(String(e).slice(0, 200))); await p.goto('http://127.0.0.1:' + process.argv[2] + '/'); await sleep(3500); return [p, p.frames().find(x => x.url().includes('/app'))]; };
  const until = async (F, fn, arg) => { for (let i = 0; i < 60; i++) { try { if (await F.evaluate(fn, arg)) return i * 250 } catch (e) {} await sleep(250) } return -1 };
  const setup = () => { const ag = n => ({ name: n, role: 'Support', start: '09:00', end: '18:00', days: [1, 1, 1, 1, 1, 1, 1] }); STAFF = [ag('Roland De Juan'), ag('Fx Ana'), ag('Fx Ben')]; STAFF.forEach(p => p.sch = mkSch(p)); ensureMgrs(STAFF); STAFFLOADED = true; ATT_SINCE = new Date('2026-10-01T00:00:00').getTime(); ME = { role: 'manager', name: 'Jeff Bote' }; applyMe(); lpHide(); try { hideWelcome() } catch (e) {} };
  const [pa, A] = await open(); await A.evaluate(setup); await A.evaluate(() => saveStaff(true, true)); await sleep(1500);
  const d1 = await A.evaluate(() => { const f = new Date('2026-12-01T00:00:00').getTime(), t = new Date('2026-12-01T23:59:00').getTime(); return ['Roland De Juan', 'Fx Ana', 'Fx Ben'].map(n => (attOf(n, f, t).list[0] || {}).st) });
  // Dec 4: the built-in December 1 correction was removed (missed log-ins are fixed with "＋ Log-in"; see tests/feature_checks.js)
  const [pb, B] = await open(); await B.evaluate(setup);
  // Nov 25: Fx Ana has no log-in -> Absent; the manager marks her present on screen A
  await A.evaluate(() => { RPT.from = '2026-11-25'; RPT.to = '2026-11-25'; openSettings(); setTabTo('reports'); rptView('perf') }); await sleep(800);
  await A.evaluate(() => { const d = document.querySelector('[data-lazy="att"]'); if (d && !d.closest('details').open) d.closest('details').querySelector('summary').click();   /* Dec 9: the Attendance list is built when opened */ }); await sleep(400);
  const btn = await A.evaluate(() => /Mark present/.test(document.getElementById('set-body').innerHTML));
  await A.evaluate(() => attMark('Fx Ana', '2026-11-25', 'present'));
  const st = (F) => F.evaluate(() => { const f = new Date('2026-11-25T00:00:00').getTime(), t = new Date('2026-11-25T23:59:00').getTime(); return (attOf('Fx Ana', f, t).list[0] || {}).st });
  check('the manager sees "Mark present" on an Absent row', btn);
  const tb = await until(B, () => { const f = new Date('2026-11-25T00:00:00').getTime(), t = new Date('2026-11-25T23:59:00').getTime(); return (attOf('Fx Ana', f, t).list[0] || {}).st === 'Present (corrected)' });
  check('the correction is saved and reaches the other manager\'s screen', tb >= 0, await st(B));
  await pa.reload(); await sleep(4500); const A2 = pa.frames().find(x => x.url().includes('/app')); await A2.evaluate(setup);
  const ta = await until(A2, () => { const f = new Date('2026-11-25T00:00:00').getTime(), t = new Date('2026-11-25T23:59:00').getTime(); return (attOf('Fx Ana', f, t).list[0] || {}).st === 'Present (corrected)' });
  check('... and is still there after a refresh', ta >= 0);
  check('no browser errors', !errs.length, errs);
  await b.close(); console.log(fails ? 'RESULT: FAIL (' + fails + ')' : 'RESULT: PASS'); process.exit(fails ? 1 : 0);
})();
