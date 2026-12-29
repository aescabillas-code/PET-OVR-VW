// Live (Dec 23): absences tagged this month show as Absent in Attendance details and on the Shift Schedule on every screen, although
// the tracking start had been overwritten; those corrected by a manager, or corrected / deleted in MongoDB itself, do not.
//   MONGO=1 python3 tests/live_host.py . 8871 &   node tests/live_att_absences.js 8871      (needs MONGO=1: it changes the database itself)
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await require('./_pw_quiet').launch(); let fails = 0; const errs = []; const check = (n, ok, x) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  ' + String(JSON.stringify(x)).slice(0, 700))); if (!ok) fails++; };
  const U = 'http://127.0.0.1:' + process.argv[2], raw = async o => (await fetch(U + '/rawdb', { method: 'POST', body: JSON.stringify(o) })).json(), p2 = n => String(n).padStart(2, '0');
  const until = async (F, fn, arg, n = 80) => { const t0 = Date.now(); for (let i = 0; i < n; i++) { try { if (await F.evaluate(fn, arg)) return Date.now() - t0 } catch (e) { } await sleep(250) } return -1 };
  const N = ['Ab Tag', 'Ab Dbdel', 'Ab Dbfix', 'Ab Marked', 'Ab Present', 'Ab Gap'], id = (n, k) => n.replace(/ /g, '_') + '_' + k, off = 8 * 36e5;   // Manila
  const day = d => { const x = new Date(Date.now() + off - d * 864e5), k = x.getUTCFullYear() + '-' + p2(x.getUTCMonth() + 1) + '-' + p2(x.getUTCDate()); return { k, st: Date.parse(k + 'T09:00:00+08:00'), en: Date.parse(k + 'T18:00:00+08:00') } };
  const D6 = day(6), D2 = day(2), rec = (n, d, o) => Object.assign({ n, d: d.k, sch: '09:00-18:00', st: d.st, en: d.en, in: null, ts: d.en + 60000 }, o), S = {};
  N.forEach(n => { for (let i = 0; i <= 7; i++) { const d = day(i); if (d.st > Date.parse('2026-12-01T00:00:00+08:00')) S[id(n, d.k)] = rec(n, d, { in: d.st - 60000, ts: d.st - 60000 }) } });
  ['Ab Tag', 'Ab Dbdel', 'Ab Dbfix', 'Ab Marked'].forEach(n => { S[id(n, D6.k)] = rec(n, D6, { absent: true }) });
  delete S[id('Ab Gap', D2.k)];                                                     // absent while no shift was tagged: no record at all
  S['Ab_Old_x'] = { n: 'Ab Tag', d: '2026-11-20', in: Date.parse('2026-11-20T09:00:00+08:00'), ts: Date.parse('2026-11-20T09:00:00+08:00') };
  if ((await raw({ c: 'att', set: S, watch: 2 })).no) { console.log('skipped: needs MONGO=1\nRESULT: PASS'); await b.close(); process.exit(0) }
  await raw({ c: 'config', set: { att: { since: Date.now() - 4 * 864e5 } } });     // the start was overwritten 4 days ago
  const setup = n => { const mk = x => { const p = { name: x, role: 'Support', start: '09:00', end: '18:00', days: [1, 1, 1, 1, 1, 1, 1] }; p.sch = mkSch(p); return p }; STAFF = n.map(mk); ensureMgrs(STAFF); STAFFLOADED = true; ME = { role: 'manager', name: 'Jeff Bote' }; SIM_USER = 'Jeff Bote'; applyMe(); saveMe(); lpHide(); try { hideWelcome() } catch (e) { } };
  const open = async () => { const ctx = await b.newContext({ viewport: { width: 1500, height: 900 } }); const p = await ctx.newPage(); p.on('pageerror', e => errs.push(String(e).slice(0, 200))); await p.goto(U + '/'); await sleep(3500); const F = p.frames().find(x => x.url().includes('/app')); await until(F, () => typeof attOf === 'function' && GOT.attcfg && GOT.att); await F.evaluate(setup, N); return [p, F] };
  const see = F => F.evaluate(([N, k]) => { const o = {}, [Y, M, D] = k.split('-').map(Number), d = new Date(Y, M - 1, D), f = unwall(d); N.forEach(n => { o[n] = [(attOf(n, f, f + 864e5 - 1).list[0] || {}).st || '-', attAbsDays(pers(n), [d]).has(k) ? 'Absent' : schedVal(pers(n), d)] }); return o }, [N, D6.k]);
  const [pa, A] = await open(); await A.evaluate(() => saveStaff(true, true)); await until(A, () => GOT.atth);
  const [, B] = await open(); await until(B, () => GOT.atth);
  const bad = Object.values(await see(A)).filter(x => /first month/.test(x[0]));
  const okTag = o => ['Ab Tag', 'Ab Dbdel', 'Ab Dbfix', 'Ab Marked'].every(n => o[n][0] === 'Absent' && o[n][1] === 'Absent') && o['Ab Present'][0] === 'On time';
  const a0 = await see(A), b0 = await see(B); check('tagged absences show as Absent in Attendance details and on the schedule, on both screens (not "Present (first month)")', okTag(a0) && okTag(b0) && !bad.length, [a0, b0]);
  const dom = await A.evaluate(k => { openSettings(); SCH_M = k.slice(0, 7); setTabTo('shift'); const g = [...document.querySelectorAll('#set-body tr')].filter(r => r.querySelector('td input') && /^Ab /.test(r.querySelector('td input').value)).map(r => r.querySelector('td input').value + ':' + [...r.querySelectorAll('input[value="Absent"]')].length); hide('settings'); return g }, D6.k);
  check('... in the Shift Schedule table itself', ['Ab Tag:1', 'Ab Dbdel:1', 'Ab Dbfix:1', 'Ab Marked:1', 'Ab Present:0'].every(x => dom.includes(x)), dom);
  let cfg = null; for (let i = 0; i < 40; i++) { cfg = await B.evaluate(() => dbq.doc('config/att').get().then(s => s.data())); if (cfg && cfg.gap) break; await sleep(250) }
  check('the start of tracking is put right in the database, with the days no shift was tagged', cfg && cfg.since < Date.parse('2026-12-01T00:00:00+08:00') && cfg.gap && Math.abs(cfg.gap[0] - (D6.en + 60000)) < 1000, cfg);
  const gapSt = F => F.evaluate(([k, st]) => (attOf('Ab Gap', st - 1, st + 9 * 36e5).list[0] || {}).st, [D2.k, D2.st]);
  check('an absence in those days shows too, although it was never tagged', (await gapSt(A)) === 'Absent' && (await gapSt(B)) === 'Absent', [await gapSt(A), await gapSt(B)]);
  // ---- corrected and deleted in the database itself
  await sleep(2500);
  await raw({ c: 'att', del: [id('Ab Dbdel', D6.k)], set: { [id('Ab Dbfix', D6.k)]: rec('Ab Dbfix', D6, { in: D6.st + 60000, absent: true }) } });
  const clr = ([n, k]) => { const [Y, M, D] = k.split('-').map(Number), d = new Date(Y, M - 1, D), f = unwall(d), x = attOf(n, f, f + 864e5 - 1).list[0]; return !attAbsDays(pers(n), [d]).has(k) && !!x && !/^Absent/.test(x.st) };
  const ta = await until(A, clr, ['Ab Dbdel', D6.k]), tb = await until(B, clr, ['Ab Dbdel', D6.k]); check('an Absent record deleted in MongoDB disappears from both screens by itself, without a refresh', ta >= 0 && tb >= 0, await see(B)); console.log('   after ' + ta + ' ms (the check runs every 2 s here, every 2 minutes in the app)');
  check('... and a log-in time typed in MongoDB counts', (await until(B, clr, ['Ab Dbfix', D6.k])) >= 0 && (await until(A, clr, ['Ab Dbfix', D6.k])) >= 0 && (await see(A))['Ab Dbfix'][0] === 'On time', await see(A));
  await sleep(6000); check('... and it is not tagged Absent again', !(await raw({ c: 'att' })).ids.includes(id('Ab Dbdel', D6.k)));
  // ---- two managers correct different people at the same moment: both corrections are kept
  await Promise.all([A.evaluate(k => attMark('Ab Marked', k, 'present'), D6.k), B.evaluate(k => attMark('Ab Gap', k, 'present'), D2.k)]);
  const both = F => until(F, ([a, c]) => !!attFixOf('Ab Marked', a) && !!attFixOf('Ab Gap', c), [D6.k, D2.k]); check('two corrections at the same moment on two screens are both kept', (await both(A)) >= 0 && (await both(B)) >= 0);
  const fin = o => o['Ab Tag'].join() === 'Absent,Absent' && o['Ab Dbdel'].join() === 'Present (corrected),09:00-18:00' && o['Ab Marked'].join() === 'Present (corrected),09:00-18:00' && o['Ab Dbfix'][0] === 'On time' && o['Ab Present'][0] === 'On time';
  await pa.reload(); await sleep(4000); const A2 = pa.frames().find(x => x.url().includes('/app')); await until(A2, () => typeof attOf === 'function' && GOT.attcfg && GOT.att && GOT.atth); await A2.evaluate(setup, N); await sleep(800);
  const a9 = await see(A2), b9 = await see(B); check('after a refresh everything is the same on both screens; the absence nobody corrected is still Absent', fin(a9) && fin(b9), [a9, b9]);
  check('no browser errors', !errs.length, errs);
  await b.close(); console.log(fails ? 'RESULT: FAIL (' + fails + ')' : 'RESULT: PASS'); process.exit(fails ? 1 : 0);
})();
