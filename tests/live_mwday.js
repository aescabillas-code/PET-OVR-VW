// Live (Dec 6, 17:44): at the first sign-in of the day a pop-up lists today's maintenance window starts — an agent sees
// only their own cases (and ones temporarily given to them), a manager sees all; Acknowledge shows after 10 s and is the
// only way to close it; it does not come back for the same person that day.
//   python3 tests/live_host.py . 8854 &   node tests/live_mwday.js 8854      (also with MONGO=1)
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await require('./_pw_quiet').launch(); let fails = 0; const errs = []; const check = (n, ok, x) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  ' + String(JSON.stringify(x)).slice(0, 500))); if (!ok) fails++; };
  const P = process.argv[2], app = p => p.frames().find(x => x.url().includes('/app'));
  const open = async () => { const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await ctx.newPage(); p.on('pageerror', e => errs.push(String(e).slice(0, 200))); await p.goto('http://127.0.0.1:' + P + '/'); await sleep(3500); return [p, app(p)]; };
  const until = async (F, fn, arg, n = 80) => { const t0 = Date.now(); for (let i = 0; i < n; i++) { try { if (await F.evaluate(fn, arg)) return Date.now() - t0 } catch (e) {} await sleep(250) } return -1 };
  const vis = () => { const e = document.getElementById('mwday-pop'); return !!e && !e.classList.contains('hidden') };
  const [pm, M] = await open();
  await M.evaluate(() => { const T = m => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0') }, nm = minOf(simNow()), n = Date.now();
    ME = { role: 'manager', name: 'Jeff Bote' }; applyMe(); lpHide(); try { hideWelcome() } catch (e) {} disAdd(mwDayKey());   // the manager's own pop-up comes later
    STAFF = [{ name: 'Md Ana', role: 'Support', start: T(nm - 60), end: T(nm + 400) }, { name: 'Md Ben', role: 'Support', start: T(nm - 60), end: T(nm + 400) }]; STAFF.forEach(p => { p.days = [1, 1, 1, 1, 1, 1, 1]; p.sch = mkSch(p) }); ensureMgrs(STAFF); STAFFLOADED = true; saveStaff(true, true);
    const day = String(toLIZ(n, ALARM_TZ)).slice(0, 10), same = t => String(toLIZ(t, ALARM_TZ)).slice(0, 10) === day, t1 = same(n + 30 * 60000) ? n + 30 * 60000 : n - 30 * 60000;
    const mk = (id, own) => { const c = mkCase(id, own, { account: 'Store ' + id }); c.items = []; c.mw = { s: t1, e: null, tz: 'ET', by: 'System', ts: n }; CASES.unshift(c); queueSave(c) }; mk('MW-ANA', 'Md Ana'); mk('MW-BEN', 'Md Ben'); render() });
  await sleep(2500);
  const [pa, A] = await open();
  await until(A, () => STAFF.some(p => p.name === 'Md Ana') && !!getCase('MW-BEN'));
  await A.evaluate(() => { const i = STAFF.findIndex(p => p.name === 'Md Ana'); pickAgent(i); try { hideWelcome() } catch (e) {} });
  const t = await until(A, vis);
  check('agent: the pop-up shows at sign-in', t >= 0, t);
  const h = await A.evaluate(() => document.getElementById('mwday-pop').innerHTML);
  check('... with only their own case (not another agent\'s)', h.includes('MW-ANA') && !h.includes('MW-BEN'), h.slice(0, 300));
  check('... no Acknowledge for the first 10 seconds; it cannot be closed early', await A.evaluate(() => { const b = document.getElementById('mwday-ack'); mwDayAck(); return b.classList.contains('hidden') && !document.getElementById('mwday-pop').classList.contains('hidden') && !/✕|Close/.test(document.getElementById('mwday-pop').textContent) }));
  await pa.keyboard.press('Escape'); await pa.mouse.click(10, 10); await sleep(300);
  check('... Escape or clicking outside does not close it', await A.evaluate(vis));
  const ta = await until(A, () => !document.getElementById('mwday-ack').classList.contains('hidden'), null, 60);
  check('... Acknowledge shows after about 10 seconds', ta >= 0, ta);
  await A.evaluate(() => document.getElementById('mwday-ack').click());
  check('... Acknowledge closes it', !(await A.evaluate(vis)));
  await pa.reload(); await sleep(6000); const A2 = app(pa);
  check('... it does not come back for that person the same day', !(await A2.evaluate(vis)));
  // the manager sees every case with a window today
  await M.evaluate(() => { try { delete DIS[mwDayKey()]; localStorage.setItem('pat_dis', JSON.stringify(DIS)) } catch (e) {} MWDAY = null });
  const tm = await until(M, vis);
  const hm = await M.evaluate(() => (document.getElementById('mwday-pop') || {}).innerHTML || '');
  check('manager: sees every case with a window starting today', tm >= 0 && hm.includes('MW-ANA') && hm.includes('MW-BEN'), hm.slice(0, 200));
  check('no browser errors', !errs.length, errs);
  await b.close(); console.log(fails ? 'RESULT: FAIL (' + fails + ')' : 'RESULT: PASS'); process.exit(fails ? 1 : 0);
})();
