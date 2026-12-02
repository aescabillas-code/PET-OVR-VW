// Live (Dec 2, 07:00): realtime updates and saving after the Dec 2 changes. Two screens; quick changes on both (case fields,
// checklist, reminder, note, Canceled close, a new case, a status change) — every change reaches the other screen within
// seconds, nothing is lost after a refresh made straight after the changes, and the voice alerts / simulation code paths do
// not touch saving.
//   python3 tests/live_host.py . 8844 &   node tests/live_realtime_all.js 8844      (also with LIGHT=1)
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await require('./_pw_quiet').launch(); let fails = 0; const errs = []; const check = (n, ok, x) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  ' + String(JSON.stringify(x)).slice(0, 500))); if (!ok) fails++; };
  const open = async () => { const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } }); await ctx.addInitScript(() => { const ss = { speak: u => setTimeout(() => u.onend && u.onend(), 50), cancel() {}, getVoices: () => [] }; try { Object.defineProperty(window, 'speechSynthesis', { configurable: true, get: () => ss }) } catch (e) {} window.SpeechSynthesisUtterance = function (t) { this.text = t } }); const p = await ctx.newPage(); p.on('pageerror', e => errs.push(String(e).slice(0, 200))); await p.goto('http://127.0.0.1:' + process.argv[2] + '/'); await sleep(3500); return [p, p.frames().find(x => x.url().includes('/app'))]; };
  const until = async (F, fn, arg, n = 60) => { for (let i = 0; i < n; i++) { try { if (await F.evaluate(fn, arg)) return i * 250 } catch (e) {} await sleep(250) } return -1 };
  const [pa, A] = await open();
  await A.evaluate(() => { const T = m => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0') }, nm = minOf(simNow()), on = name => ({ name, role: 'Support', start: T(nm - 60), end: T(nm + 300) });
    STAFF = [on('Rt Ana'), on('Rt Ben')]; ensureMgrs(STAFF); STAFFLOADED = true; saveStaff(true, true); ME = { role: 'agent', name: 'Rt Ana' }; SIM_USER = 'Rt Ana'; applyMe(); saveMe(); lpHide(); try { hideWelcome() } catch (e) {}
    for (let i = 1; i <= 3; i++) { const c = mkCase('RT-' + i, 'Rt Ana', { account: 'Store ' + i }); c.items.push({ id: 'rt' + i, text: 'Call store ' + i, done: false }); CASES.unshift(c); queueSave(c) } render() });
  await sleep(2500);
  const [pb, B] = await open(); await B.evaluate(() => { ME = { role: 'agent', name: 'Rt Ben' }; SIM_USER = 'Rt Ben'; applyMe(); lpHide(); try { hideWelcome() } catch (e) {} });
  check('both screens have the cases', (await until(B, () => ['RT-1', 'RT-2', 'RT-3'].every(id => getCase(id)))) >= 0);
  // quick changes on both screens at the same time, different fields of the same case
  await A.evaluate(() => { const c = getCase('RT-1'); c.account = 'Store One Updated'; logc(c, 'Account updated', SIM_USER, 'x'); queueSave(c); c.items.find(i => i.id === 'rt1').done = true; queueSave(c);
    const d = getCase('RT-2'); d.items.push({ id: 'rtx', text: 'Added on A', done: false, rem: { at: Date.now() + 36e5, text: 'Call back', by: 'Rt Ana', setAt: Date.now() } }); queueSave(d);
    const e = getCase('RT-3'); e.cstatus = 'Canceled'; e.caseType = 'aruba'; e.arubaNo = '5300000077'; e.sev = 'Sev 3'; e.slaT = 'NBD'; e.account = e.account || 'Store 3'; queueSave(e); closeCaseAct('RT-3') });
  await B.evaluate(() => { const c = getCase('RT-1'); c.sev = 'Sev 2'; queueSave(c); const d = getCase('RT-2'); d.items.push({ id: 'rty', text: 'Added on B', done: false }); queueSave(d);
    const n = mkCase('RT-NEW', 'Rt Ben', { account: 'New store' }); CASES.unshift(n); queueSave(n); const p = pers('Rt Ben'); p.status = 'unavailable'; p.reason = 'Break'; saveStatus('Rt Ben') });
  const wantA = () => { const a = getCase('RT-1'), d = getCase('RT-2'), e = getCase('RT-3'), n = getCase('RT-NEW'); return !!(a && a.account === 'Store One Updated' && a.sev === 'Sev 2' && a.items.find(i => i.id === 'rt1').done && d && d.items.some(i => i.id === 'rtx' && i.rem) && d.items.some(i => i.id === 'rty') && e && e.closed && e.slaNa && n && (pers('Rt Ben') || {}).status === 'unavailable') };
  const ta = await until(A, wantA), tb = await until(B, wantA);
  check('every change from both screens reaches both screens (fields, checklist from both, reminder, Canceled close, new case, status)', ta >= 0 && tb >= 0, [ta, tb, await A.evaluate(() => { const a = getCase('RT-1'), d = getCase('RT-2'); return { acc: a.account, sev: a.sev, items: d.items.map(i => i.id) } })]);
  console.log('  (seen on screen A after ' + ta + ' ms, on screen B after ' + tb + ' ms)');
  // a refresh straight after more changes keeps them
  await A.evaluate(() => { const c = getCase('RT-2'); c.account = 'Typed just before refresh'; c.items.push({ id: 'rtz', text: 'Last item', done: false }); queueSave(c) });
  await sleep(40); await pa.reload(); await sleep(4500); const A2 = pa.frames().find(x => x.url().includes('/app'));
  const tr = await until(A2, () => { const c = getCase('RT-2'); return !!(c && c.account === 'Typed just before refresh' && c.items.some(i => i.id === 'rtz') && c.items.some(i => i.id === 'rty')) });
  check('changes made just before a refresh are kept', tr >= 0);
  const tb2 = await until(B, () => { const c = getCase('RT-2'); return !!(c && c.items.some(i => i.id === 'rtz')) });
  check('... and the other screen gets them', tb2 >= 0);
  // voice alert while saving: a reminder alarm opens and is completed — the completion is saved and reaches the other screen
  await B.evaluate(() => { const c = getCase('RT-NEW'); c.items.push({ id: 'va', text: 'Voice item', done: false, rem: { at: Date.now() - 1000, text: 'Voice item', by: 'Rt Ben', setAt: Date.now() } }); queueSave(c); remQueue.push({ cid: 'RT-NEW', iid: 'va', mode: 'owner', phase: 'eta' }); nextPop() });
  await sleep(1200);
  await B.evaluate(() => { document.getElementById('doc').value = 'Done with voice alert on'; popComplete() });
  const tv = await until(A2, () => { const c = getCase('RT-NEW'), it = c && c.items.find(i => i.id === 'va'); return !!(it && it.done && it.rem && it.rem.done) });
  check('a reminder completed from a (spoken) alert is saved and reaches the other screen', tv >= 0);
  // the simulation never writes to the shared data
  const before = await A2.evaluate(() => JSON.stringify(REAL.cases.map(c => c.id + c.owner + (c.log || []).length).sort()));
  await A2.evaluate(() => { ME = { role: 'manager', name: 'Jeff Bote' }; applyMe(); startSim() }); await sleep(16000); await A2.evaluate(() => stopSim()); await sleep(2500);
  const after = await A2.evaluate(() => JSON.stringify(REAL.cases.map(c => c.id + c.owner + (c.log || []).length).sort()));
  check('running the simulation (with its new alerts) saves nothing to the shared cases', before === after);
  check('no browser errors', !errs.length, errs);
  await b.close(); console.log(fails ? 'RESULT: FAIL (' + fails + ')' : 'RESULT: PASS'); process.exit(fails ? 1 : 0);
})();
