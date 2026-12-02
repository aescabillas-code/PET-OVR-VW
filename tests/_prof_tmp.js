const sleep = ms => new Promise(r => setTimeout(r, ms));
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch(); const port = process.argv[2];
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await ctx.newPage();
  await p.goto('http://127.0.0.1:' + port + '/'); await sleep(4000); let F = p.frames().find(x => x.url().includes('/app'));
  if (process.argv[3] === 'seed') {
    await F.evaluate(async () => {
      const T = m => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0') }, nm = minOf(simNow());
      STAFF = []; for (let i = 0; i < 40; i++) STAFF.push({ name: 'Agent ' + String.fromCharCode(65 + i % 26) + i, role: 'Support', start: T(nm - 60 + i * 30), end: T(nm + 480 + i * 30) });
      ensureMgrs(STAFF); STAFFLOADED = true; saveStaff(true, true); ME = { role: 'manager', name: 'Jeff Bote' }; applyMe(); lpHide();
      for (let i = 0; i < 1000; i++) { const c = mkCase('PF-' + i, STAFF[i % 40].name, { account: 'Store ' + i }); c.closed = i % 3 === 0; c.ts = Date.now() - i * 36e5;
        for (let j = 0; j < 12; j++) c.log.push({ id: 'l' + i + '_' + j, action: j % 2 ? 'Item completed' : 'Note added', by: STAFF[(i + j) % 40].name, ts: c.ts + j * 6e4, details: 'Detail text number ' + j });
        for (let j = 0; j < 6; j++) c.items.push({ id: 'it' + j, text: 'Checklist item ' + j, done: j < 3, rem: j === 4 ? { at: Date.now() + (i % 50) * 36e5, text: 'Call' } : null });
        CASES.push(c); queueSave(c) }
    });
    await sleep(60000); console.log('seeded'); await b.close(); return;
  }
  const t0 = Date.now(); await p.reload(); 
  for (let i = 0; i < 240; i++) { await sleep(250); F = p.frames().find(x => x.url().includes('/app')); try { if (await F.evaluate(() => !!window.__petDrawn && CASES.length >= 900)) break } catch (e) {} }
  console.log('drawn with cases ms', Date.now() - t0);
  const cdp = await ctx.newCDPSession(p); await cdp.send('Profiler.enable'); await cdp.send('Profiler.start');
  await sleep(10000); const { profile } = await cdp.send('Profiler.stop');
  const self = {}; const dt = profile.timeDeltas; const byId = {}; profile.nodes.forEach(n => byId[n.id] = n);
  profile.samples.forEach((id, i) => { const n = byId[id]; const k = n.callFrame.functionName + ':' + n.callFrame.lineNumber; self[k] = (self[k] || 0) + (dt[i] || 0) });
  const tot = Object.values(self).reduce((a, b) => a + b, 0);
  console.log('total sampled ms', Math.round(tot / 1000)); Object.entries(self).sort((a, b) => b[1] - a[1]).slice(0, 25).forEach(([k, v]) => console.log(Math.round(v / 1000), k));
  await b.close();
})();
