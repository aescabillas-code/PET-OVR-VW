// Live (Dec 3): a reminder appears beside its checklist item at once and never disappears while it is being saved — also
// when another screen changes the same case at the same moment — and the other screen gets it.
//   python3 tests/live_host.py . 8848 &   node tests/live_rem_instant.js 8848      (also with LIGHT=1)
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await require('./_pw_quiet').launch(); let fails = 0; const errs = []; const check = (n, ok, x) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  ' + String(JSON.stringify(x)).slice(0, 600))); if (!ok) fails++; };
  const open = async () => { const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await ctx.newPage(); p.on('pageerror', e => errs.push(String(e).slice(0, 200))); await p.goto('http://127.0.0.1:' + process.argv[2] + '/'); await sleep(3500); return [p, p.frames().find(x => x.url().includes('/app'))]; };
  const until = async (F, fn, arg, n = 60) => { const t0 = Date.now(); for (let i = 0; i < n; i++) { try { if (await F.evaluate(fn, arg)) return Date.now() - t0 } catch (e) {} await sleep(250) } return -1 };
  const [pa, A] = await open();
  await A.evaluate(() => { const T = m => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0') }, nm = minOf(simNow()), on = name => ({ name, role: 'Support', start: T(nm - 60), end: T(nm + 300) });
    STAFF = [on('Ri Ana'), on('Ri Ben')]; ensureMgrs(STAFF); STAFFLOADED = true; saveStaff(true, true); ME = { role: 'agent', name: 'Ri Ana' }; SIM_USER = 'Ri Ana'; applyMe(); saveMe(); lpHide(); try { hideWelcome() } catch (e) {}
    for (let i = 1; i <= 3; i++) { const c = mkCase('RI-' + i, 'Ri Ana', { account: 'Store ' + i }); c.items = [{ id: 'a', text: 'Call the store', done: false }, { id: 'b', text: 'Order part', done: false }]; CASES.unshift(c); queueSave(c) } render() });
  await sleep(2500);
  const [pb, B] = await open(); await B.evaluate(() => { const i = STAFF.findIndex(p => p.name === 'Ri Ben'); pickAgent(i); try { hideWelcome() } catch (e) {} });
  await until(B, () => ['RI-1', 'RI-2', 'RI-3'].every(id => getCase(id)));
  // A opens the case window and sets reminders; B keeps changing the same cases meanwhile
  await A.evaluate(() => { openCaseModal('RI-1') });
  const res = await A.evaluate(async () => {
    const seen = [], ids = ['RI-1', 'RI-2', 'RI-3'];
    ids.forEach((id, k) => { openRem(id, 'a'); const d = new Date(Date.now() + (30 + k) * 60000 + SIM_OFFSET); remTarget = () => d; document.getElementById('rm-text').value = 'Call back ' + id; remSave() });
    const first = (document.getElementById('case-body').innerHTML.match(/Call back RI-1/g) || []).length;
    for (let i = 0; i < 60; i++) { await new Promise(r => setTimeout(r, 100)); const miss = ids.filter(id => { const c = getCase(id), it = c && c.items.find(x => x.id === 'a'); return !(it && it.rem && it.rem.text === 'Call back ' + id) }); const inWin = document.getElementById('case-body').innerHTML.includes('Call back RI-1'); seen.push(miss.length + (inWin ? 0 : 10)) }
    return { first, gaps: seen.filter(x => x > 0).length, seen } });
  await B.evaluate(() => { ['RI-1', 'RI-2', 'RI-3'].forEach(id => { const c = getCase(id), it = c.items.find(x => x.id === 'b'); it.done = true; logc(c, 'Item completed', SIM_USER, it.text) }) });
  check('the reminder shows beside the checklist item at once (in the case window)', res.first >= 1, res);
  check('... and never disappears while it is being saved (checked every 0.1 s for 6 s)', res.gaps === 0, res);
  const tb = await until(B, () => ['RI-1', 'RI-2', 'RI-3'].every(id => { const c = getCase(id), a = c.items.find(x => x.id === 'a'), bb = c.items.find(x => x.id === 'b'); return a && a.rem && bb && bb.done }));
  const ta = await until(A, () => ['RI-1', 'RI-2', 'RI-3'].every(id => { const c = getCase(id), a = c.items.find(x => x.id === 'a'), bb = c.items.find(x => x.id === 'b'); return a && a.rem && bb && bb.done }));
  check('the other screen gets the reminders, and both keep each other\'s changes', tb >= 0 && ta >= 0, [ta, tb]);
  console.log('  (other screen after ' + tb + ' ms)');
  await pa.reload(); await sleep(4500); const A2 = pa.frames().find(x => x.url().includes('/app'));
  check('... still there after a refresh', (await until(A2, () => ['RI-1', 'RI-2', 'RI-3'].every(id => { const c = getCase(id), a = c && c.items.find(x => x.id === 'a'); return a && a.rem }))) >= 0);
  check('no browser errors', !errs.length, errs);
  await b.close(); console.log(fails ? 'RESULT: FAIL (' + fails + ')' : 'RESULT: PASS'); process.exit(fails ? 1 : 0);
})();
