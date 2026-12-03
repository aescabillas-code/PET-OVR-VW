// Live (Dec 4): a temporarily reassigned case whose alarm was not acknowledged and updated moves to the coordinator on duty
// once the covering coordinator's shift has ended; that coordinator's screen gets the approval notice and the alarm itself
// (acknowledge & document), and acknowledging + setting the next alarm reaches the other screen at once.
//   python3 tests/live_host.py . 8851 &   node tests/live_cover_rotate.js 8851      (also with MONGO=1)
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await require('./_pw_quiet').launch(); let fails = 0; const errs = []; const check = (n, ok, x) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  ' + String(JSON.stringify(x)).slice(0, 600))); if (!ok) fails++; };
  const open = async () => { const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await ctx.newPage(); p.on('pageerror', e => errs.push(String(e).slice(0, 200))); await p.goto('http://127.0.0.1:' + process.argv[2] + '/'); await sleep(3500); return [p, p.frames().find(x => x.url().includes('/app'))]; };
  const until = async (F, fn, arg, n = 200) => { const t0 = Date.now(); for (let i = 0; i < n; i++) { try { if (await F.evaluate(fn, arg)) return Date.now() - t0 } catch (e) {} await sleep(250) } return -1 };
  const [pm, M] = await open();
  await M.evaluate(() => { const T = m => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0') }, nm = minOf(simNow()), n = Date.now();
    const pto = {}; pto[dkey(wall(n))] = 'PTO'; pto[dkey(wall(n + 864e5))] = 'PTO';
    ME = { role: 'manager', name: 'Jeff Bote' }; applyMe(); lpHide(); try { hideWelcome() } catch (e) {}
    STAFF = [{ name: 'Rc Owner', role: 'Support', start: T(nm - 60), end: T(nm + 300), msch: pto }, { name: 'Rc Old', role: 'Coordinator', start: T(nm - 600), end: T(nm - 30) }, { name: 'Rc On', role: 'Coordinator', start: T(nm - 60), end: T(nm + 400) }];
    ensureMgrs(STAFF); STAFFLOADED = true; saveStaff(true, true); COORDS = ['Rc Old', 'Rc On']; dbq.doc('config/coordinators').set({ list: COORDS, ts: Date.now() });
    const c = mkCase('RC-1', 'Rc Owner', { account: 'Rotation store' }); c.items = [{ id: 'ra', text: 'Call the site', done: false, rem: { at: n - 2 * 36e5, text: 'Call the site', by: 'Rc Owner', setAt: n - 5 * 36e5 } }];
    c.tmp = { n: 'Rc Old', from: 'Rc Owner', at: n - 3 * 36e5, due: n - 2 * 36e5, kind: 'alarm', st: 'ok' }; CASES.unshift(c); queueSave(c); render() });
  await sleep(2000);
  const [pc, C] = await open();
  await until(C, () => (COORDS || []).includes('Rc On') && STAFF.some(p => p.name === 'Rc On') && !!getCase('RC-1'));
  await C.evaluate(() => { const i = STAFF.findIndex(p => p.name === 'Rc On'); pickAgent(i); try { hideWelcome() } catch (e) {} });
  const t1 = await until(C, () => { const c = getCase('RC-1'); return c && c.tmp && c.tmp.n === 'Rc On' });
  check('the case moves to the coordinator on duty (the covering coordinator\'s shift ended, the alarm was not acknowledged)', t1 >= 0, await C.evaluate(() => ({ tmp: getCase('RC-1') && getCase('RC-1').tmp, me: ME })));
  console.log('   moved after ' + t1 + ' ms (the check runs every 20 s on one screen)');
  check('... logged on the case with the reason', await C.evaluate(() => getCase('RC-1').log.some(l => l.action === 'Temporary ownership moved' && /not acknowledged and updated/.test(l.details))));
  check('... the coordinator gets the approval notice', (await until(C, () => !document.getElementById('tmp-pop').classList.contains('hidden') && document.getElementById('tmp-pop').innerHTML.includes('RC-1'), null, 40)) >= 0);
  check('... and the alarm itself (acknowledge & document), not only a monitoring alert', (await until(C, () => remOpen && window._p && window._p.cid === 'RC-1' && window._p.mode === 'owner', null, 60)) >= 0, await C.evaluate(() => window._p));
  await C.evaluate(() => { document.getElementById('doc').value = 'Called the site, all good'; popComplete(); const c = getCase('RC-1'); c.items.push({ id: 'rb', text: 'Follow up', done: false, rem: { at: Date.now() + 36e5, text: 'Follow up', by: 'Rc On', setAt: Date.now() } }); queueSave(c); render() });
  const t2 = await until(M, () => { const c = getCase('RC-1'); return c && c.items.find(i => i.id === 'ra').rem.done && c.items.some(i => i.id === 'rb' && i.rem && !i.rem.done) });
  check('acknowledged + next alarm set: on the manager\'s screen at once', t2 >= 0 && t2 < 5000, t2);
  console.log('   reached the other screen after ' + t2 + ' ms');
  check('... no longer open: the case stays with the coordinator', await M.evaluate(() => coverOpenWhy(getCase('RC-1'), getCase('RC-1').tmp, Date.now()) === ''));
  check('no browser errors', !errs.length, errs);
  await b.close(); console.log(fails ? 'RESULT: FAIL (' + fails + ')' : 'RESULT: PASS'); process.exit(fails ? 1 : 0);
})();
