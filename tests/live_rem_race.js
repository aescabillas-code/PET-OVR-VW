// Live (Dec 3): reminders set on one screen while other screens change the same cases at the same time (the screen doing the
// automatic ownership work moving / covering cases, a coordinator acknowledging alarms, another agent ticking items) are all
// kept: on every screen, in the database, and after a refresh — and the alarm goes off on the owner's screen.
//   python3 tests/live_host.py . 8847 &   node tests/live_rem_race.js 8847      (also with LIGHT=1)
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await require('./_pw_quiet').launch(); let fails = 0; const errs = []; const check = (n, ok, x) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  ' + String(JSON.stringify(x)).slice(0, 700))); if (!ok) fails++; };
  const open = async () => { const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await ctx.newPage(); p.on('pageerror', e => errs.push(String(e).slice(0, 200))); await p.goto('http://127.0.0.1:' + process.argv[2] + '/'); await sleep(3500); return [p, p.frames().find(x => x.url().includes('/app'))]; };
  const until = async (F, fn, arg, n = 80) => { const t0 = Date.now(); for (let i = 0; i < n; i++) { try { if (await F.evaluate(fn, arg)) return Date.now() - t0 } catch (e) {} await sleep(250) } return -1 };
  const N = 6, IDS = Array.from({ length: N }, (_, i) => 'RR-' + (i + 1));
  const [pa, A] = await open();
  await A.evaluate(ids => { const T = m => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0') }, nm = minOf(simNow()), on = name => ({ name, role: 'Support', start: T(nm - 60), end: T(nm + 300) });
    STAFF = [on('Rr Ana'), on('Rr Ben'), on('Rr Coord')]; ensureMgrs(STAFF); STAFFLOADED = true; saveStaff(true, true); COORDS = ['Rr Coord']; try { dbq.doc('config/coords').set({ list: COORDS }) } catch (e) {}
    ME = { role: 'agent', name: 'Rr Ana' }; SIM_USER = 'Rr Ana'; applyMe(); saveMe(); lpHide(); try { hideWelcome() } catch (e) {}
    ids.forEach(id => { const c = mkCase(id, 'Rr Ana', { account: 'Store ' + id }); c.items = [{ id: 'a', text: 'Call store', done: false }, { id: 'b', text: 'Order part', done: false }, { id: 'c', text: 'Confirm CE', done: false }]; CASES.unshift(c); queueSave(c) }); render() }, IDS);
  await sleep(2500);
  const [pb, B] = await open(); await B.evaluate(() => { ME = { role: 'manager', name: 'Jeff Bote' }; applyMe(); lpHide(); try { hideWelcome() } catch (e) {} });
  const [pc, C] = await open(); await C.evaluate(() => { const i = STAFF.findIndex(p => p.name === 'Rr Coord'); pickAgent(i); try { hideWelcome() } catch (e) {} });
  const [pd, D] = await open(); await D.evaluate(() => { const i = STAFF.findIndex(p => p.name === 'Rr Ben'); pickAgent(i); try { hideWelcome() } catch (e) {} });
  for (const F of [B, C, D]) await until(F, ids => ids.every(id => getCase(id)), IDS);
  // at the same moment: A sets a reminder on every case (through the reminder window), B moves owners / writes notes like the
  // ownership work does, C (coordinator) and D (another agent) tick other items on the same cases
  const due = Date.now() + 70 * 1000;
  await Promise.all([
    A.evaluate(([ids, due]) => { ids.forEach((id, k) => { openRem(id, 'a'); const d = new Date(due + k * 1000 + SIM_OFFSET); remTarget = () => d; document.getElementById('rm-text').value = 'Call back ' + id; remSave() }) }, [IDS, due]),
    B.evaluate(ids => { ids.forEach((id, k) => { const c = getCase(id); if (k % 2) { RFORCE = true; try { reassign(c, 'Rr Ben', 'System', 'Equal share of the active cases') } finally { RFORCE = false } } else { c.tmp = { n: 'Rr Coord', from: c.owner, at: Date.now(), due: Date.now() + 36e5, kind: 'alarm', st: 'pend' }; logc(c, 'Temporary ownership requested', 'System', 'test') } }) }, IDS),
    C.evaluate(ids => { ids.forEach(id => { const c = getCase(id), it = c.items.find(i => i.id === 'b'); it.done = true; logc(c, 'Item completed', SIM_USER, it.text) }) }, IDS),
    D.evaluate(ids => { ids.forEach(id => { const c = getCase(id), it = c.items.find(i => i.id === 'c'); it.done = true; logc(c, 'Item completed', SIM_USER, it.text) }) }, IDS)]);
  const want = ids => ids.every(id => { const c = getCase(id); if (!c) return false; const a = c.items.find(i => i.id === 'a'), bb = c.items.find(i => i.id === 'b'), cc = c.items.find(i => i.id === 'c'); return !!(a && a.rem && a.rem.text === 'Call back ' + id && bb && bb.done && cc && cc.done) });
  const ownOk = ids => ids.every((id, k) => { const c = getCase(id); return k % 2 ? c.owner === 'Rr Ben' : !!(c.tmp && c.tmp.n === 'Rr Coord') });
  const res = [];
  for (const [n, F] of [['A', A], ['B', B], ['C', C], ['D', D]]) res.push([n, await until(F, want, IDS), await F.evaluate(ownOk, IDS)]);
  check('every reminder and every ticked item from four screens at once is on every screen (none lost)', res.every(r => r[1] >= 0), res.concat([await B.evaluate(ids => ids.map(id => { const c = getCase(id); return c && c.items.map(i => i.id + (i.rem ? 'R' : '') + (i.done ? 'D' : '')).join(',') }), IDS)]));
  check('... and the owner moves / temporary ownership from the ownership screen are kept too', res.every(r => r[2]), res);
  console.log('  (all on screen after ' + res.map(r => r[0] + ' ' + r[1] + ' ms').join(', ') + ')');
  await pa.reload(); await sleep(4500); const A2 = pa.frames().find(x => x.url().includes('/app'));
  check('... and still there after a refresh', (await until(A2, want, IDS)) >= 0);
  // the alarm goes off on the owner's screen (case RR-1 stays with Rr Ana: temporary ownership pending)
  await A2.evaluate(() => { ME = { role: 'agent', name: 'Rr Ana' }; SIM_USER = 'Rr Ana'; applyMe() });
  const wait = Math.max(0, due - Date.now() - 300 * 1000);
  const fired = await until(A2, () => remOpen && window._p && /^RR-/.test(window._p.cid), null, 400);
  check('the reminder alarm goes off on the owner\'s screen', fired >= 0, await A2.evaluate(() => ({ open: remOpen, p: window._p, q: remQueue.length })));
  check('no browser errors', !errs.length, errs);
  await b.close(); console.log(fails ? 'RESULT: FAIL (' + fails + ')' : 'RESULT: PASS'); process.exit(fails ? 1 : 0);
})();
