// Live (Dec 3): a manager adds the log-in time of an agent tagged Absent (Agent Status → "＋ Log-in"); it is saved in the
// database, the agent is no longer Absent on any screen, and it stays after a refresh.
//   python3 tests/live_host.py . 8849 &   node tests/live_att_add.js 8849
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await require('./_pw_quiet').launch(); let fails = 0; const errs = []; const check = (n, ok, x) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  ' + String(JSON.stringify(x)).slice(0, 500))); if (!ok) fails++; };
  const open = async () => { const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await ctx.newPage(); p.on('pageerror', e => errs.push(String(e).slice(0, 200))); await p.goto('http://127.0.0.1:' + process.argv[2] + '/'); await sleep(3500); return [p, p.frames().find(x => x.url().includes('/app'))]; };
  const until = async (F, fn, arg) => { for (let i = 0; i < 60; i++) { try { if (await F.evaluate(fn, arg)) return i * 250 } catch (e) {} await sleep(250) } return -1 };
  const setup = () => { const T = m => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0') }, nm = minOf(simNow()); STAFF = [{ name: 'Ad Absent', role: 'Support', start: T(nm - 90), end: T(nm + 300) }, { name: 'Ad Other', role: 'Support', start: T(nm - 90), end: T(nm + 300) }]; STAFF.forEach(p => { if (!p.days) { p.days = [1, 1, 1, 1, 1, 1, 1]; p.sch = mkSch(p) } }); ensureMgrs(STAFF); STAFFLOADED = true; ME = { role: 'manager', name: 'Jeff Bote' }; applyMe(); lpHide(); try { hideWelcome() } catch (e) {} };
  const [pa, A] = await open(); await A.evaluate(setup); await A.evaluate(() => saveStaff(true, true)); await sleep(1500);
  const [pb, B] = await open(); await B.evaluate(setup);
  const abs = F => F.evaluate(() => isAbsentNow(pers('Ad Absent'), Date.now()));
  check('before: the agent shows Absent', await abs(A), await A.evaluate(() => ({ on: attOn(), sh: !!shiftAt(pers('Ad Absent'), Date.now(), 0) })));
  await A.evaluate(() => { try { toggleAgents && toggleAgents(true) } catch (e) {} render() }); await sleep(800);
  const btn = await A.evaluate(() => { const b = [...document.querySelectorAll('button')].find(x => /＋ Log-in/.test(x.textContent) && /Ad Absent/.test(x.getAttribute('onclick') || '')); if (b) b.click(); return !!b });
  check('Agent Status shows "＋ Log-in" next to the Absent agent for a manager', btn);
  if (!btn) await A.evaluate(() => { const p = pers('Ad Absent'), sh = shiftAt(p, Date.now(), 0); attInForm(p.name, sh.k, sh.st) });
  await sleep(300);
  const hm = await A.evaluate(() => { const p = pers('Ad Absent'), sh = shiftAt(p, Date.now(), 0), d = wall(sh.st + 25 * 60000); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') });
  await A.evaluate(hm => { document.getElementById('ain-t').value = hm; document.getElementById('ain-save').click() }, hm);
  check('the window closes and the agent is no longer Absent on this screen', !(await abs(A)) && await A.evaluate(() => !document.getElementById('ain-pop')));
  const tb = await until(B, () => !isAbsentNow(pers('Ad Absent'), Date.now()));
  check('... it is saved and the other screen shows the log-in too', tb >= 0, tb);
  const late = await A.evaluate(() => { const p = pers('Ad Absent'), sh = shiftAt(p, Date.now(), 0), a = attGet(p.name, sh.k, sh.st, sh.en); return a && { late: a.late, src: a.src, by: a.by } });
  check('... as a late log-in (25 min) with who added it', late && late.late === 25 && late.src === 'manual' && late.by === 'Jeff Bote', late);
  await pa.reload(); await sleep(4500); const A2 = pa.frames().find(x => x.url().includes('/app')); await A2.evaluate(setup);
  check('... and it stays after a refresh', (await until(A2, () => !isAbsentNow(pers('Ad Absent'), Date.now()))) >= 0);
  check('no browser errors', !errs.length, errs);
  await b.close(); console.log(fails ? 'RESULT: FAIL (' + fails + ')' : 'RESULT: PASS'); process.exit(fails ? 1 : 0);
})();
