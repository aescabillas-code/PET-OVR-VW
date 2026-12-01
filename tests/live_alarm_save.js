// Live (Dec 1): an alarm set on a checklist item stays set — on this screen, after a refresh made right after setting it,
// and on another screen — not only in Case History. Also: the selected tile shows a lining; the maintenance window
// notice timing is in Settings → Alarm timing.
//   python3 tests/live_host.py . 8841 &   node tests/live_alarm_save.js 8841 [screenshot-dir]
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await require('./_pw_quiet').launch(); let fails = 0; const errs = []; const check = (n, ok, x) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  ' + String(JSON.stringify(x)).slice(0, 400))); if (!ok) fails++; };
  const shots = process.argv[3] || '';
  const open = async () => { const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await ctx.newPage(); p.on('pageerror', e => errs.push(String(e).slice(0, 200))); await p.goto('http://127.0.0.1:' + process.argv[2] + '/'); await sleep(3500); return [p, p.frames().find(x => x.url().includes('/app'))]; };
  const until = async (F, fn, arg) => { for (let i = 0; i < 60; i++) { if (await F.evaluate(fn, arg)) return i * 250; await sleep(250) } return -1 };
  const [pa, A] = await open();
  await A.evaluate(() => { const T = m => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0') }, nm = minOf(simNow()), on = name => ({ name, role: 'Support', start: T(nm - 60), end: T(nm + 400), days: [1, 1, 1, 1, 1, 1, 1], status: 'available' });
    STAFF = [on('Al Agent'), on('Al Other')]; ensureMgrs(STAFF); STAFFLOADED = true; saveStaff(true, true); ME = { role: 'agent', name: 'Al Agent' }; SIM_USER = 'Al Agent'; applyMe(); saveMe(); lpHide(); try { hideWelcome() } catch (e) {}
    const c = mkCase('AL-1', 'Al Agent', { account: 'Store AL' }); c.mw = { s: Date.now() + 864e5, e: null, tz: 'ET', by: 'System', ts: Date.now() }; c.items.push({ id: 'al1', text: 'Call the store', done: false }); CASES.unshift(c); queueSave(c); render() });
  await sleep(2500);
  const [pb, B] = await open(); await B.evaluate(() => { ME = { role: 'manager', name: 'Jeff Bote' }; applyMe(); lpHide(); try { hideWelcome() } catch (e) {} }); await sleep(800);
  // set the alarm through the dialog, then refresh straight away
  await A.evaluate(() => { openCaseModal('AL-1'); openRem('AL-1', 'al1') }); await sleep(400);
  const at = await A.evaluate(() => { const d = new Date(simNow().getTime() + 2 * 36e5); d.setSeconds(0, 0); const v = toLI(d.getTime()); const i = document.getElementById('rm-dt'); i.value = v; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); document.getElementById('rm-text').value = 'Call back the store'; return fromLI(v) });
  await A.evaluate(() => remSave());
  await sleep(60); await pa.reload(); await sleep(4500); const A2 = pa.frames().find(x => x.url().includes('/app'));
  await A2.evaluate(() => { lpHide(); try { hideWelcome() } catch (e) {} });
  const w = await until(A2, at => { const c = getCase('AL-1'), it = c && c.items.find(x => x.id === 'al1'); return !!(it && it.rem && Math.abs(it.rem.at - at) < 60000 && it.rem.text === 'Call back the store') }, at);
  check('an alarm set just before a refresh is still set after it (not only in Case History)', w >= 0, await A2.evaluate(() => { const c = getCase('AL-1'); return c && c.items.find(x => x.id === 'al1') }));
  check('... and Case History has the line', await A2.evaluate(() => (getCase('AL-1').log || []).some(l => l.action === 'Reminder set')));
  const wb = await until(B, at => { const c = getCase('AL-1'), it = c && c.items.find(x => x.id === 'al1'); return !!(it && it.rem && Math.abs(it.rem.at - at) < 60000) }, at);
  check('... the other screen shows the alarm', wb >= 0, wb);
  // several quick changes in a row, then a refresh: all kept
  await A2.evaluate(() => { const c = getCase('AL-1'); c.items.push({ id: 'al2', text: 'Second item', done: false }); logc(c, 'Item added', SIM_USER, 'Second item'); c.items.find(x => x.id === 'al1').done = false; c.notes = 'Quick note'; queueSave(c) });
  await sleep(30); await pa.reload(); await sleep(4500); const A3 = pa.frames().find(x => x.url().includes('/app'));
  const w3 = await until(A3, () => { const c = getCase('AL-1'); return !!(c && c.items.some(x => x.id === 'al2') && c.items.find(x => x.id === 'al1').rem) });
  check('quick changes made just before a refresh are kept', w3 >= 0, await A3.evaluate(() => (getCase('AL-1') || {}).items));
  // the selected tile shows a lining; Alarm timing has the maintenance window setting
  await B.evaluate(() => { lpHide(); setDash('all') }); await sleep(400);
  const sel = await B.evaluate(() => { const t = document.querySelector('#stats .stat-sel'), s = getComputedStyle(t), a = getComputedStyle(t, '::before'); return { sh: s.boxShadow, ol: s.outlineStyle, bg: a.backgroundImage.slice(0, 30), h: a.height, xmas: document.body.classList.contains('ssn-christmas'), txt: t.textContent.replace(/\s+/g, ' ').slice(0, 30) } });
  check('the selected tile has one ring (no outline / double line) and, in the Christmas season, a garland along the bottom', sel.ol === 'none' && /3px/.test(sel.sh) && /Total Cases/.test(sel.txt) && (sel.xmas ? /svg/.test(sel.bg) && sel.h === '17px' : true), sel);
  if (shots) await pb.screenshot({ path: shots + '/tile_selected.png', clip: { x: 0, y: 120, width: 1440, height: 220 } });
  await B.evaluate(() => { openSettings(); setTabTo('alerts') }); await sleep(400);
  check('Settings → Alarm timing: maintenance window notice before start, default 180 minutes', await B.evaluate(() => { const i = document.getElementById('al-mw'); return !!i && i.value === '180' && /before the start \(default 3 hours/.test(document.getElementById('set-body').textContent) }));
  await B.evaluate(() => { document.getElementById('al-mw').value = '120'; saveTiming() }); await sleep(300);
  const wm = await until(A3, () => MW_LEAD === 120 * 60000);
  check('... changing it reaches the other screens', wm >= 0, wm);
  if (shots) await pb.screenshot({ path: shots + '/alarm_timing.png' });
  check('no browser errors', !errs.length, errs);
  await b.close(); console.log(fails ? 'RESULT: FAIL (' + fails + ')' : 'RESULT: PASS'); process.exit(fails ? 1 : 0);
})();
