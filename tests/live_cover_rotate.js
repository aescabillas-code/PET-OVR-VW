// Live (Dec 4 / Dec 6): a temporarily reassigned case whose alarm was not acknowledged and updated moves, once the holder's
// shift has ended, to an AVAILABLE AGENT (never the coordinator on duty), with no approval: the agent's screen gets a notice
// and the alarm itself (acknowledge & document), the coordinator on duty's screen gets the notice too, and acknowledging +
// setting the next alarm reaches the other screens at once.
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
    STAFF = [{ name: 'Rc Owner', role: 'Support', start: T(nm - 60), end: T(nm + 300), msch: pto }, { name: 'Rc Old', role: 'Support', start: T(nm - 600), end: T(nm - 30) }, { name: 'Rc Cod', role: 'Coordinator', start: T(nm - 60), end: T(nm + 400) }, { name: 'Rc Agent', role: 'Support', start: T(nm - 60), end: T(nm + 400), status: 'available' }];
    STAFF.forEach(p => { p.days = [1, 1, 1, 1, 1, 1, 1]; p.sch = mkSch(p) }); ensureMgrs(STAFF); STAFFLOADED = true; saveStaff(true, true); COORDS = ['Rc Cod']; dbq.doc('config/coordinators').set({ list: COORDS, ts: Date.now() });
    COD = { cur: { n: 'Rc Cod', from: Date.now() }, hist: [] }; try { dbq.doc('config/cod').set(COD) } catch (e) {}
    const c = mkCase('RC-1', 'Rc Owner', { account: 'Rotation store' }); c.items = [{ id: 'ra', text: 'Call the site', done: false, rem: { at: n - 2 * 36e5, text: 'Call the site', by: 'Rc Owner', setAt: n - 5 * 36e5 } }];
    c.tmp = { n: 'Rc Old', from: 'Rc Owner', at: n - 3 * 36e5, due: n - 2 * 36e5, kind: 'alarm', st: 'ok' }; CASES.unshift(c); queueSave(c); render() });
  await sleep(2000);
  const [pa, A] = await open();
  await until(A, () => STAFF.some(p => p.name === 'Rc Agent') && !!getCase('RC-1'));
  await A.evaluate(() => { const i = STAFF.findIndex(p => p.name === 'Rc Agent'); pickAgent(i); try { hideWelcome() } catch (e) {} });
  const [pc, C] = await open();
  await until(C, () => (COORDS || []).includes('Rc Cod') && STAFF.some(p => p.name === 'Rc Cod') && !!getCase('RC-1'));
  await C.evaluate(() => { const i = STAFF.findIndex(p => p.name === 'Rc Cod'); pickAgent(i); try { hideWelcome() } catch (e) {} });
  const t1 = await until(A, () => { const c = getCase('RC-1'); return c && c.tmp && c.tmp.n === 'Rc Agent' });
  check('the case moves to the available agent (the holder\'s shift ended, the alarm was not acknowledged), not to the coordinator on duty', t1 >= 0, await A.evaluate(() => ({ tmp: getCase('RC-1') && getCase('RC-1').tmp, staff: STAFF.map(p => p.name + ':' + p.status) })));
  check('... no approval needed (taken at once), logged with the reason and who was notified', await A.evaluate(() => { const c = getCase('RC-1'); return c.tmp.st === 'ok' && c.log.some(l => l.action === 'Temporary ownership moved' && /not acknowledged and updated/.test(l.details) && /Rc Agent \(available agent\)/.test(l.details) && /Notified: Rc Agent and Rc Cod \(coordinator on duty\)/.test(l.details)) }));
  check('... the agent gets the notice (information, OK)', (await until(A, () => !document.getElementById('tmp-pop').classList.contains('hidden') && /have this case temporarily/.test(document.getElementById('tmp-pop').innerHTML) && document.getElementById('tmp-pop').innerHTML.includes('RC-1'), null, 40)) >= 0);
  check('... and the alarm itself (acknowledge & document)', (await until(A, () => remOpen && window._p && window._p.cid === 'RC-1' && window._p.mode === 'owner', null, 60)) >= 0, await A.evaluate(() => window._p));
  check('the coordinator on duty gets the notice too, with no Approve button', (await until(C, () => { const h = document.getElementById('tmp-pop').innerHTML; return !document.getElementById('tmp-pop').classList.contains('hidden') && h.includes('RC-1') && h.includes('Temporarily with <b>Rc Agent</b>') && !h.includes('Approve') }, null, 60)) >= 0);
  await A.evaluate(() => { document.getElementById('doc').value = 'Called the site, all good'; popComplete(); const c = getCase('RC-1'); c.items.push({ id: 'rb', text: 'Follow up', done: false, rem: { at: Date.now() + 36e5, text: 'Follow up', by: 'Rc Agent', setAt: Date.now() } }); queueSave(c); render(); tmpOk('RC-1') });
  const t2 = await until(M, () => { const c = getCase('RC-1'); return c && c.items.find(i => i.id === 'ra').rem.done && c.items.some(i => i.id === 'rb' && i.rem && !i.rem.done) });
  check('acknowledged + next alarm set: on the manager\'s screen at once', t2 >= 0 && t2 < 5000, t2); console.log('   reached the other screen after ' + t2 + ' ms');
  check('... no longer open: the case stays with the agent', await M.evaluate(() => coverOpenWhy(getCase('RC-1'), getCase('RC-1').tmp, Date.now()) === '' && getCase('RC-1').tmp.n === 'Rc Agent'));
  check('... OK closed the agent\'s notice', await A.evaluate(() => document.getElementById('tmp-pop').classList.contains('hidden')));
  check('no browser errors', !errs.length, errs);
  await b.close(); console.log(fails ? 'RESULT: FAIL (' + fails + ')' : 'RESULT: PASS'); process.exit(fails ? 1 : 0);
})();
