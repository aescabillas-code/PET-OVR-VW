// Live (Dec 2): the one-time equal distribution runs once on the screen that runs the automatic assignments (saved in
// config/own2, reaching the other screens); a case owner on PTO with a maintenance window today → an available agent (Dec 6; the coordinator on duty is notified)
// gets the "Temporary ownership" notice (no approval, Dec 6) and presses OK (the other screen sees it); Reports → Maintenance window
// calendar shows the count per day and the cases of a day.
//   python3 tests/live_host.py . 8842 &   node tests/live_ownership_cover.js 8842 [screenshot-dir]
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await require('./_pw_quiet').launch(); let fails = 0; const errs = []; const check = (n, ok, x, y) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  ' + String(JSON.stringify(x)).slice(0, 700) + (y ? ' A=' + JSON.stringify(y) : ''))); if (!ok) fails++; };
  const shots = process.argv[3] || '';
  const open = async (vp) => { const ctx = await b.newContext({ viewport: vp || { width: 1440, height: 900 } }); const p = await ctx.newPage(); p.on('pageerror', e => errs.push(String(e).slice(0, 200))); await p.goto('http://127.0.0.1:' + process.argv[2] + '/'); await sleep(3500); return [p, p.frames().find(x => x.url().includes('/app'))]; };
  const until = async (F, fn, arg, n) => { for (let i = 0; i < (n || 80); i++) { if (await F.evaluate(fn, arg)) return i * 250; await sleep(250) } return -1 };
  const [pa, A] = await open();
  // staff on the schedule + cases, then let the page (manager screen = the one running the assignments) do the rest
  await A.evaluate(() => { const T = m => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0') }, nm = minOf(simNow()), sh = (name, a, z) => ({ name, role: 'Support', start: T(nm + a), end: T(nm + z), days: [1, 1, 1, 1, 1, 1, 1], status: 'available' });
    const n = Date.now(), p = sh('Lv Pto', -60, 400); p.msch = {}; for (let k = 2; k < 12; k++) p.msch[dkey(wall(n + k * 864e5))] = T(nm - 60) + '-' + T(nm + 400); p.msch[dkey(wall(n))] = 'PTO'; p.msch[dkey(wall(n + 864e5))] = 'PTO';
    STAFF = [sh('Lv Amy', -60, 400), sh('Lv Ben', -60, 400), sh('Lv Coord', -60, 400), p]; ensureMgrs(STAFF); STAFFLOADED = true; saveStaff(true, true);
    COORDS = ['Lv Coord']; try { dbq.doc('config/coords').set({ list: COORDS, ts: n }) } catch (e) {}
    ME = { role: 'manager', name: 'Jeff Bote' }; SIM_USER = 'Jeff Bote'; applyMe(); saveMe(); lpHide(); try { hideWelcome() } catch (e) {}
    for (let i = 1; i <= 6; i++) { const c = mkCase('LV-' + i, 'Lv Amy', { account: 'Store ' + i }); c.items = []; CASES.unshift(c); queueSave(c) }
    render() });
  // round 1 already marked done (as on the live app): round 2 still runs once
  await A.evaluate(() => { try { dbq.doc('config/own2').set({ done: true, round: 2, at: 1 }) } catch (e) {} });
  await sleep(1500); await A.evaluate(() => { OWN2 = { done: true, round: 2, at: 1 } });
  await sleep(1500);
  await A.evaluate(() => codSet('Lv Coord')); await sleep(800);
  // the one-time distribution: 6 cases between the 4 people on the schedule
  let w = await until(A, () => OWN2 && OWN2.done && new Set(CASES.filter(c => /^LV-/.test(c.id)).map(c => c.owner)).size >= 3, null, 120);
  const own = await A.evaluate(() => CASES.filter(c => /^LV-/.test(c.id)).reduce((m, c) => (m[c.owner] = (m[c.owner] || 0) + 1, m), {}));
  check('the active cases are shared out equally once (1–2 each between the 4 people on the schedule)', w >= 0 && Object.values(own).every(v => v >= 1 && v <= 2) && Object.keys(own).length === 4, [own, await A.evaluate(() => JSON.stringify([STAFF.map(p=>p.name+':'+JSON.stringify(p.msch||null)+':'+(p.days||[]).join('')), schedPeople(Date.now()).map(p=>p.name), OWN2])), await A.evaluate(() => CASES.filter(c => /^LV-/.test(c.id)).map(c => c.id + ':' + (c.log || []).filter(l => /Ownership/.test(l.action)).map(l => l.details).join(' | ')))]);
  const [pb, B] = await open(); await B.evaluate(() => { ME = { role: 'agent', coord: true, name: 'Lv Coord' }; SIM_USER = 'Lv Coord'; applyMe(); lpHide(); try { hideWelcome() } catch (e) {} }); await sleep(1200);
  const srt = o => JSON.stringify(Object.keys(o).sort().map(k => [k, o[k]]));   // the same counts, whatever order the cases came in
  w = await until(B, o => { const m = CASES.filter(c => /^LV-/.test(c.id)).reduce((m, c) => (m[c.owner] = (m[c.owner] || 0) + 1, m), {}); return !!(OWN2 && OWN2.done) && JSON.stringify(Object.keys(m).sort().map(k => [k, m[k]])) === o }, srt(own));
  check('... the other screen sees it done (config/own2) and the same owners', w >= 0, [srt(own), await B.evaluate(() => JSON.stringify([OWN2, CASES.filter(c => /^LV-/.test(c.id)).map(c => c.id + ':' + c.owner)]))], await A.evaluate(async () => { const out = []; for (const c of CASES.filter(c => /^LV-/.test(c.id))) { let so = '?'; try { const d = await dbq.collection('cases').doc(c.id).get(); so = d.data().owner } catch (e) { so = 'err' } out.push(c.id + ':' + c.owner + '/srv=' + so + (PEND.has(c.id) ? '(pend)' : '')) } return out.join(' ') + ' | B: ' }) + await B.evaluate(() => JSON.stringify({ vers: claude && 0, boot: window.__petCacheOnly, n: CASES.length })));
  // a case of the owner on PTO with a maintenance window in 2.5 hours
  await A.evaluate(() => { const c = CASES.find(x => x.owner === 'Lv Pto' && !x.closed) || CASES.find(x => /^LV-/.test(x.id)); c.owner = 'Lv Pto'; c.mw = { s: Date.now() + 150 * 60000, e: null, tz: 'ET', by: 'System', ts: Date.now() }; c.items = []; window.__pc = c.id; queueSave(c); RID++; render() });
  const cid = await A.evaluate(() => __pc);
  w = await until(B, id => { const b = document.getElementById('tmp-pop'); return b && !b.classList.contains('hidden') && b.textContent.includes(id) }, cid, 120);
  check('the coordinator on duty gets the temporary ownership notice (owner on PTO, maintenance window today)', w >= 0, await B.evaluate(id => JSON.stringify(getCase(id).tmp || null), cid));
  const holder = await B.evaluate(id => (getCase(id).tmp || {}).n, cid);
  check('... the case is temporarily with an available agent, not the coordinator on duty; no approval needed', ['Lv Amy', 'Lv Ben'].includes(holder) && await B.evaluate(id => { const c = getCase(id); return c.tmp.st === 'ok' && c.owner === 'Lv Pto' && c.log.some(l => l.action === 'Temporary ownership assigned' && /\(available agent\)/.test(l.details)) }, cid), await B.evaluate(id => JSON.stringify(getCase(id).tmp), cid));
  if (shots) await pb.screenshot({ path: shots + '/tmp_notice.png' });
  await B.evaluate(id => [...document.querySelectorAll('#tmp-pop button')].find(x => x.textContent.trim() === 'OK' && x.getAttribute('onclick').includes(id)).click(), cid); await sleep(500);
  check('... OK closes the notice (information only); the owner stays the case owner', await B.evaluate(id => { const c = getCase(id); return c.tmp && c.tmp.st === 'ok' && c.owner === 'Lv Pto' && !tmpList().some(x => x.id === id) }, cid));
  w = await until(A, id => { const c = getCase(id); return !!(c && c.tmp && c.tmp.st === 'ok') }, cid);
  check('... the other screen gets it within seconds; the case list shows the cover', w >= 0 && await A.evaluate(h => { setDash('active'); return [...document.querySelectorAll('#rows tr')].some(r => r.textContent.includes('🛟 ' + h)) }, holder));
  if (shots) await pa.screenshot({ path: shots + '/cover_list.png', clip: { x: 0, y: 300, width: 1440, height: 500 } });
  // Reports → Daily trend: maintenance windows scheduled per day (replaces the calendar, Dec 2 02:40); Agent Status: log-in time
  const key = await A.evaluate(id => toLIET(getCase(id).mw.s).slice(0, 10), cid);
  await A.evaluate(k => { openSettings(); setTabTo('reports'); RPT.from = k; RPT.to = k; rptView('daily') }, key); await sleep(600);
  check('Reports → Daily trend shows the maintenance windows scheduled that day (count, case and owner in the tip)', await A.evaluate(id => { const t = document.getElementById('set-body'); const td = [...t.querySelectorAll('td[title]')].find(x => x.title.includes(id)); return t.textContent.includes('Maintenance windows (EST)') && !!td && +td.textContent >= 1 && td.title.includes('Lv Pto') }, cid));
  if (shots) await pa.screenshot({ path: shots + '/daily_trend_mw.png' });
  await A.evaluate(() => hide('settings')); await sleep(300);
  check('Agent & Agent Status shows the log-in time column (no cases today counts)', await A.evaluate(() => { const t = document.getElementById('agent-list').textContent; return /Log in time/.test(t) && !/Cases today/.test(t) && !/\d+ total/.test(t) }));
  check('no browser errors', !errs.length, errs);
  await b.close(); console.log(fails ? 'RESULT: FAIL (' + fails + ')' : 'RESULT: PASS'); process.exit(fails ? 1 : 0);
})();
