// Live (Dec 4): "＋ Log-in" saves on the first try, even when another screen writes the old "Absent" record at the same
// moment and the database is slow; the log-in never disappears from the manager's screen while it is being saved, it
// reaches the other screen and the database, and an old Absent record written later never replaces it.
//   python3 tests/live_host.py . 8852 &   node tests/live_att_save.js 8852      (also with MONGO=1)
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await require('./_pw_quiet').launch(); let fails = 0; const errs = []; const check = (n, ok, x) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  ' + String(JSON.stringify(x)).slice(0, 500))); if (!ok) fails++; };
  const open = async () => { const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await ctx.newPage(); p.on('pageerror', e => errs.push(String(e).slice(0, 200))); await p.goto('http://127.0.0.1:' + process.argv[2] + '/'); await sleep(3500); return [p, p.frames().find(x => x.url().includes('/app'))]; };
  const until = async (F, fn, arg) => { const t0 = Date.now(); for (let i = 0; i < 80; i++) { try { if (await F.evaluate(fn, arg)) return Date.now() - t0 } catch (e) {} await sleep(250) } return -1 };
  const setup = () => { const T = m => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0') }, nm = minOf(simNow()); STAFF = [{ name: 'Sv Absent', role: 'Support', start: T(nm - 90), end: T(nm + 300) }]; STAFF.forEach(p => { if (!p.days) { p.days = [1, 1, 1, 1, 1, 1, 1]; p.sch = mkSch(p) } }); ensureMgrs(STAFF); STAFFLOADED = true; ME = { role: 'manager', name: 'Jeff Bote' }; applyMe(); lpHide(); try { hideWelcome() } catch (e) {} };
  const [pa, A] = await open(); await A.evaluate(setup); await A.evaluate(() => saveStaff(true, true)); await sleep(1500);
  const [pb, B] = await open(); await B.evaluate(() => { ME = { role: 'manager', name: 'Jeff Bote' }; applyMe(); lpHide(); try { hideWelcome() } catch (e) {} });
  await until(B, () => STAFF.some(p => p.name === 'Sv Absent'));
  // the agent was tagged Absent (a record without a log-in is in the database)
  const info = await A.evaluate(() => { const p = pers('Sv Absent'), sh = shiftAt(p, Date.now(), 0), id = attId(p.name, sh.k); const ab = { n: p.name, d: sh.k, sch: sh.v || '', st: sh.st, en: sh.en, in: null, absent: true, ts: Date.now() }; window.__ab = ab; return { id, k: sh.k, st: sh.st, ab } });
  await A.evaluate(id => dbq.doc('att/' + id).set(window.__ab), info.id); await sleep(1500);
  const tb0 = await until(B, () => isAbsentNow(pers('Sv Absent'), Date.now()));
  check('before: Absent on both screens', await A.evaluate(() => isAbsentNow(pers('Sv Absent'), Date.now())) && tb0 >= 0, tb0);
  // the manager adds the log-in; at the same moment the other screen writes the Absent record again (end-of-shift check)
  await A.evaluate(i => { attInForm('Sv Absent', i.k, i.st); const d = wall(i.st + 20 * 60000); document.getElementById('ain-t').value = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); window.__seen = []; window.__w = setInterval(() => window.__seen.push(!isAbsentNow(pers('Sv Absent'), Date.now())), 100); document.getElementById('ain-save').click() }, info);
  await B.evaluate(i => dbq.doc('att/' + i.id).set(i.ab), info);
  const tb = await until(B, () => !isAbsentNow(pers('Sv Absent'), Date.now()));
  check('saved on the first try: the other screen shows the log-in', tb >= 0, tb); console.log('   other screen after ' + tb + ' ms');
  await sleep(2500);
  const seen = await A.evaluate(() => { clearInterval(window.__w); return window.__seen });
  check('... it never went back to Absent on the manager\'s screen while saving', seen.length > 10 && seen.every(Boolean), seen.filter(x => !x).length + ' of ' + seen.length);
  const db = await B.evaluate(id => dbq.doc('att/' + id).get().then(s => s.data()), info.id);
  check('... the database has the log-in (manual, 20 min late)', db && db.in && db.src === 'manual' && db.late === 20, db);
  // an old Absent record written later (a screen still on an older version) does not replace it
  await B.evaluate(i => dbq.doc('att/' + i.id).set(Object.assign({}, i.ab, { ts: Date.now() })), info); await sleep(1500);
  const db2 = await A.evaluate(id => dbq.doc('att/' + id).get().then(s => s.data()), info.id);
  check('... a later Absent write never replaces it', db2 && db2.in === db.in && !(await A.evaluate(() => isAbsentNow(pers('Sv Absent'), Date.now()))), db2);
  check('no browser errors', !errs.length, errs);
  await b.close(); console.log(fails ? 'RESULT: FAIL (' + fails + ')' : 'RESULT: PASS'); process.exit(fails ? 1 : 0);
})();
