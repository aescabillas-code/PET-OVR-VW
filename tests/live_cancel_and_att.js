// Live (Dec 2): closing a Canceled case needs only the case number, account, severity and SLA and shows no SLA met/missed
// pop-up; the close is saved (another screen and a refresh see it). An agent's log-in — also one with no shift on the
// schedule — shows in the report's attendance list on the manager's screen.
//   python3 tests/live_host.py . 8842 &   node tests/live_cancel_and_att.js 8842
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await require('./_pw_quiet').launch(); let fails = 0; const errs = []; const check = (n, ok, x) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  ' + String(JSON.stringify(x)).slice(0, 400))); if (!ok) fails++; };
  const open = async () => { const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await ctx.newPage(); p.on('pageerror', e => errs.push(String(e).slice(0, 200))); await p.goto('http://127.0.0.1:' + process.argv[2] + '/'); await sleep(3500); return [p, p.frames().find(x => x.url().includes('/app'))]; };
  const until = async (F, fn, arg) => { for (let i = 0; i < 60; i++) { if (await F.evaluate(fn, arg)) return i * 250; await sleep(250) } return -1 };
  const [pa, A] = await open();
  await A.evaluate(() => { const T = m => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0') }, nm = minOf(simNow()), on = name => ({ name, role: 'Support', start: T(nm - 60), end: T(nm + 300) });
    STAFF = [on('Cx Agent'), on('Cx Other'), { name: 'Cx Noshift', role: 'Support', start: '', end: '' }]; ensureMgrs(STAFF); STAFFLOADED = true; saveStaff(true, true); ME = { role: 'agent', name: 'Cx Agent' }; SIM_USER = 'Cx Agent'; applyMe(); saveMe(); lpHide(); try { hideWelcome() } catch (e) {}
    const c = mkCase('CX-1', 'Cx Agent', {}); c.caseType = 'aruba'; c.arubaNo = '5300000009'; c.account = 'Store CX'; c.sev = 'Sev 3'; c.slaT = 'NBD'; c.mw = null; c.items.push({ id: 'cx1', text: 'Open item', done: false }); CASES.unshift(c); queueSave(c); render() });
  await sleep(2500);
  const [pb, B] = await open(); await B.evaluate(() => { ME = { role: 'manager', name: 'Jeff Bote' }; applyMe(); lpHide(); try { hideWelcome() } catch (e) {} }); await sleep(800);
  await until(B, () => !!getCase('CX-1'));
  // tag Canceled through the case screen, then close
  await A.evaluate(() => { openCaseModal('CX-1'); cdSet('CX-1', 'cstatus', 'Canceled') }); await sleep(400);
  const btn = await A.evaluate(() => { const b = [...document.querySelectorAll('#case-body button')].find(x => /Close case/i.test(x.textContent)); return b ? !b.disabled : null });
  check('Canceled with an open checklist item: the Close button can be used', btn !== false, btn);
  await A.evaluate(() => closeCaseAct('CX-1')); await sleep(300);
  const st = await A.evaluate(() => ({ sla: !document.getElementById('sla-modal').classList.contains('hidden'), closed: getCase('CX-1').closed, na: (getCase('CX-1').slaNa || {}).why }));
  check('closing it shows no SLA met/missed pop-up and the case is closed', !st.sla && st.closed === true && st.na === 'Canceled', st);
  const wb = await until(B, () => { const c = getCase('CX-1'); return !!(c && c.closed && c.slaNa && c.slaNa.why === 'Canceled') });
  check('... the other screen sees it closed (saved)', wb >= 0, await B.evaluate(() => { const c = getCase('CX-1'); return c && { closed: c.closed, slaNa: c.slaNa } }));
  await sleep(500); await pa.reload(); await sleep(4500); const A2 = pa.frames().find(x => x.url().includes('/app'));
  const wr = await until(A2, () => { const c = getCase('CX-1'); return !!(c && c.closed && c.slaNa) });
  check('... and it is still closed after a refresh', wr >= 0);
  // a no-shift agent logs in; the manager's report lists the log-in time
  const [pc, C] = await open();
  await C.evaluate(() => { ME = { role: 'agent', name: 'Cx Noshift' }; SIM_USER = 'Cx Noshift'; applyMe(); saveMe(); lpHide(); try { hideWelcome() } catch (e) {} SAVED_PENDING = false; recordAtt() });
  const wa = await until(B, () => Object.values(ATT).some(a => a && a.n === 'Cx Noshift' && a.in));
  check('a log-in with no shift on the schedule reaches the manager\'s screen', wa >= 0);
  await B.evaluate(() => { openSettings(); setTabTo('reports'); rptView('perf') }); await sleep(800);
  await B.evaluate(() => { const d = document.querySelector('[data-lazy="att"]'); if (d && !d.closest('details').open) d.closest('details').querySelector('summary').click();   /* Dec 9: the Attendance list is built when opened */ }); await sleep(400);
  const rep = await B.evaluate(() => { const h = document.getElementById('set-body').innerHTML; return { ns: /Cx Noshift[\s\S]{0,600}no shift/.test(h) } });
  check('... and the report\'s attendance list shows it', rep.ns, rep);
  check('no browser errors', !errs.length, errs);
  await b.close(); console.log(fails ? 'RESULT: FAIL (' + fails + ')' : 'RESULT: PASS'); process.exit(fails ? 1 : 0);
})();
