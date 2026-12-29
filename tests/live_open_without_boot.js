// Live (Dec 2, white screen): when the first answer comes without the data (slow database: the server no longer waits for it),
// the app still opens — the frame shows the app, the profile page works, and the cases arrive by the normal reads.
// Dec 27: such a page keeps what it reads as its copy: a colleague's change arrives as a small piece, the whole lists are not read again each time
// (before: after every change, for as long as the page stayed open).
//   NOBOOT=1 python3 tests/live_host.py . 8843 &   node tests/live_open_without_boot.js 8843
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await require('./_pw_quiet').launch(); let fails = 0; const errs = []; const check = (n, ok, x) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  ' + String(JSON.stringify(x)).slice(0, 400))); if (!ok) fails++; };
  const open = async () => { const ctx = await b.newContext({ viewport: { width: 1300, height: 850 } }); const p = await ctx.newPage(); p.on('pageerror', e => errs.push(String(e).slice(0, 200))); await p.addInitScript(() => { if (window.top === window) { window.__reqs = []; window.addEventListener('message', e => { if (e.data && e.data.type === 'streamlit:setComponentValue') ((e.data.value || {}).reqs || []).forEach(r => window.__reqs.push(r.op + ' ' + ((r.a || {}).c || ''))) }) } }); const t0 = Date.now(); await p.goto('http://127.0.0.1:' + process.argv[2] + '/'); return [p, t0]; };
  const [pa, t0] = await open(); await sleep(3500); let A = pa.frames().find(x => x.url().includes('/app'));
  await A.evaluate(() => { STAFF = J(DEMO_STAFF).map(p => { delete p.demo; return p }); ensureMgrs(STAFF); STAFFLOADED = true; saveStaff(true, true); ME = { role: 'manager', name: 'Jeff Bote' }; applyMe(); saveMe(); lpHide(); for (let i = 0; i < 5; i++) { const c = mkCase('NB-' + i, STAFF[0].name, {}); CASES.unshift(c); queueSave(c) } render() });
  await sleep(2500);
  // a second browser opens: its first answer has no data
  const [pb, t1] = await open(); let B = null; for (let i = 0; i < 40 && !B; i++) { await sleep(250); B = pb.frames().find(x => x.url().includes('/app')) }
  let ok = -1; for (let i = 0; i < 60; i++) { if (await B.evaluate(() => typeof CASES !== 'undefined' && CASES.filter(c => /^NB-/.test(c.id)).length === 5).catch(() => false)) { ok = Date.now() - t1; break } await sleep(250) }
  check('the app opens and shows the cases although the first answer had no data', ok >= 0 && ok < 15000, ok);
  check('... the page is drawn (header and landing / main visible), not a white screen', await B.evaluate(() => { const m = document.querySelector('main'), h = document.querySelector('header'); return !!m && !!h && h.getBoundingClientRect().height > 30 && document.body.innerText.includes('PET Cases') }));
  // a colleague works on: every change shows, and only that change travels
  await sleep(5000); const n0 = await pb.evaluate(() => window.__reqs.length), late = []; for (let i = 0; i < 6; i++) { await A.evaluate(i => { const c = getCase('NB-' + (i % 5)); c.model = 'AP-' + i; logc(c, 'Model number updated', SIM_USER, 'AP-' + i); queueSave(c) }, i); const t0 = Date.now(); let d = -1; while (Date.now() - t0 < 9000) { if (await B.evaluate(i => getCase('NB-' + (i % 5)).model === 'AP-' + i, i)) { d = Date.now() - t0; break } await sleep(50) } late.push(d); await sleep(700) }
  await sleep(1200); const R = (await pb.evaluate(n => window.__reqs.slice(n), n0)).filter(x => /^(list|get) /.test(x)), k = {}; R.forEach(x => k[x] = (k[x] || 0) + 1); console.log('   six changes of a colleague shown after', late.join(', '), 'ms; read from the server meanwhile:', JSON.stringify(k));
  check('a colleague\'s changes arrive without reading the whole lists again', late.every(x => x >= 0) && R.filter(x => x === 'list cases' || x === 'list act').length <= 1 && R.length <= 4, k);
  check('... the history lines too', await B.evaluate(() => { for (let i = 1; i < 6; i++) { const c = getCase('NB-' + (i % 5)); if (!(c.log || []).some(l => l.details === 'AP-' + i)) return false } return true }));
  check('no browser errors', !errs.length, errs);
  await b.close(); console.log(fails ? 'RESULT: FAIL (' + fails + ')' : 'RESULT: PASS'); process.exit(fails ? 1 : 0);
})();
