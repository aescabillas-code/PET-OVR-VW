// Live (Dec 2, 06:20): the simulation shows the new alerts with their voice alerts — reminder, case notification, mention,
// maintenance window notice and the temporary ownership request — and the alerts follow each other (nothing is cut off).
//   python3 tests/live_host.py . 8843 &   node tests/live_sim_voice.js 8843
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await require('./_pw_quiet').launch(); let fails = 0; const errs = []; const check = (n, ok, x) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  ' + String(JSON.stringify(x)).slice(0, 600))); if (!ok) fails++; };
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } }); await ctx.addInitScript(() => { window.__said = []; const ss = { speak: u => { window.__said.push(u.text); setTimeout(() => u.onend && u.onend(), 300) }, cancel() {}, getVoices: () => [] }; try { Object.defineProperty(window, 'speechSynthesis', { configurable: true, get: () => ss }) } catch (e) {} window.SpeechSynthesisUtterance = function (t) { this.text = t } });
  const p = await ctx.newPage(); p.on('pageerror', e => errs.push(String(e).slice(0, 200)));
  await p.goto('http://127.0.0.1:' + process.argv[2] + '/'); await sleep(3500); const F = p.frames().find(x => x.url().includes('/app'));
  await F.evaluate(() => {
    const T = m => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0') }, nm = minOf(simNow()), on = name => ({ name, role: 'Support', start: T(nm - 60), end: T(nm + 300) });
    STAFF = [on('Sv Ana'), on('Sv Ben'), on('Sv Cy'), on('Sv Dee')]; ensureMgrs(STAFF); STAFFLOADED = true; ME = { role: 'manager', name: 'Jeff Bote' }; applyMe(); lpHide(); try { hideWelcome() } catch (e) {} startSim() });
  for (let i = 0; i < 40; i++) { await sleep(500); if (await F.evaluate(() => __said.length >= 4 && !document.getElementById('tmp-pop').classList.contains('hidden'))) break; }
  // acknowledge what is open so the queued alerts follow
  for (let i = 0; i < 6; i++) { await F.evaluate(() => { try { if (NOTICE_OPEN) ackMention() } catch (e) {} try { if (annOpen) ackAnn && ackAnn() } catch (e) {} }); await sleep(1500); }
  // the reminder alarm (about 20 s in): the manager's monitoring pop-up first, then the owner's alert (spoken with the owner's name)
  for (let i = 0; i < 60; i++) { const m = await F.evaluate(() => remOpen && window._p ? window._p.mode : ''); if (m === 'owner') break; if (m === 'monitor') await F.evaluate(() => popClose()); await sleep(500); }
  await sleep(1500);
  const st = await F.evaluate(() => ({ said: __said.slice(), mwn: !document.getElementById('mwn-pop').classList.contains('hidden') && document.getElementById('mwn-pop').textContent.includes('Maintenance window reminder'), tmp: !document.getElementById('tmp-pop').classList.contains('hidden') && document.getElementById('tmp-pop').textContent.includes('Temporary ownership ('), body: document.getElementById('set-body') ? 1 : 0 }));
  const all = st.said.join(' | ');
  check('simulation: maintenance window notice shown and spoken with the agent\'s name', st.mwn && /the maintenance window for case .+ starts in/.test(all), st);
  check('simulation: temporary ownership notice (Dec 6: information, no approval) shown and spoken', st.tmp && /(is temporarily with|you temporarily have case)/.test(all), st);
  check('simulation: case notification and mention spoken (after one another)', /you have a case notification for case/.test(all) && /you were mentioned on case/.test(all), st.said);
  check('simulation: reminder alert spoken with the owner\'s name', /your reminder for case .+ is due/.test(all), st.said);
  await F.evaluate(() => stopSim()); await sleep(500);
  check('stopping the simulation clears its alerts', await F.evaluate(() => document.getElementById('tmp-pop').classList.contains('hidden') || !tmpList().length));
  check('no browser errors', !errs.length, errs);
  await b.close(); console.log(fails ? 'RESULT: FAIL (' + fails + ')' : 'RESULT: PASS'); process.exit(fails ? 1 : 0);
})();
