// Dec 27: new data coming in does not disturb an open report: opened lists stay open (with the new numbers), scrolled parts stay where
// they are, a note being typed stays; also the tab row and the lists of the other Settings tabs. No server needed.
//   node tests/reports_keep.js
const path = require('path');
let fails = 0; const ok = (c, m, x) => { console.log((c ? 'PASS ' : 'FAIL ') + m + (c || x === undefined ? '' : '  ' + JSON.stringify(x).slice(0, 500))); if (!c) fails++; };
(async () => {
  const b = await require('./_pw_quiet').launch(); const p = await b.newPage({ viewport: { width: 1280, height: 800 } }); const errs = []; p.on('pageerror', e => errs.push(String(e)));
  await p.goto('file://' + path.join(__dirname, '..', 'web', 'pet_station.html')); await p.waitForTimeout(2000);
  await p.evaluate(() => {
    ME = { role: 'manager', name: 'Jeff Bote' }; SIM_USER = 'Jeff Bote'; applyMe(); lpHide(); try { hideWelcome() } catch (e) {} nextPop = () => {}; naughtyTick = () => {}; CASES.length = 0; const D = Date.now(), H = 36e5, ag = STAFF.filter(q => !isMgr(q)).map(q => q.name);
    for (let i = 0; i < 40; i++) { const own = ag[i % ag.length], c = mkCase('RP-' + i, own, { account: 'Report ' + i }); c.recv = D - (i % 20) * 5 * H; c.ts = c.recv; c.credit = { n: own, at: c.recv }; c.wk = { [own]: [D - i * H] };
      for (let k = 0; k < 3; k++) c.items.push({ id: 'r' + i + '_' + k, text: 'Follow up ' + k, done: false, by: own, at: c.recv, rem: { at: D - (k + 1) * (i + 1) * 9e5, text: 'Follow up ' + k, by: own, setAt: c.recv } }); CASES.push(c) }
    window.addMiss = n => { for (let i = 0; i < n; i++) { const c = CASES[i]; c.items.push({ id: 'new' + i + '_' + c.items.length, text: 'New miss ' + c.items.length, done: false, by: c.owner, at: Date.now() - 18e5, rem: { at: Date.now() - 12e5, text: 'New miss', by: c.owner, setAt: Date.now() - 18e5 } }) }   /* due 20 minutes ago (Dec 29: a miss 15 minutes after the ETA) */ try { PD_CACHE.clear() } catch (e) {} };
    render(); openSettings(); RPT.view = 'perf'; setTabTo('reports');
  });
  await p.waitForTimeout(300);
  const lists = () => p.evaluate(() => [...document.querySelectorAll('#set-body details')].map(d => [d.querySelector('summary').textContent.trim().replace(/\s+/g, ' '), d.open, d.querySelector('table') ? d.querySelectorAll('tbody tr').length : -1]));
  const L0 = await lists(); ok(L0.length >= 4 && L0.some(x => /Due misses list/.test(x[0]) && !x[1]), 'the report has lists that start closed', L0);
  for (const t of ['Attendance', 'Full numbers per agent', 'Due misses list']) await p.click(`#set-body summary:has-text("${t}")`);
  await p.waitForTimeout(250); const L1 = await lists(), dm = L1.find(x => /Due misses list/.test(x[0]));
  ok(L1.filter(x => /Attendance|Full numbers|Due misses list/.test(x[0])).every(x => x[1]), 'they open with a click', L1);
  await p.evaluate(() => { const d = [...document.querySelectorAll('#set-body details')].find(x => /Due misses list/.test(x.textContent.slice(0, 60))); const box = d.querySelector('.overflow-y-auto'); box.scrollTop = 420; box.scrollLeft = 30; d.__mark = 1; document.getElementById('set-body').scrollTop = 350; window.__top = b => { const y = b.getBoundingClientRect().top + 60; const r = [...b.querySelectorAll('tbody tr')].find(x => x.getBoundingClientRect().bottom > y); return r ? r.textContent.slice(0, 60) + '@' + Math.round(r.getBoundingClientRect().top - y) : '' }; window.__st = [__top(box), document.getElementById('set-body').scrollTop]; addMiss(5); repRedraw0(); });
  await p.waitForTimeout(150); const L2 = await lists(), dm2 = L2.find(x => /Due misses list/.test(x[0]));
  ok(L2.filter(x => /Attendance|Full numbers|Due misses list/.test(x[0])).every(x => x[1]), 'new data comes in: the opened lists stay open', L2);
  ok(dm2[0] !== dm[0] && dm2[2] > dm[2], '... and show the new entries (' + dm[0] + ' -> ' + dm2[0] + ')', [dm, dm2]);
  const st = await p.evaluate(() => { const d = [...document.querySelectorAll('#set-body details')].find(x => /Due misses list/.test(x.textContent.slice(0, 60))), box = d.querySelector('.overflow-y-auto'); return { same: d.__mark === 1, now: [__top(box), document.getElementById('set-body').scrollTop], was: window.__st } });
  ok(st.same && st.now.join() === st.was.join(), '... the entries being looked at stay in place, in the list and on the page', st);
  await p.click('#set-body summary:has-text("Attendance")'); await p.evaluate(() => { addMiss(2); repRedraw0() }); await p.waitForTimeout(100);
  ok((await lists()).find(x => /Attendance/.test(x[0]))[1] === false, 'a list closed by the person stays closed');
  // scorecard: the guide (open at first) stays closed once closed; a note being typed stays
  await p.evaluate(() => { RPT.view = 'score'; setTabTo('reports') }); await p.waitForTimeout(150); await p.click('#set-body summary:has-text("Score table")');
  await p.locator('#set-body textarea').first().click(); await p.keyboard.type('On leave until');
  await p.evaluate(() => { document.activeElement.__mark = 1; addMiss(3); repRedraw0() }); await p.keyboard.type(' Monday'); await p.waitForTimeout(50);
  const nt = await p.evaluate(() => ({ v: document.activeElement.value, same: document.activeElement.__mark === 1, open: [...document.querySelectorAll('#set-body details')][0].open }));
  ok(nt.v === 'On leave until Monday' && nt.same, 'a note being typed in the scorecard is not interrupted', nt); ok(nt.open === false, 'the guide closed by the person stays closed', nt);
  await p.evaluate(() => document.activeElement.blur()); await p.waitForTimeout(120);
  ok(await p.evaluate(() => Object.values(SCNOTES).some(x => x.t === 'On leave until Monday') && TAB_PEND === ''), 'the note is saved when the field is left, and the report catches up', await p.evaluate(() => [SCNOTES, TAB_PEND]));
  await p.evaluate(() => { RPT.view = 'fit'; setTabTo('reports') }); await p.waitForTimeout(100); await p.click('#set-body summary:has-text("How this report works")'); await p.evaluate(() => { addMiss(1); repRedraw0() });
  ok(await p.evaluate(() => [...document.querySelectorAll('#set-body details')][0].open), 'coaching & role fit: an opened list stays open too');
  await p.evaluate(() => { RPT.view = 'perf'; setTabTo('reports') }); ok((await lists()).filter(x => /Attendance|Full numbers|Due misses list/.test(x[0])).every(x => !x[1]), 'another report starts with its lists closed, as before');
  // the shift schedule: a change from another screen shows at once; typing in a cell is not interrupted and goes to the right person although the list moved
  const r = await p.evaluate(() => { setTabTo('shift'); const n = STAFF.filter(q => !isVM(q))[2].name, row = document.querySelector('#set-body tr[data-k="' + n + '"]'), cell = row.querySelectorAll('td input')[3]; cell.focus(); cell.select(); return n });
  await p.keyboard.type('PTO');
  await p.evaluate(() => { const q = JSON.parse(JSON.stringify(STAFF[1])); q.name = 'Added Elsewhere'; STAFF.unshift(q); tabLive('shift') });
  const mid = await p.evaluate(() => ({ v: document.activeElement.value, shown: !!document.querySelector('#set-body tr[data-k="Added Elsewhere"]') })); await p.keyboard.press('Tab'); await p.waitForTimeout(200);
  const af = await p.evaluate(n => ({ who: STAFF.filter(q => Object.values(q.msch || {}).includes('PTO')).map(q => q.name), n, shown: !!document.querySelector('#set-body tr[data-k="Added Elsewhere"]') }), r);
  ok(mid.v === 'PTO' && af.who.join() === r && af.shown, 'shift schedule: what is typed is saved for the right person although someone was added meanwhile, and the change shows right after', { mid, af });
  // narrow screen: the tab in use is in view
  await p.setViewportSize({ width: 390, height: 800 }); const tabs = await p.evaluate(() => ['shift', 'reports', 'sim', 'alerts'].map(t => { setTabTo(t); const b = document.getElementById('set-tabs').getBoundingClientRect(), a = document.querySelector('#set-tabs .bg-blue-50').getBoundingClientRect(); return a.left >= b.left - 1 && a.right <= b.right + 1 }));
  ok(tabs.every(Boolean), 'on a phone the tab in use is brought into view', tabs);
  ok(!errs.length, 'no browser errors ' + errs.slice(0, 2).join(' | '));
  await b.close(); console.log(fails ? 'RESULT: FAIL (' + fails + ')' : 'RESULT: PASS'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error('FAIL ' + String(e).split('\n')[0]); process.exit(1) });
