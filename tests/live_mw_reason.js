// Live (Dec 10): "Add new maintenance window" asks for a reason first (Part Availability, Lift Availability, FE Availability,
// Part is missing, Others + a comment). "Others" without a comment is refused; the reason is saved with the new window, in the
// case history, and reaches a second screen at once.
//   python3 tests/live_host.py . 8851 &   node tests/live_mw_reason.js 8851      (also with MONGO=1)
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await require('./_pw_quiet').launch(); let fails = 0; const errs = []; const check = (n, ok, x) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  ' + String(JSON.stringify(x)).slice(0, 600))); if (!ok) fails++; };
  const open = async () => { const p = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage(); p.on('pageerror', e => errs.push(String(e).slice(0, 200))); await p.goto('http://127.0.0.1:' + process.argv[2] + '/'); await sleep(3500); return [p, p.frames().find(x => x.url().includes('/app'))] };
  const until = async (F, fn, n = 120) => { const t0 = Date.now(); for (let i = 0; i < n; i++) { try { if (await F.evaluate(fn)) return Date.now() - t0 } catch (e) {} await sleep(250) } return -1 };
  const [pa, A] = await open(), [pb, B] = await open();
  for (const F of [A, B]) await F.evaluate(() => { ME = { role: 'manager', name: 'Jeff Bote' }; applyMe(); lpHide(); try { hideWelcome() } catch (e) {} try { disAdd(mwDayKey()) } catch (e) {} });
  await A.evaluate(() => { const c = mkCase('MR-1', 'Jeff Bote', { account: 'Reason store' }); c.mw = { s: Date.now() - 36e5, e: null, tz: 'ET', by: 'x', ts: Date.now() }; CASES.unshift(c); queueSave(c); render(); openCaseModal('MR-1') });
  await until(B, () => !!getCase('MR-1'));
  await A.evaluate(() => { const bt = [...document.querySelectorAll('#case-body button')].find(x => /Add new maintenance window/.test(x.textContent)); bt.click() }); await sleep(300);
  const p0 = await A.evaluate(() => { const p = document.getElementById('mwr-pop'); return { shown: !p.classList.contains('hidden'), opts: [...p.querySelectorAll('input[name="mwr"]')].map(x => x.value), form: !!document.getElementById('mw-as') } });
  check('clicking "Add new maintenance window" opens the reason pop-up first (the five reasons; no form yet)', p0.shown && JSON.stringify(p0.opts) === JSON.stringify(['Part Availability', 'Lift Availability', 'FE Availability', 'Part is missing', 'Others']) && !p0.form, p0);
  await A.evaluate(() => { const p = document.getElementById('mwr-pop'); [...p.querySelectorAll('button')].find(x => x.textContent === 'Continue').click() }); await sleep(200);
  check('... Continue without a reason is refused', await A.evaluate(() => /Choose a reason/.test(document.getElementById('mwr-err').textContent) && !document.getElementById('mw-as')));
  await A.evaluate(() => { const r = document.querySelector('#mwr-opts input[value="Others"]'); r.click() }); await sleep(200);
  const p1 = await A.evaluate(() => ({ box: !document.getElementById('mwr-other').classList.contains('hidden') }));
  await A.evaluate(() => { [...document.getElementById('mwr-pop').querySelectorAll('button')].find(x => x.textContent === 'Continue').click() }); await sleep(200);
  check('... "Others" shows the comment box, and is refused without a comment', p1.box && await A.evaluate(() => /Please specify/.test(document.getElementById('mwr-err').textContent) && !document.getElementById('mw-as')), p1);
  await A.evaluate(() => { document.getElementById('mwr-note').value = 'Site closed for the holidays'; [...document.getElementById('mwr-pop').querySelectorAll('button')].find(x => x.textContent === 'Continue').click() }); await sleep(400);
  check('... with a comment the pop-up closes and the add form opens, showing the reason', await A.evaluate(() => document.getElementById('mwr-pop').classList.contains('hidden') && !!document.getElementById('mw-as') && /Others — Site closed for the holidays/.test(document.getElementById('case-body').innerHTML)));
  await A.evaluate(() => { document.getElementById('mw-as').value = toLIZ(Date.now() + 2 * 864e5, MW_TZ); mwAddSave('MR-1') }); await sleep(300);
  check('the new window is saved with the reason, and the history says why', await A.evaluate(() => { const c = getCase('MR-1'), w = (c.mwUp || [])[0]; return !!w && w.reason === 'Others' && w.reasonNote === 'Site closed for the holidays' && c.log.some(l => l.action === 'Maintenance window added' && /· Reason: Others — Site closed for the holidays$/.test(l.details)) && /· Reason: Others — Site closed for the holidays/.test(document.getElementById('case-body').innerHTML) }));
  const t = await until(B, () => { const c = getCase('MR-1'); return c && c.mwUp && c.mwUp[0] && c.mwUp[0].reason === 'Others' && c.mwUp[0].reasonNote === 'Site closed for the holidays' });
  check('... and it reaches the second screen at once', t >= 0 && t < 5000, t); console.log('   reached the second screen after ' + t + ' ms');
  await A.evaluate(() => { const bt = [...document.querySelectorAll('#case-body button')].find(x => /Add new maintenance window/.test(x.textContent)); bt.click() }); await sleep(300);
  await A.evaluate(() => { [...document.getElementById('mwr-pop').querySelectorAll('button')].find(x => x.textContent === 'Cancel').click() }); await sleep(200);
  check('Cancel on the pop-up adds nothing', await A.evaluate(() => document.getElementById('mwr-pop').classList.contains('hidden') && !document.getElementById('mw-as') && getCase('MR-1').mwUp.length === 1));
  check('no browser errors', !errs.length, errs);
  await b.close(); console.log(fails ? 'RESULT: FAIL (' + fails + ')' : 'RESULT: PASS'); process.exit(fails ? 1 : 0);
})();
