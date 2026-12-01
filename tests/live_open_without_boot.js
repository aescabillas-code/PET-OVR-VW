// Live (Dec 2, white screen): when the first answer comes without the data (slow database: the server no longer waits for it),
// the app still opens — the frame shows the app, the profile page works, and the cases arrive by the normal reads.
//   NOBOOT=1 python3 tests/live_host.py . 8843 &   node tests/live_open_without_boot.js 8843
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await require('./_pw_quiet').launch(); let fails = 0; const errs = []; const check = (n, ok, x) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  ' + String(JSON.stringify(x)).slice(0, 400))); if (!ok) fails++; };
  const open = async () => { const ctx = await b.newContext({ viewport: { width: 1300, height: 850 } }); const p = await ctx.newPage(); p.on('pageerror', e => errs.push(String(e).slice(0, 200))); const t0 = Date.now(); await p.goto('http://127.0.0.1:' + process.argv[2] + '/'); return [p, t0]; };
  const [pa, t0] = await open(); await sleep(3500); let A = pa.frames().find(x => x.url().includes('/app'));
  await A.evaluate(() => { STAFF = J(DEMO_STAFF).map(p => { delete p.demo; return p }); ensureMgrs(STAFF); STAFFLOADED = true; saveStaff(true, true); ME = { role: 'manager', name: 'Jeff Bote' }; applyMe(); saveMe(); lpHide(); for (let i = 0; i < 5; i++) { const c = mkCase('NB-' + i, STAFF[0].name, {}); CASES.unshift(c); queueSave(c) } render() });
  await sleep(2500);
  // a second browser opens: its first answer has no data
  const [pb, t1] = await open(); let B = null; for (let i = 0; i < 40 && !B; i++) { await sleep(250); B = pb.frames().find(x => x.url().includes('/app')) }
  let ok = -1; for (let i = 0; i < 60; i++) { if (await B.evaluate(() => typeof CASES !== 'undefined' && CASES.filter(c => /^NB-/.test(c.id)).length === 5).catch(() => false)) { ok = Date.now() - t1; break } await sleep(250) }
  check('the app opens and shows the cases although the first answer had no data', ok >= 0 && ok < 15000, ok);
  check('... the page is drawn (header and landing / main visible), not a white screen', await B.evaluate(() => { const m = document.querySelector('main'), h = document.querySelector('header'); return !!m && !!h && h.getBoundingClientRect().height > 30 && document.body.innerText.includes('PET Cases') }));
  check('no browser errors', !errs.length, errs);
  await b.close(); console.log(fails ? 'RESULT: FAIL (' + fails + ')' : 'RESULT: PASS'); process.exit(fails ? 1 : 0);
})();
