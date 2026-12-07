// Live (Dec 3): delete case (coordinator) reaches every screen and does not come back after a refresh; "Awaiting Closure
// Confirmation" moves a case to its own tile on every screen and back to Active when the status changes; maintenance
// windows are typed in EST by default (Dec 7: a time zone can be chosen; EST stays the default).
//   python3 tests/live_host.py . 8850 &   node tests/live_dec3.js 8850      (also with MONGO=1)
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await require('./_pw_quiet').launch(); let fails = 0; const errs = []; const check = (n, ok, x) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  ' + String(JSON.stringify(x)).slice(0, 500))); if (!ok) fails++; };
  const open = async () => { const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await ctx.newPage(); p.on('pageerror', e => errs.push(String(e).slice(0, 200))); await p.goto('http://127.0.0.1:' + process.argv[2] + '/'); await sleep(3500); return [p, p.frames().find(x => x.url().includes('/app'))]; };
  const until = async (F, fn, arg, n = 60) => { for (let i = 0; i < n; i++) { try { if (await F.evaluate(fn, arg)) return i * 250 } catch (e) {} await sleep(250) } return -1 };
  const [pa, A] = await open();
  await A.evaluate(() => { const T = m => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0') }, nm = minOf(simNow()), on = (name, role) => ({ name, role: role || 'Support', start: T(nm - 60), end: T(nm + 300) });
    ME = { role: 'manager', name: 'Jeff Bote' }; applyMe(); STAFF = [on('D3 Ana'), on('D3 Coord', 'Coordinator')]; ensureMgrs(STAFF); STAFFLOADED = true; saveStaff(true, true); COORDS = ['D3 Coord']; try { dbq.doc('config/coordinators').set({ list: COORDS, ts: Date.now() }) } catch (e) {}
  });
  await sleep(1500);
  await A.evaluate(() => {
    ME = { role: 'agent', name: 'D3 Ana' }; SIM_USER = 'D3 Ana'; applyMe(); saveMe(); lpHide(); try { hideWelcome() } catch (e) {}
    ['D3-DEL', 'D3-AW', 'D3-TZ'].forEach(id => { const c = mkCase(id, 'D3 Ana', { account: 'Store ' + id }); c.mw = null; CASES.unshift(c); queueSave(c) }); render() });
  await sleep(2500);
  const [pc, C] = await open(); await until(C, () => (COORDS || []).includes('D3 Coord') && STAFF.some(p => p.name === 'D3 Coord')); await C.evaluate(() => { const i = STAFF.findIndex(p => p.name === 'D3 Coord'); pickAgent(i); try { hideWelcome() } catch (e) {} });
  await until(C, () => ['D3-DEL', 'D3-AW', 'D3-TZ'].every(id => getCase(id)));
  // delete (coordinator, two clicks)
  await C.evaluate(() => { openCaseModal('D3-DEL') }); await sleep(300);
  await C.evaluate(() => { document.getElementById('delcase-btn').click() }); await sleep(100); await C.evaluate(() => { const b = document.getElementById('delcase-btn'); if (b) b.click() });
  check('the coordinator deletes the case (second click) and it is gone on that screen', await C.evaluate(() => !getCase('D3-DEL')));
  check('... and on the agent\'s screen', (await until(A, () => !getCase('D3-DEL'))) >= 0);
  await pa.reload(); await sleep(4500); const A2 = pa.frames().find(x => x.url().includes('/app'));
  await A2.evaluate(() => { ME = { role: 'agent', name: 'D3 Ana' }; SIM_USER = 'D3 Ana'; applyMe() }); await sleep(800);
  const db = await A2.evaluate(() => Promise.all([dbq.doc('cases/D3-DEL').get().then(d => d.exists), dbq.collection('act').where('case', '==', 'D3-DEL').get().then(q => q.docs.map(d => d.data().action))]));
  check('... the database no longer has the case, and of its history only the "Case deleted" record is kept', db[0] === false && db[1].every(a => a === 'Case deleted'), db);
  check('... and it does not come back after a refresh', await A2.evaluate(() => !getCase('D3-DEL') && !!getCase('D3-AW')));
  // awaiting closure confirmation
  await A2.evaluate(() => { cdSet('D3-AW', 'cstatus', AWC); render() });
  const inTile = F => F.evaluate(() => { setDash('awaitc'); RID++; render0(); const a = String(document.getElementById('rows').innerHTML).includes('D3-AW'); setDash('active'); RID++; render0(); const b = String(document.getElementById('rows').innerHTML).includes('D3-AW'); return a && !b });
  check('"Awaiting Closure Confirmation": the case moves to its tile (not under Active) on this screen', await inTile(A2));
  check('... and on the other screen', (await until(C, () => isAwc(getCase('D3-AW')))) >= 0 && await inTile(C));
  await A2.evaluate(() => { cdSet('D3-AW', 'cstatus', 'Scheduled'); render() });
  check('... changing the status puts it back under Active on both screens', (await until(C, () => { const c = getCase('D3-AW'); return c && !isAwc(c) && c.cstatus === 'Scheduled' })) >= 0);
  // maintenance windows: EST by default (Dec 7: time zone selector)
  const r = await A2.evaluate(() => { openCaseModal('D3-TZ'); const sel0 = !!document.getElementById('mw-z'), t = Date.now() + 2 * 3600e3, d = toLIET(t); document.getElementById('mw-s').value = d; mwSave('D3-TZ'); const c = getCase('D3-TZ'); return { sel: sel0, z: c.mw.z, s: c.mw.s, want: fromLIET(d), stage: mwStage(mwStart(c), Date.now()) } });
  check('a window typed with the default zone (EST) is saved as that Eastern moment, and its notice is due now (within 3 h)', r.sel && r.z === 'America/New_York' && r.s === r.want && r.stage === 'pre', r);
  check('... the other screen gets it', (await until(C, () => { const c = getCase('D3-TZ'); return c && c.mw && c.mw.s })) >= 0);
  check('no browser errors', !errs.length, errs);
  await b.close(); console.log(fails ? 'RESULT: FAIL (' + fails + ')' : 'RESULT: PASS'); process.exit(fails ? 1 : 0);
})();
