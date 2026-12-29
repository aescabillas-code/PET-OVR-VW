// Live (Dec 27): no alarm is lost when the page has to be loaded again (refresh, the frame drawn anew, a sleeping tab): the alarms waiting behind
// the one on the screen, a snoozed alarm, an alarm that fell due while the page was loading, a mention, an announcement and a scheduled
// alert nobody acknowledged. Nothing old rings when the app is opened anew, and what was acknowledged stays away.
//   MONGO=1 python3 tests/live_host.py . 8796 &    node tests/live_alarm_reload.js 8796
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await require('./_pw_quiet').launch(); let fails = 0; const errs = [], check = (n, ok, x) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  ' + String(JSON.stringify(x)).slice(0, 500))); if (!ok) fails++; };
  const URL0 = 'http://127.0.0.1:' + process.argv[2] + '/', app = p => p.frames().find(x => x.url().includes('/app')), until = async (fn, m = 15000) => { const t0 = Date.now(); while (Date.now() - t0 < m) { try { if (await fn()) return Date.now() - t0 } catch (e) {} await sleep(100) } return -1 };
  const ready = p => until(() => app(p) && app(p).evaluate(() => typeof STAFF !== 'undefined' && !!GOT.cases && !!GOT.staff && !!GOT.act && !!GOT.ann && !!GOT.alerts), 30000);
  const page = async c => { const p = await c.newPage(); p.on('pageerror', e => errs.push(String(e).slice(0, 200))); await p.goto(URL0); await ready(p); return p };
  const ctx = () => b.newContext({ viewport: { width: 1360, height: 860 } }), hush = p => app(p).evaluate(() => { try { hideWelcome(true) } catch (e) {} mwqShow = () => {}; mwDayCheck = () => {}; if (document.getElementById('mwday-pop')) document.getElementById('mwday-pop').classList.add('hidden') });
  const pop = p => app(p).evaluate(() => ({ rem: remOpen ? window._p.cid + '/' + window._p.phase : '', men: NOTICE_OPEN ? window._mention : '', ann: annOpen && !window._ca ? String(window._an) : '', ca: annOpen && window._ca ? String(window._ca) : '', wait: remQueue.map(x => x.cid).join(), snz: SNZ.length }));
  const away = async (p, ms) => { await p.goto('about:blank'); await sleep(ms); await p.goto(URL0); await ready(p); await until(() => app(p).evaluate(() => ME.name && (typeof BACK === 'undefined' || BACK))); await hush(p) };
  // the schedule and the cases: a manager's screen
  const cm = await ctx(), pm = await page(cm), M = app(pm);
  await M.evaluate(() => { const T = m => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0') }, nm = minOf(simNow()); STAFF = ['Aw Amy', 'Aw Ben'].map(n => ({ name: n, role: 'Support', shift: 'x', start: T(nm - 60), end: T(nm + 300), days: [1, 1, 1, 1, 1, 1, 1], status: 'available' })); STAFF.forEach(p => p.sch = mkSch(p)); ensureMgrs(STAFF); STAFFLOADED = true; ME = { role: 'manager', name: 'Jeff Bote' }; SIM_USER = ME.name; applyMe(); lpHide(); saveStaff(false, true); nextPop = () => {}; showCA = () => {}; naughtyTick = () => {};
    const mk = (id, at) => { const c = mkCase(id, 'Aw Amy', { account: 'Alarm store' }); c.recv = Date.now() - 36e5; c.items.forEach(i => { i.done = true; if (i.rem) i.rem.done = { text: 'ok', by: 'x', at: Date.now() } }); c.items.push({ id: 'r', text: 'Call ' + id, done: false, rem: { at, text: 'Call ' + id, by: 'Aw Amy', setAt: Date.now() - 30 * 60000 } }); CASES.push(c); queueSave(c) };
    mk('AW-5', Date.now() - 10 * 60000); ['AW-1', 'AW-2', 'AW-3', 'AW-4'].forEach(id => mk(id, Date.now() + 5 * 3600000)); render() });
  await until(() => M.evaluate(() => CASES.length === 5 && CASES.every(c => REALRAW[c.id] && !PEND.has(c.id))));
  const setAt = (id, ms) => M.evaluate(([id, ms]) => { const c = getCase(id), i = c.items.find(x => x.id === 'r'); i.rem = { at: Date.now() + ms, text: i.text, by: 'Aw Amy', setAt: Date.now() - 30 * 60000 }; i.done = false; queueSave(c); saveCrit(c); return i.rem.at }, [id, ms]);
  const ca = await ctx(), pa = await page(ca); await until(() => app(pa).evaluate(() => CASES.length === 5 && STAFF.some(p => p.name === 'Aw Amy')));
  await app(pa).evaluate(() => { pickAgent(STAFF.findIndex(p => p.name === 'Aw Amy')) }); await sleep(600); await hush(pa); await sleep(1200);
  check('signed in: an alarm from before does not ring', !(await pop(pa)).rem, await pop(pa));
  // 1. one alarm on the screen, a second waiting behind it, a third falls due while the page is loading
  const t1 = await setAt('AW-1', 6000); await setAt('AW-2', 6200); const t3 = await setAt('AW-3', 13000);
  const w = await until(async () => { const q = await pop(pa); return q.rem && q.wait }, 14000); check('two alarms at the same time: one on the screen, one waiting', w >= 0, await pop(pa));
  const first = (await pop(pa)).rem; await sleep(Math.max(0, t3 - Date.now() - 1500)); await away(pa, 3000); check('(the page was away when the third alarm fell due)', Date.now() > t3 && Date.now() - t3 < 25000, Date.now() - t3);
  const back = await until(async () => (await pop(pa)).rem, 6000); check('after loading again the alarm on the screen is back (' + back + ' ms)', back >= 0 && (await pop(pa)).rem === first, [first, await pop(pa)]);
  const got = []; for (let i = 0; i < 5; i++) { const q = await pop(pa); if (!q.rem) break; got.push(q.rem); await app(pa).evaluate(() => popClose()); await sleep(700) }
  check('... then the one that was waiting and the one that fell due meanwhile, each once, nothing old', got.slice().sort().join() === 'AW-1/eta,AW-2/eta,AW-3/eta', got);
  // 2. snoozed
  await setAt('AW-4', 2500); await until(async () => (await pop(pa)).rem === 'AW-4/eta', 9000); await app(pa).evaluate(() => { popSnooze(); SNZ.forEach(z => z.at = Date.now() + 9000) }); await sleep(2300); check('snoozed', (await pop(pa)).snz === 1 && !(await pop(pa)).rem, await pop(pa));
  await away(pa, 300); const sz = await until(async () => (await pop(pa)).rem === 'AW-4/eta', 16000); check('a snoozed alarm rings again after a refresh (' + sz + ' ms)', sz >= 0, await pop(pa));
  await away(pa, 300); const sz2 = await until(async () => (await pop(pa)).rem === 'AW-4/eta', 6000); check('... and stays on the screen after another refresh right away', sz2 >= 0, await pop(pa)); await app(pa).evaluate(() => popClose()); await sleep(400);
  // 3. a mention
  await M.evaluate(() => sendMention(getCase('AW-1'), 'Jeff Bote', 'Please look')); await until(async () => (await pop(pa)).men, 9000); const m1 = (await pop(pa)).men; await away(pa, 300); const mb = await until(async () => (await pop(pa)).men, 6000);
  check('a mention nobody acknowledged is shown again after a refresh', !!m1 && mb >= 0 && (await pop(pa)).men === m1, [m1, await pop(pa)]); await app(pa).evaluate(() => ackMention()); await sleep(900);
  // 4. an announcement published while the page is loading
  await pa.goto('about:blank'); await sleep(400); await M.evaluate(() => { dbq.doc('ann/an-1').set({ id: 'an-1', title: 'Store hours', msg: 'New hours', to: 'all', by: 'Jeff Bote', byKey: akey(meKey()), at: 'now', ts: Date.now(), mentions: [], cases: [], imgs: [] }) }); await sleep(1500); await pa.goto(URL0); await ready(pa); await hush(pa);
  const an = await until(async () => (await pop(pa)).ann === 'an-1', 8000); check('an announcement published while the page was loading is shown', an >= 0, await pop(pa)); check('... the acknowledged mention stays away', !(await pop(pa)).men, await pop(pa));
  await away(pa, 200); const an2 = await until(async () => (await pop(pa)).ann === 'an-1', 6000); check('... and again after a refresh until it is acknowledged', an2 >= 0, await pop(pa)); await app(pa).evaluate(() => ackAnn()); await sleep(900); await away(pa, 200); await sleep(2500); check('... then it stays away', !(await pop(pa)).ann, await pop(pa));
  // 5. a scheduled alert across the minute
  let ms = 60000 - Date.now() % 60000; if (ms < 12000) { await sleep(ms + 200); ms = 60000 - Date.now() % 60000 }
  await M.evaluate(() => { const d = simNow(), n = new Date(d.getTime() + 60000); CUSTOM = [{ id: 'ca-1', name: 'Stand-up', msg: 'Join the call', time: hhmm(n), daily: false, dk: dstr(n), to: 'all', on: true }]; saveAlerts() }); await until(() => app(pa).evaluate(() => CUSTOM.length === 1), 9000);
  await sleep(Math.max(0, 60000 - Date.now() % 60000 - 1500)); await away(pa, 2500); const ca1 = await until(async () => (await pop(pa)).ca === 'ca-1', 8000); check('a scheduled alert of the minute in which the page was loading is shown', ca1 >= 0, await pop(pa));
  await away(pa, 200); const ca2 = await until(async () => (await pop(pa)).ca === 'ca-1', 6000); check('... and again after a refresh until it is acknowledged', ca2 >= 0, await pop(pa)); await app(pa).evaluate(() => ackCA()); await sleep(500); await away(pa, 200); await sleep(2500); check('... then it stays away, also in the same minute', !(await pop(pa)).ca, await pop(pa));
  // 6. opened anew in another tab, and someone else on this tab: nothing old
  await setAt('AW-4', 2500); await until(async () => (await pop(pa)).rem === 'AW-4/eta', 9000); const pn = await page(ca); await hush(pn); await sleep(3500); const q6 = await pop(pn); check('the app opened anew in another tab: nothing old rings', !q6.rem && !q6.men && !q6.ann && !q6.ca && !q6.wait && !q6.snz, q6); await pn.close();
  await app(pa).evaluate(() => { signOut() }); await sleep(500); await app(pa).evaluate(() => { pickAgent(STAFF.findIndex(p => p.name === 'Aw Ben')) }); await sleep(500); await hush(pa); await away(pa, 200); await sleep(3000); const q7 = await pop(pa); check('someone else signed in on this tab, also after a refresh: nothing of the person before', (await app(pa).evaluate(() => ME.name)) === 'Aw Ben' && !q7.rem && !q7.men && !q7.wait && !q7.snz, q7);
  check('no error on the page', !errs.length, errs); await b.close(); console.log(fails ? 'RESULT: FAIL (' + fails + ')' : 'RESULT: PASS'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error('FAIL ' + String(e && e.stack || e).slice(0, 500)); process.exit(1) });
