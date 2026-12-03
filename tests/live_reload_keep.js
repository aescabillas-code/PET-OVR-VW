// Live (Dec 4, 02:52): nothing is lost and nobody loses their place when the page reloads (the frame rebuilt, the app
// restarted). With a slow database (MONGO=1 MONGO_LAT_MIN=0.8 MONGO_LAT_MAX=1.2): a change is on its way, an alarm is set right
// after it and the page reloads at once -> the alarm still reaches the database and the other screen. After a reload the
// open case and the alarm form (with what was typed) open again. A page opened from an older browser copy loads the fresh
// one by itself before anyone uses it; a page in use only shows the red bar (never reloads by itself).
//   MONGO=1 MONGO_LAT_MIN=0.8 MONGO_LAT_MAX=1.2 python3 tests/live_host.py . 8853 &   node tests/live_reload_keep.js 8853
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await require('./_pw_quiet').launch(); let fails = 0; const errs = []; const check = (n, ok, x) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  ' + String(JSON.stringify(x)).slice(0, 500))); if (!ok) fails++; };
  const P = process.argv[2], app = p => p.frames().find(x => x.url().includes('/app'));
  const open = async (init) => { const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } }); if (init) await ctx.addInitScript(init); const p = await ctx.newPage(); p.on('pageerror', e => errs.push(String(e).slice(0, 200))); await p.goto('http://127.0.0.1:' + P + '/'); await sleep(4000); return [p, app(p), ctx]; };
  const until = async (F, fn, arg, n = 120) => { const t0 = Date.now(); for (let i = 0; i < n; i++) { try { if (await F.evaluate(fn, arg)) return Date.now() - t0 } catch (e) {} await sleep(250) } return -1 };
  const me = () => { ME = { role: 'manager', name: 'Jeff Bote' }; SIM_USER = 'Jeff Bote'; applyMe(); saveMe(); lpHide(); try { hideWelcome() } catch (e) {} };
  const [pa, A] = await open(); await A.evaluate(me);
  await A.evaluate(() => { const c = mkCase('RK-1', 'Jeff Bote', { account: 'Reload store' }); c.items = [{ id: 'k1', text: 'Replace the switch', done: false, rem: null }]; CASES.unshift(c); queueSave(c); render() });
  const [pb, B] = await open(); await B.evaluate(me);
  const t0b = await until(B, () => !!getCase('RK-1') && !!REALRAW['RK-1']), t0a = await until(A, () => !!REALRAW['RK-1'] && !PEND.has('RK-1'));
  console.log('   setup: B has the case after ' + t0b + ' ms, A saved after ' + t0a + ' ms');
  // 1. a change on its way, the alarm set right after it, then the page reloads at once
  await A.evaluate(() => { const c = getCase('RK-1'); c.account = 'Reload store (edited)'; logc(c, 'Edit', 'Jeff Bote', 'account'); saveNow(c.id, c);
    openRem('RK-1', 'k1'); const t = Date.now() + 2 * 3600e3; $('rm-dt').value = toLI(t); $('rm-text').value = 'Call the store after the swap'; remSave() });
  console.log('   before reload:', JSON.stringify(await A.evaluate(() => { const o = JSON.parse(localStorage.getItem('pet_outbox') || '{}'); return Object.values(o).map(e => e.op + ':' + (e.a && e.a.c) + ':' + (JSON.stringify(e.a).includes('Call the store') ? 'ALARM' : '-')) })));
  await sleep(150); console.log('   +150ms:', JSON.stringify(await A.evaluate(() => { const o = JSON.parse(localStorage.getItem('pet_outbox') || '{}'); return Object.values(o).map(e => e.op + ':' + (e.a && e.a.c) + ':' + (JSON.stringify(e.a).includes('Call the store') ? 'ALARM' : '-')) })));
  await pa.reload(); await sleep(500);
  const tB = await until(B, () => { const c = getCase('RK-1'), it = c && c.items.find(i => i.id === 'k1'); return it && it.rem && it.rem.text === 'Call the store after the swap' && c.account === 'Reload store (edited)' }, null, 160);
  check('alarm set while an earlier change was still on its way, page reloaded at once: the alarm and the change reach the other screen', tB >= 0, tB); console.log('   other screen after ' + tB + ' ms');
  const A2 = app(pa); await sleep(3000); await A2.evaluate(me);
  check('... and are there after the reload too', (await until(A2, () => { const it = getCase('RK-1') && getCase('RK-1').items.find(i => i.id === 'k1'); return it && it.rem && it.rem.text === 'Call the store after the swap' })) >= 0);
  // 2. reopened after a reload: the case and the alarm form with what was typed
  await A2.evaluate(() => { openCaseModal('RK-1'); openRem('RK-1', 'k1'); $('rm-text').value = 'Typed but not saved yet'; });
  await A2.evaluate(() => localStorage.setItem('pat_ui_dbg', localStorage.getItem('pat_ui') || 'none'));
  await pa.reload(); await sleep(1000); const A3 = app(pa); await until(A3, () => openId === 'RK-1', null, 60);
  const ui = await A3.evaluate(() => ({ open: openId, rem: !$('rem-set').classList.contains('hidden'), text: ($('rm-text') || {}).value, me: ME.name, got: GOT.cases, done: DRAFT_DONE, kept: localStorage.getItem('pat_ui'), dbg: localStorage.getItem('pat_ui_dbg') }));
  check('after a reload the open case and the alarm form (with what was typed) open again', ui.open === 'RK-1' && ui.rem && ui.text === 'Typed but not saved yet', ui);
  await A3.evaluate(() => hide('rem-set'));
  // 3. outdated browser copy: loads the fresh page by itself, once, before anyone uses it
  const fake = () => { if (/\/app/.test(location.pathname) && !/petv=/.test(location.search)) { let v; Object.defineProperty(window, '__PET_BUILD', { configurable: true, get() { return 'oldcopy00000' }, set(x) { v = x } }) } };
  const [pc, C0, cc] = await open(fake); await sleep(2500); const C = app(pc);
  check('a page opened from an older browser copy loads the fresh one by itself (once), before anyone uses it', /petv=/.test(C.url()) && await C.evaluate(() => !document.getElementById('pet-update')), C.url());
  // 4. a page in use never reloads by itself: it shows the red bar
  const url0 = A3.url(); await pa.mouse.click(700, 450); await A3.evaluate(() => { Object.defineProperty(window, '__PET_BUILD', { configurable: true, get() { return 'older0000000' } }); window.__mark = 1 }); await sleep(4000);
  check('a page in use is never reloaded by itself (the red "please refresh" bar only)', await A3.evaluate(() => window.__mark === 1 && !!document.getElementById('pet-update')) && app(pa).url() === url0);
  check('no browser errors', !errs.length, errs);
  await b.close(); console.log(fails ? 'RESULT: FAIL (' + fails + ')' : 'RESULT: PASS'); process.exit(fails ? 1 : 0);
})();
