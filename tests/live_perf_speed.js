// Live (Dec 9, speed): "Agent productivity & due misses" opens with the three collapsed lists (Attendance, Full numbers per
// agent, Due misses list) not built yet; opening one builds it at once with the same content. The Santa does not measure the
// page while Settings is open, and background data arriving close together redraws the view once.
//   python3 tests/live_host.py . 8851 &   node tests/live_perf_speed.js 8851      (also with MONGO=1)
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await require('./_pw_quiet').launch(); let fails = 0; const errs = []; const check = (n, ok, x) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  ' + String(JSON.stringify(x)).slice(0, 600))); if (!ok) fails++; };
  const p = await (await b.newContext({ viewport: { width: 1400, height: 900 } })).newPage(); p.on('pageerror', e => errs.push(String(e).slice(0, 200)));
  await p.goto('http://127.0.0.1:' + process.argv[2] + '/'); await sleep(3500); const A = p.frames().find(x => x.url().includes('/app'));
  await A.evaluate(() => { STAFF = J(DEMO_STAFF).map(p => { delete p.demo; return p }); STAFF.forEach(p => { p.days = [1, 1, 1, 1, 1, 1, 1]; p.sch = mkSch(p) }); ensureMgrs(STAFF); STAFFLOADED = true; ME = { role: 'manager', name: 'Jeff Bote' }; applyMe(); lpHide(); try { hideWelcome() } catch (e) {} try { disAdd(mwDayKey()) } catch (e) {}
    const ag = STAFF.filter(p => !isMgr(p)).map(p => p.name), H = 36e5, n = Date.now();
    for (let i = 0; i < 60; i++) { const own = ag[i % ag.length], t = n - (i % 6) * 24 * H - 2 * H; const c = mkCase('PS-' + i, own, { account: 'Store ' + i }); c.recv = t; c.ts = t; c.credit = { n: own, at: t }; c.wk = {}; c.wk[own] = [t + 6e4];
      c.items = [{ id: 'r', text: 'Call the site', done: true, rem: { at: t + H, text: 'Call the site', by: own, setAt: t, done: { at: t + H + 20 * 6e4, by: own, text: 'ok' } } }]; CASES.push(c) }
    PD_CACHE.clear(); CIX = null; render() });
  await A.evaluate(() => { RPT.view = 'perf'; openSettings(); setTabTo('reports') }); await sleep(800);
  const s0 = await A.evaluate(() => { const b = document.getElementById('set-body'); return { html: b.innerHTML.length, att: b.querySelector('[data-lazy="att"]').innerHTML.length, prod: b.querySelector('[data-lazy="prod"]').innerHTML.length, det: b.querySelector('[data-lazy="det"]').innerHTML.length, sums: [...b.querySelectorAll('details > summary')].map(x => x.textContent.trim()).filter(t => /Attendance|Full numbers|Due misses list/.test(t)) } });
  check('the view opens with the three lists collapsed and not built yet (their counts still shown)', s0.att === 0 && s0.prod === 0 && s0.det === 0 && s0.sums.length === 3 && /Due misses list \(\d+( · \d+ not counted)?\)/.test(s0.sums[2]), s0);
  for (const k of ['att', 'prod', 'det']) await A.evaluate(k => { const d = document.querySelector('[data-lazy="' + k + '"]').closest('details'); d.querySelector('summary').click() }, k);
  await sleep(500);
  const s1 = await A.evaluate(() => { const b = document.getElementById('set-body'), t = k => b.querySelector('[data-lazy="' + k + '"]').innerHTML; return { att: t('att').includes('Scheduled shift'), prod: t('prod').includes('Old cases (hand-over / balanced)') && t('prod').includes('PS-') === false && t('prod').includes('exportPerf()'), det: t('det').includes('Counted for') && t('det').includes('PS-') } });
  check('... opening a list builds it at once, with its usual content', s1.att && s1.prod && s1.det, s1);
  await A.evaluate(async () => { try { await REPP } catch (e) {} try { await attHistLoad() } catch (e) {} }); await sleep(1500);   // the background loads are done
  const s2 = await A.evaluate(async () => { let n = 0; const sv = setTabTo; window.setTabTo = function () { n++; return sv.apply(this, arguments) }; repRedraw(); repRedraw(); repRedraw(); await new Promise(r => setTimeout(r, 900)); window.setTabTo = sv; return n });
  check('background data arriving close together redraws the view once', s2 === 1, s2);
  const s3 = await A.evaluate(() => { let n = 0; const sv = naughtyGeo; window.naughtyGeo = function () { n++; return sv.apply(this, arguments) }; naughtyTick(); naughtyTick(); window.naughtyGeo = sv; return n });
  check('the Santa on the dashboard does not measure the page while Settings is open', s3 === 0, s3);
  check('no browser errors', !errs.length, errs);
  await b.close(); console.log(fails ? 'RESULT: FAIL (' + fails + ')' : 'RESULT: PASS'); process.exit(fails ? 1 : 0);
})();
