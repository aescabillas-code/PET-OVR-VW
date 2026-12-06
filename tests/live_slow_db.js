// Live (Dec 6, 20:36): a slow database (every call 2.5–3.5 s, so a server run takes longer than the old fixed 4 s re-send)
// must not stop answers from arriving: the app opens, an alarm set on one screen is saved and reaches a second screen.
//   MONGO=1 MONGO_LAT_MIN=2.5 MONGO_LAT_MAX=3.5 python3 tests/live_host.py . 8855 &   node tests/live_slow_db.js 8855
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await require('./_pw_quiet').launch(); let fails = 0; const errs = []; const check = (n, ok, x) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  ' + String(JSON.stringify(x)).slice(0, 400))); if (!ok) fails++; };
  const P = process.argv[2], app = p => p.frames().find(x => x.url().includes('/app'));
  const until = async (F, fn, arg, n) => { const t0 = Date.now(); for (let i = 0; i < n; i++) { try { if (await F.evaluate(fn, arg)) return Date.now() - t0 } catch (e) {} await sleep(250) } return -1 };
  const open = async () => { const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await ctx.newPage(); p.on('pageerror', e => errs.push(String(e).slice(0, 200))); const t0 = Date.now(); await p.goto('http://127.0.0.1:' + P + '/'); let F; for (let i = 0; i < 40 && !(F = app(p)); i++) await sleep(250); const t = await until(F, () => typeof GOT === 'object' && GOT.cases && typeof dbq === 'object', null, 360); return [p, F, t < 0 ? -1 : Date.now() - t0]; };
  const me = () => { ME = { role: 'manager', name: 'Jeff Bote' }; SIM_USER = 'Jeff Bote'; applyMe(); saveMe(); lpHide(); try { hideWelcome() } catch (e) {} try { disAdd(mwDayKey()) } catch (e) {} };
  const [pa, A, ta] = await open(); console.log('   first screen ready after ' + ta + ' ms');
  check('the app opens with a slow database (within 90 s)', ta >= 0 && ta < 90000, ta);
  await A.evaluate(me);
  await A.evaluate(() => { const c = mkCase('SL-1', 'Jeff Bote', { account: 'Slow store' }); c.items = [{ id: 's1', text: 'Check the line', done: false, rem: null }]; CASES.unshift(c); queueSave(c); render() });
  const [pb, B, tb] = await open(); console.log('   second screen ready after ' + tb + ' ms'); await B.evaluate(me);
  const t1 = await until(B, () => !!getCase('SL-1'), null, 360); console.log('   new case on the other screen after ' + t1 + ' ms');
  check('a new case reaches the other screen', t1 >= 0, t1);
  const t0 = Date.now();
  await A.evaluate(() => { openRem('SL-1', 's1'); $('rm-dt').value = toLI(Date.now() + 2 * 3600e3); $('rm-text').value = 'Slow DB alarm'; remSave() });
  const t2 = await until(B, () => { const it = getCase('SL-1') && getCase('SL-1').items.find(i => i.id === 's1'); return it && it.rem && it.rem.text === 'Slow DB alarm' }, null, 360);
  console.log('   alarm on the other screen after ' + (t2 < 0 ? -1 : Date.now() - t0) + ' ms');
  check('an alarm set on one screen is saved and reaches the other screen (within 90 s)', t2 >= 0, t2);
  check('no browser errors', !errs.length, errs);
  await b.close(); console.log(fails ? 'RESULT: FAIL (' + fails + ')' : 'RESULT: PASS'); process.exit(fails ? 1 : 0);
})();
