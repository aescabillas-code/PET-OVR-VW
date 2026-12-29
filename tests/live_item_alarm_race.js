// Live (Dec 27): an alarm or a tick on an item somebody has just added stays when a third screen, busy saving the same case, saves right after it. That
// screen passed the new item on in its list the way it knew it (without the alarm) and the server took it for the newer one: the alarm was gone.
//   MONGO=1 python3 tests/live_host.py . 8801 &    node tests/live_item_alarm_race.js 8801
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await require('./_pw_quiet').launch(); let fails = 0; const errs = [], check = (n, ok, x) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  ' + String(JSON.stringify(x)).slice(0, 600))); if (!ok) fails++; };
  const P = process.argv[2], app = p => p.frames().find(x => x.url().includes('/app')), until = async (fn, m = 15000) => { const t0 = Date.now(); while (Date.now() - t0 < m) { try { if (await fn()) return Date.now() - t0 } catch (e) {} await sleep(40) } return -1 };
  const open = async n => { const c = await b.newContext({ viewport: { width: 1200, height: 800 } }), p = await c.newPage(); p.on('pageerror', e => errs.push(String(e).slice(0, 200))); await p.goto('http://127.0.0.1:' + P + '/'); await until(() => app(p) && app(p).evaluate(() => typeof STAFF !== 'undefined' && !!GOT.cases && !!GOT.staff && !!GOT.act), 30000); await app(p).evaluate(n => { ME = { role: 'manager', name: n }; SIM_USER = n; applyMe(); lpHide(); try { hideWelcome() } catch (e) {} nextPop = () => {}; naughtyTick = () => {} }, n); return app(p) };
  const A = await open('Jeff Bote'); await A.evaluate(() => { const c = mkCase('RA-1', 'Kenjie Locsin', { account: 'Race store' }); c.items = [{ id: 'a', text: 'Call the store', done: false, rem: null }]; CASES.push(c); logc(c, 'Case created', SIM_USER, 'x') }); await until(() => A.evaluate(() => REALRAW['RA-1'] && !PEND.has('RA-1')));
  const B = await open('June John Cruz'), C = await open('Jose Teves'); for (const F of [B, C]) await until(() => F.evaluate(() => !!getCase('RA-1')));
  const bad = [], seen = [];
  for (let i = 0; i < 6; i++) { const id = 'n' + i;
    await C.evaluate(() => { PEND.add('RA-1') });                                    // C is saving something in this case: what arrives is put aside until that is done
    await A.evaluate(id => { const c = getCase('RA-1'); c.items.push({ id, text: 'New ' + id, done: false, rem: null, by: 'Jeff Bote', at: Date.now() }); logc(c, 'Item added', SIM_USER, 'New ' + id); saveCrit(c) }, id);
    const got = await until(() => C.evaluate(id => SRVN['RA-1'].items.some(x => x.id === id), id), 9000), gb = await until(() => B.evaluate(id => getCase('RA-1').items.some(x => x.id === id), id), 9000);
    // B sets an alarm on it (every second time: ticks it); C ticks another item before it has heard of that
    await B.evaluate(([id, i]) => { const c = getCase('RA-1'), x = c.items.find(z => z.id === id); if (i % 2) { x.done = true; x.doneBy = SIM_USER; logc(c, 'Item completed', SIM_USER, x.text) } else { x.rem = { at: Date.now() + 36e5, text: 'Call back ' + id, fired: false, by: SIM_USER, setAt: Date.now() }; logc(c, 'Reminder set', SIM_USER, x.text) } queueSave(c); saveCrit(c) }, [id, i]); await sleep(120);
    const knew = await C.evaluate(([id, i]) => { const c = getCase('RA-1'), s = SRVN['RA-1'].items.find(x => x.id === id), k = !!(s && (s.rem || s.done)); c.items[0].done = !c.items[0].done; logc(c, 'Item completed', SIM_USER, 'x'); saveCrit(c); return k }, [id, i]); seen.push(got >= 0 && gb >= 0 && !knew);
    await until(() => C.evaluate(() => !PEND.has('RA-1')), 9000); await sleep(1300);
    const s = await A.evaluate(async id => { const d = (await dbq.doc('cases/RA-1').get()).data(); return d.items.find(x => x.id === id) || null }, id); if (!s || (i % 2 ? !s.done : !(s.rem && s.rem.text === 'Call back ' + id))) bad.push([id, i % 2 ? 'tick' : 'alarm', s]) }
  check('(the third screen saved before it had heard of the alarm or tick: ' + seen.filter(Boolean).length + ' of 6)', seen.filter(Boolean).length >= 4, seen);
  check('the alarm or tick on a new item stays when another screen saves the case right after it (6 rounds)', !bad.length, bad);
  const same = await until(async () => { const v = await Promise.all([A, B, C].map(F => F.evaluate(() => JSON.stringify(getCase('RA-1').items.map(x => [x.id, !!x.done, x.rem && x.rem.text]))))); return v[0] === v[1] && v[1] === v[2] }, 9000); check('... and all three screens show the same', same >= 0);
  check('no error on the page', !errs.length, errs); await b.close(); console.log(fails ? 'RESULT: FAIL (' + fails + ')' : 'RESULT: PASS'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error('FAIL ' + String(e && e.stack || e).slice(0, 500)); process.exit(1) });
