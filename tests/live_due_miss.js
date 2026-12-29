// Live (Dec 29, 11:46): when a due reminder counts as a miss. Two and more screens on one database:
//  - only 15 minutes after the ETA (5 minutes after it: nothing yet; acknowledged after 10 minutes: on time; after 20: a miss);
//  - never against someone who was on Lunch or Break then. PAT keeps those times from now on: the agent's screen saves a Lunch when they are back,
//    the manager's open report follows without a refresh, a page opened later reads them from the database, and a Break that ends because the
//    person is put on duty as POC is saved by the manager's screen;
//  - both Excel files say why a miss is not counted. Saving the status itself works as before.
//   python3 tests/live_host.py . 8861 &   node tests/live_due_miss.js 8861      (also with MONGO=1)
const sleep = ms => new Promise(r => setTimeout(r, ms));
const MOCK = `(function(){window.__xl={books:[]};function Row(){this.cells={}}Row.prototype.getCell=function(c){return this.cells[c]||(this.cells[c]={})};Object.defineProperty(Row.prototype,'height',{set(v){},get(){return 0}});
Row.prototype.eachCell=function(o,cb){if(typeof o==='function')cb=o;Object.keys(this.cells).sort((a,b)=>a-b).forEach(k=>cb(this.cells[k],+k))};function WS(name){this.name=name;this.rows={};this._cols=[]}
WS.prototype.getRow=function(r){return this.rows[r]||(this.rows[r]=new Row())};WS.prototype.getCell=function(r,c){return this.getRow(r).getCell(c)};WS.prototype.getColumn=function(i){return this._cols[i]||(this._cols[i]={})};
WS.prototype.mergeCells=function(){};WS.prototype.addImage=function(){};WS.prototype.eachRow=function(cb){Object.keys(this.rows).sort((a,b)=>a-b).forEach(k=>cb(this.rows[k],+k))};
window.ExcelJS={Workbook:function(){const wb={sheets:[],addWorksheet(n){const w=new WS(n);this.sheets.push(w);return w},addImage(){return 1},xlsx:{writeBuffer:async()=>new Uint8Array([1,2,3])}};window.__xl.books.push(wb);return wb}};window.saveBlob=function(){}})();`;
(async () => {
  const b = await require('./_pw_quiet').launch(); let fails = 0; const errs = []; const check = (n, ok, x) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  ' + String(JSON.stringify(x)).slice(0, 900))); if (!ok) fails++; };
  const open = async () => { const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await ctx.newPage(); p.on('pageerror', e => errs.push(String(e).slice(0, 200))); await p.goto('http://127.0.0.1:' + process.argv[2] + '/'); const app = () => p.frames().find(x => x.url().includes('/app'));
    for (let i = 0; i < 150; i++) { try { if (await app().evaluate(() => typeof STAFF !== 'undefined' && !!GOT.cases && !!GOT.staff && !!GOT.act && !window.__petCacheOnly)) break } catch (e) {} await sleep(200) } await sleep(1000); return [p, app()] };
  const until = async (F, fn, arg, n = 120) => { const t0 = Date.now(); for (let i = 0; i < n; i++) { try { if (await F.evaluate(fn, arg)) return Date.now() - t0 } catch (e) {} await sleep(250) } return -1 };
  const mgr = F => F.evaluate(() => { ME = { role: 'manager', name: 'Jeff Bote' }; applyMe(); lpHide(); try { hideWelcome() } catch (e) {} nextPop = () => {}; naughtyTick = () => {} });
  const report = F => F.evaluate(() => { rptDays(7, true); RPT.account = 'all'; RPT.type = 'all'; RPT.view = 'perf'; openSettings(); setTabTo('reports'); document.querySelectorAll('#set-body details').forEach(d => { d.open = true; d.dispatchEvent(new Event('toggle')) }) });
  /* what the open report shows (not what the code would compute): the row of the person and the notes of the list */
  const SHOWN = n => { const T = e => e.textContent.replace(/\s+/g, ' ').trim(), B = document.getElementById('set-body'), R = [...B.querySelectorAll('[data-lazy="prod"] tbody tr')].find(r => T(r).startsWith(n)); const L = [...B.querySelectorAll('[data-lazy="det"] tbody tr')].map(r => [...r.children].map(T)).filter(r => r[1] && r[1].startsWith('DM-') && r[3].startsWith(n)).map(r => r[1] + ': ' + (r[7] || 'counts')).sort();
    return { miss: R ? +R.children[14].textContent : null, open: R ? +R.children[17].textContent : null, avg: R ? T(R.children[15]) : null, L, sum: T([...B.querySelectorAll('summary')].find(s => s.textContent.includes('Due misses list'))) } };
  const [pm, M] = await open(); await mgr(M);
  await M.evaluate(() => { const T = m => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0') }, nm = minOf(simNow()), n = Date.now(), m = 6e4;
    STAFF = ['Dm Amy', 'Dm Ben', 'Dm Cora'].map(x => ({ name: x, role: 'Support', shift: 'x', start: T(nm - 300), end: T(nm + 300), days: [1, 1, 1, 1, 1, 1, 1], status: 'available' })); STAFF.forEach(p => { p.sch = mkSch(p) }); ensureMgrs(STAFF); STAFFLOADED = true; saveStaff(true, true); COORDS = ['Dm Cora']; dbq.doc('config/coordinators').set({ list: COORDS, ts: n });
    [['DM-1', 'Dm Amy', 40], ['DM-2', 'Dm Amy', 5], ['DM-3', 'Dm Amy', 40, 30], ['DM-4', 'Dm Amy', 60, 40], ['DM-5', 'Dm Ben', 40], ['DM-6', 'Dm Cora', 100, 40]].forEach(([id, own, due, ack]) => { const c = mkCase(id, own, { account: 'Miss store' }); c.recv = c.ts = n - 240 * m; c.credit = { n: own, at: c.recv };
      c.items = [{ id: 'r', text: 'Call ' + id, done: !!ack, by: own, at: c.recv, doneAt: ack ? n - ack * m : null, doneBy: ack ? own : null, rem: { at: n - due * m, text: 'Call ' + id, by: own, setAt: c.recv, fired: true, done: ack ? { at: n - ack * m, by: own, text: 'ok' } : undefined } }]; CASES.push(c); queueSave(c) }); render() });
  await sleep(2500);
  const [pa, A] = await open(); await until(A, () => STAFF.some(p => p.name === 'Dm Amy') && !!getCase('DM-6'));
  await A.evaluate(() => { nextPop = () => {}; pickAgent(STAFF.findIndex(p => p.name === 'Dm Amy')); try { hideWelcome() } catch (e) {} });
  await report(M); await until(M, () => /DM-1/.test((document.querySelector('[data-lazy="det"]') || {}).textContent || ''));
  let s = await M.evaluate(SHOWN, 'Dm Amy'), o = await M.evaluate(SHOWN, 'Dm Ben');
  check('15 minutes: due 40 minutes ago and open = a miss; acknowledged after 20 minutes = a miss, after 10 = not; due 5 minutes ago = nothing yet', s.miss === 2 && s.open === 1 && JSON.stringify(s.L) === JSON.stringify(['DM-1: counts', 'DM-4: counts']) && o.miss === 1, [s, o]);
  check('... the one acknowledged after 10 minutes counts as on time, and its minutes stay in the average time to acknowledge (10 and 20 minutes = 15)', s.avg === '15 min' && await M.evaluate(() => perfData().rows.find(r => r.n === 'Dm Amy').ok) === 1, s);
  // Lunch set by the agent (button and pop-up), started 50 minutes ago
  await A.evaluate(() => { toggleAvailability(); document.getElementById('aux-reason').value = 'Lunch'; const p = pers('Dm Amy'), sv = saveStatus; saveStatus = () => {}; auxConfirm(); saveStatus = sv; p.reasonAt = Date.now() - 50 * 6e4; saveStatus(p.name) });
  let t = await until(M, () => /Dm Amy was on Lunch \(.+ – not back yet\)/.test((document.querySelector('[data-lazy="det"]') || {}).textContent || '')); s = await M.evaluate(SHOWN, 'Dm Amy'); o = await M.evaluate(SHOWN, 'Dm Ben');
  check('the agent is on Lunch: the manager\'s open report follows by itself — neither miss counts, nothing is "still unacknowledged"; a colleague who was not on Lunch keeps theirs', t >= 0 && s.miss === 0 && s.open === 0 && s.L.length === 2 && s.L.every(x => /Not counted: Dm Amy was on Lunch/.test(x)) && o.miss === 1, [t, s, o]);
  check('... no record yet while the Lunch is running', await M.evaluate(async () => (await dbq.collection('auxlog').where('ts', '>=', 1).get()).docs.length) === 0);
  await A.evaluate(() => toggleAvailability());
  t = await until(M, () => /Dm Amy was on Lunch \((?!.*not back yet).+ – .+\)/.test((document.querySelector('[data-lazy="det"]') || {}).textContent || '')); s = await M.evaluate(SHOWN, 'Dm Amy');
  check('... back from Lunch: the open report shows from when to when, still not counted', t >= 0 && s.miss === 0 && s.L.every(x => /Not counted: Dm Amy was on Lunch \(\d+:\d\d [AP]M – \d+:\d\d [AP]M\)/.test(x)), [t, s]);
  const recs = F => F.evaluate(async () => (await dbq.collection('auxlog').where('ts', '>=', 1).get()).docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => a.ts - b.ts));
  let R = await recs(M); const st = await M.evaluate(() => { const p = pers('Dm Amy'); return [p.status, p.reason || '', +p.reasonAt || 0, p.availAt] });
  check('... saved once in the database: who, Lunch, from, to (about 50 minutes); the status itself is Available again', R.length === 1 && R[0].n === 'Dm Amy' && R[0].r === 'Lunch' && R[0].b === st[3] && Math.abs(R[0].b - R[0].ts - 50 * 6e4) < 60000 && st[0] === 'available' && st[1] === '' && st[2] === 0, [R, st]);
  await A.evaluate(() => { toggleAvailability(); document.getElementById('aux-reason').value = 'Break'; auxConfirm() }); await sleep(1500); await A.evaluate(() => toggleAvailability()); await sleep(1500);
  check('... a Break of a few seconds (a wrong click) is not kept', (await recs(M)).length === 1);
  // Break of a POC that ends because a manager puts them on duty: this time the manager's screen saves it
  const [pc, C] = await open(); await C.evaluate(() => { nextPop = () => {}; pickAgent(STAFF.findIndex(p => p.name === 'Dm Cora')); try { hideWelcome() } catch (e) {} toggleAvailability(); document.getElementById('aux-reason').value = 'Break'; const p = pers('Dm Cora'), sv = saveStatus; saveStatus = () => {}; auxConfirm(); saveStatus = sv; p.reasonAt = Date.now() - 95 * 6e4; saveStatus(p.name) });
  await until(M, () => pers('Dm Cora').reason === 'Break' && Date.now() - pers('Dm Cora').reasonAt > 9e4 * 60); await M.evaluate(() => codSet('Dm Cora')); await sleep(2500); R = await recs(A);
  check('a Break that ends because the person is put on duty as POC is saved too, by the manager\'s screen', R.length === 2 && R[0].n === 'Dm Cora' && R[0].r === 'Break' && await A.evaluate(() => pers('Dm Cora').reason) === 'COD', R);
  // a page opened later has the times only from the database
  const [pf, F] = await open(); await mgr(F); await F.evaluate(MOCK);
  check('a page opened later: the times are not part of the first data (the page opens as fast as before); a report reads them', await F.evaluate(() => Object.keys(AUXL).length) === 0);
  await report(F); t = await until(F, () => /Dm Amy was on Lunch/.test((document.querySelector('[data-lazy="det"]') || {}).textContent || '')); s = await F.evaluate(SHOWN, 'Dm Amy'); o = await F.evaluate(SHOWN, 'Dm Cora');
  check('... and shows the same: Amy 0 misses, Cora 0 (Break at the ETA)', t >= 0 && s.miss === 0 && s.L.length === 2 && o.miss === 0 && /Dm Cora was on Break/.test(o.L.join()), [t, s, o]);
  check('... the closed list says how many count and how many do not', /Due misses list \(1 · 3 not counted\)/.test(s.sum), s.sum);
  // both Excel files
  const X = await F.evaluate(async () => { const g = n => { const wb = window.__xl.books[window.__xl.books.length - 1], s = wb.sheets.find(x => x.name === n); return Object.keys(s.rows).map(Number).sort((a, b) => a - b).map(r => Object.values(s.rows[r].cells).map(c => String(c.value))) }; await exportPerf(); const a = g('Due misses'); window.__xl.books.length = 0; XA.mode = 'range'; XA.from = ymd(wall(Date.now() - 2 * 864e5)); XA.to = ymd(wall(Date.now())); await exportAll(); return { a, b: g('Due Misses Report'), c: g('Reminders On Time') } });
  const ra = X.a.find(r => r[1] === 'DM-1') || [], rb = X.b.find(r => r[3] === 'DM-1') || [], rb5 = X.b.find(r => r[3] === 'DM-5') || [], rc = X.c.find(r => r[3] === 'DM-3') || [];
  check('Excel of the report: "Not counted: Dm Amy was on Lunch (…)" in the note', /^Not counted: Dm Amy was on Lunch \(.+ – .+\)\. $/.test(ra[9]) && !X.a.some(r => r[1] === 'DM-2' || r[1] === 'DM-3'), X.a.slice(3));
  check('Download all data: the same in the Due Misses Report; the one acknowledged after 10 minutes is in Reminders On Time', /^NOT counted against them: Dm Amy was on Lunch/.test(rb[9]) && !/NOT counted/.test(rb5[9]) && rc[11] === '10 min after the ETA (within the 15 minutes)' && !X.b.some(r => r[3] === 'DM-2' || r[3] === 'DM-3'), [rb, rb5, rc]);
  // an open report shows a miss when its 15 minutes are over, also when nothing else happens
  await M.evaluate(() => { const c = mkCase('DM-7', 'Dm Ben', { account: 'Miss store' }), n = Date.now(); c.recv = c.ts = n - 4 * 36e5; c.credit = { n: 'Dm Ben', at: c.recv }; c.items = [{ id: 'r', text: 'Call DM-7', done: false, by: 'Dm Ben', at: c.recv, rem: { at: n - 15 * 6e4 + 12000, text: 'Call DM-7', by: 'Dm Ben', setAt: c.recv, fired: true } }]; CASES.push(c); queueSave(c); repRedraw() });
  await sleep(5000); const before = await M.evaluate(SHOWN, 'Dm Ben'); t = await until(M, () => /DM-7/.test((document.querySelector('[data-lazy="det"]') || {}).textContent || '')); const after = await M.evaluate(SHOWN, 'Dm Ben');
  check('an open report shows a miss by itself when its 15 minutes are over', before.miss === 1 && t >= 0 && after.miss === 2, [before, t, after]);
  check('no browser errors', !errs.length, errs);
  await b.close(); console.log(fails ? 'RESULT: FAIL (' + fails + ')' : 'RESULT: PASS'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error('FAIL ' + String(e && e.stack || e).slice(0, 600)); process.exit(1) });
