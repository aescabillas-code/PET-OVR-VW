// Live (Dec 23): dropped connections, on a model of Streamlit's own sessions (tests/streamlit_model.py runs the real
// streamlit_app.py). 1. The connection drops while the server is answering: the app's frame must stay (it used to be removed: a
// white screen, then the app reopened). 2. After a drop Streamlit opens a new session that never ran the page: the page must
// recover by itself (it used to stay stuck until someone refreshed) and save everything that waited — a log-in, a case, an
// alarm. 3. A reconnect must not bring the whole first-opening copy again, and the counters must not go backwards.
//   MONGO=1 WORK=0.3 python3 tests/streamlit_model.py . 8871 &    node tests/live_sessions.js 8871
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await require('./_pw_quiet').launch(); let fails = 0; const errs = []; const check = (n, ok, x) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  ' + String(JSON.stringify(x)).slice(0, 700))); if (!ok) fails++; };
  let said = 0; const P = process.argv[2], app = p => p.frames().find(x => x.url().includes('/component/'));
  const until = async (fn, n = 200, ms = 200) => { const t0 = Date.now(); for (let i = 0; i < n; i++) { try { if (await fn()) return Date.now() - t0 } catch (e) {} await sleep(ms) } return -1 };
  const log = async p => p.evaluate(() => fetch('/log').then(r => r.json()));
  const open = async (init) => { const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } }); if (init) await ctx.addInitScript(init); const p = await ctx.newPage(); p.on('pageerror', e => errs.push(String(e).slice(0, 200))); await p.goto('http://127.0.0.1:' + P + '/'); await until(() => app(p) && app(p).evaluate(() => typeof STAFF !== 'undefined' && !!GOT.cases && !!GOT.staff && !!GOT.att && STAFFLOADED !== undefined), 200, 200); return p; };
  const me = n => { ME = { role: n === 'Jeff Bote' ? 'manager' : 'agent', name: n }; SIM_USER = n; applyMe(); saveMe(); lpHide(); try { hideWelcome() } catch (e) {} };
  const p1 = await open(); const A = app(p1);
  await until(() => A.evaluate(() => STAFFLOADED || GOT.staff)); await A.evaluate(me, 'Jeff Bote');
  await A.evaluate(() => { const H = h => String((h + 24) % 24).padStart(2, '0') + ':00', h = wall(Date.now()).getHours(); const ag = n => ({ name: n, role: 'Support', shift: 'x', start: H(h - 1), end: H(h + 7), days: [1, 1, 1, 1, 1, 1, 1], status: 'available' }); STAFF = [ag('Ses Amy'), ag('Ses Ben')]; STAFF.forEach(p => p.sch = mkSch(p)); ensureMgrs(STAFF); STAFFLOADED = true; saveStaff(false, true) });
  await A.evaluate(() => { window.__mark = 'same page'; const c = mkCase('SS-1', 'Ses Amy', { account: 'Session store' }); CASES.unshift(c); queueSave(c); render() });
  await until(() => A.evaluate(() => !!REALRAW['SS-1'] && !PEND.has('SS-1')));
  const args0 = await p1.evaluate(() => TT.maxArgs);
  // 1. ten drops, each while the server is answering
  await p1.evaluate(() => { TT.white.length = 0 });
  for (let i = 0; i < 10; i++) { await A.evaluate(i => { const c = getCase('SS-1'); if (c) { c.account = 'Session store ' + i; queueSave(c) } }, i).catch(() => {}); await sleep(90 + i * 17); await p1.evaluate(() => dropConn(true, 700)); await sleep(3200) }
  const w1 = await p1.evaluate(() => ({ white: TT.white.length, frames: TT.frames, recon: TT.recon })), same = await app(p1).evaluate(() => window.__mark).catch(() => null);
  check('the connection drops while the server is answering (10x): the app stays on screen (no white screen, no reload)', w1.white === 0 && w1.frames === 1 && same === 'same page', { ...w1, same });
  const F = app(p1);
  check('... and it keeps working: the last change is saved', (await until(() => F.evaluate(() => { const c = getCase('SS-1'); return c && c.account === 'Session store 9' && !PEND.has('SS-1') }), 100)) >= 0 && (await F.evaluate(async () => { const s = await dbq.doc('cases/SS-1').get(); return s.data().account })) === 'Session store 9', await F.evaluate(() => [getCase('SS-1') && getCase('SS-1').account, PEND.size]).catch(String));
  // 2. the server has not noticed the drop: Streamlit opens a new session that never ran the page, and the browser does not ask for a run
  for (const known of process.env.PART1 ? [] : [true, false]) {
    const who = known ? 'Ses Amy' : 'Ses Ben', cid = known ? 'SS-A' : 'SS-B';
    const p2 = await open(known ? undefined : 'window.HIDE_STATE=1'); const B = app(p2); await until(() => B.evaluate(() => STAFF.some(p => p.name === 'Ses Amy') && !!getCase('SS-1')));
    await B.evaluate(() => { window.__mark = 'same page'; window.__v0 = null }); const t0 = Date.now();
    await p2.evaluate(() => { TT.white.length = 0; frags = []; running = false; dropConn(false, 900) });
    await sleep(150); await B.evaluate(me, who); await B.evaluate(([w, cid]) => { try { recordAtt() } catch (e) {} const c = mkCase(cid, w, { account: 'Made while the connection was down' }); CASES.unshift(c); queueSave(c); render() }, [who, cid]);
    const seen = await until(() => F.evaluate(c => { const x = getCase(c); return !!x && !!REALRAW[c] }, cid), 400);
    const att = await until(() => F.evaluate(w => { const p = pers(w), sh = shiftAt(p, Date.now()); const a = sh && attGet(p.name, sh.k, sh.st, sh.en); return !!(a && a.in) }, who), 200);
    const t = await p2.evaluate(() => ({ clicks: TT.clicks || 0, white: TT.white.length, frames: TT.frames, last: TT.lastArgs })), refused = (await log(p2)).filter(x => /does not exist anymore/.test(x)).length;
    console.log('   ' + (known ? 'connection state readable' : 'connection state not readable') + ': another screen has the case ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s after the drop; messages refused so far ' + refused + '; button pressed ' + t.clicks + 'x');
    check('a page whose connection came back in a new session recovers by itself: the case and the log-in made meanwhile reach the other screen (' + (known ? 'state known' : 'state unknown') + ')', seen >= 0 && att >= 0 && seen < (known ? 20000 : 45000), { seen, att, t });
    check('... without a white screen or a reload', t.white === 0 && t.frames === 1 && (await app(p2).evaluate(() => window.__mark)) === 'same page', t);
    check('... and the page gets a small answer, not the whole first copy of the data again', t.last < Math.max(30000, args0 / 3), { last: t.last, first: args0 });
    if (t.clicks) check('... one line in the log says the page recovered', (await until(async () => (await log(p2)).filter(x => /works again/.test(x)).length >= ++said - 0 || (said--, false), 40)) >= 0, (await log(p2)).slice(-5));
    await p2.context().close();
  }
  const lg = await log(p1); console.log('   log: ' + lg.filter(x => /\[PAT\]|\[model\]/.test(x)).slice(-6).join(' | ').slice(0, 600));
  check('no error in the app or on the server', !errs.length && !lg.some(x => /\[model\]/.test(x)), [errs, lg.filter(x => /\[model\]/.test(x))]);
  await b.close(); console.log(fails ? 'RESULT: FAIL (' + fails + ')' : 'RESULT: PASS'); process.exit(fails ? 1 : 0);
})();
