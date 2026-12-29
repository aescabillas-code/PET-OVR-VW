// Live (Dec 29): the Excel file of Reports → Agent productivity & due misses (the same download as on the Scorecard) has no region any more: no Region
// column, no region name in any cell, one chart with all agents instead of one per region. Columns, widths, totals and the coloured
// Status cells still belong together, and the numbers are the ones on the screen. "My productivity" gives only the own numbers.
// The Excel library comes from the internet, so a recording stand-in is used and the written cells are checked.
//   python3 tests/live_host.py . 8831 &   node tests/live_perf_excel.js 8831
const sleep = ms => new Promise(r => setTimeout(r, ms));
const MOCK = `(function(){window.__xl={books:[],saved:[]};
function Row(){this.cells={}}
Row.prototype.getCell=function(c){return this.cells[c]||(this.cells[c]={})};
Object.defineProperty(Row.prototype,'height',{set(v){},get(){return 0}});
Row.prototype.eachCell=function(o,cb){if(typeof o==='function')cb=o;Object.keys(this.cells).sort((a,b)=>a-b).forEach(k=>cb(this.cells[k],+k))};
function WS(name){this.name=name;this.rows={};this.merges=[];this.images=[];this._cols=[]}
WS.prototype.getRow=function(r){return this.rows[r]||(this.rows[r]=new Row())};
WS.prototype.getCell=function(r,c){return this.getRow(r).getCell(c)};
WS.prototype.getColumn=function(i){return this._cols[i]||(this._cols[i]={})};
WS.prototype.mergeCells=function(){this.merges.push([].slice.call(arguments))};
WS.prototype.addImage=function(id,o){this.images.push(o&&o.tl?o.tl.row:-1)};
WS.prototype.eachRow=function(cb){Object.keys(this.rows).sort((a,b)=>a-b).forEach(k=>cb(this.rows[k],+k))};
window.ExcelJS={Workbook:function(){const wb={sheets:[],addWorksheet(n){const w=new WS(n);this.sheets.push(w);return w},addImage(){return 1},xlsx:{writeBuffer:async()=>new Uint8Array([1,2,3])}};window.__xl.books.push(wb);return wb}};
})();`;
(async () => {
  const b = await require('./_pw_quiet').launch(); let fails = 0; const errs = []; const check = (n, ok, x) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  ' + String(JSON.stringify(x)).slice(0, 700))); if (!ok) fails++; };
  const p = await (await b.newContext({ viewport: { width: 1400, height: 900 } })).newPage(); p.on('pageerror', e => errs.push(String(e).slice(0, 200))); await p.goto('http://127.0.0.1:' + process.argv[2] + '/');
  const app = () => p.frames().find(x => x.url().includes('/app')); for (let i = 0; i < 150; i++) { try { if (await app().evaluate(() => typeof STAFF !== 'undefined' && !!GOT.cases && !!GOT.staff && !!GOT.act)) break } catch (e) {} await sleep(200) } const A = app();
  await A.evaluate(MOCK);
  await A.evaluate(() => { ME = { role: 'manager', name: 'Jeff Bote' }; applyMe(); lpHide(); try { hideWelcome() } catch (e) {} nextPop = () => {}; naughtyTick = () => {}; window.saveBlob = (bl, n) => { window.__xl.saved.push(n) };
    const S = (n, a, z) => ({ name: n, role: 'Support', shift: 'x', start: a, end: z, days: [1, 1, 1, 1, 1, 1, 1], status: 'available' }); STAFF = [S('Px Amy', '06:00', '15:00'), S('Px Ben', '14:00', '23:00'), S('Px Cid', '22:00', '07:00'), S('Px Dee', '06:00', '15:00')]; STAFF.forEach(q => q.sch = mkSch(q)); ensureMgrs(STAFF); STAFFLOADED = true; COORDS = ['Px Dee']; dbq.doc('config/coordinators').set({ list: COORDS }); saveStaff(false, true);
    const H = 36e5, d = new Date(Date.now() + 8 * H), M = (o, h) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + o, h - 8, 10); let k = 0;
    [['Px Amy', 9, 9], ['Px Ben', 15, 8], ['Px Cid', 23, 10], ['Px Dee', 10, 4]].forEach(([w, h, n]) => { for (let i = 0; i < n; i++) { const t = M(-1 - i % 3, h), c = mkCase('PX-' + (++k), w, { account: 'Excel store ' + k }); c.recv = c.ts = t; c.credit = { n: w, at: t }; c.wk = {}; if (i % 3) c.wk[w] = [t + 6e4]; if (i === 1) c.items = [{ id: 'r', text: 'Call', done: true, rem: { at: t + H, text: 'Call', by: w, setAt: t, fired: true, done: { at: t + 2 * H, by: w, text: 'late' } } }]; CASES.push(c); queueSave(c) } });
    rptDays(7, true); RPT.account = 'all'; RPT.type = 'all'; PD_CACHE.clear(); CIX = null });
  await sleep(1500);
  const book = async () => { await A.evaluate(async () => { window.__xl.books.length = 0; await exportPerf() }); return A.evaluate(() => { const wb = window.__xl.books[0]; return Object.fromEntries(wb.sheets.map(s => [s.name, { title: s.rows[1].cells[1].value, sub: s.rows[2].cells[1].value, head: Object.values(s.rows[4].cells).map(c => c.value), widths: s._cols.slice(1).map(c => c && c.width), merge: s.merges.map(m => m[3]), images: s.images, rows: Object.keys(s.rows).map(Number).filter(r => r > 4).map(r => ({ r, v: Object.keys(s.rows[r].cells).map(c => s.rows[r].cells[c].value), fill: Object.keys(s.rows[r].cells).map(c => ((s.rows[r].cells[c].fill || {}).fgColor || {}).argb || '') })) }])) }) };
  const W = await book(), names = Object.keys(W); check('the workbook has its nine sheets', JSON.stringify(names) === JSON.stringify(['Guide', 'Scorecard', 'POC scorecard', 'Score table', 'Dashboard', 'Productivity', 'Per day', 'Attendance', 'Due misses']), names);
  const cells = Object.entries(W).flatMap(([n, s]) => [s.title, s.sub, ...s.head, ...s.rows.flatMap(r => r.v)].map(v => [n, String(v)])), hit = cells.filter(([, v]) => /region|\bAPJ\b|\bEMEA\b|\bAMS\b/i.test(v)); check('no region in any cell of any sheet: headings, titles, guide, rows', !hit.length, hit.slice(0, 6));
  const off = Object.entries(W).filter(([, s]) => s.widths.length !== s.head.length || s.merge.some(m => m !== s.head.length) || s.rows.some(r => r.v.length > 1 && r.v.length !== s.head.length)).map(([n, s]) => [n, s.head.length, s.widths.length, s.merge, [...new Set(s.rows.map(r => r.v.length))]]); check('every sheet: as many widths and cells per row as headings', !off.length, off);
  check('the first column is the person: Scorecard, POC scorecard, Dashboard, Productivity', W.Scorecard.head[0] === 'Agent' && W['POC scorecard'].head[0] === 'POC' && W.Dashboard.head[0] === 'Agent' && W.Productivity.head[0] === 'Agent' && W.Productivity.head[1] === 'Old cases received' && W.Dashboard.head[1] === 'Productivity (updated cases)', [W.Scorecard.head.slice(0, 3), W.Dashboard.head.slice(0, 3), W.Productivity.head.slice(0, 3)]);
  const col = { Exceeds: 'FFA7F3D0', 'On track': 'FFD1FAE5', Watch: 'FFFEF3C7', 'Below target': 'FFFDE8EC', 'No data': 'FFE5E7EB' }, st = ['Scorecard', 'POC scorecard'].flatMap(n => W[n].rows.filter(r => r.v.length > 1).map(r => [n, r.v[2], r.fill[2]])); check('the coloured cell in both scorecards is the Status', W.Scorecard.head[2] === 'Status' && W['POC scorecard'].head[2] === 'Status' && st.length >= 4 && st.every(([, s, f]) => f === (col[s] || 'FFE5E7EB')), st);
  const scr = await A.evaluate(() => { const D = perfData(); perfMonitor(D); return { list: PERF_SC.map(x => [x.r.n, x.prod, x.r.miss]), full: D.rows.map(r => [r.n, r.ho, r.upO || 0, r.nw, r.upN || 0, prodOf(r)]), tot: D.rows.reduce((a, r) => a + prodOf(r), 0) } });
  const dash = W.Dashboard.rows.filter(r => r.v.length > 1).map(r => [r.v[0], r.v[1], r.v[8]]); check('Dashboard: everybody in one list, in the order and with the numbers of the screen', JSON.stringify(dash) === JSON.stringify(scr.list) && ['Px Amy', 'Px Ben', 'Px Cid', 'Px Dee'].every(n => dash.some(r => r[0] === n)), [dash, scr.list]);
  const full = W.Productivity.rows.filter(r => r.v.length > 1), last = full[full.length - 1].v; check('Productivity: the numbers of the screen and the total in its columns', JSON.stringify(full.slice(0, -1).map(r => r.v.slice(0, 6))) === JSON.stringify(scr.full) && last[0] === 'Total' && last[5] === scr.tot && last.length === 17, [full.map(r => r.v.slice(0, 6)), scr.full]);
  const lab = W.Dashboard.rows.filter(r => r.v.length === 1).map(r => r.v[0]); check('Dashboard: two charts, per day and one with all agents', W.Dashboard.images.length === 2 && JSON.stringify(lab) === JSON.stringify(['Productivity and due misses per day', 'Productivity and due misses per agent']) && W.Dashboard.images[1] > W.Dashboard.images[0], [lab, W.Dashboard.images]);
  // an agent's own download
  await A.evaluate(() => { ME = { role: 'agent', name: 'Px Cid' }; applyMe(); setTab = 'myperf' }); const O = await book(), mine = Object.entries(O).flatMap(([n, s]) => s.rows.flatMap(r => r.v).map(v => [n, String(v)]));
  check('My productivity: the own numbers only, no region', !mine.some(([, v]) => /Px (Amy|Ben|Dee)/.test(v)) && mine.some(([n, v]) => n === 'Dashboard' && v === 'Px Cid') && !mine.some(([, v]) => /region|\bAPJ\b|\bEMEA\b|\bAMS\b/i.test(v)), mine.filter(([, v]) => /Px |region/i.test(v)).slice(0, 8));
  check('the file names are as before', (await A.evaluate(() => window.__xl.saved)).every(n => /^PAT_Agent_Productivity_\d{4}-\d{2}-\d{2}_to_\d{4}-\d{2}-\d{2}\.xlsx$/.test(n)), await A.evaluate(() => window.__xl.saved));
  check('no error on the page', !errs.length, errs); await b.close(); console.log(fails ? 'RESULT: FAIL (' + fails + ')' : 'RESULT: PASS'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error('FAIL ' + String(e && e.stack || e).slice(0, 500)); process.exit(1) });
