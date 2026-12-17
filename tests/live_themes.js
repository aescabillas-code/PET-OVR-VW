// Live (Dec 14): a theme for every month, and New Year's Eve.
//  - each month's theme shows its character on the Due tile with its list, the corner with a countdown below Agent
//    Status, lights, the parade over the cases table, helpers in the case window and the gift in announcements
//  - Dec 31 at 11:59:50 PM (Manila): a big 10 → 1 countdown, then fireworks and a "Welcome 2027" pop-up; work goes on
//    underneath (the page is not reloaded and reminders still pop up above it)
//   python3 tests/live_host.py . 8851 &   node tests/live_themes.js 8851 [shots-dir]      (also with MONGO=1)
const sleep = ms => new Promise(r => setTimeout(r, ms));
const SHOTS = process.argv[3] || '';
(async () => {
  const b = await require('./_pw_quiet').launch(); let fails = 0; const errs = []; const check = (n, ok, x) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  ' + String(JSON.stringify(x)).slice(0, 600))); if (!ok) fails++; };
  const open = async (when, w) => {
    const ctx = await b.newContext({ viewport: { width: w || 1400, height: 900 } }); await ctx.clock.install({ time: new Date(when) });
    const p = await ctx.newPage(); p.on('pageerror', e => errs.push(when + ' ' + String(e).slice(0, 200)));
    await p.goto('http://127.0.0.1:' + process.argv[2] + '/'); await sleep(3500); const A = p.frames().find(x => x.url().includes('/app'));
    await A.evaluate(() => { localStorage.removeItem('pat_fx_off'); FXOFF = null; SSN = null; STAFF = J(DEMO_STAFF).map(p => { delete p.demo; return p }); STAFF.forEach(p => { p.days = [1, 1, 1, 1, 1, 1, 1]; p.sch = mkSch(p) }); ensureMgrs(STAFF); STAFFLOADED = true; ME = { role: 'manager', name: 'Jeff Bote' }; applyMe(); try { hideWelcome() } catch (e) {} try { lpHide && lpHide() } catch (e) {} SSN_SIG = ''; render(); applySeason() });
    return { ctx, p, A };
  };
  const kinds = [['2027-01-15', 'newyear', 'Baby New Year', 'Resolution List'], ['2027-02-10', 'valentine', 'Cupid', 'Cupid’s List'], ['2027-03-05', 'women', 'Ate Lakas', 'To-Do List'], ['2027-04-05', 'summer', 'Kuya Sunny', 'Sunburn List'], ['2027-05-10', 'flores', 'Reyna Elena', 'Wilting List'], ['2027-06-10', 'pride', 'Bahaghari', 'Rainbow List'], ['2027-07-10', 'rainy', 'Ulan', 'Rain Check List'], ['2027-08-10', 'wika', 'Mang Juan', 'Listahan'], ['2027-09-10', 'ber', 'Batang Karoling', 'Karoling List'], ['2027-10-10', 'halloween', 'Bruhita', 'Boo List'], ['2026-12-14', 'christmas', 'Santa', 'Naughty List']];
  for (const [d, k, who, L] of kinds) {
    const { ctx, p, A } = await open(d + 'T10:00:00+08:00');
    await A.evaluate(() => { const own = STAFF.filter(p => !isMgr(p))[0].name, n = Date.now(); const c = mkCase('TH-1', own, { account: 'Theme Store' }); c.items = [{ id: 'x1', text: 'Call the site', done: false, rem: { at: n - 120000 - SIM_OFFSET, text: 'Call the site', fired: true, by: own, setAt: n - 36e5 } }]; CASES.push(c); render() });
    await p.clock.runFor(2500); await sleep(400); await p.clock.runFor(2500); await sleep(600);
    await A.evaluate(() => { ['rem-pop'].forEach(i => { const x = document.getElementById(i); if (x) x.classList.add('hidden') }) });
    const r = await A.evaluate(() => ({ kind: thKind(), body: document.body.className, ch: !!document.querySelector('#ssn-naughty .ns svg') || !!document.querySelector('#ssn-nbstrip .nss svg'), say: (document.querySelector('#ssn-naughty .nb') || document.querySelector('#ssn-nbstrip .nst') || {}).textContent || '', corner: !!document.getElementById('ssn-xmas'), cd: (document.getElementById('xm-cd') || {}).textContent || '', lights: document.querySelectorAll('.ssn-fairy').length, fx: document.querySelectorAll('#ssn-fx span').length, css: !!document.getElementById('ssn-tcss') }));
    check(`${k}: the ${who} theme shows (character on the Due tile with the ${L}, corner with a countdown, lights, falling things)`, r.kind === k && r.body.includes('ssn-' + k) && r.ch && r.say.includes(L) && r.corner && r.cd.length > 0 && r.lights > 3 && r.fx > 0 && (k === 'christmas' ? !r.css : r.css), r);
    if (SHOTS) { await A.evaluate(() => { const x = document.querySelector('main'); if (x) x.scrollIntoView() }); await p.screenshot({ path: `${SHOTS}/th_${k}_dash.png` }); }
    await A.evaluate(() => runSleigh()); await p.clock.runFor(6500); await sleep(300);
    const pr = await A.evaluate(() => { const s = document.getElementById('ssn-sleigh'); return !!s && !!s.querySelector('svg .s-arm') });
    check(`${k}: the parade crosses the cases table`, pr, pr);
    if (SHOTS) { const el = await A.$('#ssn-sleigh'); if (el) await el.screenshot({ path: `${SHOTS}/th_${k}_parade.png` }).catch(() => {}); }
    await A.evaluate(() => openCaseModal('TH-1')); await p.clock.runFor(1500); await sleep(500);
    const cw = await A.evaluate(() => ({ sit: !!document.querySelector('#elf-sit svg'), drag: !!document.querySelector('#elf-drag svg') }));
    check(`${k}: helpers sit on the case window and carry the theme’s things`, cw.sit && cw.drag, cw);
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/th_${k}_case.png` });
    await A.evaluate(() => { try { hide('case-modal') } catch (e) {} ; try { closeCase && closeCase() } catch (e) {} });
    if (SHOTS) { const el = await A.$('#ssn-xmas'); if (el) await el.screenshot({ path: `${SHOTS}/th_${k}_corner.png` }).catch(() => {}); }
    await ctx.close();
  }
  // New Year's Eve: the countdown from 11:59:50 PM and "Welcome 2027"
  {
    const { ctx, p, A } = await open('2026-12-31T23:59:30+08:00');
    await A.evaluate(() => { localStorage.removeItem('pat_nyw'); window.__spk = []; const sp = window.speechSynthesis; if (sp) { sp.speak = u => { window.__spk.push(u.text); const e = document.querySelector('#ssn-nycd b'); (window.__sync = window.__sync || []).push([u.text, e ? e.textContent : '', NYC.T - Date.now()]) } } window.__ac = 0; const AC = window.AudioContext; if (AC) { const o = AC.prototype.createOscillator; AC.prototype.createOscillator = function () { window.__ac++; return o.apply(this, arguments) } } VOL = .8 });
    await p.clock.pauseAt(new Date('2026-12-31T23:59:45+08:00')); await p.clock.runFor(4000); await sleep(300);   // 11:59:49 PM
    const b0 = await A.evaluate(() => ({ cd: !!document.getElementById('ssn-nycd'), k: thKind() }));
    check('New Year’s Eve: nothing yet at 11:59:49 PM', !b0.cd && b0.k === 'newyear', b0);
    await p.clock.runFor(1200); await sleep(200);   // 11:59:50.2
    const b1 = await A.evaluate(() => { const e = document.querySelector('#ssn-nycd b'); return e ? e.textContent : null });
    check('... at 11:59:50 PM a big countdown appears: 10', b1 === '10', b1);
    await p.clock.runFor(5000); await sleep(200);   // 11:59:55.2
    const b2 = await A.evaluate(() => { const e = document.querySelector('#ssn-nycd b'); return e ? e.textContent : null });
    check('... 5 seconds later: 5', b2 === '5', b2);
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/ny_countdown.png` });
    await p.clock.runFor(5500); await sleep(300);   // 00:00:00.7
    const b3 = await A.evaluate(() => { const w = document.getElementById('ssn-nyw'); return { cd: !!document.getElementById('ssn-nycd'), w: w ? w.textContent : '', fw: !!document.getElementById('ssn-fw'), saved: localStorage.getItem('pat_nyw'), body: document.body.className } });
    check('... at midnight: fireworks and the “Welcome 2027!” pop-up (remembered, so it shows once)', !b3.cd && /Welcome 2027!/.test(b3.w) && b3.fw && b3.saved === '2027', b3);
    await p.clock.runFor(3000); await sleep(300);   // the crowd speaks ~1 s after midnight; effects are made a second at a time
    const snd = await A.evaluate(() => ({ spk: window.__spk, ac: window.__ac, sync: window.__sync }));
    const W = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'], bad = (snd.sync || []).filter(([t, shown, ms]) => { const k = W.indexOf(t); if (k < 1) return false; return !(ms <= k * 1000 + 300 && ms > (k - 1) * 1000) });
    check('... (Dec 16, 14:10) the voice keeps time with the screen: each number is said within 0.3 s before it shows and never after the next one shows', snd.sync && snd.sync.filter(x => W.indexOf(x[0]) > 0).length === 10 && !bad.length, { bad, sync: snd.sync });
    check('... (Dec 16) sounds: a voice counted 10 → 1, then fireworks / horns were played and the crowd shouted “Happy New Year! Welcome 2027!”', ['ten', 'nine', 'eight', 'seven', 'six', 'five', 'four', 'three', 'two', 'one'].every(n => snd.spk.includes(n)) && snd.spk.includes('Welcome twenty twenty-seven!') && snd.spk.includes('Happy New Year!') && snd.ac > 15, snd);
    if (SHOTS) { await p.clock.runFor(1200); await sleep(300); await p.screenshot({ path: `${SHOTS}/ny_welcome.png` }); }
    check('... the dashboard kept working underneath during the countdown (no reload)', await A.evaluate(() => typeof render === 'function' && !!document.getElementById('stats')), true);
    const rp = await A.evaluate(() => { const r = document.getElementById('rem-pop'), w = document.getElementById('ssn-nyw'); return [+getComputedStyle(r).zIndex, +getComputedStyle(w).zIndex] });
    check('... reminder pop-ups stay above the welcome pop-up', rp[0] > rp[1], rp);
    await A.evaluate(() => nyWelcomeClose());
    check('... “Cheers!” closes it', await A.evaluate(() => !document.getElementById('ssn-nyw')), true);
    const ch = await A.evaluate(() => ({ say: NV().L, who: TH[thKind()].who }));
    check('... in the New Year Baby New Year takes Santa’s place with the Resolution List', ch.say === 'Resolution List' && ch.who === 'Baby New Year', ch);
    await ctx.close();
  }
  // the coaching & role fit report (managers and the developer only)
  {
    const { ctx, p, A } = await open('2026-12-14T10:00:00+08:00');
    await A.evaluate(() => { const ag = STAFF.filter(p => !isMgr(p)).map(p => p.name), H = 36e5, n = Date.now();
      for (let i = 0; i < 24; i++) { const own = ag[i % 3], t = n - (i % 6) * 24 * H - 2 * H; const c = mkCase('FT-' + i, own, { account: 'Store ' + i }); c.recv = t; c.ts = t; c.credit = { n: own, at: t }; c.wk = {}; c.wk[own] = [t + 6e4];
        c.items = [{ id: 'r', text: 'Call the site', done: true, rem: { at: t + H, text: 'Call the site', by: own, setAt: t, done: { at: t + (i % 3 === 0 ? 3 * H : H - 6e4), by: own, text: i % 3 === 0 ? 'ok' : 'Called FE Juan at 10:30, part 123-456 ships tomorrow; next update after the 3 PM ETA' } } }]; CASES.push(c) }
      PD_CACHE.clear(); CIX = null; render(); RPT.view = 'dash'; openSettings(); setTabTo('reports') });
    await p.clock.runFor(800); await sleep(300);
    const t0 = await A.evaluate(() => document.getElementById('set-body').innerHTML.includes('Coaching &amp; role fit'));
    check('coaching & role fit: the tab is there for a manager', t0, t0);
    await A.evaluate(() => rptView('fit')); await p.clock.runFor(1500); await sleep(500);
    const t1 = await A.evaluate(() => { const b = document.getElementById('set-body'); return { tbl: !!b.querySelector('table'), rows: b.querySelectorAll('tbody tr').length, need: /Needs attention/.test(b.textContent), prof: /Role fit/.test(b.textContent), mgr: /Managers &amp; developer only|Managers & developer only/.test(b.innerHTML) } });
    check('... it lists every agent with documentation, updates, reminders, responsiveness, attendance, best-fit role and profile', t1.tbl && t1.rows >= 3 && t1.prof && t1.mgr, t1);
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/fit_report.png`, fullPage: false });
    await A.evaluate(() => { hide('settings'); ME = { role: 'agent', name: STAFF.filter(p => !isMgr(p))[0].name }; applyMe(); RPT.view = 'fit'; openSettings(); try { setTabTo('reports') } catch (e) {} });
    await p.clock.runFor(800);
    const t2 = await A.evaluate(() => { const b = document.getElementById('set-body'); return b.innerHTML.includes('Coaching &amp; role fit') || /What is holding them back/.test(b.textContent) });
    check('... an agent cannot see it', !t2, t2);
    await ctx.close();
  }
  check('no browser errors', !errs.length, errs);
  await b.close(); console.log(fails ? 'RESULT: FAIL (' + fails + ')' : 'RESULT: PASS'); process.exit(fails ? 1 : 0);
})();
