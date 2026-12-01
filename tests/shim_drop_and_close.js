// Dec 1: (1) a browser message Streamlit drops (while the whole page is re-run: "The fragment ... does not exist anymore")
// is sent again as soon as a later message is answered — the save arrives within a few seconds (before: 10 s or more);
// (2) a change made while the page is being closed (the page's own last save on "pagehide") is in browser storage before
// the page goes away, so it is sent again after a reload; (3) a case change kept from a closed page is still sent up to
// 30 minutes later (field changes only).     node tests/shim_drop_and_close.js
const vm = require('vm'), fs = require('fs'), path = require('path');
const shim = fs.readFileSync(path.join(__dirname, '..', 'web/shim.js'), 'utf8');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0; const check = (n, ok, x) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  ' + JSON.stringify(x))); if (!ok) fails++; };
function client(ls, opts) {
  opts = opts || {};
  const handlers = [], srv = opts.srv, ev = {}, st = { msgs: 0, dropped: 0 };
  const render = reply => handlers.forEach(h => h({ data: { type: 'streamlit:render', args: { reply } } }));
  const parent = { innerHeight: 900, postMessage(m) {
    if (m.type === 'streamlit:componentReady') setTimeout(() => render({ now: Date.now(), ok: true, store: 'memory', vers: {}, synced: false, res: {}, boot: {} }), 5);
    else if (m.type === 'streamlit:setComponentValue') {
      const v = m.value; st.msgs++;
      if (opts.drop && opts.drop(v)) { st.dropped++; return; }                 // Streamlit dropped it: no run, no answer
      setTimeout(() => { const b = srv.done[v.cid] = srv.done[v.cid] || {}; (v.ack || []).forEach(i => delete b[i]);
        (v.reqs || []).forEach(r => { if (b[r.id]) return; srv.log.push(r); b[r.id] = { ok: r.op === 'get' ? null : { id: (r.a || {}).id || 'x' } }; });
        render({ now: Date.now(), ok: true, store: 'memory', vers: {}, synced: true, res: Object.assign({}, b), tk: v.tick }) }, 30);
    }
  } };
  const ctx = vm.createContext({ console, Promise, Date, JSON, Math, Object, Array, String, Number, setTimeout, setInterval, clearTimeout, clearInterval, Proxy, Error, queueMicrotask,
    localStorage: { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = String(v); }, removeItem: k => { delete ls[k]; } },
    document: { body: null, hidden: false, createElement: () => ({ style: {} }), addEventListener: (t, f) => { (ev[t] = ev[t] || []).push(f) } }, parent,
    addEventListener: (t, f) => { if (t === 'message') handlers.push(f); else (ev[t] = ev[t] || []).push(f) } });
  ctx.window = ctx; vm.runInContext(shim, ctx);
  return { ctx, st, ev, fire: t => (ev[t] || []).forEach(f => f()) };
}
(async () => {
  // (1) dropped message
  { const srv = { done: {}, log: [] }; let first = true; const ls = {};
    const A = client(ls, { srv, drop: v => { if (first && (v.reqs || []).some(r => r.op === 'put')) { first = false; return true } return false } });
    const db = await A.ctx.claude.use('db'); await sleep(300);
    const t0 = Date.now(); let t1 = 0; db.doc('cases/D1').set({ a: 1 }).then(() => { t1 = Date.now() });
    for (let i = 0; i < 160 && !t1; i++) await sleep(50);
    check('a save whose message Streamlit dropped still arrives', !!t1 && srv.log.filter(r => r.op === 'put').length === 1, srv.log);
    check('... within about 6 s (sent again as soon as a later message is answered; before: 10 s or more)', t1 && t1 - t0 < 6500, t1 - t0);
    check('... and the server ran it once', srv.log.filter(r => r.op === 'put' && r.a && r.a.id === 'D1').length === 1); }
  // (2) a change made while the page is being closed reaches storage before the page goes away
  { const srv = { done: {}, log: [] }; const ls = {};
    const A = client(ls, { srv, drop: () => true });            // nothing gets through (the page is closing)
    const db = await A.ctx.claude.use('db'); await sleep(300);
    A.fire('pagehide');                                          // the shim's own closing step runs first …
    db.doc('cases/C1').update({ items: [{ id: 'i1', rem: { at: 1 } }] }).catch(() => {});   // … then the page's last save (flushSaves)
    await Promise.resolve(); await Promise.resolve();
    const ob = JSON.parse(ls.pet_outbox || '{}'), e = Object.values(ob)[0];
    check('a save made during closing is in browser storage before the page goes away (same task)', !!e && e.op === 'patch' && e.a.c === 'cases' && e.a.id === 'C1', ob);
    // reload: a new page sends it
    const srv2 = { done: {}, log: [] }; const B = client(ls, { srv: srv2 }); await B.ctx.claude.use('db'); await sleep(1500);
    check('... and the reloaded page sends it', srv2.log.some(r => r.op === 'patch' && r.a && r.a.id === 'C1'), srv2.log); }
  // (3) case field changes are kept for 30 minutes, whole documents for 2
  { const ls = {}, t = Date.now() - 20 * 60000;
    ls.pet_outbox = JSON.stringify({ 'old:1': { op: 'patch', a: { c: 'cases', id: 'P1', data: { x: 1 } }, t }, 'old:2': { op: 'put', a: { c: 'cases', id: 'P2', data: { x: 1 } }, t }, 'old:3': { op: 'patch', a: { c: 'cases', id: 'P3', data: { x: 1 } }, t: Date.now() - 40 * 60000 } });
    const srv = { done: {}, log: [] }; const C = client(ls, { srv }); await C.ctx.claude.use('db'); await sleep(1500);
    const ids = srv.log.map(r => r.a && r.a.id);
    check('a case change (fields only) left by a closed page 20 min ago is still sent; a whole-document save that old is not; 40 min is too old', ids.includes('P1') && !ids.includes('P2') && !ids.includes('P3'), ids); }
  console.log(fails ? 'RESULT: FAIL (' + fails + ')' : 'RESULT: PASS'); process.exit(fails ? 1 : 0);
})();
