// Live (Dec 27): several PAT tabs in the background in browsers that do not allow the small worker, one screen in front. The tabs in the background hear from the
// server only now and then (here every 25 s, in a real browser every 60 s). They took the automatic work away from the screen in front each time, without
// doing it: a waiting new case was given out minutes late. Now it goes to an available agent within seconds.
//   MONGO=1 python3 tests/live_host.py . 8799 &    node tests/live_background_lease.js 8799
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await require('./_pw_quiet').launch(); let fails = 0; const errs = [], check = (n, ok, x) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  ' + String(JSON.stringify(x)).slice(0, 500))); if (!ok) fails++; };
  const URL0 = 'http://127.0.0.1:' + process.argv[2] + '/', app = p => p.frames().find(x => x.url().includes('/app')), until = async (fn, m = 15000) => { const t0 = Date.now(); while (Date.now() - t0 < m) { try { if (await fn()) return Date.now() - t0 } catch (e) {} await sleep(100) } return -1 };
  // a tab in the background: hidden, no worker, every timer of the page runs at the same moment once in 25 s
  const slow = () => { if (!location.pathname.includes('/app')) return; const bg = () => { try { return !!window.top.__bg } catch (e) { return false } }; Object.defineProperty(document, 'hidden', { get: bg }); window.Worker = function () { throw new Error('not allowed') };
    const L = [], si = window.setInterval.bind(window); let k = -1; window.setInterval = (f, ms, ...a) => { L.push(() => f(...a)); return si(() => { if (!bg()) f(...a) }, ms) };
    si(() => { if (!bg()) return; const n = Math.floor((Date.now() - window.top.__bg) / 25000); if (n === k) return; k = n; L.forEach(g => { try { g() } catch (e) {} }) }, 200) };
  const open = async hid => { const c = await b.newContext({ viewport: { width: 1100, height: 760 } }); if (hid) await c.addInitScript(slow); const p = await c.newPage(); p.on('pageerror', e => errs.push(String(e).slice(0, 200))); await p.goto(URL0); await until(() => app(p) && app(p).evaluate(() => typeof STAFF !== 'undefined' && !!GOT.cases && !!GOT.staff && !!GOT.act), 30000); return p };
  const pm = await open(), M = app(pm); await M.evaluate(() => { const T = m => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0') }, nm = minOf(simNow()); ME = { role: 'manager', name: 'Jeff Bote' }; SIM_USER = ME.name; applyMe(); lpHide(); nextPop = () => {}; naughtyTick = () => {};
    STAFF = ['Bl Amy', 'Bl Ben'].map(n => ({ name: n, role: 'Support', shift: 'x', start: T(nm - 120), end: T(nm + 300), days: [1, 1, 1, 1, 1, 1, 1], status: 'available' })); STAFF.forEach(p => p.sch = mkSch(p)); ensureMgrs(STAFF); STAFFLOADED = true; saveStaff(false, true);
    STAFF.filter(p => /^Bl /.test(p.name)).forEach(p => { const sh = shiftAt(p, Date.now(), 0); dbq.doc('att/' + attId(p.name, sh.k)).set({ n: p.name, d: sh.k, sch: sh.v || '', st: sh.st, en: sh.en, in: sh.st, late: 0, ts: sh.st }) }) });
  await sleep(2000); const hid = []; for (let i = 0; i < 4; i++) hid.push(await open(true)); await sleep(1500);
  for (let i = 0; i < hid.length; i++) { await hid[i].evaluate(i => { window.__bg = Date.now() - i * 6000 }, i) } await sleep(27000);      // each one is 6 s after the one before
  const holder = []; const t0 = Date.now(); while (Date.now() - t0 < 26000) { holder.push(await M.evaluate(() => LEASE.id === MYID && LEASE.until > srvNow() ? 1 : 0)); await sleep(500) } const share = Math.round(100 * holder.reduce((a, x) => a + x, 0) / holder.length);
  check('the screen in front keeps the automatic work (' + share + '% of the time)', share >= 95, share);
  const ms = []; for (let i = 0; i < 3; i++) { await M.evaluate(i => { const c = mkCase('BL-' + i, QUEUE, { account: 'Waiting store' }); c.nw = true; CASES.push(c); logc(c, 'Case created', SIM_USER, 'x'); queueSave(c) }, i); ms.push(await until(() => M.evaluate(i => /^Bl /.test(getCase('BL-' + i).owner), i), 30000)); await sleep(1500) }
  check('waiting new cases are given out within seconds (' + ms.join(', ') + ' ms)', ms.every(x => x >= 0 && x < 6000), ms);
  check('no error on the page', !errs.length, errs); await b.close(); console.log(fails ? 'RESULT: FAIL (' + fails + ')' : 'RESULT: PASS'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error('FAIL ' + String(e && e.stack || e).slice(0, 500)); process.exit(1) });
