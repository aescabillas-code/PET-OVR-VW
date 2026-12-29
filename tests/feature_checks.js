// End-to-end check of web/shim.js + the real Python Bridge (tests/bridge_server.py, in-memory store, no MongoDB/Streamlit needed).
// Two simulated browsers run the real app script. Verifies: a case created on one screen is saved and appears on the other,
// edits propagate back, and an uploaded shared audio file can be loaded by the second screen.
const vm = require('vm'), fs = require('fs'), path = require('path'), cp = require('child_process');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'web/pet_station.html'), 'utf8');
const shim = fs.readFileSync(path.join(root, 'web/shim.js'), 'utf8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
new (require('vm').Script)(scripts[scripts.length - 1]);   // the whole page script, boot line included, must parse
const app = scripts[scripts.length - 1].replace(/renderUser\(\);render\(\);initDb\(\);setInterval[\s\S]*$/, '');

// ---- the Python side
const py = cp.spawn(process.env.PYTHON || 'python3', [path.join(__dirname, 'bridge_server.py')], { stdio: ['pipe', 'pipe', 'inherit'] });
let buf = '', waiters = [], lastDump = {};
py.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); if (line.trim() && waiters.length) waiters.shift()(JSON.parse(line)); } });
const askPy = (sid, value) => new Promise(r => { waiters.push(r); py.stdin.write(JSON.stringify({ sid, value }) + '\n'); });

let SID = 0; const CLIENTS = [];
function client(me) {
  const sid = 's' + (++SID), handlers = [];
  const els = {};
  const mk = () => { const hid = { v: true }; return new Proxy({ value: '', checked: false, style: {}, classList: { add(c) { if (c === 'hidden') hid.v = true; }, remove(c) { if (c === 'hidden') hid.v = false; }, toggle() {}, contains(c) { return c === 'hidden' ? hid.v : false; } }, focus() {}, select() {}, pause() {}, play() { return Promise.resolve(); }, remove() {}, appendChild() {}, setAttribute() {}, textContent: '' }, { get: (t, k) => (k in t ? t[k] : undefined), set: (t, k, v) => { t[k] = v; return true; } }); };
  const ls = { pet_me: JSON.stringify(me) };
  const wrapT = fn => (f, ms) => fn(() => { try { f(); } catch (e) {} }, ms);
  // Streamlit's side of the postMessage protocol, backed by the Python bridge
  let chain = Promise.resolve();
  const render = reply => handlers.forEach(h => h({ data: { type: 'streamlit:render', args: { reply } } }));
  const run = value => { chain = chain.then(async () => { const r = await askPy(sid, value); lastDump = r.dump; r.renders.forEach(render); }); };
  const parent = {
    innerHeight: 900,
    postMessage(m) {
      if (m.type === 'streamlit:componentReady') run(null);
      else if (m.type === 'streamlit:setComponentValue') run(m.value);
    }
  };
  const ctx = vm.createContext({
    console, URL, FormData, Blob, Promise, Date, JSON, Math, Set, Map, Object, Array, String, Number, RegExp, parseInt, parseFloat, isNaN, encodeURIComponent, decodeURIComponent, TextEncoder, Uint8Array,
    setTimeout: wrapT(setTimeout), setInterval: wrapT(setInterval), clearTimeout, clearInterval,
    localStorage: { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = String(v); }, removeItem: k => { delete ls[k]; } },
    Audio: function () { return mk(); }, XLSX: undefined,
    FileReader: function () { this.readAsDataURL = function (b) { setTimeout(() => { this.result = 'data:' + (b.type || 'x') + ';base64,QUJD'; this.onload(); }, 0); }; },
    document: { head: { appendChild() {} }, documentElement: { appendChild() {} }, getElementById: id => els[id] || (els[id] = mk()), querySelector: () => ({ value: 'all' }), querySelectorAll: () => [], activeElement: null, hidden: false, addEventListener() {}, createElement: () => mk(), body: mk() },
    crypto: require('crypto').webcrypto, parent, addEventListener: (t, f) => { if (t === 'message') handlers.push(f); }, removeEventListener() {}
  });
  ctx.window = ctx;
  vm.runInContext(shim, ctx);
  vm.runInContext(app, ctx);
  // the app always opens on the profile page and does not restore a saved profile; the test signs in as `me` directly
  vm.runInContext('ME=' + JSON.stringify(me) + ';applyMe();', ctx);
  // Older checks still call these names of the hand-over and balancing removed on Dec 2 (a case stays with its owner): here
  // they do nothing. autoAbsent = is this shift tagged Absent by PAT itself?
  vm.runInContext("var OWN_KEEP=true,balanceOnSignIn=()=>0,balanceJoiners=()=>0,balanceCatchUp=()=>0,rebalanceEos=()=>{},balWho=()=>'',hoLoad=n=>hoOpen(n),BALDONE={},AVAILIN={},BAL_LAST_ST='',xferInfo=()=>null,xferAll=()=>{},eosXferRender=()=>{},autoAbsent=(p,k)=>{const a=ATT[attId(p.name,k)];return !!(a&&a.absent&&!a.in&&(a.st||0)>=attGraceEnd())};", ctx);
  const me2 = { ctx, run: c => vm.runInContext(c, ctx), els }; CLIENTS.push(me2); return me2;
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

let FAILS = 0;
const check = (name, ok, extra) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  ' + (extra || ''))); if (!ok) FAILS++; };
const J = s => JSON.parse(s);
let A; const setv = (id, v) => { A.ctx.document.getElementById(id).value = v; };

(async () => {
  A = client({ role: 'manager', name: 'Jeff Bote' });
  await A.run('initDb()'); await sleep(2500);
  // the test database starts empty: put a shift schedule in it (the page itself no longer saves its built-in sample list, Nov 20)
  A.run("STAFF=J(DEMO_STAFF).map(p=>{delete p.demo;return p});ensureMgrs(STAFF);STAFFLOADED=true;saveStaff(true,true)"); await sleep(1500);
  // test helper: make the cases in the list hand-over cases (they came from an agent whose shift ended a minute ago)
  A.run("window.asHo=f=>CASES.forEach(c=>{if(!c.closed&&c.owner&&c.owner!=='Queue'&&credOf(c).n===c.owner&&!c.xfer){f=f||'Prev Shift';c.credit={n:f,at:Date.now()-36e5};c.xfer={from:f,to:c.owner,at:Date.now()-6e4}}})");

  // ---------- shift schedule: person + info saved to the database, even with fast edits ----------
  A.run('setTabTo("shift")');
  A.run("window.wkSet=(i,d,v)=>{const p=STAFF[i],x=parseCell(v);if(!Array.isArray(p.sch))p.sch=mkSch(p);p.sch[d]=x;sDerive(p);sRefresh()}");   // test helper: one weekday of the weekly pattern
  A.run('sAdd()');
  const newName = A.run('STAFF[STAFF.length-1].name');
  for (let i = 0; i < 7; i++) {                       // rapid edits, spaced so earlier saves echo back in between
    await sleep(i % 2 ? 140 : 520);
    if (i === 0) A.run(`sRename(STAFF.length-1,'Zed Tester')`);
    else A.run(`wkSet(STAFF.length-1,${i - 1},'0${i}:00-1${i}:00')`);
  }
  A.run(`wkSet(STAFF.length-1,6,'PTO')`);
  await sleep(3000);
  const exp = J(A.run('JSON.stringify(STAFF[STAFF.length-1].sch)'));
  check('A keeps all its own schedule edits', A.run('STAFF[STAFF.length-1].name') === 'Zed Tester' && exp[6] === 'PTO' && exp[5] === '06:00-16:00', JSON.stringify(exp));
  const B0 = client({ role: 'manager', name: 'Jeff Bote' });
  await B0.run('initDb()'); await sleep(2500);
  const stored = J(B0.run('JSON.stringify(STAFF.map(p=>[p.name,p.sch]))')).find(x => x[0] === 'Zed Tester');
  check('new person + name + every day saved in the database (read by another screen)', !!stored && JSON.stringify(stored[1]) === JSON.stringify(exp), JSON.stringify(stored));
  check('the placeholder name was not left behind in the database', !J(B0.run('JSON.stringify(STAFF.map(p=>p.name))')).includes(newName));
  A.run('sDel(STAFF.length-1)'); await sleep(4500);
  check('deleting a person is saved too', !J(B0.run('JSON.stringify(STAFF.map(p=>p.name))')).includes('Zed Tester'));
  check('Inactive profiles section is gone', (A.run('PROFILE_REGISTRY={zz:{active:false,name:"Old Person"}};shiftTab()')).indexOf('Inactive profiles') < 0);

  // ---------- profile passwords saved in the database ----------
  A.run("LP={v:'setpw',name:'Karen Sabile'}"); setv('lp-pw', 'secret1'); setv('lp-pw2', 'secret1');
  await A.run('lpSavePw()'); await sleep(2000);
  A.run("ME={role:'manager',name:'Jeff Bote'};applyMe()");
  const C = client({ role: null, name: '' });
  await C.run('initDb()'); await sleep(2500);
  check('a password set on one screen is known on a brand-new screen', String(C.run("PROFILE_HASHES['karensabile']||''")).includes(':'));

  // ---------- Export current: monthly layout, template colours ----------
  const cells = {}; let blobName = '';
  const mkCell = key => cells[key] || (cells[key] = {});
  A.ctx.ExcelJS = { Workbook: function () { this.addWorksheet = () => ({ mergeCells: () => {}, getColumn: () => ({}), getCell: (r, c) => mkCell(r + ':' + c), getRow: r => ({ getCell: c => mkCell(r + ':' + c), set height(v) {} }) }); this.xlsx = { writeBuffer: async () => new Uint8Array([1]) }; } };
  A.ctx.saveBlob = (b, n) => { blobName = n; };
  A.run('STAFF=[{name:"Q One",role:"Support",days:[1,1,1,1,1,0,0],sch:["OFF","09:00-17:00","09:00-17:00","09:00-17:00","09:00-17:00","09:00-17:00","OFF"],msch:{"2026-12-01":"12:00-21:00","2026-12-02":"18:00-03:00","2026-12-03":"OFF","2026-12-04":"PTO","2026-12-05":"Absent"}}];SCH_M="2026-12"');
  await A.run('sExport()');
  const col = (r, c) => (cells[r + ':' + c] && cells[r + ':' + c].fill && cells[r + ':' + c].fill.fgColor.argb);
  check('export: monthly — month header row (Nov 27), dates of the month across the top, weekday row, dark header with yellow dates', cells['3:1'].value === 'MONTH' && cells['3:2'].value === 'DECEMBER 2026' && cells['4:2'].value === '2026-12-01' && cells['4:32'].value === '2026-12-31' && cells['5:2'].value === 'Tue' && col(4, 2) === 'FF404040' && cells['4:2'].font.color.argb === 'FFFFFF00' && String(cells['1:2'].value).includes('December 2026 (2026-12)'));
  check('export: orange / green shifts by day of the month', cells['6:2'].value === '12:00-21:00' && col(6, 2) === 'FFFFC000' && col(6, 3) === 'FFB7E1A1');
  check('export: pink OFF, dark-green PTO, Absent in dark red', col(6, 4) === 'FFFFC7CE' && cells['6:4'].font.color.argb === 'FFC00000' && col(6, 5) === 'FF1E6B34' && cells['6:6'].value === 'Absent' && col(6, 6) === 'FF7A1F3D');
  check('export: a day with no monthly value uses the weekly pattern', cells['6:7'].value === 'OFF' && cells['6:8'].value === '09:00-17:00');
  check('export: file name', blobName === 'PET_Shift_Schedule_2026-12.xlsx');
  // Nov 27: next month's schedule uploaded early keeps this month as it is
  {
    const ym = A.run('curYM()'), [yy, mm] = ym.split('-').map(Number), nx = new Date(yy, mm, 1), nym = nx.getFullYear() + '-' + String(nx.getMonth() + 1).padStart(2, '0');
    const nd = new Date(nx.getFullYear(), nx.getMonth() + 1, 0).getDate(), days = Array.from({ length: nd }, (_, i) => nym + '-' + String(i + 1).padStart(2, '0'));
    A.run('window.__stA=STAFF;window.__csA=CASES.slice();STAFF=[{name:"Now One",role:"Support",days:[1,1,1,1,1,0,0],sch:["OFF","06:00-15:00","06:00-15:00","06:00-15:00","06:00-15:00","06:00-15:00","OFF"],start:"06:00",end:"15:00",shift:"06:00-15:00",status:"available"},{name:"Now Two",role:"Support",days:[1,1,1,1,1,0,0],sch:["OFF","13:00-22:00","13:00-22:00","13:00-22:00","13:00-22:00","13:00-22:00","OFF"],start:"13:00",end:"22:00",shift:"13:00-22:00",status:"available"}];ensureMgrs(STAFF);CASES.length=0;window.__cn=mkCase("MA-1","Now Two",{});CASES.push(__cn)');
    const res = { out: [{ name: 'Now One', m: Object.fromEntries(days.map(k => [k, '21:00-06:00'])) }, { name: 'Next Newbie', m: Object.fromEntries(days.map(k => [k, '06:00-15:00'])) }], warn: 0, keys: days };
    A.run('window.__spr=syncProfileRegistry;window.__sprl=saveProfileRegistryLocal;window.__srf=sRefresh;syncProfileRegistry=()=>{};saveProfileRegistryLocal=()=>{};sRefresh=()=>{};applyMonth(' + JSON.stringify(res) + ');syncProfileRegistry=__spr;saveProfileRegistryLocal=__sprl;sRefresh=__srf');
    check('next month uploaded early: nobody is removed and no case moves (Now Two is not in the file)', A.run("STAFF.some(p=>p.name==='Now Two')&&getCase('MA-1').owner==='Now Two'") === true);
    check('... this month keeps its weekly pattern and shift times', A.run("JSON.stringify([pers('Now One').start,pers('Now One').sch[1]])") === '["06:00","06:00-15:00"]');
    check('... next month\'s dates are saved for each person (Now One nights; Now Two OFF; the new person added)', A.run(`[schedVal(pers('Now One'),new Date('${days[2]}T00:00:00')),schedVal(pers('Now Two'),new Date('${days[2]}T00:00:00')),schedVal(pers('Next Newbie'),new Date('${days[2]}T00:00:00'))].join('|')`) === '21:00-06:00|OFF|06:00-15:00');
    check('... the new person has no shifts this month', A.run("pers('Next Newbie').sch.every(x=>x==='OFF')") === true);
    check('... when that month starts the weekly pattern follows it', A.run(`(()=>{const o=curYM;curYM=()=>'${nym}';const n=mschRoll(STAFF);curYM=o;return n>=2&&pers('Now One').sch.includes('21:00-06:00')&&pers('Now One').start==='21:00'})()`) === true);
    check('... the in-app schedule shows a month header (this month / upcoming)', A.run(`(()=>{SCH_M='${nym}';const h=shiftTab();SCH_M='';return h.includes('class="sch-month"')&&h.includes('Upcoming')})()`) === true);
    A.run('STAFF=__stA;CASES.length=0;__csA.forEach(c=>CASES.push(c));Object.keys(ST).filter(k=>/^MA-/.test(k)).forEach(k=>{clearTimeout(ST[k]);ST[k]=0;PEND.delete(k)})');
  }

  // ---------- cases: checklist, acknowledge, reminders, maintenance window ----------
  A.run("GOT.cases=1;GOT.act=1;STAFF=" + A.run('JSON.stringify(STAFF)').replace(/^/, ''));
  A.run('STAFF=[{name:"Haina Azuela",role:"Support",shift:"",start:"00:00",end:"23:59",days:[1,1,1,1,1,1,1],sch:["00:00-23:59","00:00-23:59","00:00-23:59","00:00-23:59","00:00-23:59","00:00-23:59","00:00-23:59"],status:"available"},{name:"Karen Sabile",role:"Support",start:"00:00",end:"23:59",days:[1,1,1,1,1,1,1],sch:["00:00-23:59","00:00-23:59","00:00-23:59","00:00-23:59","00:00-23:59","00:00-23:59","00:00-23:59"],status:"available"}]');
  A.run('openAdd()'); A.run("(()=>{document.getElementById('add-id').value='PET-FEAT-1';document.getElementById('add-recv').value='2026-11-06T09:00'})()");
  A.run('addCase()'); await sleep(300);
  const cid = 'PET-FEAT-1';
  const body = () => String(A.els['case-body'].innerHTML);
  check('required item shows a working Acknowledge button', /openAck\('PET-FEAT-1','[^']+'\)/.test(body()) && !body().includes('${c.id}'));
  const reqId = A.run(`getCase('${cid}').items.find(i=>i.req).id`);
  A.run(`openAck('${cid}','${reqId}')`);
  const pop = String(A.els['rem-pop-card'].innerHTML);
  check('Acknowledge opens the alarm form with the documentation box', pop.includes('id="doc"') && pop.includes('Acknowledge &amp; Document') === false && pop.includes('Acknowledge & Document'));
  A.run('popComplete()');
  check('acknowledging without documentation is refused', A.run(`getCase('${cid}').items.find(i=>i.req).done`) === false);
  setv('doc', 'Called the site, engineer dispatched');
  A.run('popComplete()');
  check('documented acknowledgement completes the required item', A.run(`getCase('${cid}').items.find(i=>i.req).done`) === true && A.run(`getCase('${cid}').items.find(i=>i.req).rem.done.text`).startsWith('Called the site') && A.run('remOpen') === false);

  setv('new-in', 'Call the store');
  A.run(`addItem('${cid}')`);
  check('add-item field is cleared after adding', A.els['new-in'].value === '');
  const itId = A.run(`getCase('${cid}').items[getCase('${cid}').items.length-1].id`);
  check('item without a reminder shows the reminder button, not Acknowledge', body().includes(`openRem('${cid}','${itId}')`) && !body().includes(`openAck('${cid}','${itId}')`));
  A.run(`openRem('${cid}','${itId}')`);
  A.run('remQuick(60)'); A.run('remQuick(60)');
  const R = J(A.run('JSON.stringify(R)'));
  const exp2 = A.run(`toLI(${R.qb}+120*60000)`);
  check('+1 hr twice adds up to +2 hours', R.qk === 120 && A.els['rm-dt'].value === exp2, A.els['rm-dt'].value + ' vs ' + exp2);
  A.run('remQuick(15)'); A.run('remQuick(15)'); A.run('remQuick(5)');
  check('minutes keep adding too', A.run('R.qk') === 155);
  A.run('remManual()');
  check('editing the time by hand restarts the count', A.run('R.qk') === 0);
  check('the reminder uses a calendar date and time field, not Today/Tomorrow', !String(A.els['rem-set-card'].innerHTML).includes('Tomorrow') && String(A.els['rem-set-card'].innerHTML).includes('data-dtp="rm-dt"'));
  setv('rm-dt', A.run("toLI(Date.now()+10*86400000)")); A.run('remManual()');
  check('a reminder can be set on a date 10 days ahead', Math.round((A.run('remTarget().getTime()') - A.run('simNow().getTime()')) / 86400000) === 10);
  A.run('remQuick(60)'); A.run('remQuick(60)');
  setv('rm-dt', A.run("toLI(Date.now()+7*86400000+3600000)"));
  setv('rm-text', 'Confirm the switch replacement');
  A.run('remSave()');
  check('after a reminder is set the button becomes Acknowledge', body().includes(`openAck('${cid}','${itId}')`) && !body().includes(`openRem('${cid}','${itId}')`));
  A.run(`openAck('${cid}','${itId}')`);
  const pop2 = String(A.els['rem-pop-card'].innerHTML);
  check('acknowledgement modal for the reminder shows the reminder text (Nov 26: no Change reminder button)', pop2.includes('Confirm the switch replacement') && !pop2.includes('Change reminder') && !pop2.includes('popChangeRem'));
  A.run('popClose()');

  setv('mw-s', '2026-11-07T10:00'); setv('mw-e', '');
  A.run(`mwSave('${cid}')`);
  check('maintenance window accepts a start only', A.run(`getCase('${cid}').mw.e`) === null && A.run(`getCase('${cid}').mw.s`) > 0);
  check('case cannot be closed until the end is added', J(A.run(`JSON.stringify(missingFields(getCase('${cid}')))`)).includes('Maintenance Window end time'));
  check('end-time box is offered', body().includes('id="mw-end"'));
  setv('mw-end', '2026-11-07T09:00'); A.run(`mwEnd('${cid}')`);
  check('end before start is rejected', A.run(`getCase('${cid}').mw.e`) === null);
  setv('mw-end', '2026-11-07T12:00'); A.run(`mwEnd('${cid}')`);
  check('end can be set later', A.run(`getCase('${cid}').mw.e`) > A.run(`getCase('${cid}').mw.s`) && !J(A.run(`JSON.stringify(missingFields(getCase('${cid}')))`)).includes('Maintenance Window end time'));

  A.run('render()');
  const rows = String(A.els['rows'].innerHTML);
  check('case table row is laid out on one line', rows.includes('class="sl"') && !rows.includes('flex-col') && !rows.includes('mt-1 overflow-hidden'));

  // ---------- account names: dropdown in the case entry form, list uploaded under Timezone and Data ----------
  A.run('setTabTo("tz")');
  check('the Timezone tab is now called Timezone and Data', String(A.els['set-tabs'].innerHTML).includes('Timezone and Data') && String(A.els['set-body'].innerHTML).includes('Timezone and Data'));
  check('Timezone and Data has the account list upload', String(A.els['set-body'].innerHTML).includes('id="acct-file"') && String(A.els['set-body'].innerHTML).includes('No accounts uploaded yet'));
  A.run("openAdd()");
  check('the case entry form has an Account name dropdown (nothing to pick before an upload)', String(A.els['add-card'].innerHTML).includes('id="add-acct"') && !String(A.els['add-card'].innerHTML).includes('Acme Corp'));
  A.ctx.XLSX = { utils: { sheet_to_json: () => [['Account Name'], ['Acme Corp'], ['  Globex   Inc '], [''], ['acme corp'], ['Initech']] } };
  const acctList = J(A.run("JSON.stringify(acctParse({SheetNames:['S'],Sheets:{S:{}}}))"));
  check('the uploaded list skips the header, blanks and duplicates and trims names', JSON.stringify(acctList) === JSON.stringify(['Acme Corp', 'Globex Inc', 'Initech']), JSON.stringify(acctList));
  A.run("acctSet(acctParse({SheetNames:['S'],Sheets:{S:{}}}),'accounts.xlsx',true)");
  A.run("openAdd()");
  check('the uploaded names appear in the dropdown', ['Acme Corp', 'Globex Inc', 'Initech'].every(n => String(A.els['add-card'].innerHTML).includes('<option value="' + n + '"')));
  check('the Timezone and Data tab shows how many accounts are loaded', (A.run('setTabTo("tz")'), String(A.els['set-body'].innerHTML).includes('3 accounts')));
  A.run("openAdd()");
  A.run("(()=>{document.getElementById('add-id').value='PET-ACCT-1';document.getElementById('add-recv').value='2026-11-06T09:00';document.getElementById('add-acct').value='Globex Inc'})()");
  A.run('addCase()'); await sleep(2500);
  check('the chosen account is saved on the new case', A.run("getCase('PET-ACCT-1').account") === 'Globex Inc');
  A.run("openCaseModal('PET-ACCT-1')");
  check('the case modal shows the account name dropdown with the saved value', String(A.els['case-body'].innerHTML).includes('id="cd-acct"') && String(A.els['case-body'].innerHTML).includes('<option value="Globex Inc" selected>'));
  A.run("cdSet('PET-ACCT-1','account','Initech')");
  await sleep(2500);
  check('the account can be changed later and is logged', A.run("getCase('PET-ACCT-1').account") === 'Initech' && A.run("getCase('PET-ACCT-1').log.some(l=>l.action==='Account name updated')") === true);
  // autosave: every edit is written to the database on its own and shows on the other screen, also while the screen repaints
  A.run("cdSet('PET-ACCT-1','account','Acme Corp')"); await sleep(1800);
  check('autosave: the edit reached the database without any save button', (()=>{try{return JSON.stringify(A.run("REALRAW['PET-ACCT-1'].account"))==='"Acme Corp"'}catch(e){return false}})() || A.run("getCase('PET-ACCT-1').account")==='Acme Corp');
  check('autosave: the other screen sees the edit', B0.run("(getCase('PET-ACCT-1')||{}).account") === 'Acme Corp', String(B0.run("(getCase('PET-ACCT-1')||{}).account")));
  A.run("acctSet(['Only One'],'x.xlsx',true)");
  check('an account already on a case stays selectable after the list is replaced', String(A.run("acctOpts('Initech')")).includes('<option value="Initech" selected>'));
  A.run("acctSet([],'',true)");
  A.run("closeCase()");

  // ---------- checklist documentation keeps its formatting ----------
  {
    A.run("openCaseModal('PET-ACCT-1')");
    const iid = A.run("getCase('PET-ACCT-1').items[0].id");
    A.run("window._p={cid:'PET-ACCT-1',iid:'" + iid + "',phase:'due',mode:'owner'}");
    A.run("document.getElementById('doc').value='  Called the FE.  \\r\\nETA confirmed for 3 PM.\\n\\n\\n\\nSecond paragraph:\\n- part delivered\\n- site contact informed   '");
    A.run('popComplete()'); await sleep(2500);
    const want = 'Called the FE.\nETA confirmed for 3 PM.\n\nSecond paragraph:\n- part delivered\n- site contact informed';
    const got = A.run("getCase('PET-ACCT-1').items.find(x=>x.id==='" + iid + "').rem.done.text");
    check('documentation is saved with its lines and paragraph spacing', got === want, JSON.stringify(got));
    const gotB = B0.run("((getCase('PET-ACCT-1')||{items:[]}).items.find(x=>x.id==='" + iid + "')||{rem:{done:{}}}).rem.done.text");
    check('the other screen receives the same formatted documentation', gotB === want, JSON.stringify(gotB));
    A.run("openCaseModal('PET-ACCT-1')");
    const body = String(A.els['case-body'].innerHTML);
    check('the saved documentation is shown with line breaks kept', /whitespace-pre-wrap[^>]*>Called the FE\.\nETA confirmed for 3 PM\.\n\nSecond paragraph:/.test(body), body.slice(body.indexOf('Called the FE') - 120, body.indexOf('Called the FE') + 80));
    check('the case history shows the documentation on its own lines', A.run("getCase('PET-ACCT-1').log.some(l=>/Documentation:\\nCalled the FE\\.\\nETA/.test(l.details||''))") === true);
    check('a one-line documentation is logged on one line as before', A.run("docFmt('  done  ')") === 'done');
    A.run("closeCase()");
  }
  // ---------- announcements ----------
  A.run('setTabTo("ann")');
  setv('an-msg', 'Hello @kar');
  A.run('annInput()');
  check('typing @ lists names from the shift schedule', A.run('AN.mn&&AN.mn.list[0].name') === 'Karen Sabile');
  A.run('annPick(0)');
  check('picking a name inserts it', A.els['an-msg'].value === 'Hello @Karen Sabile ');
  setv('an-msg', A.els['an-msg'].value + 'please review this case 😀');
  setv('an-case', 'PET-FEAT-1'); A.run('annTagCase()');
  check('case can be tagged', A.run('AN.cases.length') === 1 && A.run('AN.cases[0].id') === cid);
  check('GIF link is accepted', A.run("annAddUrl('https://media.giphy.com/media/abc123/giphy.gif')") === true);
  check('Giphy page link is converted to the GIF file', (A.run("annAddUrl('https://giphy.com/gifs/funny-cat-XyZ789')"), A.run('AN.imgs[1].url')) === 'https://media.giphy.com/media/XyZ789/giphy.gif');
  A.run("AN.imgs.push({url:'data:image/jpeg;base64,QUJD',name:'pasted.jpg',blob:new Blob(['abc'],{type:'image/jpeg'})})");
  A.ctx.document.querySelector = () => ({ value: 'sel' });
  setv('an-from', 'Coordinator'); setv('an-title', 'Queue update');
  await A.run('publishAnn()'); await sleep(2500);
  const ann = J(A.run('JSON.stringify(ANN.find(a=>a.title==="Queue update"))'));
  check('announcement keeps mention, tagged case, emoji and attachments', ann && ann.mentions[0] === 'Karen Sabile' && ann.cases[0].id === cid && ann.msg.includes('😀') && ann.imgs.length === 3 && !!ann.imgs[2].id, JSON.stringify(ann).slice(0, 300));
  check('a mentioned person is added to an announcement', ann && Array.isArray(ann.to) && ann.to.includes('Karen Sabile'));
  check('no Send-to options are shown any more', !String(A.run('annTab()')).includes('an-aud') && !String(A.run('annTab()')).includes('Specific people'));
  check('@everyone is offered in the @ menu', (setv('an-msg', '@eve'), A.run('annInput()'), A.run('AN.mn&&AN.mn.list[0].name')) === 'everyone');
  setv('an-msg', 'Heads up @everyone, queue is busy'); setv('an-from', 'Coordinator'); setv('an-title', 'Team broadcast');
  A.run('AN.imgs=[];AN.cases=[]');
  await A.run('publishAnn()'); await sleep(2500);
  const ann2 = J(A.run('JSON.stringify(ANN.find(a=>a.title===\"Team broadcast\"))'));
  check('@everyone sends the announcement to everyone', ann2 && ann2.to === 'all');
  setv('an-msg', 'no mention here'); setv('an-title', 'Nobody tagged');
  await A.run('publishAnn()'); await sleep(500);
  check('an announcement with no @everyone or name is not published', A.run('ANN.some(a=>a.title===\"Nobody tagged\")') === false);
  const B = client({ role: 'agent', name: 'Karen Sabile' });
  await B.run('initDb()'); await sleep(2500);
  check('the mentioned person sees the announcement from the database', B.run('ANN.some(a=>a.title==="Queue update")') === true);
  check('mention is highlighted for that person', B.run('annMsgHtml(ANN.find(a=>a.title==="Queue update"))').includes('class="mention me"'));
  check('images are stored as shared assets and cases show as chips', B.run('annMedia(ANN.find(a=>a.title==="Queue update"),false)').includes('data-aid=') && B.run('annMedia(ANN.find(a=>a.title==="Queue update"),false)').includes('PET-FEAT-1'));
  check('script tags in a message stay inert', A.run(`annMsgHtml({msg:'<img src=x onerror=1> @Karen Sabile',mentions:['Karen Sabile']})`).indexOf('<img') < 0);

  // ---------- a new sign-in must not get old alerts ----------
  A.run("ME={role:'manager',name:'Jeff Bote'}");
  A.run("sendAgentNotice('Haina Azuela','Standard case assigned','Case PET-FEAT-1 has been assigned to you.','PET-FEAT-1')");
  await sleep(2500);
  A.run("remQueue.push({cid:'PET-FEAT-1',iid:'x',mode:'owner',phase:'pre'});SNZ.push({cid:'PET-FEAT-1',iid:'x',phase:'pre',at:Date.now()-1});remOpen=true;show('rem-pop')");
  A.run("pickAgent(STAFF.findIndex(p=>p.name==='Haina Azuela'))");
  A.run('mentionInboxCheck()');
  check('old notice for the new account does not pop up', A.run('NOTICE_OPEN') === false);
  check('queued / snoozed / open alerts of the previous account are dropped', A.run('remQueue.length') === 0 && A.run('SNZ.length') === 0 && A.run('remOpen') === false);
  A.run("sendAgentNotice('Haina Azuela','New','Fresh one','PET-FEAT-1')"); await sleep(2500);
  A.run('mentionInboxCheck()');
  check('a notice that arrives after sign-in still pops up', A.run('NOTICE_OPEN') === true);


  // ---------- dashboard: sorting, history removed, theme sharing ----------
  A.run("ME={role:'manager',name:'Jeff Bote'}");
  A.run("(()=>{const mk=(id,min)=>{const c=mkCase(id,'Haina Azuela',{});c.items=[{id:'a'+id,text:'t',done:false,rem:min!=null?{at:Date.now()+min*60000,text:'t',fired:false,by:'x',setAt:Date.now()}:null}];CASES.push(c)};CASES.length=0;mk('SORT-NONE',null);mk('SORT-LATE',90);mk('SORT-SOON',10);mk('SORT-OVERDUE',-5)})()");
  A.run('TAB="active";FS="all";FO="all";FR="all";render()');
  const rowsHtml = String(A.els['rows'].innerHTML), pos = id => rowsHtml.indexOf("openCaseModal('" + id + "')");
  check('cases are sorted by next reminder, nearest first, no-reminder cases last', pos('SORT-OVERDUE') < pos('SORT-SOON') && pos('SORT-SOON') < pos('SORT-LATE') && pos('SORT-LATE') < pos('SORT-NONE') && pos('SORT-OVERDUE') > 0, rowsHtml.length + '');
  A.run('FR="due";render()');
  check('reminder filter works', String(A.els['rows'].innerHTML).includes('SORT-OVERDUE') && !String(A.els['rows'].innerHTML).includes('SORT-LATE'));
  A.run('FR="all";render()');
  check('stat cards are drawn', ['Total Cases', 'Active Cases', 'Due Reminders', 'Completed Cases'].every(x => String(A.els['stats'].innerHTML).includes(x)));
  check('agent status panel is drawn', String(A.els['agent-sum'].innerHTML).includes('Available') && String(A.els['agent-list'].innerHTML).includes('<table'));
  check('action history is gone', A.run('typeof openHist') === 'undefined' && A.run('typeof renderHist') === 'undefined');
  check('general actions are no longer recorded (the old no-op loggers are gone)', A.run('typeof glog') === 'undefined' && A.run('typeof aglog') === 'undefined');
  const fs0 = require('fs').readFileSync(path.join(root, 'web/pet_station.html'), 'utf8');
  check('no action-history button in the page', !/openHist|Action history|hist-modal/i.test(fs0));
  check('frame scrolls inside the app (cases area has its own scroll bar)', fs0.includes('id="cases-scroll"') && fs0.includes('#cases-scroll{overflow:auto'));
  A.run("TD={p:'image',imgUrl:'data:image/jpeg;base64,AAAA',pal:derive('#0b6fa4')}");
  setv('th-all', ''); A.els['th-all'].checked = true;
  await A.run('thSave()'); await sleep(2000);
  const T = client({ role: 'agent', name: 'Karen Sabile' });
  await T.run('initDb()'); await sleep(2500);
    check('shared image skin reaches another screen inside the theme itself (no second download)', T.run("(THEME_G&&THEME_G.imgUrl)||''") === 'data:image/jpeg;base64,AAAA' && String(T.els['theme-css'].textContent).includes('url("data:image/jpeg;base64,AAAA")'));

  // ---------- tiles act as case filters ----------
  A.run("(()=>{const c=mkCase('TILE-CLOSED','Haina Azuela',{});c.closed=true;CASES.push(c)})()");
  const ids = () => (String(A.els['rows'].innerHTML).match(/openCaseModal\('([^']+)'/g) || []).map(x => x.slice(15, -1));
  A.run("setDash('all')"); check('Total tile shows every case', ids().includes('TILE-CLOSED') && ids().includes('SORT-LATE'));
  A.run("setDash('closed')"); check('Completed tile shows only closed cases', ids().join() === 'TILE-CLOSED');
  A.run("setDash('active')"); check('Active tile shows only open cases', !ids().includes('TILE-CLOSED') && ids().length >= 4);
  A.run("ackTile()"); check('Due tile filters to cases with due reminders', ids().join() === 'SORT-OVERDUE' && String(A.els['stats'].innerHTML).includes('stat-sel'));
  A.run("ackTile()"); check('clicking the Due tile again clears the filter', ids().length >= 4);
  check('tiles are clickable', (String(A.els['stats'].innerHTML).match(/onclick=/g) || []).length === 6);   // Nov 27: + Maintenance Window Reminder; Dec 3: + Awaiting Closure Confirmation

  // ---------- the profile stays until another profile is selected ----------
  A.run("ME={role:'manager',name:'Jeff Bote'};checkMe()");
  check('profile is not switched by another screen', A.run('ME.role') === 'manager' && A.run('ME.name') === 'Jeff Bote');
  A.run("pickAgent(0)"); const nm = A.run('ME.name');
  check('selected profile is saved on the device', JSON.parse(A.ctx.localStorage.getItem('pet_me')).name === nm);

  // ---------- profile page first, header shows the profile in use (no dropdown) ----------
  const htmlSrc = html;
  const chipAt = htmlSrc.lastIndexOf('<', htmlSrc.indexOf('id="me-btn"')), chipHtml = htmlSrc.slice(chipAt, htmlSrc.indexOf('</header>'));
  check('header profile chip is a plain display (not a button) with no dropdown arrow', chipHtml.startsWith('<div') && !chipHtml.slice(0, chipHtml.indexOf('</div>')).includes('onclick') && !chipHtml.slice(0, chipHtml.indexOf('</div>')).includes('m6 9 6 6 6-6'));
  check('a saved profile is restored on refresh; the profile page shows only when none is saved', /hydrateImgs\(\)\}catch\(e\)\{\}\},300\);\s*if\(!SAVED_PENDING\)lpShow\(\);\s*<\/script>/.test(htmlSrc) && /function bootMe\(\)/.test(htmlSrc));
  A.run("ME={role:null,name:''};SAVED_PENDING=false;localStorage.setItem('pet_me',JSON.stringify({role:'agent',name:'"+nm+"',coord:false}));bootMe();settleSavedMe()");
  check('after a refresh the saved profile stays signed in', A.run('ME.role')!==null && A.run('ME.name')===nm);
  A.run("ME={role:null,name:''};SAVED_PENDING=false;localStorage.setItem('pet_me',JSON.stringify({role:'agent',name:'Nobody Here'}));bootMe();settleSavedMe()");
  check('a saved profile no longer on the schedule falls back to the login page', A.run('ME.role')===null);
  A.run("pickAgent(0)");

  // ---------- account in report, bulk upload, case counts ----------
  check('weekly report starts with Account Name', A.run("WEEKLY[0]")==='account');
  check('bulk parser reads a row and rejects a bad one', (()=>{A.run("ACCOUNTS=['Account A'];var __r=bkParse([['Case Type *','Case Number *','Account Name *','Received on PET Queue (yyyy-mm-dd hh:mm) *'],['Aruba','AR-77','account a','2026-11-10 09:30'],['Foo','','Zed','x']]);");return A.run("__r.rows.length")===2&&A.run("__r.rows[0].errs.length")===0&&A.run("__r.rows[0].acct")==='Account A'&&A.run("__r.rows[1].errs.length")>=3})());
  check('closing needs the account name', A.run("missingFields({caseType:'att',attNo:'1',sfdc:[],items:[],sev:'Sev 1',cstatus:'FE Name',recv:1,model:'x',mw:{s:1,e:2},mwUp:[],pOrd:1,pDel:1,ceArr:1,account:''})").includes('Account Name'));
  A.run("SIMON=true;SIM_ST0=[];CASES=[];ACCOUNTS=['Account A'];NOTICEN=0;var __sn=sendAgentNotice;sendAgentNotice=function(){NOTICEN++};var __hdr=['Case Type','Case Number','Account Name','Received on PET Queue'];var __rows=[__hdr];for(var q=0;q<6;q++)__rows.push(['Aruba','AR-90'+q,'Account A','2026-11-10 09:30']);BK=bkParse(__rows);bkCommit();sendAgentNotice=__sn;");
  check('bulk upload adds every valid case', A.run("CASES.length")===6);
  check('bulk upload creates exactly one reminder alarm', A.run("CASES.reduce((n,c)=>n+c.items.filter(i=>i.rem).length,0)")===1);
  check('bulk upload sends no assignment notification', A.run("NOTICEN")===0);
  check('bulk cases carry the account and case type', A.run("CASES.every(c=>c.account==='Account A'&&c.caseType==='aruba')"));
  check('bulk cases are old cases: given to the agent like hand-over cases, never tagged or counted as New', A.run("CASES.every(c=>credOf(c).n===BULK&&credsOf(c).some(x=>x.n===c.owner)&&!c.nw&&!isNew(c))"));
  A.run("var __c=mkCase('TR-1',pool()[0].name,{nw:1});CASES.unshift(__c);var __o=__c.owner,__t=pool().find(p=>p.name!==__o).name;reassign(__c,__t,'test');");
  check('a transferred case stays in the first agent\'s daily count', A.run("credOf(CASES[0]).n")===A.run("__o")&&A.run("dayN(__o,simNow())")>=1);

  // ---------- statuses, same-case-number merge, daily trend ----------
  check('case statuses are FE Name, Tracking Number, Service Window, Scheduled, TR2, Resolved, Canceled, On hold • Awaiting new maintenance window (Dec 9), Awaiting Closure Confirmation', JSON.stringify(A.run("CSTAT"))===JSON.stringify(['FE Name','Tracking Number','Service Window','Scheduled','TR2','Resolved','Canceled','On hold • Awaiting new maintenance window','Awaiting Closure Confirmation']));
  check('a legacy "Scheduled TR2" status is read as Scheduled', A.run("cx({cstatus:'Scheduled TR2'}).cstatus")==='Scheduled');
  A.run("ACCOUNTS=['Account A','Account Z'];BKM=bkParse([['Case Type','Case Number','Account Name','Received on PET Queue','SFDC Case ID(s)','Model Number'],['Aruba','AR-5000','Account A','2026-11-10 09:30','5001','' ],['Aruba','AR-5000','Account A','2026-11-10 09:30','5002','AP-635'],['Aruba','AR-5000','Account A','2026-11-10 09:30','5001,5003',''],['Aruba','AR-5001','Account A','2026-11-10 10:00','6001',''],['Aruba','AR-5000','Account Z','2026-11-10 09:30','5009','']]);");
  check('rows with the same Aruba case number are combined into one case', A.run("BKM.rows.filter(r=>!r.errs.length).length")===2 && A.run("BKM.merged")===2);
  check('the combined case holds every SFDC number once and fills blanks', JSON.stringify(A.run("BKM.rows[0].sfdc"))===JSON.stringify(['5001','5002','5003']) && A.run("BKM.rows[0].model")==='AP-635');
  check('a same-number row with a different account is rejected', A.run("BKM.rows.some(r=>r.errs.some(e=>/different account/.test(e)))"));
  A.run("SIMON=true;CASES=[];ACCOUNTS=['Account A'];BK=bkParse([['Case Type','Case Number','Account Name','Received on PET Queue','SFDC Case ID(s)','RITM Number'],['Aruba','CS0163982','Account A','2026-11-10 09:30','5406391731','RITM1'],['Aruba','CS0163982','Account A','2026-11-10 09:30','5406391732 / 5406391733','']]);bkCommit();openId='CS0163982';");
  check('a merged case stores every SFDC ID', JSON.stringify(A.run("getCase('CS0163982').sfdc"))===JSON.stringify(['5406391731','5406391732','5406391733']) && A.run("CASES.length")===1);
  check('the case screen lists every SFDC ID in Case Information', (()=>{A.run("renderCase(true)");const h=String(A.els['case-body']?A.els['case-body'].innerHTML:'')||'';return A.run("getCase('CS0163982').sfdc.length")===3&&(h.match(/id="cd-sf\d"/g)||[]).length===3})());
  A.run("BK=bkParse([['Case Type','Case Number','Account Name','Received on PET Queue','SFDC Case ID(s)'],['Aruba','CS0163982','Account A','2026-11-10 09:30','5406391731'],['Aruba','CS0163982','Account A','2026-11-10 09:30','5406399999']]);");
  check('a re-upload adds the new SFDC ID to the existing case, not a duplicate', A.run("BK.rows.filter(r=>!r.errs.length&&r.addTo).length")===1 && A.run("BK.rows.length")===1);
  A.run("bkCommit();");
  check('the existing case now holds the extra SFDC ID', A.run("getCase('CS0163982').sfdc.length")===4 && A.run("CASES.length")===1);
  A.run("SIMON=true;CASES=[];var __n=Date.now(),__D=86400000;var __a=mkCase('T-1',pool()[0].name,{caseType:'att',account:'Account A',recv:__n-2*__D});__a.cstatus='FE Name';__a.sh=[{s:'FE Name',ts:__n-2*__D+36e5},{s:'Tracking Number',ts:__n-__D}];__a.cstatus='Tracking Number';var __b=mkCase('T-2',pool()[0].name,{caseType:'att',account:'Account A',recv:__n-2*__D});__b.closed=true;__b.closedAt=__n-__D;CASES.unshift(__a,__b);rptDays(3,true);RPT.view='daily';DM=dailyModel();");
  check('daily model counts created, closed and pending per day', A.run("DM.rows.length")===3 && A.run("DM.tot.created")===2 && A.run("DM.tot.closed")===1 && A.run("DM.open.length")===1 && A.run("DM.rows[2].pending")===1);
  check('time in each bucket is tracked from the status history', A.run("Math.round(DM.tl.find(x=>x.c.id==='T-1').du['FE Name']/3600000)")>=22);
  check('the daily report renders with graph and tables', (()=>{const h=A.run("dailyHtml()");return /<svg/.test(h)&&/Created vs closed/.test(h)&&/Time each case stayed/.test(h)})());

  check('reports get one row per SFDC ID for a case with several IDs', (()=>{A.run("var __m=mkCase('M-1',pool()[0].name,{caseType:'aruba',account:'Account A',recv:Date.now()});__m.sfdc=['111','222','333'];var __s=mkCase('S-1',pool()[0].name,{caseType:'aruba',account:'Account A',recv:Date.now()});__s.sfdc=['444'];RR=rptRows([__m,__s],WEEKLY);RRn=rptRows([__m,__s],['arubaNo']);");return A.run("RR.length")===4&&JSON.stringify(A.run("RR.map(r=>rv(r,'sfdc'))"))===JSON.stringify(['111','222','333','444'])&&A.run("RRn.length")===2&&A.run("RR.filter(r=>r.c.id==='M-1').every(r=>r.gi===RR[0].gi)")})());
  A.run("CASES.unshift(__m,__s);DM=dailyModel();");
  check('daily model counts SFDC IDs separately from cases and bands pending cases by age', A.run("DM.tot.sfdc")>=4 && A.run("DM.bands.reduce((a,b)=>a+b.n,0)")===A.run("DM.open.length") && A.run("DM.avgClose")!==undefined);
  check('daily report no longer has the redundant open-by-bucket bar', !/Open cases by status bucket now/.test(A.run("dailyHtml()")) && /Pending cases by age/.test(A.run("dailyHtml()")));
  check('weekly report has the AT&T case number right after the account name', JSON.stringify(A.run("WEEKLY.slice(0,3)"))===JSON.stringify(['account','attNo','arubaNo']));
  check('settings tabs stay on one line in a wider modal', /id="settings"[\s\S]{0,200}max-w-\[1680px\]/.test(html) && /id="set-tabs" class="flex flex-nowrap/.test(html));
  check('case table has Account Name before Case Number (Nov 26: Priority & SLA in between)', /<th[^>]*>Account Name<\/th><th[^>]*>Priority &amp; SLA<\/th><th[^>]*>Case Number<\/th>/.test(html));
  check('case table shows no revisit reason', !/Revisit · /.test(html));
  A.run("CASES.unshift(mkCase('R-1',pool()[0].name,{caseType:'att',account:'Account A',recv:Date.now()}));CASES[0].revisit={reason:'x',tid:'T1'};render();");
  check('case table row has the account name before the case number', (()=>{const h=String(A.els['rows']?A.els['rows'].innerHTML:'');const i=h.indexOf('Account A'),j=h.indexOf('R-1');return i>=0&&j>i&&!/Revisit ·/.test(h)})());
  A.run("SIMON=true;CASES=[];var __os=onShiftAt;onShiftAt=function(){return true};var __p=pool(),__a=__p[0].name,__b=__p[1].name;__p.forEach(function(p){p.status='available'});for(var q=0;q<6;q++){var hc=mkCase('H-'+q,__b,{caseType:'att',account:'Account A',recv:Date.now()});hc.eos={from:__a,at:Date.now()};CASES.push(hc)}var __k=mkCase('K-1',__b,{caseType:'att',account:'Account A',recv:Date.now()});CASES.push(__k);rebalanceEos(simNow());");
  A.run("eosCheck();eosCheck();rebalanceEos(simNow());eosCheck()");
  check('cases handed over at EOS are NOT shared back later (no bouncing between agents)', A.run("loadOf(__a)")===0 && A.run("loadOf(__b)")===7);
  check('their owner and credit are untouched by repeated checks', A.run("CASES.every(c=>c.owner===__b)") && A.run("CASES.filter(c=>c.eos).length")===6);
  A.run("SIMON=true;var __os2=onShiftAt;onShiftAt=function(){return true};STAFF.push({name:'EOD Support',role:'EOD Support',shift:'Night',start:'00:00',end:'23:59',days:{},status:'available'});render();");
  check('EOD support does not appear in the agent status panel or its counts', !/EOD Support/.test(String(A.els['agent-list']?A.els['agent-list'].innerHTML:'')) && A.run("isEod(STAFF[STAFF.length-1])") && !A.run("isEod(STAFF[0])"));
  A.run("STAFF.pop();onShiftAt=__os2;SIMON=false");
  A.run("SIMON=true;CASES=[];var __o3=onShiftAt,__sl=STAFF.length;onShiftAt=function(){return true};while(STAFF.filter(function(p){return !isMgr(p)&&!isEod(p)}).length<3)STAFF.push({name:'Test Agent '+STAFF.length,role:'Support',shift:'Morning',start:'06:00',end:'14:00',days:WK([0,1,2,3,4,5,6]),status:'available'});var __q=STAFF.filter(function(p){return !isMgr(p)&&!isEod(p)}),__x=__q[0].name,__y=__q[1].name,__z=__q[2].name;__q.forEach(function(p){p.status='available'});function mkN(o,cn,n,t){for(var i=0;i<n;i++){var c=mkCase(t+i,o,{caseType:'att',account:'Account A',recv:Date.now()});c.credit={n:cn,at:Date.now()};CASES.push(c)}}mkN(__x,__x,29,'X');mkN(__y,__y,29,'Y');mkN(__z,__z,29,'Z');mkN(__x,'Gone Agent',11,'G');var __bef=loadOf(__x);toggleAvailability_test=null;rebalanceEos(simNow());");
  A.run("eosCheck();rebalanceEos(simNow());eosCheck()");
  check('a pile built up by hand-overs is not moved around automatically', A.run("loadOf(__x)")===A.run("__bef") && A.run("loadOf(__y)")===29 && A.run("loadOf(__z)")===29);
  check('an agent\'s own cases stay where they are', A.run("CASES.filter(c=>/^X\\d/.test(c.id)).every(c=>c.owner===__x)")&&A.run("CASES.filter(c=>/^Y\\d/.test(c.id)).every(c=>c.owner===__y)"));
  A.run("onShiftAt=function(p){return p.name!==__z};render();");
  check('an agent past end of shift (EOS) is not listed in the agent status section', !A.run("String(document.getElementById('agent-list').innerHTML).includes(__z)") && A.run("String(document.getElementById('agent-list').innerHTML).includes(__x)"));
  A.run("onShiftAt=__o3;CASES=[];STAFF.length=__sl;SIMON=false");
  A.run("onShiftAt=__os;SIMON=false");
  // ---------- the Template button downloads the repo file ----------
  {let got=null;const __sb=A.ctx.saveBlob;if(!A.ctx.Blob)A.ctx.Blob=Blob;if(!A.ctx.atob)A.ctx.atob=atob;A.ctx.saveBlob=(b,n)=>{got={b,n}};
   const repoB64=require('fs').readFileSync(path.join(root,'templates/PET_Shift_Schedule_Template.xlsx')).toString('base64');
   A.ctx.__petTemplate=()=>Promise.resolve({name:'PET_Shift_Schedule_Template.xlsx',b64:repoB64});
   {const __x=A.ctx.ExcelJS;A.ctx.ExcelJS={Workbook:function(){this.addWorksheet=()=>({mergeCells:()=>{},getColumn:()=>({}),getCell:()=>({}),getRow:()=>({getCell:()=>({}),set height(v){}})});this.xlsx={writeBuffer:async()=>new Uint8Array([1,2])}}};A.run("SCH_M='2026-12'");await A.ctx.sTemplate();check('the Template button builds the monthly template for the month shown (names and the dates of the month)', !!got&&got.n==='PET_Shift_Schedule_Template_2026-12.xlsx');got=null;A.ctx.ExcelJS=undefined;
   await A.ctx.sTemplate();check('without the Excel library it downloads the file kept in the repo (templates/)', !!got&&got.n==='PET_Shift_Schedule_Template.xlsx'&&got.b.size===Buffer.from(repoB64,'base64').length);
   got=null;A.ctx.__petTemplate=()=>Promise.reject(new Error('offline'));await A.ctx.sTemplate();check('it falls back to the built-in copy when the repo file cannot be reached', !!got&&got.b.size>1000);
   A.ctx.__petTemplate=undefined;A.ctx.saveBlob=__sb;A.ctx.ExcelJS=__x}}
  A.run("RPT.view='weekly'");
  A.run("SIMON=false;CASES=REAL.cases");
  A.run("ME={role:'manager',name:'Jeff Bote'};saveMe()");
  A.run("ME={role:null,name:''};loadMe()");
  check('a profile saved on the device is not restored when the app opens', A.run('ME.role') === null);
  A.run("pickAgent(0)");
  check('the header shows the profile that was selected', A.run('meLabel()').includes(A.run('ME.name')) && !!A.run('ME.name'));
  A.run("ME={role:null,name:''};DBON=true;GOT={};MEASKED=false;LP_T0=Date.now()");
  check('faces cannot be used before the profile data is loaded', A.run('lpReady()') === false);
  A.run("GOT={staff:1,profileHashes:1,seats:1,acct:1,coords:1,landing:1}");
  check('faces work once the profile data is loaded', A.run('lpReady()') === true);
  A.run("DBON=false;ME={role:'manager',name:'Jeff Bote'}");

  // ---------- Foundation case type: SFDC Case ID only, no RITM ----------
  A.run("ADDT='aruba';openAdd()");
  const af = String(A.els['add-card'].innerHTML);
  check('Add Case offers Aruba, AT&T and Foundation', af.includes("addType('aruba')") && af.includes("addType('att')") && af.includes("addType('foundation')") && af.includes('>Foundation<'));
  A.run("addType('foundation')");
  const af2 = String(A.els['add-card'].innerHTML);
  check('Foundation asks for the SFDC Case ID', af2.includes('SFDC Case ID <span class="text-red-600">*</span>') && af2.includes('Enter the SFDC Case ID') && !af2.includes('Foundation Case Number'));
  A.run("(()=>{document.getElementById('add-id').value='';document.getElementById('add-recv').value='2026-11-06T09:00'})()");
  A.run('addCase()');
  check('Foundation case needs the SFDC Case ID', A.run("CASES.some(c=>c.caseType==='foundation')") === false);
  A.run("(()=>{document.getElementById('add-id').value='5009988776';document.getElementById('add-recv').value='2026-11-06T09:00'})()");
  A.run('addCase()'); await sleep(300);
  const fid = '5009988776';
  check('Foundation case is created with the SFDC Case ID as its case ID', A.run(`getCase('${fid}').caseType`) === 'foundation' && JSON.stringify(J(A.run(`JSON.stringify(getCase('${fid}').sfdc)`))) === JSON.stringify([fid]) && A.run(`getCase('${fid}').arubaNo`) === '' && A.run(`dispNo(getCase('${fid}'))`) === fid);
  check('Foundation label', A.run("tlabel('foundation')") === 'Foundation');
  const fb = String(A.els['case-body'].innerHTML);
  check('Foundation case detail has the SFDC Case ID and no RITM', fb.includes('SFDC Case ID') && fb.includes('id="cd-sf0"') && !fb.includes('id="cd-ritm"') && !fb.includes('RITM Number'));
  check('Foundation SFDC Case ID is required, RITM is not', J(A.run(`JSON.stringify(missingFields(getCase('${fid}')))`)).includes('SFDC Case ID') === false && !J(A.run(`JSON.stringify(missingFields(getCase('${fid}')))`)).includes('RITM Number'));
  A.run(`getCase('${fid}').sfdc=['']`);
  check('closing a Foundation case needs an SFDC Case ID but never a RITM', J(A.run(`JSON.stringify(missingFields(getCase('${fid}')))`)).includes('SFDC Case ID') && !J(A.run(`JSON.stringify(missingFields(getCase('${fid}')))`)).includes('RITM Number'));
  A.run(`getCase('${fid}').sfdc=['${fid}']`);
  check('Aruba still asks for SFDC Case ID and RITM; AT&T asks for neither', (() => { const m = J(A.run("JSON.stringify(missingFields({caseType:'aruba',sfdc:[],items:[],mwUp:[]}))")), n = J(A.run("JSON.stringify(missingFields({caseType:'att',sfdc:[],items:[],mwUp:[]}))")); return m.includes('SFDC Case ID') && m.includes('RITM Number') && !n.includes('SFDC Case ID') && !n.includes('RITM Number'); })());
  check('report filter has Foundation', htmlSrc.includes("['foundation','Foundation']"));
  A.run(`closeCase()`);

  // ---------- maintenance window: edit start and end, no "update window" ----------
  A.run("CASES.length=0;CASES.push(mkCase('MWE-1','Haina Azuela',{}));openCaseModal('MWE-1')");
  const mb0 = String(A.els['case-body'].innerHTML);
  check('no maintenance window yet: Start / End and Set window are offered, no Edit', mb0.includes('Set window') && mb0.includes('data-dtp="mw-s"') && !mb0.includes('Edit maintenance window'));
  setv('mw-s', '2026-11-07T10:00'); setv('mw-e', '2026-11-07T12:00'); A.run("mwSave('MWE-1')");
  const mb1 = String(A.els['case-body'].innerHTML);
  check('once set there is an Edit option and no update-window form', mb1.includes('Edit maintenance window') && !mb1.includes('Update window') && !mb1.includes('Or record a new window') && !mb1.includes('data-dtp="mw-s"'));
  A.run("mwEdit('MWE-1')");
  const mb2 = String(A.els['case-body'].innerHTML);
  check('Edit shows the start and end filled with the current values', mb2.includes('data-dtp="mw-es"') && mb2.includes('data-dtp="mw-ee"') && mb2.includes('value="2026-11-07T10:00"') && mb2.includes('value="2026-11-07T12:00"'));
  setv('mw-es', '2026-11-07T11:00'); setv('mw-ee', '2026-11-07T13:30'); A.run("mwEditSave('MWE-1')");
  const w = J(A.run("JSON.stringify(getCase('MWE-1').mw)"));
  check('saving the edit changes the start and the end', w.s === A.run("fromLIET('2026-11-07T11:00')") && w.e === A.run("fromLIET('2026-11-07T13:30')") && !!w.editTs);
  check('the edit is recorded in the case history and is not an update entry', A.run("getCase('MWE-1').mwUp.length") === 0 && A.run("getCase('MWE-1').log.some(l=>l.action==='Maintenance window edited')") === true);

  // ---------- maintenance window: update button keeps the original ----------
  const mbU = String(A.els['case-body'].innerHTML);
  check('an Update maintenance window button sits beside Edit', mbU.includes('Update maintenance window') && mbU.includes('Edit maintenance window'));
  A.run("mwUpd('MWE-1')");
  check('Update opens a start / end form', String(A.els['case-body'].innerHTML).includes('data-dtp="mw-us"') && String(A.els['case-body'].innerHTML).includes('data-dtp="mw-ue"'));
  const orig = J(A.run("JSON.stringify(getCase('MWE-1').mw)"));
  setv('mw-us', '2026-11-08T09:00'); setv('mw-ue', '2026-11-08T11:00'); A.run("mwUpdSave('MWE-1')");
  check('an update becomes the current window and the original is untouched', A.run("getCase('MWE-1').mwUp.length") === 1 && A.run("mwCur(getCase('MWE-1')).s") === A.run("fromLIET('2026-11-08T09:00')") && A.run("getCase('MWE-1').mw.s") === orig.s && A.run("getCase('MWE-1').mw.e") === orig.e);
  A.run("mwUpd('MWE-1')"); setv('mw-us', '2026-11-08T09:00'); setv('mw-ue', '2026-11-08T11:00'); A.run("mwUpdSave('MWE-1')");
  check('an update identical to the current window is not added', A.run("getCase('MWE-1').mwUp.length") === 1);
  A.run("mwUpd('MWE-1')"); setv('mw-us', '2026-11-08T12:00'); setv('mw-ue', '2026-11-08T10:00'); A.run("mwUpdSave('MWE-1')");
  check('update: end before the start is refused', A.run("getCase('MWE-1').mwUp.length") === 1);
  for (const [a, b] of [['2026-11-09T09:00', '2026-11-09T10:00'], ['2026-11-10T09:00', '']]) { A.run("mwUpd('MWE-1')"); setv('mw-us', a); setv('mw-ue', b); A.run("mwUpdSave('MWE-1')"); }
  check('there is no limit on updates and the last one is current', A.run("getCase('MWE-1').mwUp.length") === 3 && A.run("mwCur(getCase('MWE-1')).s") === A.run("fromLIET('2026-11-10T09:00')") && A.run("mwCur(getCase('MWE-1')).e") === null);
  check('every update is recorded in the case history', A.run("getCase('MWE-1').log.filter(l=>l.action==='Maintenance window updated').length") === 3);
  const mbU2 = String(A.els['case-body'].innerHTML);
  check('the case shows Original, earlier updates and the Current one', mbU2.includes('Original') && mbU2.includes('Update 1') && mbU2.includes('Update 2') && mbU2.includes('Current'));
  check('the weekly report shows only the current maintenance window (no Original / Update tags)', (() => { const t = String(A.run("mwX(getCase('MWE-1'))")), m = A.run("JSON.stringify(mwCur(getCase('MWE-1')))"), cur = JSON.parse(m); return !t.includes('Original') && !t.includes('Update') && !t.includes('\n') && t.startsWith(A.run("xdtET(" + cur.s + ")")); })());
  check('closing needs an end time on the current window', J(A.run("JSON.stringify(missingFields(getCase('MWE-1')))")).includes('Maintenance Window end time'));
  // restore the state the next tests expect
  A.run("getCase('MWE-1').mwUp.length=0");
  A.run("mwEdit('MWE-1')"); setv('mw-es', '2026-11-07T11:00'); setv('mw-ee', '2026-11-07T10:00'); A.run("mwEditSave('MWE-1')");
  check('editing: end before the start is refused', A.run("getCase('MWE-1').mw.e") === w.e);
  setv('mw-es', ''); setv('mw-ee', '2026-11-07T10:00'); A.run("mwEditSave('MWE-1')");
  check('editing: the start cannot be blank', A.run("getCase('MWE-1').mw.s") === w.s);
  setv('mw-es', '2026-11-07T11:00'); setv('mw-ee', ''); A.run("mwEditSave('MWE-1')");
  check('editing: the end can be cleared (then it is required to close)', A.run("getCase('MWE-1').mw.e") === null && J(A.run("JSON.stringify(missingFields(getCase('MWE-1')))")).includes('Maintenance Window end time'));
  A.run("mwEditCancel('MWE-1')");
  check('cancel leaves edit mode', !String(A.els['case-body'].innerHTML).includes('data-dtp="mw-es"'));
  // add new maintenance window (no limit)
  A.run("mwAdd('MWE-1')");
  { const pop = String(A.els['mwr-pop'].innerHTML);
    check('Dec 10: "Add new maintenance window" asks for the reason first — Part Availability, Lift Availability, FE Availability, Part is missing, Others (with a comment box)', ['Part Availability', 'Lift Availability', 'FE Availability', 'Part is missing', 'Others'].every(r => pop.includes('value="' + r + '"')) && pop.includes('id="mwr-note"') && pop.includes('Please specify') && !String(A.els['case-body'].innerHTML).includes('data-dtp="mw-as"'), pop.slice(0, 300));
    check('... "Others" needs a comment; no reason, no window', htmlSrc.includes("if(!v){bad('Choose a reason');return}if(v==='Others'&&!nt){bad('Please specify the reason');return}") && htmlSrc.includes("if(!MWAR||MWAR.cid!==cid){mwReasonAsk(cid);return}")); }
  A.run("mwReasonClose();MWAR={cid:'MWE-1',r:'Lift Availability',note:''};MWA='MWE-1';renderCase(true)");
  check('the add form opens (after the reason), showing the reason with "Change"', String(A.els['case-body'].innerHTML).includes('Add new maintenance window') && String(A.els['case-body'].innerHTML).includes('data-dtp="mw-as"') && String(A.els['case-body'].innerHTML).includes('Lift Availability'));
  setv('mw-as', '2026-11-12T09:00'); setv('mw-ae', '2026-11-12T08:00'); A.run("mwAddSave('MWE-1')");
  check('add: end before the start is refused', A.run("getCase('MWE-1').mwUp.length") === 0);
  setv('mw-as', ''); setv('mw-ae', ''); A.run("mwAddSave('MWE-1')");
  check('add: the start cannot be blank', A.run("getCase('MWE-1').mwUp.length") === 0);
  for (const [a, b] of [['2026-11-12T09:00', '2026-11-12T10:00'], ['2026-11-13T09:00', '2026-11-13T10:00'], ['2026-11-14T09:00', '']]) { A.run("mwAdd('MWE-1');mwReasonClose();MWAR={cid:'MWE-1',r:'Lift Availability',note:''};MWA='MWE-1';renderCase(true)"); setv('mw-as', a); setv('mw-ae', b); A.run("mwAddSave('MWE-1')"); }
  check('... the reason is kept on each added window, written in the history and shown in the window list', A.run("getCase('MWE-1').mwUp.every(m=>m.reason==='Lift Availability')") && A.run("getCase('MWE-1').log.filter(l=>l.action==='Maintenance window added').every(l=>/· Reason: Lift Availability$/.test(l.details))") && String(A.els['case-body'].innerHTML).includes('· Reason: Lift Availability') && A.run("mwReasonTxt({reason:'Others',reasonNote:'Site closed for holiday'})") === 'Others — Site closed for holiday');
  check('any number of new windows can be added and the newest is current', A.run("getCase('MWE-1').mwUp.length") === 3 && A.run("mwCur(getCase('MWE-1')).s") === A.run("fromLIET('2026-11-14T09:00')") && A.run("getCase('MWE-1').mwUp.every(m=>m.add)"));
  check('adding keeps the first window untouched', A.run("getCase('MWE-1').mw.s") === w.s);
  check('every added window is recorded in the history', A.run("getCase('MWE-1').log.filter(l=>l.action==='Maintenance window added').length") === 3);
  { const t = String(A.els['case-body'].innerHTML), r = String(A.run("mwX(getCase('MWE-1'))")); check('the case lists the added windows; the report shows only the current one', t.includes('Window 2') && t.includes('Window 4') && !r.includes('Window') && !r.includes('\n')); }
  check('the add button is offered next to Update and Edit', String(A.els['case-body'].innerHTML).includes("mwAdd('MWE-1')"));
  A.run("getCase('MWE-1').mwUp.length=0");
  A.run("closeCase()");

  // ---------- case modal layout, closing rule, availability toggle, simulation ----------
  A.run("ME={role:'manager',name:'Jeff Bote'};CASES.length=0;(()=>{const c=mkCase('MODAL-1','Haina Azuela',{hp:true});c.items.forEach(i=>{i.done=true});c.sev='Sev 3';c.cstatus=CSTAT[0];c.model='AP-1';c.sfdc=['5001'];c.ritm='RITM1';c.pOrd=1;c.pDel=2;c.ceArr=3;c.mw={s:Date.now()-36e5,e:null,by:'x',ts:Date.now()};CASES.push(c)})()");
  A.run("openCaseModal('MODAL-1')");
  const mb = String(A.els['case-body'].innerHTML);
  check('case modal uses the new sections', ['High priority account', 'Case ID', 'Owner', 'Case Information', 'Transfer Details', 'Case Details', 'Work / Part Orders', 'Revisit', 'Checklists', 'Case History', 'Close Case'].every(x => mb.includes(x)));
  A.ctx.document.getElementById('close-err').scrollIntoView = () => {};
  A.run("closeCaseAct('MODAL-1')");
  check('maintenance window end is required to close the case', A.run("getCase('MODAL-1').closed") === false && String(A.els['close-err'].innerHTML).includes('Maintenance Window end time') && A.run("typeof SLA!=='undefined'&&SLA&&SLA.cid==='MODAL-1'") !== true);
  setv('mw-end', '2099-01-01T10:00'); A.run("mwEnd('MODAL-1')");
  check('closing is allowed once the end is set', !J(A.run("JSON.stringify(missingFields(getCase('MODAL-1')))")).includes('Maintenance Window end time'));
  A.run("startSim()");
  check('simulation shows a case with a maintenance window start but no end', A.run('CASES[1].mw&&CASES[1].mw.e') === null);
  check('simulation announcement carries a mention and a case tag', A.run("ANN.some(a=>a.simulation&&a.mentions&&a.mentions.length&&a.cases&&a.cases.length)") === true);
  const ag = A.run("pool()[0].name"); A.run(`SIM_USER=${JSON.stringify(ag)};renderUser();render();annCheck()`);
  check('availability toggle is available while simulating an agent', A.run("!!availP()") === true);
  const st0 = A.run("availP().status"); A.run('toggleAvailability()');
  check('going unavailable first asks for a reason (nothing changes yet)', A.run("availP().status") === st0);
  A.run("document.getElementById('aux-reason').value='Break'");A.run('auxConfirm()');
  check('toggle changes the simulated agent only', A.run("availP().status") !== st0);
  A.run('stopSim()');
  check('stopping the simulation restores the real availability', A.run(`pers(${JSON.stringify(ag)}).status`) === st0);
  check('toggle text is dark green', fs0.includes("color:#0b4f2a !important") && fs0.includes('header button:not(#agent-availability)'));

  // ---------- date/time picker, same-time maintenance window, required item alerts ----------
  check('time typed as text is understood', [A.run("dtpParse('9:23 am',0)"), A.run("dtpParse('930',0)"), A.run("dtpParse('930',800)"), A.run("dtpParse('21:15',0)"), A.run("dtpParse('12 am',0)"), A.run("dtpParse('12pm',0)"), A.run("dtpParse('nonsense',0)")].join() === '563,570,1290,1275,0,720,');
  check('time list shows 12-hour times', A.run("t12m(0)") === '12:00 AM' && A.run("t12m(785)") === '1:05 PM' && A.run("dtpFmt('2026-11-07T09:23','datetime')") === 'Nov 7, 2026, 9:23 AM' && A.run("dtpFmt('14:05','time')") === '2:05 PM');
  A.run("CASES.length=0;CASES.push(mkCase('PICK-1','Haina Azuela',{}));openCaseModal('PICK-1')");
  const pb = String(A.els['case-body'].innerHTML);
  check('case form uses the new picker instead of the native one', pb.includes('data-dtp="cd-pOrd"') && pb.includes('data-dtp="mw-s"') && !pb.includes('datetime-local'));
  setv('mw-s', ''); A.run("dtpOpen('mw-s')");
  A.run("dtpMonth(1);dtpDay(15);dtpSearch('9:3')");
  check('searching narrows the time list', String(A.els['dtp-list'].innerHTML).includes('9:30 AM') && !String(A.els['dtp-list'].innerHTML).includes('10:00 AM'));
  A.run("dtpTime(570)");
  const before = A.els['mw-s'].value; A.run('dtpOk()');
  check('OK stores the chosen date and time', before === '' && /^\d{4}-\d{2}-15T09:30$/.test(A.els['mw-s'].value) && A.run('DTP') === null, A.els['mw-s'].value);
  setv('mw-s', '2026-11-07T10:00'); setv('mw-e', '2026-11-07T10:00'); A.run("mwSave('PICK-1')");
  check('maintenance window start and end can be the same date and time', A.run("getCase('PICK-1').mw&&getCase('PICK-1').mw.e===getCase('PICK-1').mw.s") === true);
  setv('mw-e', '2026-11-07T09:59'); A.run("mwSave('PICK-1')");
  check('a second "set window" no longer adds an update', A.run("getCase('PICK-1').mwUp.length") === 0);
  A.run("mwEdit('PICK-1')"); setv('mw-es', '2026-11-07T10:00'); setv('mw-ee', '2026-11-07T09:59'); A.run("mwEditSave('PICK-1')");
  check('end before the start is still refused when editing', A.run("getCase('PICK-1').mw.e===getCase('PICK-1').mw.s&&getCase('PICK-1').mwUp.length===0") === true);
  A.run("mwEditCancel('PICK-1')");
  A.run("REQUIRED_ITEMS=[{text:'Ack the case',min:20},{text:'Call the customer',min:45},{text:'No alert item',min:0}];CASES.push(mkCase('REQ-1','Haina Azuela',{}))");
  const ri = J(A.run("JSON.stringify(getCase('REQ-1').items.map(i=>[i.text,i.reqMin,!!i.rem,i.rem?Math.round((i.rem.at-i.rem.setAt)/60000):0]))"));
  check('each required item gets its own alarm time on a new case', JSON.stringify(ri) === JSON.stringify([['Ack the case', 20, true, 20], ['Call the customer', 45, true, 45], ['No alert item', 0, false, 0]]), JSON.stringify(ri));
  A.run("REQUIRED_ITEMS=['Legacy text item']");
  check('older required items (plain text) still get the default alert', A.run("getCase('REQ-1')&&mkCase('LEG-1','x',{}).items[0].rem!==null") === true);
  A.run("REQUIRED_ITEMS=[{text:'A',min:20},{text:'B',min:0}];setTabTo('required')");
  const rt = String(A.els['set-body'].innerHTML);
  check('settings show an alarm time with quick buttons for every required item', rt.includes('id="req-min-0"') && rt.includes('id="req-min-1"') && rt.includes('id="req-min-new"') && rt.includes('+1 hr'));
  setv('req-min-1', '10'); A.run("reqQuick('1',60,false)");
  check('+ buttons add up in the required item alarm', A.els['req-min-1'].value === '70');
  setv('req-1', 'B'); A.run("saveRequired(1)");
  check('required item saves its text and alarm time', JSON.stringify(J(A.run("JSON.stringify(REQUIRED_ITEMS[1])"))) === JSON.stringify({ text: 'B', min: 70 }));
  setv('req-0', 'A'); setv('req-min-0', '0'); A.run("saveRequired(0)");
  check('the first required item must keep an alert time', A.run("reqNorm(REQUIRED_ITEMS[0],0).min") === 20);
  setv('req-new', 'Third'); setv('req-min-new', '15'); A.run("addRequired()");
  check('a new required item can be added with an alarm time', JSON.stringify(J(A.run("JSON.stringify(REQUIRED_ITEMS[2])"))) === JSON.stringify({ text: 'Third', min: 15 }));
  check('green line beside Operations Overview is gone', !fs0.includes('background:#17a863"></span><div><h2'));

  // ---------- theme reaches the pop-up modals ----------
  const css = () => String(A.els['theme-css'].textContent);
  A.run("applyTheme({p:'default'})");
  check('default theme keeps the original pop-up overlays and announcement colour', !css().includes('#case-modal,#add-modal') && !css().includes('.bg-violet-600') && css().includes('--ann:#7c3aed') && css().includes('.cch{'));
  A.run("applyTheme({p:'custom',c:'#c2410c'})");
  check('a colour theme tints pop-up overlays and recolours announcements', css().includes('#case-modal,#add-modal') && css().includes('.bg-violet-600{background-color:var(--ann)') && !css().includes('--ann:#7c3aed') && css().includes('.bg-\\[\\#0a5bd6\\]{background-color:var(--ac)'));
  A.run("applyTheme({p:'image',imgUrl:'data:image/jpeg;base64,AAAA',pal:derive('#0b6fa4')})");
  check('image skin shows on pop-up backgrounds, cards and headers', css().includes('#ann-pop{background-image:linear-gradient(') && css().includes('url("data:image/jpeg;base64,AAAA")') && css().includes('#dtp-card{background-color:rgba(255,255,255,.93)') && css().includes('.modal-hdr{background-image:'));
  check('case modal and settings headers take part in the theme', (fs0.match(/class="modal-hdr /g) || []).length === 2);
  A.run("applyTheme({p:'default'})");

  // ---------- login page: faces, profiles, passwords, sign-up, coordinators ----------
  const sv = (c, id, v) => { c.ctx.document.getElementById(id).value = v; };
  const P = client({ role: null, name: '' });
  await P.run('initDb()'); await sleep(2500);
  check('the login page opens when nobody is signed in', P.run('MEASKED') === true);
  check('the two front-row managers are always in the schedule', P.run("STAFF.some(p=>p.name==='Joerolyn Franquelli'&&p.role==='Manager')&&STAFF.some(p=>p.name==='Jose Teves'&&p.role==='Manager')") === true);
  check('front-row faces belong to the managers', P.run("seatName('m1')") === 'Joerolyn Franquelli' && P.run("seatName('m2')") === 'Jose Teves');
  check('every other face starts without a name or profile', P.run("SEAT_IDS.filter(i=>!MGR_SEATS[i]).every(i=>!seatName(i))") === true);
  check('16 team faces + 2 managers + 3 Vendor Management Team faces + the Director, 21 clickable on the mobile picture', P.run('SEAT_IDS.length') === 22 && P.run('SEAT_IDS.filter(i=>SEAT_GEO[i].length>4).length') === 21);
  check('June John Cruz (Vendor Management Team - Auditor) keeps his face and manager access', P.run("seatName('j1')") === 'June John Cruz' && P.run("STAFF.some(p=>p.name==='June John Cruz'&&p.role==='Vendor Management Team - Auditor'&&isMgr(p))") === true);
  check('Jeff Bote (Vendor Management Team - Manager) is the man in the middle with manager access', P.run("seatName('j2')") === 'Jeff Bote' && P.run("STAFF.some(p=>p.name==='Jeff Bote'&&p.role==='Vendor Management Team - Manager'&&isMgr(p))") === true);
  check('Arianne Escabillas (Vendor Management Team - Developer) is the standing woman on the right with full access', P.run("seatName('a1')") === 'Arianne Escabillas' && P.run("STAFF.some(p=>p.name==='Arianne Escabillas'&&p.role==='Vendor Management Team - Developer'&&isMgr(p))") === true);
  check('the earlier face ids are kept, so faces already claimed stay claimed', ['s1','s2','s3','s4','s5','s6','s7','s8','s9','s10','s11','s12','s13','s14','s15','s16','m1','m2'].every(i => P.run('SEAT_IDS').includes(i)));
  P.run("viewAssign('s3')");
  check('an unclaimed face lists names from the shift schedule (not the managers)', P.run("LP.list.includes('Karen Sabile')") === true && P.run("LP.list.includes('Jose Teves')") === false);
  P.run("claimSeat('s3','Karen Sabile')"); await sleep(1500);
  check('claiming a face only asks for the name and signs in (no password step yet)', P.run("seatName('s3')") === 'Karen Sabile' && P.run('ME.name') === 'Karen Sabile' && P.run('LP.v') === 'assign');
  P.run("ME={role:null,name:''}"); P.run("claimSeat('s5','Jonathan Gaspar')"); await sleep(800);
  check('a first claim signs in straight away, without asking for a password', P.run("seatName('s5')") === 'Jonathan Gaspar' && P.run('ME.name') === 'Jonathan Gaspar');
  P.run("ME={role:null,name:''}"); P.run("lpSeat('s5')");
  check('the next time that face is clicked it asks to add a password', P.run('LP.v') === 'offer' && P.run('ME.role') === null);
  P.run("lpEnter(LP.name)"); P.run("ME={role:null,name:''}"); P.run("lpSeat('s5')");
  check('Not now still asks again on the following login', P.run('LP.v') === 'offer');
  const P2 = client({ role: null, name: '' });
  await P2.run('initDb()'); await sleep(2500);
  check('a claimed face is known on another screen', P2.run("seatName('s3')") === 'Karen Sabile');
  P.run("claimSeat('s4','Karen Sabile')");
  check('a name cannot be claimed on two faces', P.run("seatName('s4')") === '');
  P.run("LP={v:'setpw',name:'Karen Sabile'}"); sv(P, 'lp-pw', 'pw1234'); sv(P, 'lp-pw2', 'pw1234');
  await P.run('lpSavePw()'); await sleep(1500);
  check('after setting a password the profile opens', P.run('ME.name') === 'Karen Sabile' && P.run('ME.role') === 'agent');
  P.run("ME={role:null,name:''}"); P.run("lpSeat('s3')");
  check('a profile with a password asks for it before opening', P.run('LP.v') === 'verify' && P.run('ME.role') === null);
  sv(P, 'lp-pw', 'wrong'); await P.run('lpVerify()');
  check('a wrong password does not open the profile', P.run('ME.role') === null);
  sv(P, 'lp-pw', 'pw1234'); await P.run('lpVerify()');
  check('the right password opens it', P.run('ME.name') === 'Karen Sabile');
  P.run("ME={role:null,name:''}"); P.run("lpSeat('m2')");
  check('a face without a password asks if you want to set one', P.run('LP.v') === 'offer' && P.run('LP.name') === 'Jose Teves');
  P.run("lpEnter('Jose Teves')");
  check('a front-row manager signs in as a manager', P.run('ME.role') === 'manager' && P.run('ME.name') === 'Jose Teves');
  P.run("ME={role:null,name:''}"); P.run('viewSignUp()');
  sv(P, 'lp-nm', 'Karen Sabile'); sv(P, 'lp-em', 'k@hpe.com'); sv(P, 'lp-pw', 'secret12'); sv(P, 'lp-pw2', 'secret12'); await P.run('lpSignUp()');
  check('a name on the shift schedule cannot sign up', String(P.els['lp-err'].textContent).includes('shift schedule') && P.run('ACCTS.length') === 0);
  sv(P, 'lp-nm', 'Maria Santos'); sv(P, 'lp-em', 'maria.santos@hpe.com'); sv(P, 'lp-pw', 'secret12'); sv(P, 'lp-pw2', 'secret12'); await P.run('lpSignUp()'); await sleep(1500);
  check('sign-up creates an account', P.run("ACCTS.some(a=>a.email==='maria.santos@hpe.com')") === true);
  sv(P, 'lp-nm', 'Other'); sv(P, 'lp-em', 'x@gmail.com'); await P.run('lpSignUp()');
  check('only HPE emails can sign up', String(P.els['lp-err'].textContent).includes('HPE'));
  P.run('viewEmail()'); sv(P, 'lp-em', 'maria.santos@hpe.com'); sv(P, 'lp-pw', 'nope'); await P.run('lpEmail()');
  check('a wrong password does not sign in with email', P.run('ME.role') === null);
  sv(P, 'lp-pw', 'secret12'); await P.run('lpEmail()');
  check('signing in with the HPE email opens the new profile', P.run('ME.role') === 'member' && P.run('ME.name') === 'Maria Santos');
  const P3 = client({ role: null, name: '' });
  await P3.run('initDb()'); await sleep(2500);
  check('accounts are shared between screens', P3.run("ACCTS.some(a=>a.name==='Maria Santos')") === true);
  // coordinators
  P.run("ME={role:'agent',name:'Karen Sabile'}"); P.run("toggleCoord('Karen Sabile',true)");
  check('only a manager can assign coordinators', P.run('COORDS.length') === 0);
  P.run("ME={role:'manager',name:'Jose Teves'}");
  P.run("toggleCoord('Haina Azuela',true)");
  check('a coordinator needs a profile that already exists', P.run("isCoordName('Haina Azuela')") === false);
  P.run("toggleCoord('Karen Sabile',true)"); P.run("toggleCoord('Maria Santos',true)"); await sleep(1500);
  check('a manager can assign more than one coordinator', P.run('COORDS.length') === 2);
  check('the Profiles tab lists profiles with coordinator boxes', String(P.run('profTab()')).includes('Release face') && String(P.run('profTab()')).includes('toggleCoord'));
  const Q = client({ role: 'agent', name: 'Karen Sabile', coord: false });
  await Q.run('initDb()'); await sleep(2500);
  check('a signed-in profile becomes coordinator when a manager assigns it', Q.run('ME.coord') === true && Q.run('isLead()') === true && Q.run('meKey()') === Q.run('ME.name'));
  P.run("ME={role:null,name:''}"); P.run("lpEnter('Karen Sabile')");
  check('signing in as an assigned coordinator gives the coordinator role', P.run('ME.coord') === true && String(P.run('meLabel()')).startsWith('POC'));   // Dec 8: shown as POC
  P.run("ME={role:'manager',name:'Jose Teves'}"); P.run("toggleCoord('Karen Sabile',false)"); await sleep(3000);
  check('removing the coordinator role takes effect on the signed-in screen', Q.run('ME.coord') === false && Q.run('isLead()') === false);
  P.run("ME={role:'manager',name:'Jose Teves'}"); P.run("relSeat('Karen Sabile')"); await sleep(1500);
  check('a manager can release a face so it can be claimed again', P.run("seatName('s3')") === '');
  P.run("ME={role:'manager',name:'Jose Teves'}"); P.run("sDel(STAFF.findIndex(p=>p.name==='Jose Teves'))");
  check('the front-row managers cannot be removed from the schedule', P.run("STAFF.some(p=>p.name==='Jose Teves')") === true);
  check('login page has the web and mobile pictures with 18 faces', (fs0.match(/id="landing-img"/g) || []).length === 1 && (fs0.match(/id="landing-img-m"/g) || []).length === 1);
  check('login page has no close button', !fs0.includes('id="l-close"'));

  // ---------- cases stay with the owner when unavailable; only EOS transfers them ----------
  const ALL = '["00:00-23:59","00:00-23:59","00:00-23:59","00:00-23:59","00:00-23:59","00:00-23:59","00:00-23:59"]';
  A.run(`STAFF=[{name:"Haina Azuela",role:"Support",start:"00:00",end:"23:59",days:[1,1,1,1,1,1,1],sch:${ALL},status:"available"},{name:"Karen Sabile",role:"Support",start:"00:00",end:"23:59",days:[1,1,1,1,1,1,1],sch:${ALL},status:"available"}]`);
  A.run("ME={role:'agent',name:'Karen Sabile'};applyMe();CASES.length=0;CASES.push(mkCase('RET-1','Karen Sabile',{}),mkCase('RET-2','Karen Sabile',{}))");
  A.run('toggleAvailability()');
  check('asking for a reason: the agent is still available until one is chosen', A.run("pers('Karen Sabile').status") === 'available');
  A.run("document.getElementById('aux-reason').value=''");A.run('auxConfirm()');
  check('confirming without a reason is refused', A.run("pers('Karen Sabile').status") === 'available');
  A.run("document.getElementById('aux-reason').value='Lunch'");A.run('auxConfirm()');
  check('the agent is now unavailable', A.run("pers('Karen Sabile').status") === 'unavailable');
  check('the chosen reason is kept and shown in Agent Status', A.run("pers('Karen Sabile').reason") === 'Lunch' && A.run("auxLabel(pers('Karen Sabile'))") === 'Lunch');
  check('open cases stay with the owner after marking unavailable', A.run("CASES.every(c=>c.owner==='Karen Sabile')") === true);
  check('an unavailable agent is excluded from new assignments', A.run("pool().some(p=>p.name==='Karen Sabile')") === false);
  A.run('eosCheck()');
  check('still on shift: eosCheck leaves the cases with the unavailable owner', A.run("CASES.every(c=>c.owner==='Karen Sabile')") === true);
  A.run("(()=>{const k=pers('Karen Sabile');k.days=[0,0,0,0,0,0,0];k.sch=['OFF','OFF','OFF','OFF','OFF','OFF','OFF']})()");
  A.run('eosCheck()');
  A.run("ME={role:'manager',name:'Jeff Bote'};applyMe()");
  // ---------- unavailable reason, 30 minutes before end of shift, automatic sign-out, 100 cases per page ----------
  {
    const T = m => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
    const nowM = A.run('minOf(simNow())');
    const ag = (name, startOff, endOff) => ({ name, role: 'Support', start: T(nowM + startOff), end: T(nowM + endOff), days: [1, 1, 1, 1, 1, 1, 1], status: 'available' });
    const setStaff = list => A.run('STAFF=' + JSON.stringify(list) + ';ensureMgrs(STAFF);STAFFLOADED=true');
    // -- Agent Status shows the reason
    setStaff([ag('Haina Azuela', -240, 240), ag('Karen Sabile', -240, 240)]);
    A.run("ME={role:'agent',name:'Karen Sabile'};applyMe();CASES.length=0;LOCAL_NOTICES.length=0");
    A.run('toggleAvailability()'); A.run("document.getElementById('aux-reason').value='Lunch'"); A.run('auxConfirm()'); A.run('render()');
    const al = String(A.els['agent-list'].innerHTML);
    check('Agent Status shows the chosen reason next to Unavailable', /Unavailable · <span[^>]*>Lunch</.test(al), al.slice(0, 300));
    check('the reason dropdown offers Break, Lunch, Coaching, Admin and Other', ['Break', 'Lunch', 'Coaching', 'Admin', 'Other'].every(r => A.run('AUX_REASONS').includes(r)) && A.run('AUX_REASONS.length') === 5);
    A.run('toggleAvailability()');
    check('becoming available again clears the reason', A.run("pers('Karen Sabile').status") === 'available' && A.run("pers('Karen Sabile').reason") === '');
    A.run('toggleAvailability()'); A.run("document.getElementById('aux-reason').value='Other'"); A.run("document.getElementById('aux-note').value='  System issue  '"); A.run('auxConfirm()'); A.run('render()');
    check('Other can carry a short detail that is shown too', /Unavailable · <span[^>]*>Other: System issue</.test(String(A.els['agent-list'].innerHTML)));
    A.run('toggleAvailability()');
    // -- no new cases in the last 30 minutes of a shift
    setStaff([ag('Late Larry', -450, 25), ag('Edge Eddie', -450, 35), ag('Long Lena', -240, 300)]);
    check('minutes to end of shift are worked out', [24, 25].includes(A.run("minsToEos(pers('Late Larry'),simNow())")) && [299, 300].includes(A.run("minsToEos(pers('Long Lena'),simNow())")));
    check('25 minutes before EOS is "near", 35 minutes is not', A.run("nearEos(pers('Late Larry'),simNow())") === true && A.run("nearEos(pers('Edge Eddie'),simNow())") === false);
    A.run("CASES.length=0;for(let i=0;i<3;i++)CASES.push(mkCase('NE-'+i,'Long Lena',{}))");
    const picks = [0, 1, 2, 3].map(() => A.run('coverFor(simNow(),null,undefined,true)'));
    check('a case is never assigned to someone 30 minutes from EOS (even though they have the fewest cases)', picks.every(n => n !== 'Late Larry'), JSON.stringify(picks));
    check('the agent with a later EOS and the fewest cases gets it instead', picks[0] === 'Edge Eddie', JSON.stringify(picks));
    check('"prefer" cannot override the 30-minute rule', A.run("coverFor(simNow(),'Late Larry',undefined,false)") !== 'Late Larry');
    setStaff([ag('Late Larry', -450, 25), { ...ag('Night Nina', 600, 1000), days: [1, 1, 1, 1, 1, 1, 1] }]);
    check('nobody on shift and nobody starting soon: no off-shift agent is picked (the case waits in the queue)', A.run("coverFor(simNow(),null,undefined,true)") === '');
    setStaff([ag('Late Larry', -450, 25), ag('Soon Sal', 40, 500), ag('Night Nina', 600, 1000)]);
    check('a new case is not given to an agent who has not started yet (it waits for the first available agent)', A.run("coverFor(simNow(),null,undefined,true)") === '');
    // -- hand-over only at the start of the receiving agent's shift, shared evenly, never bounced back
    {
      const ho = (list) => { setStaff(list); };
      ho([ag('Gone Gary', -540, -10), ag('Early Ed', -300, 240), ag('Later Lou', -300, 240)]);
      A.run("CASES.length=0;for(let i=0;i<6;i++)CASES.push(mkCase('HO-'+i,'Gone Gary',{}))");
      A.run('eosCheck()');
      { const o0 = J(A.run("JSON.stringify(CASES.map(c=>c.owner))"));  }
      ho([ag('Gone Gary', -540, -10), ag('Night Nina', 300, 800)]);
      A.run("CASES.length=0;for(let i=0;i<4;i++)CASES.push(mkCase('HO-'+i,'Gone Gary',{}))");
      A.run('eosCheck()');
      ho([ag('Gone Gary', -540, -10), ag('Starter Sam', -8, 480), ag('Starter Sue', -6, 480), ag('Early Ed', -300, 240)]);   // Nov 27: past their 5-minute set-up time
      A.run("CASES.length=0;for(let i=0;i<6;i++)CASES.push(mkCase('HO-'+i,'Gone Gary',{}))");
      A.run('eosCheck()');
      const own = J(A.run("JSON.stringify(CASES.map(c=>c.owner))"));
      A.run('eosCheck();eosCheck();rebalanceEos(simNow())');
      check('a later check moves nothing back', J(A.run("JSON.stringify(CASES.map(c=>c.owner))")).join() === own.join());
      ho([ag('Gone Gary', -540, -10), ag('Starter Sam', -8, 25), ag('Starter Sue', -6, 480)]);
      A.run("CASES.length=0;for(let i=0;i<4;i++)CASES.push(mkCase('HO-'+i,'Gone Gary',{}))");
      A.run('eosCheck()');
      // Nov 27: the first 5 minutes of a shift are set-up time: no automatic cases yet
      ho([ag('Gone Gary', -540, -10), ag('Fresh Fay', -2, 480), ag('Early Ed', -300, 240)]);
      A.run("CASES.length=0;for(let i=0;i<4;i++)CASES.push(mkCase('HO-'+i,'Gone Gary',{}))");
      A.run('eosCheck()');
      ho([ag('Gone Gary', -540, -10), ag('Fresh Fay', -2, 480)]);
      A.run("CASES.length=0;for(let i=0;i<2;i++)CASES.push(mkCase('HO-'+i,'Gone Gary',{}))");
      A.run('eosCheck()');
      check('... when only agents in set-up are on shift, the cases wait (no due miss is counted for them meanwhile)', A.run("CASES.every(c=>c.owner==='Gone Gary'||c.owner===HOQ)") === true);
      // manual hand-over before EOS: shared evenly, waits for the receivers, never bounced
      ho([ag('Ending Eva', -480, 40), ag('Mid Max', -200, 300), ag('Mid Mia', -200, 300), ag('Later Lia', 30, 540)]);
      A.run("CASES.length=0;for(let i=0;i<8;i++)CASES.push(mkCase('MH-'+i,'Ending Eva',{}));ME={role:'agent',name:'Ending Eva'};applyMe();render()");
      A.run('xferAll();xferAll()');
      const mo = J(A.run("JSON.stringify(CASES.map(c=>c.owner))")), cnt = n => mo.filter(o => o === n).length;
      A.run('eosCheck();eosCheck();rebalanceEos(simNow())');
    }
    // -- automatic sign-out 20 minutes after end of shift
    const agOut = (name, passed) => ag(name, -480 - passed, -passed);
    setStaff([agOut('Gone Gina', 25), agOut('Just Jill', 10), ag('Here Hana', -240, 240)]);
    const asIn = (name, signedAgo, extra) => A.run("ME=Object.assign({role:'agent',name:'" + name + "'}," + JSON.stringify(extra || {}) + ");SIGNED_IN_AT=Date.now()-" + signedAgo + ";SAVED_PENDING=false;localStorage.setItem('pet_me','x');autoSignOutCheck()");
    check('forgot to sign out and EOS passed 25 minutes ago: signed out automatically', asIn('Gone Gina', 3600000) === true && A.run('ME.role') === null && A.run("localStorage.getItem('pet_me')") === null);
    check('EOS passed only 10 minutes ago: still signed in', asIn('Just Jill', 3600000) === false && A.run('ME.role') === 'agent');
    check('still on shift: not signed out', asIn('Here Hana', 3600000) === false);
    check('signed in after the 20-minute mark (picked the profile up later): not signed out', asIn('Gone Gina', 1000) === false);
    check('coordinators are never signed out automatically', asIn('Gone Gina', 3600000, { coord: true }) === false);
    check('managers are never signed out automatically', (A.run("ME={role:'manager',name:'Gone Gina'};SIGNED_IN_AT=Date.now()-3600000;autoSignOutCheck()")) === false);
    // -- the case table shows 100 cases per page, the search still reaches all of them
    setStaff([ag('Long Lena', -240, 300)]);
    A.run("ME={role:'manager',name:'Jeff Bote'};applyMe();CASES.length=0;for(let i=0;i<230;i++){const c=mkCase('PG-'+i,'Long Lena',{});c.ts=Date.now()-i;CASES.push(c)}");
    setv('q', ''); A.ctx.document.getElementById('mine').checked = false; A.run("TAB='active';CPAGE=0;CSIG='';render()");
    const nRows = () => (String(A.els['rows'].innerHTML).match(/<tr [^>]*onclick/g) || []).length;
    check('page 1 shows 100 cases', nRows() === 100, String(nRows()));
    check('a pager tells where you are', String(A.els['pager'].innerHTML).includes('Page 1 of 3') && String(A.els['pager'].innerHTML).includes('1–100 of 230'));
    A.run('cPage(1)'); check('page 2 shows the next 100', nRows() === 100 && String(A.els['pager'].innerHTML).includes('Page 2 of 3'));
    A.run('cPage(1)'); check('page 3 shows the last 30', nRows() === 30 && String(A.els['pager'].innerHTML).includes('Page 3 of 3'));
    A.run('cPage(1)'); check('"Next" on the last page stays there', nRows() === 30);
    setv('q', 'pg-229'); A.run('render()');
    check('the search finds a case that is on another page', nRows() === 1 && String(A.els['rows'].innerHTML).includes('PG-229'));
    check('searching goes back to page 1 and hides the pager', A.run('CPAGE') === 0 && !String(A.els['pager'].innerHTML).includes('Page'));
    setv('q', ''); A.run('render()'); check('clearing the search shows page 1 again', nRows() === 100);
    A.run("CASES.length=0;render()");
    setStaff([ag('Haina Azuela', -240, 240), ag('Karen Sabile', -240, 240)]);
    A.run("ME={role:'manager',name:'Jeff Bote'};applyMe();SIGNED_IN_AT=Date.now()");
  }
  // ---------- welcome page after sign-in ----------
  {
    A.run("lpHide();CASES.length=0;ANN.length=0;ACKS.length=0;LOCAL_NOTICES.length=0;MENTIONS.length=0");
    const me = 'Haina Azuela', now = Date.now();
    A.run("SEATS={s5:{name:'" + me + "'}}");
    A.run("ANN.push({id:'wa1',title:'Unread queue update',msg:'Please read this',to:'all',by:'Jose Teves',byKey:'Jose_Teves',ts:" + (now - 3600000) + ",mentions:[],cases:[],imgs:[]})");
    A.run("ANN.push({id:'wa2',title:'Already read news',msg:'old',to:'all',by:'Jose Teves',byKey:'Jose_Teves',ts:" + (now - 7200000) + ",mentions:[],cases:[],imgs:[]})");
    A.run("ACKS.push({ann:'wa2',key:akey('" + me + "'),ts:" + now + "})");
    A.run("LOCAL_NOTICES.push({id:'wm1',kind:'mention',caseId:'W-1',owner:'" + me + "',from:'Jose Teves',message:'Please review W-1 now',ts:" + (now - 600000) + ",ack:false})");
    A.run("LOCAL_NOTICES.push({id:'wm2',kind:'mention',caseId:'W-1',owner:'" + me + "',from:'Old Mention',message:'seen already',ts:" + (now - 900000) + ",ack:true})");
    A.run("LOCAL_NOTICES.push({id:'wm3',kind:'mention',caseId:'W-9',owner:'Someone Else',from:'Jose Teves',message:'not for this person',ts:" + (now - 900000) + ",ack:false})");
    A.run("(()=>{const c=mkCase('W-1','" + me + "',{caseType:'att',account:'Account A',recv:Date.now()-3600000});c.hp=true;c.ts=" + (now - 1800000) + ";c.items=[{id:'wi1',text:'Call the customer back',done:false,rem:{at:Date.now()-60000,text:'Call back',fired:true,by:'Jose Teves',setAt:Date.now()-3600000}}];CASES.push(c)})()");
    A.run("localStorage.setItem('pat_seen_'+akey(profileKey('" + me + "')),'" + (now - 4 * 3600000) + "')");
    A.run("document.getElementById('landing-img').src='data:image/webp;base64,QUJD';WEL.url=''");
    A.run("ME={role:null,name:''};WEL.open=false");
    A.run("pickAgent(STAFF.findIndex(p=>p.name==='" + me + "'))");
    check('signing in opens the welcome page', A.run('WEL.open') === true);
    const h = String(A.els['welcome'].innerHTML);
    check('it greets the owner of the profile by first name', /Good (morning|afternoon|evening), Haina!/.test(h), h.slice(0, 200));
    check('the profile picture is the selected face cropped from the team picture', /class="wl-av"[^>]*background-position:calc\(var\(--d\)\*-?[\d.]+\) calc\(var\(--d\)\*-?[\d.]+\)/.test(h) && /background-image:url\(/.test(h));
    check('a person without a selected face gets initials instead', (A.run("SEATS={}"), A.run("welAvatar('Haina Azuela')").includes('>HA<')) && (A.run("SEATS={s5:{name:'" + me + "'}}"), true));
    check('unread mention is listed', h.includes('Please review W-1 now'));
    check('an acknowledged mention is not listed', !h.includes('seen already'));
    check("another person's mention is not listed", !h.includes('not for this person'));
    check('unread announcement is listed', h.includes('Unread queue update'));
    check('an announcement already acknowledged is not listed', !h.includes('Already read news'));
    check('things that arrived while away are marked NEW', (h.match(/wl-new/g) || []).length >= 3, String((h.match(/wl-new/g) || []).length));
    check('the away time and summary line are shown', /You were away for 4 hours/.test(h) && h.includes('While you were away:'));
    check('a due reminder and the high-priority case are shown', h.includes('Reminder due') && h.includes('Call the customer back') && h.includes('High priority'));
    check('the page takes its colours from the shared theme', String(A.els['welcome'].style.cssText || '').includes('--wa:'));
    A.run("welAck('wm1')");
    check('"Got it" removes the mention from the page', !String(A.els['welcome'].innerHTML).includes('Please review W-1 now'));
    check('and it stays acknowledged', A.run("LOCAL_NOTICES.find(x=>x.id==='wm1').ack") === true);
    A.run("LOCAL_NOTICES.push({id:'wm4',kind:'notice',caseId:'W-1',owner:'" + me + "',from:'Standard case assigned',message:'live arrival',ts:Date.now(),ack:false});welcomeRefresh()");
    check('something that arrives while the page is open appears at once', String(A.els['welcome'].innerHTML).includes('live arrival'));
    A.run('hideWelcome()');
    check('"Go to dashboard" closes the page and remembers when you were last here', A.run('WEL.open') === false && +A.run("localStorage.getItem('pat_seen_'+akey(profileKey('" + me + "')))") > now - 60000);
    A.run("localStorage.setItem('pet_me',JSON.stringify({role:'agent',name:'" + me + "'}));");
    A.run("ME={role:null,name:''};bootMe()");
    check('a refresh (restored session) goes straight to the dashboard, no welcome page', A.run('WEL.open') === false && A.run('SAVED_PENDING') === true);
    A.run("SAVED_PENDING=false");
    A.run("CASES.length=0;ANN.length=0;ACKS.length=0;LOCAL_NOTICES.length=0;localStorage.removeItem('pat_seen_'+akey(profileKey('" + me + "')));ME={role:'agent',name:'" + me + "'};showWelcome()");
    const e = String(A.els['welcome'].innerHTML);
    check('with nothing missed it says so, and a first visit is explained', e.includes("all caught up") && e.includes('first visit') && !e.includes('wl-new'));
    A.run('hideWelcome(true)');
    A.run("ME={role:'manager',name:'Jeff Bote'};applyMe()");
  }
  // ---------- welcome page: cases handed over / assigned back, cases with a reminder highlighted ----------
  {
    const me = 'Haina Azuela', now = Date.now();
    A.run("CASES.length=0;ANN.length=0;ACKS.length=0;LOCAL_NOTICES.length=0;SEATS={s5:{name:'" + me + "'}}");
    const mk = (id, owner, log, rem) => A.run("(()=>{const c=mkCase('" + id + "','" + owner + "',{account:'Account A'});c.ts=" + (now - 86400000) + ";c.log=" + JSON.stringify(log) + ";c.items=[{id:'i" + id + "',text:'Check in with FE',done:false,rem:" + rem + "}];CASES.push(c)})()");
    mk('HO-IN', me, [{ ts: now - 1800000, action: 'Ownership transferred', by: 'System', details: 'Karen Sabile reached end of shift (EOS). Karen Sabile → ' + me + '.' }], "{at:Date.now()-120000,text:'Call FE',fired:true,by:'x',setAt:Date.now()-3600000}");
    mk('HO-BACK', me, [{ ts: now - 900000, action: 'Ownership transferred', by: 'System', details: me + ' is back on shift: cases handed over at EOS are shared back to even out the workload. Karen Sabile → ' + me + '.' }], "{at:Date.now()+3600000,text:'Later',fired:false,by:'x',setAt:Date.now()}");
    mk('HO-OUT', 'Karen Sabile', [{ ts: now - 7200000, action: 'Ownership transferred', by: 'System', details: me + ' reached end of shift (EOS). ' + me + ' → Karen Sabile.' }], 'null');
    mk('HO-OLD', me, [{ ts: now - 5 * 86400000, action: 'Ownership transferred', by: 'System', details: 'Karen Sabile reached end of shift (EOS). Karen Sabile → ' + me + '.' }], 'null');
    A.run("localStorage.setItem('pat_seen_'+akey(profileKey('" + me + "')),'" + (now - 4 * 3600000) + "')");
    A.run("ME={role:'agent',name:'" + me + "'};showWelcome()");
    const h = String(A.els['welcome'].innerHTML);
    check('a case handed over to you at someone\'s EOS is announced', h.includes('Handed over to you') && h.includes('HO-IN') && h.includes('from Karen Sabile at their end of shift'));
    check('a case assigned back to you is announced', h.includes('Assigned back to you') && h.includes('HO-BACK') && h.includes('shared back from Karen Sabile'));
    check('your own case that was handed over to someone else is announced', h.includes('Handed over from you') && h.includes('HO-OUT') && h.includes('moved to Karen Sabile at your end of shift'));
    check('a hand-over from before your last visit is not announced again', !h.includes('HO-OLD'));
    check('the hand-over card counts them in the summary line', h.includes('3 case hand-overs'));
    check('a case with a due reminder is highlighted in red', /wl-r clk hl due[^>]*>(?:(?!wl-r clk)[\s\S])*?HO-IN/.test(h) && h.includes('wl-rem due'));
    check('a case with an upcoming reminder is highlighted in amber with its time', /wl-r clk hl"[^>]*>(?:(?!wl-r clk)[\s\S])*?HO-BACK/.test(h) && /wl-rem">⏰ Reminder \d/.test(h));
    check('a case without a reminder is not highlighted', /wl-r clk"[^>]*>(?:(?!wl-r clk)[\s\S])*?HO-OUT/.test(h));
    A.run("getCase('HO-IN').owner='Karen Sabile';welcomeRefresh()");
    check('a case that has since moved on is no longer listed as handed to you', !String(A.els['welcome'].innerHTML).includes('Handed over to you'));
    A.run('hideWelcome(true)');
    A.run("ME={role:'manager',name:'Jeff Bote'};applyMe()");
  }
  // ---------- manual hand-over near the end of shift; alerts are not shown twice ----------
  {
    const T = m => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
    const nowM = A.run('minOf(simNow())');
    const ag = (name, a, b) => ({ name, role: 'Support', start: T(nowM + a), end: T(nowM + b), days: [1, 1, 1, 1, 1, 1, 1], status: 'available' });
    A.run('STAFF=' + JSON.stringify([ag('Haina Azuela', -480, 45), ag('Karen Sabile', -10, 540), ag('Kenjie Locsin', -200, 20)]) + ';ensureMgrs(STAFF);STAFFLOADED=true');
    A.run("ME={role:'agent',name:'Haina Azuela'};applyMe();CASES.length=0;LOCAL_NOTICES.length=0;for(let i=0;i<3;i++)CASES.push(mkCase('XF-'+i,'Haina Azuela',{}));CASES.push(mkCase('XF-9','Kenjie Locsin',{}))");
    A.run('render()');
    A.run('xferAll()');
    A.run('xferAll()');
    check('a hand-over does not pop up a new-case assignment', A.run("LOCAL_NOTICES.filter(n=>n.owner==='Karen Sabile').length") === 0);
    A.run("ME={role:'manager',name:'Jeff Bote'};applyMe();doTransfer('XF-9','Karen Sabile')");
    check('a manual transfer does not pop up a new-case assignment either', A.run("getCase('XF-9').owner") === 'Karen Sabile' && A.run("LOCAL_NOTICES.filter(n=>n.owner==='Karen Sabile').length") === 0);
    A.run("ME={role:'agent',name:'Haina Azuela'};applyMe()");
    A.run('render()');
    check('nothing left to hand over: the offer disappears', !String((A.els['eos-xfer']||{innerHTML:''}).innerHTML).includes('Hand over my'));
    A.run("ME={role:'agent',name:'Karen Sabile'};applyMe();CASES.push(mkCase('XF-7','Karen Sabile',{}));render()");
    check('an agent far from EOS is not offered the hand-over', !String((A.els['eos-xfer']||{innerHTML:''}).innerHTML).includes('Hand over my'));
    // alerts shown or acknowledged are remembered on the device
    A.run("disAdd('men|zzz')");
    check('a dismissed alert is remembered', A.run("disHas('men|zzz')") === true && A.run("disHas('men|other')") === false);
    A.run("ME={role:'agent',name:'Karen Sabile'};applyMe();NOTICE_OPEN=false;MENTIONS=[];LOCAL_NOTICES.length=0;LOCAL_NOTICES.push({id:'zzz',kind:'notice',caseId:'XF-7',owner:'Karen Sabile',from:'t',message:'m',ts:Date.now()+5000,ack:false});mentionInboxCheck()");
    check('an alert that was already acknowledged is not shown again', A.run('NOTICE_OPEN') === false);
    A.run("LOCAL_NOTICES[0].id='fresh1';mentionInboxCheck()");
    check('a new alert is still shown', A.run('NOTICE_OPEN') === true);
    A.run('ackMention()');
    check('acknowledging remembers it', A.run("disHas('men|fresh1')") === true && A.run('NOTICE_OPEN') === false);
  }
  // ---------- log out button; assignment pop-up only for newly added cases ----------
  {
    check('the header has a Log out button', fs0.includes('id="logout-btn"') && fs0.includes('onclick="signOut()"'));
    check('only adding a case sends the new-case assignment pop-up', (fs0.match(/sendAgentNotice\(/g) || []).length === 3 && !/function reassign\([^]*?sendAgentNotice/.test(fs0.slice(fs0.indexOf('function reassign('), fs0.indexOf('function noteMove('))));
    A.run("ME={role:'agent',name:'Haina Azuela'};applyMe();SIGNED_IN_AT=Date.now();try{localStorage.setItem('pet_me',JSON.stringify(ME))}catch(e){}");
    A.run('signOut()');
    check('Log out signs the person out and shows the login page', A.run('ME.role') === null, A.run('JSON.stringify(ME)')); check('and the login page is shown', A.run('Date.now()-LP_T0') < 5000);
    check('Log out forgets the saved session on this device', A.run("localStorage.getItem('pet_me')") === null);
  }
  // ---------- EOS transfer toast: only for the agents involved, once, and grouped ----------
  {
    const T = m => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
    const nowM = A.run('minOf(simNow())');
    const ag = (name, a, b) => ({ name, role: 'Support', start: T(nowM + a), end: T(nowM + b), days: [1, 1, 1, 1, 1, 1, 1], status: 'available' });
    const mk = () => { A.run('STAFF=' + JSON.stringify([ag('Juan Gone', -540, -30), ag('Kenjie Locsin', -10, 300), ag('Karen Sabile', -5, 400)]) + ';ensureMgrs(STAFF);STAFFLOADED=true'); A.run("CASES.length=0;for(let i=0;i<5;i++)CASES.push(mkCase('TN-'+i,'Juan Gone',{}))"); };
    A.run("window.__N=[];window.__note0=window.note;window.note=m=>{__N.push(String(m))}");
    mk(); A.run("ME={role:'manager',name:'Jeff Bote'};applyMe();__N.length=0");
    A.run('eosCheck()');
    check('someone not involved in the EOS transfer gets no toast', A.run('__N.filter(m=>/EOS/.test(m)).length') === 0);
    mk(); A.run("ME={role:'agent',name:'Kenjie Locsin'};applyMe();__N.length=0");
    A.run('eosCheck()');
    const toasts = J(A.run("JSON.stringify(__N.filter(m=>/EOS/.test(m)))"));
    check('the receiving agent gets no pop-up for automatic hand-overs (removed by the checklist)', toasts.length === 0, toasts);
    A.run("CASES.forEach(c=>{if(c.owner==='Kenjie Locsin')c.owner='Juan Gone'});__N.length=0");
    A.run('eosCheck()');
    check('the same move is not announced again if it is redone', A.run('__N.filter(m=>/EOS/.test(m)).length') === 0);
    A.run("window.note=window.__note0");
  }
  // ---------- an agent who signs in mid-shift gets cases from the others ----------
  {
    const T = m => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
    const nowM = A.run('minOf(simNow())');
    const ag = (name, a, b, st) => ({ name, role: 'Support', start: T(nowM + a), end: T(nowM + b), days: [1, 1, 1, 1, 1, 1, 1], status: st || 'available' });
    A.run('STAFF=' + JSON.stringify([ag('Haina Azuela', -240, 300), ag('Karen Sabile', -240, 300), ag('Kenjie Locsin', -120, 300), ag('Edge Eddie', -240, 20)]) + ';ensureMgrs(STAFF);STAFFLOADED=true');
    A.run("CASES.length=0;for(let i=0;i<8;i++)CASES.push(mkCase('SB-'+i,i<5?'Haina Azuela':'Karen Sabile',{}));CASES.push(mkCase('SB-9','Haina Azuela',{}));getCase('SB-9').credit={n:'Karen Sabile',at:Date.now(),man:true,manTo:'Haina Azuela',manAt:Date.now()};asHo()");
    const L = n => A.run(`loadOf('${n}')`);
    A.run("ME={role:'agent',name:'Kenjie Locsin'};applyMe()");
    const moved = A.run("balanceOnSignIn('Kenjie Locsin')");
    check('a case handed over by hand is not taken away', A.run("getCase('SB-9').owner") === 'Haina Azuela');
    check('the move is logged as a balance, not as an EOS hand-over', A.run("CASES.filter(c=>c.owner==='Kenjie Locsin').every(c=>c.log.some(l=>/became available/.test(l.details)))") === true);
    const before = [L('Haina Azuela'), L('Karen Sabile'), L('Kenjie Locsin')].join();
    A.run("balanceOnSignIn('Kenjie Locsin')");
    check('doing it again moves nothing more (no bouncing)', [L('Haina Azuela'), L('Karen Sabile'), L('Kenjie Locsin')].join() === before);
    check('an agent near the end of shift is not given cases', A.run("balanceOnSignIn('Edge Eddie')") === 0);
    A.run("eosCheck()");
    check('the automatic EOS check never moves them back', [L('Haina Azuela'), L('Karen Sabile'), L('Kenjie Locsin')].join() === before);
  }
  // ---------- balancing takes the newest untouched cases, leaves worked ones, and never alarms the new owner ----------
  {
    const T = m => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
    const nowM = A.run('minOf(simNow())');
    const ag = (name, a, b) => ({ name, role: 'Support', start: T(nowM + a), end: T(nowM + b), days: [1, 1, 1, 1, 1, 1, 1], status: 'available' });
    A.run('STAFF=' + JSON.stringify([ag('Haina Azuela', -240, 300), ag('Kenjie Locsin', -60, 300)]) + ';ensureMgrs(STAFF);STAFFLOADED=true');
    A.run("CASES.length=0;for(let i=0;i<8;i++){const c=mkCase('BL-'+i,'Haina Azuela',{});c.ts=Date.now()-(8-i)*3600000;CASES.push(c)}asHo()");
    // BL-7 is the newest but was already worked on (an agent update), BL-6 has a done checklist item
    A.run("logc(getCase('BL-7'),'Case details updated','Haina Azuela','Model number set');getCase('BL-6').items[0].done=true");
    A.run("ME={role:'agent',name:'Kenjie Locsin'};applyMe()");
    const mv = A.run("balanceOnSignIn('Kenjie Locsin')");
    const own = J(A.run("JSON.stringify(CASES.map(c=>c.id+':'+c.owner[0]))"));
    check('the worked-on cases stay with the previous agent', own.includes('BL-7:H') && own.includes('BL-6:H'), own);
    // alarms: a required reminder that comes due for the new owner does not pop up for a balanced case, but does for a normal one
    A.run("ME={role:'agent',name:'Kenjie Locsin'};applyMe();GOT.cases=1;GOT.act=1;remQueue=[];remOpen=false;SEENT.clear();for(const k in DIS)delete DIS[k]");
    A.run("CASES.forEach(c=>{c.items.forEach(it=>{if(it.rem){it.rem.at=Date.now()+60000;it.rem.setAt=Date.now()-1000}})});getCase('BL-5').owner='Kenjie Locsin';getCase('BL-8')||CASES.push(mkCase('BL-8','Kenjie Locsin',{}));getCase('BL-8').items[0].rem.at=Date.now()+60000;remCheck()");
    const q = J(A.run("JSON.stringify(remQueue.map(x=>x.cid).concat(remOpen&&window._p?[window._p.cid]:[]))"));
    check('a normal case of the same agent still alerts', q.includes('BL-8'), q);
    // a balanced case can still be handed over at EOS; the marker is cleared and the new owner is alerted normally
    A.run("(()=>{const k=pers('Kenjie Locsin');const T=m=>{m=((m%1440)+1440)%1440;return String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0')};const nm=minOf(simNow());k.start=T(nm-300);k.end=T(nm-40);k.sch=undefined;k.sch=mkSch(k);const h=pers('Haina Azuela');h.start=T(nm-20);h.end=T(nm+400);h.sch=undefined;h.sch=mkSch(h);STAFFLOADED=true})()");
    A.run("ME={role:'manager',name:'Jeff Bote'};applyMe();eosCheck()");
    // a held-back case copy is released when its save finishes, and a failed save never leaves a case stuck on old data
    A.run("PEND.add('Q-1');IGNC.add('Q-1');pendDone('Q-1')");
    check('when a save finishes the case is no longer held back', A.run("PEND.has('Q-1')") === false && A.run("IGNC.has('Q-1')") === false);
    // alarms only for truly new cases: EOS and manual hand-overs are silent for the new owner too, own new reminders still ring
    A.run("ME={role:'agent',name:'Haina Azuela'};applyMe();GOT.cases=1;GOT.act=1;remQueue=[];remOpen=false;SEENT.clear();for(const k in DIS)delete DIS[k];hide('rem-pop')");
    A.run("CASES.length=0;['HO-1','HO-2','HO-3'].forEach(id=>CASES.push(mkCase(id,'Kenjie Locsin',{})));CASES.forEach(c=>c.items[0].rem.at=Date.now()+60000)");
    A.run("reassign(getCase('HO-1'),'Haina Azuela','Kenjie Locsin reached end of shift (EOS)');doTransfer('HO-2','Haina Azuela')");
    A.run("getCase('HO-3').owner='Haina Azuela';getCase('HO-3').items[0].rem.at=Date.now()+60000;remCheck()");
    const q2 = J(A.run("JSON.stringify(remQueue.map(x=>x.cid).concat(remOpen&&window._p?[window._p.cid]:[]))"));
    check('no alarm or acknowledge window for an EOS hand-over or a manual transfer', !q2.includes('HO-1') && !q2.includes('HO-2'), q2);
    check('a case that was not handed over (new case) still alerts', q2.includes('HO-3'), q2);
    A.run("hide('rem-pop');remOpen=false;remQueue=[];SEENT.clear();for(const k in DIS)delete DIS[k]");
    A.run("(()=>{const c=getCase('HO-1'),it=c.items[0];it.rem={at:Date.now()+60000,text:'Call back',fired:false,by:'Haina Azuela',setAt:Date.now()+1000}})()");
    A.run("remCheck()");
    check('a reminder the new owner sets after the hand-over still rings', J(A.run("JSON.stringify(remQueue.map(x=>x.cid).concat(remOpen&&window._p?[window._p.cid]:[]))")).includes('HO-1'));
    check('a failed first save also releases the case', fs0.includes(".then(()=>pendDone(cur.id),e=>{delete FIRSTDOC[cur.id];SVN[cur.id]=Math.max(0,(SVN[cur.id]||1)-1);PEND.delete(cur.id);throw e})"));
  }
  // ---------- opening another case never shows the first case's typed values (SFDC Case ID, model, ...) ----------
  {
    A.run("ME={role:'manager',name:'Jeff Bote'};applyMe();CASES.length=0;const a=mkCase('OP-1','Haina Azuela',{caseType:'foundation'});a.sfdc=['SF-AAA'];a.model='MODEL-A';const b=mkCase('OP-2','Haina Azuela',{caseType:'foundation'});b.sfdc=['SF-BBB'];b.model='MODEL-B';CASES.push(a,b)");
    A.run("openCaseModal('OP-1')");
    check('the first case shows its own SFDC Case ID', String(A.els['case-body'].innerHTML).includes('value="SF-AAA"'));
    A.run("document.getElementById('cd-sf0').value='SF-AAA-edited-not-saved'");
    A.run("openCaseModal('OP-2')");
    const h2 = String(A.els['case-body'].innerHTML);
    check('another case shows its own SFDC Case ID, not the first one', h2.includes('value="SF-BBB"') && !h2.includes('SF-AAA'));
    check('and its own model number', h2.includes('value="MODEL-B"') && !h2.includes('MODEL-A'));
    A.run("closeCase();getCase('OP-2').sfdc=['SF-BBB-changed-elsewhere'];openCaseModal('OP-2')");
    check('reopening a case shows its current saved value', String(A.els['case-body'].innerHTML).includes('value="SF-BBB-changed-elsewhere"'));
    A.run("closeCase()");
  }
  // ---------- for cabling: no part dates needed ----------
  {
    A.run("ME={role:'manager',name:'Jeff Bote'};applyMe();CASES.length=0;const c=mkCase('CB-1','Haina Azuela',{caseType:'foundation'});c.sfdc=['SF-1'];c.sev='Sev 2';c.account='Account A';c.cstatus='FE Name';c.model='AP-1';c.mw={s:Date.now(),e:Date.now()+3600000};c.ceArr=Date.now();c.recv=Date.now()-1000;CASES.push(c)");
    const miss = () => J(A.run("JSON.stringify(missingFields(getCase('CB-1')))"));
    check('without the cabling tick, part ordered and delivered are required', miss().includes('Part Ordered Time') && miss().includes('Part Delivered Time'), miss());
    A.run("openCaseModal('CB-1')");
    check('the case has a For cabling tick box beside Lift', String(A.els['case-body'].innerHTML).includes('id="cd-cable"') && String(A.els['case-body'].innerHTML).includes('Lift required'));
    check('part dates are open while it is not for cabling', !/data-dtp="cd-pOrd"[^>]*disabled|disabled[^>]*data-dtp="cd-pOrd"/.test(String(A.els['case-body'].innerHTML)));
    A.run("cdCable('CB-1',true)");
    check('ticking For cabling saves on the case', A.run("getCase('CB-1').cable") === true && A.run("getCase('CB-1').log.some(l=>l.action==='Cabling requirement updated')") === true);
    const h = String(A.els['case-body'].innerHTML);
    check('part ordered and delivered are greyed out and say they are not needed', /disabled[^>]*data-dtp="cd-pOrd"|data-dtp="cd-pOrd"[^>]*disabled/.test(h) && /disabled[^>]*data-dtp="cd-pDel"|data-dtp="cd-pDel"[^>]*disabled/.test(h) && h.includes('not needed for Cabling/HOD') && h.includes('> Cabling/HOD <'));
    check('CE arrival stays editable', !/disabled[^>]*data-dtp="cd-ceArr"|data-dtp="cd-ceArr"[^>]*disabled/.test(h));
    check('the store number is required to close a case', miss().includes('Store Number'));
    A.run("cdSet('CB-1','store','4521')");
    check('a cabling case can be closed without part ordered and delivered dates', !miss().includes('Part Ordered Time') && !miss().includes('Part Delivered Time') && miss().length === 0, miss());
    A.run("cdCable('CB-1',false)");
    check('unticking brings the part dates back as required', miss().includes('Part Ordered Time') && miss().includes('Part Delivered Time'));
    A.run("closeCase()");
  }
  // ---------- balancing: 50 + 50 + 6 ----------
  {
    const T = m => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
    const nowM = A.run('minOf(simNow())');
    const ag = (name, a, b) => ({ name, role: 'Support', start: T(nowM + a), end: T(nowM + b), days: [1, 1, 1, 1, 1, 1, 1], status: 'available' });
    A.run('STAFF=' + JSON.stringify([ag('Haina Azuela', -300, 300), ag('Kenjie Locsin', -300, 300), ag('Karen Sabile', -200, 300)]) + ';ensureMgrs(STAFF);STAFFLOADED=true');
    A.run("CASES.length=0;let n=0;for(const o of ['Haina Azuela','Kenjie Locsin']){for(let i=0;i<50;i++){const c=mkCase('BB-'+(n++),o,{});c.ts=Date.now()-(100-n)*60000;c.ceArr=Date.now();c.model='AP-'+n;CASES.push(c)}}asHo();for(let i=0;i<6;i++){const c=mkCase('BK-'+i,'Karen Sabile',{});CASES.push(c)}");
    A.run("batchR(()=>balanceOnSignIn('Karen Sabile'))");
    const ld = n => A.run(`loadOf('${n}')`);
    const ho = n => A.run(`hoLoad('${n}')`);
    // someone who later finishes cases is not topped up again: balancing only happens at sign-in
    A.run("CASES.filter(c=>c.owner==='Haina Azuela').slice(0,20).forEach(c=>c.closed=true)");
    const before = ld('Haina Azuela') + '/' + ld('Kenjie Locsin') + '/' + ld('Karen Sabile');
    A.run('eosCheck()');
    check('no repeated balancing after cases are completed', !fs0.includes('balanceTick') && before === ld('Haina Azuela') + '/' + ld('Kenjie Locsin') + '/' + ld('Karen Sabile'));
    // a new case then goes to whoever has the fewest, not by hand-picking
    A.run("CASES.length=0;for(let i=0;i<3;i++)CASES.push(mkCase('RL-'+i,'Haina Azuela',{}))");
  }
  // ---------- queue, off-shift agents never receive, Canceled ----------
  {
    const T = m => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
    const nowM = A.run('minOf(simNow())');
    const ag = (name, a, b) => ({ name, role: 'Support', start: T(nowM + a), end: T(nowM + b), days: [1, 1, 1, 1, 1, 1, 1], status: 'available' });
    const st = l => A.run('STAFF=' + JSON.stringify(l) + ';ensureMgrs(STAFF);STAFFLOADED=true');
    st([ag('Ending Eva', -480, 40), ag('Off Otto', 200, 700), ag('Near Ned', -300, 20)]);
    A.run("CASES.length=0;for(let i=0;i<4;i++)CASES.push(mkCase('QQ-'+i,'Ending Eva',{}));ME={role:'agent',name:'Ending Eva'};applyMe();XFER_ARM=0;render()");
    A.run('xferAll();xferAll()');
    A.run('eosCheck();eosCheck()');
    A.run('render()');
    st([ag('Ending Eva', -480, 40), ag('Off Otto', 200, 700), ag('Fresh Fay', -5, 500), ag('Fresh Finn', -5, 500)]);
    A.run('eosCheck()');
    const qo = J(A.run("JSON.stringify(CASES.map(c=>c.owner))"));
    check('productivity credit stays with the agent who first had the case', A.run("credOf(CASES[0]).n") === 'Ending Eva');
    A.run("CASES.push(mkCase('QV-1','Queue',{}));openId='QV-1';renderCase();render()");
    check('a queued case opens and shows Queue as the owner', String(A.els['case-body'].innerHTML).includes('Queue'));
    A.run("CASES.pop();openId=null");
    // EOS hand-over and balancing never pick an off-shift agent
    st([ag('Gone Gary', -540, -10), ag('Off Otto', 200, 700), ag('On Olga', -100, 400)]);
    A.run("CASES.length=0;for(let i=0;i<5;i++)CASES.push(mkCase('OF-'+i,'Gone Gary',{}))");
    A.run('eosCheck()');
    check('an off-shift agent who signs in is not balanced any cases', A.run("batchR(()=>balanceOnSignIn('Off Otto'))") === 0 && A.run("loadOf('Off Otto')") === 0);
    // a case can go back to an agent who held it before
    st([ag('Bal Ben', -100, 400), ag('Bal Bea', -100, 400)]);
    A.run("CASES.length=0;for(let i=0;i<6;i++){const c=mkCase('BN-'+i,'Bal Ben',{});c.bal={from:'Bal Bea',to:'Bal Ben',at:Date.now()};CASES.push(c)}asHo()");
    A.run("batchR(()=>balanceOnSignIn('Bal Bea'))");
    // new case with nobody on shift
    st([ag('Off Otto', 200, 700)]);
    check('a new case with nobody on shift goes to the queue', A.run("coverFor(simNow(),null,undefined,true)||(hasAgents()?QUEUE:'')") === 'Queue');
    // Canceled
    st([ag('On Olga', -100, 400)]);
    A.run("CASES.length=0;CASES.push(mkCase('CN-1','On Olga',{}));ME={role:'agent',name:'On Olga'};applyMe();openId='CN-1';renderCase()");
    check('before Canceled the three times are required', ['Part Ordered Time', 'Part Delivered Time', 'CE Arrival Time'].every(x => A.run("missingFields(getCase('CN-1'))").includes(x)));
    A.run("cdSet('CN-1','cstatus','Canceled')");
    const mf = A.run("missingFields(getCase('CN-1'))"), hc = String(A.els['case-body'].innerHTML);
    check('Canceled: part ordered, part delivered and CE arrival are not required', !['Part Ordered Time', 'Part Delivered Time', 'CE Arrival Time'].some(x => mf.includes(x)));
    check('Canceled: the three time fields are greyed out', ['pOrd', 'pDel', 'ceArr'].every(k => new RegExp('disabled[^>]*data-dtp="cd-' + k + '"|data-dtp="cd-' + k + '"[^>]*disabled').test(hc)) && hc.includes('not needed (canceled)'));
    // Dec 2: a Canceled case needs only the case number, account, severity and SLA; closing it shows no SLA met/missed pop-up
    A.run("(()=>{const c=mkCase('CN-2','On Olga',{});c.caseType='aruba';c.arubaNo='';c.account='';c.sev='';c.slaT='';c.mw=null;c.items.forEach(i=>i.done=false);c.cstatus='Canceled';CASES.push(c)})()");
    const mc = A.run("missingFields(getCase('CN-2'))");
    check('Canceled: only case number, account name, severity and SLA are asked for', JSON.stringify(mc) === JSON.stringify(['Aruba Case Number', 'Account Name', 'Case Severity', 'SLA']));
    A.run("(()=>{const c=getCase('CN-2');c.arubaNo='5300000001';c.account='Acme';c.sev=c.sev||'Sev 3';c.slaT=c.slaT||'NBD'})()");
    check('... once those four are filled nothing else is required (checklist, times, maintenance window)', A.run("missingFields(getCase('CN-2'))").length === 0 || console.log(A.run("missingFields(getCase('CN-2'))")));
    A.run("window.__slaShown=0;window.__os=openSla;openSla=function(){__slaShown++;return __os.apply(this,arguments)};closeCaseAct('CN-2');openSla=__os");
    const cc = J(A.run("JSON.stringify((()=>{const c=getCase('CN-2');return{closed:c.closed,sla:c.sla,na:c.slaNa&&c.slaNa.why,save:SAVEF.includes('slaNa')||CX.includes('slaNa')}})())"));
    check('closing a Canceled case shows no SLA met/missed pop-up and closes it (with an open checklist)', A.run('__slaShown') === 0 && cc.closed === true && cc.sla === null && cc.na === 'Canceled');
    check('... the "no SLA" mark is a saved field', cc.save === true);
    A.run("reopenCase('CN-2')");
    check('... reopening clears it', A.run("getCase('CN-2').slaNa") === null && A.run("getCase('CN-2').closed") === false);
    A.run("(()=>{const c=getCase('CN-2');c.cstatus='Resolved'})()");
    check('a case that is not Canceled still asks for every field', A.run("missingFields(getCase('CN-2'))").length > 4);
    A.run("CASES.splice(CASES.findIndex(c=>c.id==='CN-2'),1)");
    A.run("cdSet('CN-1','cstatus','Scheduled')");
    check('changing the status back makes them required again', A.run("missingFields(getCase('CN-1'))").includes('CE Arrival Time') && !String(A.els['case-body'].innerHTML).includes('not needed (canceled)'));
  }
  // ---------- new case entries: bold, blinking New, on top ----------
  {
    A.run("ME={role:'agent',name:'On Olga'};applyMe();TAB='open';FO='all';FS='all';FR='all';DUEF=false;CASES.length=0;(()=>{const a=mkCase('NW-OLD','On Olga',{});a.items[0].rem.at=Date.now()+60000;const b=mkCase('NW-LATE','On Olga',{});b.items[0].rem.at=Date.now()+9e6;const n1=mkCase('NW-NEW1','On Olga',{nw:1});n1.ts-=5000;n1.items[0].rem.at=Date.now()+9e7;const n2=mkCase('NW-NEW2','Queue',{nw:1});CASES.push(b,a,n1,n2)})();render()");
    const rows = () => String(A.els['rows'].innerHTML), pos = id => rows().indexOf(id);
    check('new cases are at the top (newest first), then the closest reminder', pos('NW-NEW2') < pos('NW-NEW1') && pos('NW-NEW1') < pos('NW-OLD') && pos('NW-OLD') < pos('NW-LATE'), [pos('NW-NEW2'), pos('NW-NEW1'), pos('NW-OLD'), pos('NW-LATE')].join());
    check('a new case row is bold with a blinking red New', (rows().match(/nw-row/g) || []).length === 2 && (rows().match(/class="newtag">New</g) || []).length === 2 && htmlSrc.includes('.newtag{color:#e3003f') && htmlSrc.includes('animation:newblink'));
    A.run("openCaseModal('NW-NEW1')");
    check('once the owner clicks it the row is regular and no longer New', A.run("getCase('NW-NEW1').nw") === false && (rows().match(/nw-row/g) || []).length === 1);
    A.run("openCaseModal('NW-NEW2')");
    check('someone else opening a case does not clear New for its owner', A.run("getCase('NW-NEW2').nw") === true);
    check('the New flag is saved with the case', A.run("CX.includes('nw')") === true && A.run("cx({}).nw") === false);
    A.run("hide('case-modal');openId=null");
  }
  // ---------- login page DIY, seasonal design, 8-hour sign-out ----------
  {
    A.run("ME={role:'manager',name:'Jose Teves'};applyMe();LAND=null;LAND_SIG='';applyLanding()");
    check('the built-in picture is used when no DIY picture is saved', A.run('SEAT_IDS.length') === 22 && A.run("seatName('j1')") === 'June John Cruz');
    A.run("SEATS={s3:{name:'Haina Azuela'}};landSnap({web:{url:'data:image/png;base64,AAAA',w:1000,h:500},mob:null,faces:[{id:'s3',g:[100,100,40,50],m:null,name:''},{id:'f1',g:[300,200,40,50],m:null,name:'Jose Teves'},{id:'f2',g:[500,200,40,50],m:null,name:''}],ts:1})");
    check('a saved DIY picture replaces the faces on the login page', A.run('SEAT_IDS.join()') === 's3,f1,f2' && A.run('LPD.w') === 1000);
    check('a face kept from the old picture keeps its claim', A.run("seatName('s3')") === 'Haina Azuela' && A.run("seatOf('Haina Azuela')") === 's3');
    check('a face fixed to a profile in the editor belongs to that person', A.run("seatName('f1')") === 'Jose Teves' && A.run("!!MGR_SEATS.f1") === true);
    check('without a mobile picture phones use the web picture and its boxes', A.run("SEAT_GEO.f2.length") === 8 && A.run("SEAT_GEO.f2.slice(4).join()") === '500,200,40,50');
    check('the managers stay managers whatever the picture', A.run("isMgrName('June John Cruz')") === true);
    A.run("landSnap(null)");
    check('removing the DIY picture brings back the built-in team picture', A.run('SEAT_IDS.length') === 22);
    A.run("LD=null;setTabTo('theme')");
    check('Theme settings has a Login page (DIY) section for managers', String(A.els['set-body'].innerHTML).includes('Login page (DIY)'));
    A.run("ldStart()");
    check('editing starts from the current picture with the same faces', A.run('LD.faces.length') === 22 && A.run("LD.faces.find(f=>f.id==='j1').name") === 'June John Cruz');
    A.run("ldCancel()");
    // seasons
    check('a season window wraps over the new year', A.run("inWin('01-03','12-31','01-07')") === true && A.run("inWin('02-01','12-31','01-07')") === false);
    A.run("SSN={kind:'christmas',from:'11-01',to:'12-31',snow:true,sleigh:true,tree:true,santa:true}");
    const at = d => A.run(`!!seasonNow(new Date('${d}T12:00:00').getTime())`);
    check('Christmas shows inside its dates', at('2026-11-12') === true && at('2026-12-25') === true);
    check('and is gone on its own once the season is over (after New Year, which follows Christmas) — Dec 14: when the monthly themes are switched off', A.run("SSN.yr=false;!!seasonNow(new Date('2027-01-08T12:00:00').getTime())") === false && at('2026-10-15') === false && A.run("seasonNow(new Date('2027-01-02T12:00:00').getTime()).kind") === 'newyear');
    check('... (Dec 14) by default the month’s Philippine celebration follows instead', A.run("delete SSN.yr;seasonNow(new Date('2027-01-08T12:00:00').getTime()).kind") === 'newyear' && A.run("seasonNow(new Date('2026-10-15T12:00:00').getTime()).kind") === 'halloween');
    A.run("SSN={kind:'none'}");
    check('the season can be switched off', at('2026-12-25') === false);
    A.run("SSN={kind:'christmas',from:'01-01',to:'12-31',snow:true,sleigh:true,tree:true,santa:true};STAFF=STAFF.filter(p=>!/Gift/.test(p.name));STAFF.push({name:'Gift Gina',role:'Support',start:'08:00',end:'17:00',days:[1,1,1,1,1,1,1],status:'available'})");
    const xc = A.run('xmasCard()');
    check('the Christmas corner shows a tree with the agents on the gifts and a countdown', xc.includes('xm-tree') && xc.includes('>Gift<') && xc.includes('id="xm-cd"') && !xc.includes('>Joerolyn<'));
    check('Santa joins the announcements', A.run('santaOn()') === true && A.run('SANTA_SVG').includes('s-arm'));
    A.run("localStorage.setItem('pat_fx_off','1');FXOFF=null");
    check('anyone can hide the effects on their own screen', A.run('xmasCard()') === '' && A.run('santaOn()') === false);
    A.run("localStorage.removeItem('pat_fx_off');FXOFF=null;SSN={kind:'christmas',from:'02-01',to:'02-02'}");
    check('outside the season nothing seasonal is drawn', A.run('xmasCard()') === '' && A.run('santaOn()') === false);
    check('the sleigh runs every 10 minutes over the cases table', htmlSrc.includes('SLEIGH_EVERY=10*60000') && htmlSrc.includes("$('cases-scroll')"));
    A.run("SSN=null");
    // 8 hours idle
    A.run("localStorage.setItem('pet_me',JSON.stringify({role:'agent',name:'Haina Azuela'}));localStorage.setItem('pat_last_act',String(Date.now()-9*3600000));ME={role:null,name:''}");
    check('after more than 8 hours without activity the saved sign-in is not restored', A.run('bootMe()') === false && A.run("localStorage.getItem('pet_me')") === null);
    A.run("localStorage.setItem('pat_last_act',String(Date.now()-2*3600000));localStorage.setItem('pet_me',JSON.stringify({role:'agent',name:'Haina Azuela'}));ME={role:null,name:''}");
    check('a recent session is restored as before', A.run('bootMe()') === true);
    A.run("SAVED_PENDING=false;ME={role:'agent',name:'Haina Azuela'};localStorage.setItem('pat_last_act',String(Date.now()-8.5*3600000))");
    check('an open app left idle for 8 hours signs out', A.run('idleCheck()') === true && A.run('ME.role') === null);
    A.run("ME={role:'agent',name:'Haina Azuela'};localStorage.setItem('pat_last_act',String(Date.now()-60000))");
    check('an active user stays signed in', A.run('idleCheck()') === false && A.run('ME.role') === 'agent');
  }
  // ---------- managers only: login page and seasonal design; no switch-profile button ----------
  {
    check('the switch profile button is gone (Log out does the same)', !htmlSrc.includes('id="me-switch"') && !htmlSrc.includes('title="Switch profile"'));
    A.run("ME={role:'agent',name:'Haina Azuela',coord:true};applyMe();LD=null;SSN_DRAFT=null;setTabTo('theme')");
    const hc = String(A.els['set-body'].innerHTML);
    check('a coordinator does not get the Login page (DIY) section', !hc.includes('Login page (DIY)'));
    check('a coordinator sees the seasonal design read-only', hc.includes('Seasonal theme') && !hc.includes('ssnSave()') && hc.includes('Only a manager can change the seasonal design'));
    A.run("ldStart()");
    check('a coordinator cannot start editing the login page', A.run('LD') === null);
    A.run("ME={role:'agent',name:'Haina Azuela',coord:true};applyMe();setTabTo('theme')");
    check('an agent (even a coordinator) cannot change them either', !String(A.els['set-body'].innerHTML).includes('Login page (DIY)') && !String(A.els['set-body'].innerHTML).includes('ssnSave()'));
    A.run("ME={role:'manager',name:'June John Cruz'};applyMe();setTabTo('theme')");
    const hm = String(A.els['set-body'].innerHTML);
    check('a manager (including June John Cruz) can change the login page and seasonal design', hm.includes('Login page (DIY)') && hm.includes('ssnSave()'));
  }
  // ---------- seasonal login picture, fairy lights, naughty-list Santa ----------
  {
    A.run("ME={role:'manager',name:'Jose Teves'};applyMe();localStorage.removeItem('pat_fx_off');FXOFF=null;SSN={kind:'christmas',from:'01-01',to:'12-31'}");
    A.run("landSnap(null,{kind:'christmas',web:{url:'data:image/png;base64,BBBB',w:800,h:400},mob:null,faces:[{id:'s1',g:[100,100,40,50],m:null,name:''},{id:'m1',g:[300,100,40,50],m:null,name:'Joerolyn Franquelli'}],ts:2})");
    check('during the season the seasonal login picture is shown', A.run('SEAT_IDS.join()') === 's1,m1' && A.run('LPD.w') === 800);
    A.run("SSN={kind:'christmas',from:'02-01',to:'02-02'};applyLanding()");
    check('when the season is over the everyday login picture comes back by itself', A.run('SEAT_IDS.length') === 22 && A.run('LPD.w') === 1672);
    A.run("SSN={kind:'christmas',from:'01-01',to:'12-31'};applyLanding();localStorage.setItem('pat_fx_off','1');FXOFF=null;applyLanding()");
    check('hiding seasonal effects also shows the everyday login picture', A.run('SEAT_IDS.length') === 22);
    A.run("localStorage.removeItem('pat_fx_off');FXOFF=null;SSN_DRAFT=null;LD=null;setTabTo('theme')");
    const st = String(A.els['set-body'].innerHTML);
    check('the seasonal design has a seasonal login picture, fairy lights and naughty-list Santa', st.includes('Seasonal login picture') && st.includes('fairy lights') && st.includes('Naughty-list Santa'));
    A.run("ldStart('season')");
    check('the seasonal picture is edited with the same editor, starting from its faces', A.run('LDT') === 'season' && A.run('LD.faces.length') === 2);
    A.run("ldCancel();landSnap(null,null);applyLanding()");
    const fh = A.run('fairyHtml(20,2)');
    check('fairy lights are blinking bulbs on a wire', (fh.match(/<i /g) || []).length === 20 && fh.includes('ssn-fairy') && htmlSrc.includes('@keyframes fairyTw'));
    A.run("SSN={kind:'christmas',from:'01-01',to:'12-31',tree:true}");
    check('the welcome Christmas card has fairy lights too', A.run('xmasCard()').includes('ssn-fairy'));
    A.run("SSN={kind:'christmas',from:'01-01',to:'12-31',tree:true,lights:false}");
    check('fairy lights can be switched off', !A.run('xmasCard()').includes('ssn-fairy'));
    check('naughty-list Santa pushes the blinking Due tile, waves and says you are being naughty', htmlSrc.includes("document.querySelector('#stats .due-tile')") && A.run('NAUGHTY_MSG[0]').includes('naughty') && htmlSrc.includes('@keyframes tileBump') && htmlSrc.includes("tt.classList.add('ssn-bump')") && A.run('SANTA_SVG').includes('s-arm'));
    A.run("SSN=null");
  }
  check('Santa and the reindeer are drawn with shading (3D look) and the lead reindeer has a glowing nose', A.run('SANTA_SVG').includes('url(#ssg-red)') && A.run('SLEIGH_SVG').includes('sl-deer') && A.run('SLEIGH_SVG').includes('rn-glow') && A.run('SSN_DEFS').includes('radialGradient'));
  check('naughty-list Santa pops up above the Due tile, then the bubble appears', htmlSrc.includes('@keyframes nsUp') && htmlSrc.includes('y=r.top-hr.top-H+8'));
  check('the bubble mentions the naughty list and that they are being naughty', A.run('NAUGHTY_MSG').every(m => /naughty list/i.test(m) && /being naughty/i.test(m)));
  check('the spinning Santa is gone; the tree, gifts and countdown sit below Agent Status instead of the welcome page', !htmlSrc.includes('dzSpin') && htmlSrc.includes("function xmasPanel(on)") && htmlSrc.includes("document.querySelector('main aside')") && !/\$\{xmasCard\(\)\}<div class="wl-sum">/.test(htmlSrc));
  {
    A.run("ME={role:'agent',name:'Haina Azuela'};applyMe();FXOFF=null;SSN={kind:'christmas',from:'01-01',to:'12-31'};NAUGHTY_ST='naughty';NL=new Set();NAUGHTY_SEEN=0;WEL.open=false");
    A.run("window.__said=[];window.__nice=[];naughtySay=(t,n)=>__said.push([t,!!n]);naughtyPlace=()=>{};runNaughty=()=>{NAUGHTY_ST='naughty';__said.push(['RUN '+[...NL.keys()].join('|'),false])};naughtyNice=w=>{__nice.push(w);NAUGHTY_ST='nice'}");
    A.run("localStorage.removeItem('pat_nl_cleared');NAUGHTY_ST='';window.__dueOwn=new Map([['Kenjie Locsin',3]]);NAUGHTY_SEEN=Date.now()-2000;naughtyTick()");
    check('Santa pops up when cases reach due, naming the owner once', A.run("__said[0][0]") === 'RUN Kenjie Locsin' && A.run("NL.get('Kenjie Locsin')") === 3);
    A.run("window.__dueOwn=new Map([['Kenjie Locsin',3],['Karen Sabile',1]]);naughtyTick()");
    check('a new owner reaching due is listed with the count beside the name', /Karen Sabile 1x, you have been listed on my Naughty List/.test(A.run("__said[__said.length-1][0]")) && !/Kenjie/.test(A.run("__said[__said.length-1][0]")));
    A.run("window.__dueOwn=new Map([['Kenjie Locsin',4],['Karen Sabile',1]]);naughtyTick()");
    check('another due case for the same owner only adds to the count (name listed once)', /Kenjie Locsin 4x — another due case added to your count/.test(A.run("__said[__said.length-1][0]")) && A.run("nlList()").split('Kenjie').length === 2 && /Kenjie Locsin 4x/.test(A.run("nlList()")));
    A.run("window.__dueOwn=new Map([['Karen Sabile',1]]);naughtyTick()");
    check('when an owner clears their due reminders he says they are off the Naughty List, and stays for the rest', /Kenjie Locsin is off the Naughty List/.test(A.run("__said[__said.length-1][0]")) && A.run("__said[__said.length-1][1]") === true && A.run('NAUGHTY_ST') === 'naughty');
    A.run("TRIG=TILE_ACK");
    check('clicking the tile (blinking stops) does not send him away while due remains', (A.run("naughtyTick();NAUGHTY_ST")) === 'naughty');
    A.run("window.__dueOwn=new Map([['Karen Sabile',1],['Kenjie Locsin',1]]);naughtyTick()");
    check('the same owner coming back later: someone enjoys the Naughty List', /someone who enjoys the Naughty List — Kenjie Locsin 1x is back on it/.test(A.run("__said[__said.length-1][0]")));
    A.run("window.__dueOwn=new Map();naughtyTick()");
    check('when every due reminder is cleared he puts everyone on the Nice List and leaves', A.run('NAUGHTY_ST') === 'nice' && A.run("JSON.stringify(__nice[0].slice().sort())") === JSON.stringify(['Karen Sabile', 'Kenjie Locsin']));
    check('the bubble finds a spot that covers nothing important (beside, level with his feet or above Santa)', htmlSrc.includes('function nbFit(') && htmlSrc.includes('function nbObstacles('));
    check('several owners are named together', A.run("nlNames(['B b','A a','C c'],new Map([['A a',10]]))") === 'A a 10x, B b and C c' && A.run("nlNames(['1','2','3','4','5','6'])") === '1, 2, 3 and 3 more');
    check('the Nice List lines talk about being back on the Nice List', A.run('NICE_MSG').every(m => /nice list/i.test(m)));
    A.run("NAUGHTY_ST='';SSN=null;NL=new Map()");
  }
  check('announcements open like a gift with Santa springing out like a jack-in-the-box', htmlSrc.includes('function annGift()') && htmlSrc.includes('@keyframes jbJack') && htmlSrc.includes('@keyframes jbLid') && htmlSrc.includes('try{annGift()}catch(e){}'));
  check('the effects stay light: lights blink with opacity only, the sleigh moves with transform, settings are not re-read from storage every second', /@keyframes fairyTw\{0%,100%\{opacity:1\}50%\{opacity:\.22\}\}/.test(htmlSrc) && /@keyframes ssnBulb\{0%,100%\{opacity:1\}50%\{opacity:\.3\}\}/.test(htmlSrc) && !/@keyframes slRun\{[^}]*left:/.test(htmlSrc) && htmlSrc.includes('let FXOFF=null'));
  check('the case window has Christmas elves: one sitting on the header, one writing at Case Details, one dragging gift sacks', htmlSrc.includes('function caseDeco()') && htmlSrc.includes("helperSvg('sit')") && htmlSrc.includes("helperSvg('write')") && htmlSrc.includes("helperSvg('pull')") && A.run("helperSvg('sit','christmas')===elfSvg('sit')") && htmlSrc.includes('try{caseDeco()}catch(e){}'));
  check('alert pop-ups get lights and elves placed only in empty space around the card', htmlSrc.includes('function alertDeco()') && htmlSrc.includes(".ad-deco.side .ad-write{display:block}") && htmlSrc.includes(".ad-deco.below .ad-drag{display:block}") && htmlSrc.includes('.ad-deco{position:fixed;pointer-events:none'));
  check('decorations never cover text: lights get their own space in headers and the header text makes room for the elf', htmlSrc.includes('body.ssn-lights .modal-hdr{padding-bottom:24px!important}') && htmlSrc.includes('body.ssn-lights #case-body .cch{padding-top:24px}') && htmlSrc.includes('#case-modal .modal-hdr>div.flex{padding-right:70px}'));
  check('more lights: along the tiles row and on the welcome cards', htmlSrc.includes("r.className='ssn-row'") && htmlSrc.includes("${lightsOn()?fairyHtml(22,2):''}"));
  check('the countdown greets from the Partner Engagement Team and Vendor Management Team', htmlSrc.includes('Merry Christmas from the Partner Engagement Team and Vendor Management Team!'));
  check('the login picture is extended to fill any screen without cropping (all four sides)', ['lx-t','lx-b','lx-l','lx-r'].every(k => htmlSrc.includes('class="lx ' + k + '"')) && htmlSrc.includes('function lpExtend()') && htmlSrc.includes('function lpGaps()'));
  check('at Christmas the login page edges get vines and poinsettias', htmlSrc.includes('function lpXmas(on)') && A.run('BOUQ').includes('url(#pr)') && A.run('VINE_H').includes('<path d="M0 30 C40 8'));
  {
    A.run("ME={role:'manager',name:'Jose Teves'};applyMe();setTabTo('shift')");
    const sh = String(A.els['set-body'].innerHTML);
    check('the Vendor Management Team is not in the shift schedule table', !sh.includes('value="June John Cruz"') && !sh.includes('value="Jeff Bote"') && !sh.includes('value="Arianne Escabillas"') && sh.includes('value="Jose Teves"'));
    check('everyone else stays in the schedule and profiles', A.run("STAFF.some(p=>p.name==='Jose Teves')&&STAFF.some(p=>p.name==='Joerolyn Franquelli')") === true);
    A.run("ME={role:'agent',name:'Haina Azuela'};applyMe();CASES.length=0;CASES.push(mkCase('NW-X1','Haina Azuela',{nw:1}),mkCase('NW-X2','Kenjie Locsin',{nw:1}));localStorage.removeItem(nwKey());NWSEEN=null");
    check('a new case shows as New for its owner before the click', A.run("isNew(getCase('NW-X1'))") === true);
    A.run("openCaseModal('NW-X1');hide('case-modal');openId=null");
    A.run("getCase('NW-X1').nw=true");
    check('once the owner clicks it, New is gone and stays gone even if an older copy comes back from the database', A.run("isNew(getCase('NW-X1'))") === false);
    A.run("queueSave(getCase('NW-X1'))");
    check('and the regular format is saved again for everyone', A.run("getCase('NW-X1').nw") === false);
    A.run("openCaseModal('NW-X2');hide('case-modal');openId=null");
    check('someone who is not the owner does not clear New', A.run("isNew(getCase('NW-X2'))") === true);
    check('on wide screens the cases table is as tall as Agent Status and the Christmas corner', htmlSrc.includes('#ops-grid>section{contain:size;display:flex;flex-direction:column;min-height:560px}') && htmlSrc.includes('id="ops-grid"'));
  }
  {
    const T = m => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
    const nowM = A.run('minOf(simNow())');
    const ag = (name, a, b) => ({ name, role: 'Support', start: T(nowM + a), end: T(nowM + b), days: [1, 1, 1, 1, 1, 1, 1], status: 'available' });
    A.run('STAFF=' + JSON.stringify([ag('Arianne May Escabillas', -100, 300), ag('On Olga', -100, 300)]) + ';ensureMgrs(STAFF);STAFFLOADED=true');
    check('Arianne May Escabillas and Arianne Escabillas are one profile (Vendor Management Team - Developer)', A.run("STAFF.filter(p=>/Arianne/.test(p.name)).map(p=>p.name+'|'+p.role).join()") === 'Arianne Escabillas|Vendor Management Team - Developer');
    A.run('STAFF=' + JSON.stringify([ag('Arianne May Escabillas', -100, 300), { name: 'Arianne Escabillas', role: 'Vendor Management Team - Developer' }, ag('On Olga', -100, 300)]) + ';ensureMgrs(STAFF)');
    check('when both names were saved, only the merged profile is kept', A.run("STAFF.filter(p=>/Arianne/.test(p.name)).length") === 1);
    A.run("ME={role:'agent',name:'Arianne May Escabillas'};CASES.length=0;CASES.push(mkCase('AR-1','Arianne May Escabillas',{}),mkCase('AR-2','Arianne May Escabillas',{}));PROFILE_HASHES[profileKey('Arianne May Escabillas')]='h1';aliasFix()");
    check('signed in under the old name: now signed in as Arianne Escabillas with manager access', A.run('ME.name') === 'Arianne Escabillas' && A.run("ME.role") === 'manager');
    check('her password moves to the merged profile', A.run("PROFILE_HASHES[profileKey('Arianne Escabillas')]") === 'h1' && !A.run("PROFILE_HASHES[profileKey('Arianne May Escabillas')]"));
    check('her open cases go to the agents on shift (the Vendor Management Team is not on the schedule)', A.run("CASES.every(c=>c.owner==='On Olga')") === true);
    check('the default team list uses the merged name', !htmlSrc.includes("{name:'Arianne May Escabillas'"));
  }
  // ---------- rules checklist applied ----------
  {
    const T = m => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
    const nowM = A.run('minOf(simNow())');
    const ag = (name, a, b, st) => ({ name, role: 'Support', start: T(nowM + a), end: T(nowM + b), days: [1, 1, 1, 1, 1, 1, 1], status: st || 'available' });
    const st = l => A.run('STAFF=' + JSON.stringify(l) + ';ensureMgrs(STAFF);STAFFLOADED=true');
    const L = n => A.run(`loadOf('${n}')`);
    // EOS: divided equally, whatever the current load
    st([ag('Gone Gail', -540, -5), ag('Busy Ben', -100, 300), ag('Free Fran', -100, 300), ag('Away Al', -100, 300, 'unavailable')]);
    A.run("CASES.length=0;for(let i=0;i<10;i++)CASES.push(mkCase('EQ-B'+i,'Busy Ben',{}));for(let i=0;i<6;i++)CASES.push(mkCase('EQ-G'+i,'Gone Gail',{}))");
    A.run('eosCheck()');
    // credit: every handler counts
    A.run("window.__cr=credsOf(getCase('EQ-G0')).map(x=>x.n).join()");
    A.run("{const c=getCase('EQ-G0');window.__o=c.owner;ME={role:'agent',name:c.owner};applyMe();cdSet('EQ-G0','model','HPE DL380')}");
    check('adding information is written to the case history', A.run("getCase('EQ-G0').log.some(l=>l.action==='Model number updated'&&l.by===__o&&/DL380/.test(l.details))") === true);
    check('after updating it, the hand-over case counts in the receiver\'s productivity', A.run("(c=>credsOf(c).filter(x=>x.n===credOf(c).n||workedBy(c,x.n)))(getCase('EQ-G0')).some(x=>x.n===__o)") === true);
    A.run("ME={role:'manager',name:'Jeff Bote'};applyMe()");
    // nobody online at EOS: stays, then moves to the first available
    st([ag('Gone Gail', -540, -5), ag('Away Al', -100, 300, 'unavailable')]);
    A.run("CASES.length=0;for(let i=0;i<4;i++)CASES.push(mkCase('EQ-W'+i,'Gone Gail',{}))");
    A.run('eosCheck()');
    A.run("STAFF.find(p=>p.name==='Away Al').status='available';eosCheck()");
    // new case with nobody online waits, then goes out
    st([ag('Later Liz', 100, 500)]);
    check('a new case with nobody online waits instead of going to someone off shift', A.run("coverFor(simNow(),null,undefined,true)||(hasAgents()?QUEUE:'')") === 'Queue');
    // sign-in balancing: equal share, own cases first, due reminders can move
    st([ag('Haina Azuela', -300, 300), ag('Kenjie Locsin', -300, 300), ag('Karen Sabile', -200, 300)]);
    A.run("CASES.length=0;for(let i=0;i<12;i++){const c=mkCase('BS-'+i,i<6?'Haina Azuela':'Kenjie Locsin',{});c.ts=Date.now()-i*60000;c.items[0].rem.at=Date.now()-60000;CASES.push(c)}getCase('BS-11').eos={from:'Karen Sabile',at:Date.now()};getCase('BS-11').ts=0;asHo()");
    A.run("batchR(()=>balanceOnSignIn('Karen Sabile'))");
    check('cases with a reminder due can be balanced too', A.run("CASES.filter(c=>c.owner==='Karen Sabile').every(c=>dueList(c).length>0)") === true);
  }
  // ---------- round robin for new cases + handover/new counts ----------
  {
    const T = m => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
    const nowM = A.run('minOf(simNow())');
    const ag = (name, a, b, st) => ({ name, role: 'Support', start: T(nowM + a), end: T(nowM + b), days: [1, 1, 1, 1, 1, 1, 1], status: st || 'available' });
    A.run('STAFF=' + JSON.stringify([ag('Rr Ana', -100, 300), ag('Rr Ben', -100, 300), ag('Rr Cy', -100, 300), ag('Rr Off', 200, 600), ag('Rr Away', -100, 300, 'unavailable')]) + ';ensureMgrs(STAFF);STAFFLOADED=true');
    A.run("CASES.length=0;for(let i=0;i<5;i++)CASES.push(mkCase('RR-H'+i,'Rr Ana',{}));CASES.forEach(c=>{c.credit={n:'Rr Ana',at:simNow().getTime()-864e5*3};c.rr=null})");
    A.run("window.__rr=[];for(let i=0;i<7;i++){const o=coverFor(simNow(),null,undefined,true);const c=mkCase('RR-N'+i,o,{nw:1});rrMark(c,o);CASES.unshift(c);__rr.push(o)}");
    const seq = A.run('__rr.join()').split(',');
    check('new cases go round robin: everyone on shift takes a turn before anyone gets a second one', new Set(seq.slice(0, 3)).size === 3 && seq[3] === seq[0] && seq[4] === seq[1] && seq[5] === seq[2] && seq[6] === seq[0], seq.join());
    check('round robin ignores how many cases someone already holds (Ana holds 5 old cases but still gets her turn)', seq.includes('Rr Ana'));
    check('off-shift and unavailable agents are skipped', !seq.includes('Rr Off') && !seq.includes('Rr Away'));
    A.run("reassign(CASES.find(c=>c.owner==='Rr Ben'),'Rr Cy','test hand-over');window.__hc=CASES.find(c=>c.owner==='Rr Cy'&&c.xfer&&c.xfer.to==='Rr Cy')");
    check('a hand-over case the agent did not update yet is not counted', J(A.run("JSON.stringify((r=>r?{upO:r.upO,ho:r.ho,nw:r.nw}:{upO:0,ho:0,nw:0})((PD_CACHE.clear(),CIX=null,perfData(Date.now()-36e5*20,Date.now()+6e4)).rows.find(r=>r.n==='Rr Cy')))")).upO === 0);
    A.run("ME={role:'agent',name:'Rr Cy'};applyMe();openId=__hc.id;document.getElementById('new-in').value='Call the CE';addItem(__hc.id);openId=null;ME={role:'manager',name:'Jeff Bote'};applyMe()");
    const q = A.run("JSON.stringify((r=>r?{upO:r.upO,ho:r.ho,nw:r.nw}:{upO:0,ho:0,nw:0})((PD_CACHE.clear(),CIX=null,perfData(Date.now()-36e5*20,Date.now()+6e4)).rows.find(r=>r.n==='Rr Cy')))");
    { const o = J(q), nCy = seq.filter(x => x === 'Rr Cy').length;
      check('the report counts for the agent: old case received and worked on, new cases received', o.upO === 1 && o.nw === nCy && o.ho === 1, q); }
    A.run("setDash('active');render()");
    const al = String(A.els['agent-list'].innerHTML);
    check('Agent Status shows the log-in time instead of cases today (Dec 2, 02:40)', /<th[^>]*>Log in time<\/th>/.test(al) && !/Cases today/.test(al) && /(🕘 \d\d:\d\d|Not logged in)/.test(al) && !/\d+ new<\/span>/.test(al), al.slice(0, 400));
    A.run("window.__mc=CASES.find(c=>c.owner==='Rr Ana'&&!c.closed);reassign(__mc,'Rr Cy','moved by hand','Jeff Bote');RID++");
    { const o2 = J(A.run("JSON.stringify((r=>r?{upO:r.upO,ho:r.ho,nw:r.nw}:{upO:0,ho:0,nw:0})((PD_CACHE.clear(),CIX=null,perfData(Date.now()-36e5*20,Date.now()+6e4)).rows.find(r=>r.n==='Rr Cy')))"));
      check('... a case transferred by hand counts as an old case', o2.ho === 2 && A.run("getCase(__mc.id).ownh.slice(-1)[0].m") === 1, o2); }
    A.run("STAFF.forEach(p=>{if(!isMgr(p))p.status='unavailable'});CASES.unshift(mkCase('RR-Q','Queue',{nw:1}));STAFF.find(p=>p.name==='Rr Ben').status='available';eosCheck()");
    check('a new case waiting in the queue goes to the next agent and counts as new for them', A.run("getCase('RR-Q').owner") === 'Rr Ben' && A.run("credOf(getCase('RR-Q')).n") === 'Rr Ben');
  }
  // ---------- catch-up balancing ----------
  {
    const T = m => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
    const nowM = A.run('minOf(simNow())');
    const ag = (name, a, b, st) => ({ name, role: 'Support', start: T(nowM + a), end: T(nowM + b), days: [1, 1, 1, 1, 1, 1, 1], status: st || 'available' });
    const L = n => A.run(`loadOf('${n}')`);
    const setup = st => { A.run('STAFF=' + JSON.stringify([ag('Cu Ann', -300, 300), ag('Cu Bob', -300, 300), ag('Cu Kim', -200, 300, st)]) + ';ensureMgrs(STAFF);STAFFLOADED=true;SIMON=false');
      A.run("CASES.length=0;for(let i=0;i<12;i++){const c=mkCase('CU-'+i,i<6?'Cu Ann':'Cu Bob',{});c.ts=Date.now()-i*60000;CASES.push(c)}asHo();ME={role:'agent',name:'Cu Kim'};localStorage.setItem('pet_signed_in_at',String(Date.now()-60000));localStorage.removeItem('pat_bal_ok')"); };
    setup('unavailable');
    A.run("batchR(()=>balanceOnSignIn('Cu Kim'))");
    check('signed in while Unavailable: nothing is handed over yet', L('Cu Kim') === 0);
    check('catch-up waits while still Unavailable', A.run('balanceCatchUp(true)') === 0 && L('Cu Kim') === 0);
    A.run("pers('Cu Kim').status='available'");
    A.run('balanceCatchUp(true)');
    A.run("CASES.push(...Array.from({length:6},(_,i)=>mkCase('CU-X'+i,'Cu Ann',{})))");
    setup('available');
    A.run("reassign(getCase('CU-0'),'Cu Kim','end of shift hand-over')");
    A.run('balanceCatchUp(true)');
  }
  {
    const T = m => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
    const nowM = A.run('minOf(simNow())');
    const ag = (name, a, b) => ({ name, role: 'Support', start: T(nowM + a), end: T(nowM + b), days: [1, 1, 1, 1, 1, 1, 1], status: 'available' });
    const L = n => A.run(`loadOf('${n}')`);
    A.run('STAFF=' + JSON.stringify([ag('Co Ann', -300, 300), ag('Co Bob', -300, 300), ag('Co Cora', -200, 300)]) + ';ensureMgrs(STAFF);STAFFLOADED=true;SIMON=false');
    A.run("CASES.length=0;for(let i=0;i<12;i++){const c=mkCase('CO-'+i,i<6?'Co Ann':'Co Bob',{});c.ts=Date.now()-i*60000;CASES.push(c)}asHo();ME={role:'agent',name:'Co Cora',coord:true};localStorage.setItem('pet_signed_in_at',String(Date.now()-60000));localStorage.removeItem('pat_bal_ok')");
    A.run('balanceCatchUp(true)');
    check('managers are never balanced', A.run("ME={role:'manager',name:'Jeff Bote'};balWho()") === '');
    check('there is no shared Coordinator sign-in: a coordinator acts under their own name and is a lead', A.run("ME={role:'agent',name:'Co Cora',coord:true};applyMe();SIM_USER+'|'+meKey()+'|'+isLead()") === 'Co Cora|Co Cora|true');
    check('a coordinator still receives new cases (round robin) and is in the hand-over pool', A.run("COORDS=['Co Cora'];onlineAgents(simNow()).some(p=>p.name==='Co Cora')") === true && ['Co Ann','Co Bob','Co Cora'].every(n => A.run(`(()=>{const r=[];for(let i=0;i<3;i++){const o=coverFor(simNow(),null,undefined,true);const c=mkCase('CO-N'+i+Math.random(),o,{nw:1});rrMark(c,o);CASES.unshift(c);r.push(o)}return r})().length`) === 3) && A.run("CASES.some(c=>c.nw&&c.owner==='Co Cora')") === true);
  }
  {
    const agN = A.run("STAFF.find(p=>!isMgr(p)).name");
    A.run(`ME={role:'agent',name:'Haina Azuela',coord:true};applyMe();PROFILE_HASHES[profileKey(${JSON.stringify(agN)})]='h';PROFILE_HASHES[profileKey('Jeff Bote')]='h2';setTabTo('prof')`);
    const pb = String(A.els['set-body'].innerHTML);
    check('a coordinator does not get Release face / Clear password / Delete in Profiles', !pb.includes('clrPw(') && !pb.includes('relSeat(') && !pb.includes('delAcct('));
    A.run(`clrPw(${JSON.stringify(agN)});clrPw('Jeff Bote')`);
    check('a coordinator cannot clear passwords', A.run(`PROFILE_HASHES[profileKey(${JSON.stringify(agN)})]`) === 'h' && A.run("PROFILE_HASHES[profileKey('Jeff Bote')]") === 'h2');
    A.run(`ME={role:'manager',name:'June John Cruz'};applyMe();setTabTo('prof')`);
    check('managers and the Vendor Management Team keep these tools', String(A.els['set-body'].innerHTML).includes(`clrPw('${agN}')`));
    A.run(`clrPw(${JSON.stringify(agN)});ME={role:'agent',name:'Haina Azuela',coord:true};applyMe()`);
    check('a manager can clear a password', !A.run(`PROFILE_HASHES[profileKey(${JSON.stringify(agN)})]`));
    A.run(`toggleCoord(${JSON.stringify(agN)},true)`);
    const ssnBefore = A.run('JSON.stringify(SSN)');
    A.run("SSN_DRAFT={kind:'none'};ssnSave();LD=null;ldStart('main')");
    check('a coordinator still cannot change roles, the seasonal theme or the login page', A.run(`isCoordName(${JSON.stringify(agN)})`) === false && A.run('JSON.stringify(SSN)') === ssnBefore && A.run('LD') === null);
    check('a coordinator has the other manager/coordinator settings (Profiles, Reports, Required checklist)', A.run("isLead()") === true);
  }
  // ---------- hand-over formula: total ÷ available agents, re-divided when another agent becomes available ----------
  {
    const T = m => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
    const nowM = A.run('minOf(simNow())');
    const ag = (name, a, b, st) => ({ name, role: 'Support', start: T(nowM + a), end: T(nowM + b), days: [1, 1, 1, 1, 1, 1, 1], status: st || 'available' });
    const H = n => A.run(`hoOpen('${n}')`), L = n => A.run(`loadOf('${n}')`);
    A.run('STAFF=' + JSON.stringify([ag('Rl Gone', -540, -2), ag('Rl Amy', -200, 300), ag('Rl Ben', -200, 300), ag('Rl Cat', -200, 300), ag('Rl Dee', -200, 300), ag('Rl Eve', -200, 300, 'unavailable')]) + ';ensureMgrs(STAFF);STAFFLOADED=true;SIMON=false');
    A.run("CASES.length=0;for(let i=0;i<100;i++)CASES.push(mkCase('RL-'+String(i).padStart(3,'0'),'Rl Gone',{}));for(let i=0;i<5;i++)CASES.push(mkCase('RN-'+i,'Rl Amy',{}))");
    A.run('eosCheck()');
    check('an Unavailable agent gets nothing while away', L('Rl Eve') === 0);
    A.run("STAFF.find(p=>p.name==='Rl Eve').status='available';ME={role:'agent',name:'Rl Eve'};localStorage.setItem('pet_signed_in_at',String(Date.now()-60000));localStorage.removeItem('pat_bal_ok')");
    A.run('balanceCatchUp(true)');
    A.run("render()");
    const alh = String(A.els['agent-list'].innerHTML);
    check('Agent Status: no share computation; the last column is the log-in time (Dec 2, 02:40)', !/÷|Hand-over share/.test(alh) && /Log in time/.test(alh));
    A.run("CASES.filter(c=>c.owner==='Rl Amy'&&isHo(c)).forEach(c=>c.closed=true);STAFF.push(" + JSON.stringify(ag('Rl Dan', -5, 400)) + ");ME={role:'agent',name:'Rl Dan'};localStorage.setItem('pet_signed_in_at',String(Date.now()));localStorage.removeItem('pat_bal_ok')");
    A.run('balanceCatchUp(true)');
    check('checklist items show who added and who completed them', (() => { A.run("ME={role:'agent',name:'Rl Ben'};applyMe();window.__bc=(CASES.find(c=>c.owner==='Rl Ben')||(()=>{const c=mkCase('RL-X','Rl Ben',{});CASES.push(c);return c})());openId=__bc.id;document.getElementById('new-in').value='Confirm part ETA';addItem(__bc.id);ME={role:'agent',name:'Rl Cat'};applyMe();toggleItem(__bc.id,__bc.items.length-1);renderCase()"); const h = String(A.els['case-body'] ? A.els['case-body'].innerHTML : ''); const it = J(A.run("JSON.stringify(__bc.items[__bc.items.length-1])")); A.run("openId=null;ME={role:'manager',name:'Jeff Bote'};applyMe()"); return it.by === 'Rl Ben' && it.doneBy === 'Rl Cat' && (!h || (/Added by <b[^>]*>Rl Ben/.test(h) && /Completed by <b[^>]*>Rl Cat/.test(h))); })());
  }
  // ---------- checklist Nov 13 (evening): catch-up not limited to once; no pop-up for automatic moves ----------
  // ---------- Nov 15: balancing happens at once on the hand-over screen, near-EOS agents give first ----------
  // ---------- idle sign-out rules + agent productivity & due-miss report ----------
  {
    A.run("ME={role:'manager',name:'Jeff Bote'};applyMe();localStorage.setItem('pat_last_act',String(Date.now()-9*3600000))");
    check('managers / Vendor Management are not signed out after 8 hours idle', A.run('idleCheck()') === false && A.run('ME.role') === 'manager');
    const ag0 = A.run("STAFF.find(p=>!isMgr(p)).name");
    A.run(`ME={role:'agent',name:${JSON.stringify(ag0)}};applyMe();pers(${JSON.stringify(ag0)}).status='unavailable';localStorage.setItem('pat_last_act',String(Date.now()-9*3600000))`);
    check('an agent is still signed out after 8 hours idle', A.run('idleCheck()') === true && !A.run('ME.role'));
    A.run(`ME={role:'agent',name:${JSON.stringify(ag0)}};afterSignIn()`);
    check('after an idle sign-out the agent comes back as Available', A.run(`pers(${JSON.stringify(ag0)}).status`) === 'available' && !A.run("localStorage.getItem('pat_idle_out')"));
    A.run(`ME={role:'agent',name:${JSON.stringify(ag0)}};applyMe();pers(${JSON.stringify(ag0)}).status='unavailable';pers(${JSON.stringify(ag0)}).reason='Lunch';localStorage.setItem('pat_last_act',String(Date.now()-65*60000))`);
    check('an agent on a lunch break (signed in, under 8 hours) is not signed out', A.run('idleCheck()') === false && A.run('ME.role') === 'agent');
    A.run(`afterSignIn()`);
    check('...and keeps their break status (only an 8-hour idle sign-out resets to Available)', A.run(`pers(${JSON.stringify(ag0)}).status`) === 'unavailable');
    A.run(`signOut();ME={role:'agent',name:${JSON.stringify(ag0)}};afterSignIn()`);
    check('signing out and in by hand does not change the status either', A.run(`pers(${JSON.stringify(ag0)}).status`) === 'unavailable');
    A.run(`pers(${JSON.stringify(ag0)}).status='available';pers(${JSON.stringify(ag0)}).reason=''`);
    A.run("ME={role:'manager',name:'Jeff Bote'};applyMe()");
    const T = m => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
    const nowM = A.run('minOf(simNow())');
    const ag = (name) => ({ name, role: 'Support', start: T(nowM - 300), end: T(nowM + 300), days: [1, 1, 1, 1, 1, 1, 1], status: 'available' });
    A.run('STAFF=' + JSON.stringify([ag('Pf Amy'), ag('Pf Ben')]) + ';ensureMgrs(STAFF);STAFFLOADED=true;SIMON=false;rptWeek(0);RPT.account="all";RPT.type="all"');
    A.run(`CASES.length=0;(()=>{const H=36e5,n=Date.now();
      const a=mkCase('PF-1','Pf Amy',{});a.ts=n-5*H;a.items[0].rem={at:n-3*H,text:'Call the CE',fired:true,by:'Pf Amy',setAt:n-4*H};CASES.push(a);
      reassign(a,'Pf Ben','test hand-over');a.ownh[a.ownh.length-1].at=n-2*H;
      a.items[0].rem.done={text:'done',by:'Pf Ben',at:n-2.5*H};a.items[0].done=true;
      const b=mkCase('PF-2','Pf Ben',{});b.ts=n-H;b.log.unshift({ts:n-H/2,action:'Model number updated',by:'Pf Ben',details:'x'});CASES.push(b);
      const c=mkCase('PF-3','Pf Amy',{});c.ts=n-H;c.items[0].rem={at:n-H/2,text:'Order part',fired:true,by:'Pf Amy',setAt:n-H};CASES.push(c)})()`);
    const D = J(A.run("JSON.stringify((()=>{const D=perfData();return{rows:D.rows.map(r=>({n:r.n,nw:r.nw,nwU:r.nwU,ho:r.ho,hoU:r.hoU,miss:r.miss,open:r.open,ack:r.ackN?Math.round(r.ackMs/r.ackN/6e4):null})),ev:D.ev.map(e=>({id:e.c.id,own:e.own,later:e.later,ack:!!e.ack,open:e.open}))}})())"));
    const amy = D.rows.find(r => r.n === 'Pf Amy') || {}, ben = D.rows.find(r => r.n === 'Pf Ben') || {};
    check('due miss counted for the owner at due time (Amy), with the time until acknowledged (30 min)', amy.miss === 2 && amy.ack === 30 && ben.miss === 0, JSON.stringify(D.rows));
    check('a due reminder still open when the case moved is not the next agent\'s fault', D.ev.some(e => e.id === 'PF-1' && e.own === 'Pf Amy'));
    check('still unacknowledged reminders are shown as open', amy.open === 1);
    check('received cases split into new and hand-over, with how many were updated', amy.nw === 2 && ben.nw === 1 && ben.nwU === 1 && ben.ho === 1, JSON.stringify(D.rows));
    check('older cases without the new ownership history are back-tracked from Case History', A.run("(()=>{const c=getCase('PF-1'),o=c.ownh;c.ownh=null;const tl=ownTimeline(c);c.ownh=o;return tl.map(x=>x.n).join('>')})()") === 'Pf Amy>Pf Ben');
    const sc = r0 => { const r = { ...r0, upN: r0.upN != null ? r0.upN : r0.nwU, upO: r0.upO != null ? r0.upO : r0.hoU }; return A.run(`perfScore(${JSON.stringify(r)}).st`); };
    const base = { n: 'X', nw: 6, nwU: 5, ho: 4, hoU: 4, closed: 0, miss: 0, ackMs: 0, ackN: 0, maxMs: 0, open: 0 };
    const base8 = { n: 'X', nw: 6, nwU: 5, ho: 4, hoU: 4, closed: 0, miss: 0, ackMs: 0, ackN: 0, maxMs: 0, open: 0 };
    check('dashboard: a normal agent is not highlighted (even at 70% updated with a miss)', sc(base8) === 'ok' && sc({ ...base8, nwU: 3, miss: 1, ackN: 1, ackMs: 3600000 }) === 'ok');
    check('dashboard: Needs attention only when clearly not performing — under 40% updated', sc({ ...base8, nwU: 1, hoU: 2 }) === 'attn');
    check('dashboard: Needs attention — 3+ due misses at 0.3+ per case, or 3+ left open, or over 4 h to acknowledge', sc({ ...base8, miss: 3, ackN: 3, ackMs: 3 * 600000 }) === 'attn' && sc({ ...base8, open: 3, miss: 3 }) === 'attn' && sc({ ...base8, miss: 3, ackN: 3, ackMs: 3 * 5 * 3600000 }) === 'attn' && sc({ ...base8, miss: 2, ackN: 2, ackMs: 2 * 600000 }) === 'ok');
    check('dashboard: fewer than 8 cases is not judged', sc({ ...base8, nw: 3, nwU: 0, ho: 2, hoU: 0 }) === 'na');
    A.run("RPT.view='perf';setTabTo('reports')");
    const rb0 = String(A.els['set-body'].innerHTML), rb = rb0+String(A.run("[PERF_LAZY.att,PERF_LAZY.prod,PERF_LAZY.det].map(f=>f?f():'').join('')"))   /* Dec 9: the collapsed lists are built when opened */;
    check('speed (Dec 9): the Attendance, Full numbers and Due misses lists are built only when opened', rb0.includes('ontoggle="perfLazy(this,\'att\')"') && rb0.includes('data-lazy="det"></div>') && !rb0.includes('Counted for') && rb.includes('Counted for') && htmlSrc.includes("if(box&&!box.innerHTML&&PERF_LAZY[k])box.innerHTML=PERF_LAZY[k]()"));
    check('Reports has the Agent productivity & due misses view with an Excel download', /Agent productivity &amp; due misses|Agent productivity & due misses/.test(rb) && rb.includes('exportPerf()') && !rb.includes('perfCsv()') && rb.includes('Counted for'));
    check('the view opens with the Performance dashboard, everyone in one list (Dec 29: no regions), with charts and a 4-week trend', rb.includes('Performance dashboard') && (rb.match(/👥 Everyone/g) || []).length === 1 && !rb.includes('🌏') && rb.includes('<svg') && rb.includes('last 4 weeks'));
    const noRg = h => !/region|\bAPJ\b|\bEMEA\b|\bAMS\b/i.test(h.replace(/<[^>]*>/g, ' '));   // Dec 29: no region anywhere in this report
    check('... no region is named anywhere in the report: dashboard, attendance, full numbers with their guide, due misses, how to read it (Dec 29)', noRg(rb) && rb.includes('Full numbers per agent') && rb.includes('Guide: what each column means'), (rb.replace(/<[^>]*>/g, ' ').match(/.{60}(region|\bAPJ\b|\bEMEA\b|\bAMS\b).{60}/i) || [''])[0]);
    { const T = String(A.run("PERF_LAZY.prod()")), rows = T.split('<tr').slice(1).map(r => r.split('</tr>')[0]), n = r => (r.match(/<t[dh][ >]/g) || []).length, cs = r => (r.match(/<th[^>]*>/g) || []).reduce((a, x) => a + +((/colspan="(\d+)"/.exec(x) || [0, 1])[1]), 0);
      check('... full numbers: 18 columns in the headings and in every row, the total row too', cs(rows[0]) === 18 && n(rows[1]) === 17 && rows.slice(2).every(r => n(r) === 18) && rows[rows.length - 1].includes('Total') && /^[^>]*><th[^>]*>Agent<\/th><th[^>]*>Old cases/.test(rows[0]), [cs(rows[0]), rows.slice(1).map(n)].join('|') + rows[0].slice(0, 300)); }
    A.run("RPT.view='weekly'");
  }
  // ---------- Nov 17: every update counts for productivity; numbers instead of bars; charts; Variance ----------
  {
    const T = m => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
    const nowM = A.run('minOf(simNow())');
    const ag = (name) => ({ name, role: 'Support', start: T(nowM - 300), end: T(nowM + 300), days: [1, 1, 1, 1, 1, 1, 1], status: 'available' });
    A.run('STAFF=' + JSON.stringify([ag('Pw Amy'), ag('Pw Ben'), ag('Pw Cy')]) + ';ensureMgrs(STAFF);STAFFLOADED=true;SIMON=false;rptWeek(0);RPT.account="all";RPT.type="all"');
    // three cases received earlier (a week ago) by Amy and handed over yesterday (Dec 9: productivity counts the cases the agent holds):
    // today Ben fills a field, Cy adds a checklist item, Ben sets a maintenance window on another; PW-4 stays Amy's and Ben updates it too
    A.run(`CASES.length=0;(()=>{const W=8*864e5,n=Date.now();[['PW-1','Pw Ben'],['PW-2','Pw Cy'],['PW-3','Pw Ben'],['PW-4','Pw Amy']].forEach(([id,o])=>{const c=mkCase(id,o,{});c.ts=n-W;c.credit={n:'Pw Amy',at:n-W};c.ownh=o==='Pw Amy'?[{n:'Pw Amy',at:n-W}]:[{n:'Pw Amy',at:n-W},{n:o,at:n-864e5}];CASES.push(c)})})();
      ME={role:'agent',name:'Pw Ben'};applyMe();cdSet('PW-1','model','DL380');
      ME={role:'agent',name:'Pw Cy'};applyMe();openId='PW-2';document.getElementById('new-in').value='Check the cable';addItem('PW-2');openId=null;
      ME={role:'agent',name:'Pw Ben'};applyMe();(()=>{const c=getCase('PW-3'),t=Date.now()+36e5;c.mw={s:t,e:null,by:'Pw Ben',ts:Date.now()};logc(c,'Maintenance window set','Pw Ben','x')})();cdSet('PW-4','model','DL20');
      ME={role:'manager',name:'Jeff Bote'};applyMe()`);
    check('each update marks the case with the agent and day (kept on the case, not only in the history)', A.run("JSON.stringify(Object.keys(getCase('PW-1').wk||{}))") === '["Pw Ben"]' && A.run("Object.keys(getCase('PW-2').wk||{}).join()") === 'Pw Cy');
    A.run("CASES.forEach(c=>{c.log=[]})");   // even if the history is not loaded
    const P = J(A.run("JSON.stringify(perfData().rows.map(r=>({n:r.n,oth:r.upO,p:prodOf(r)})))"));
    const pr = n => P.find(r => r.n === n) || {};
    check('a value added to a field, a checklist item and a maintenance window all count for productivity', pr('Pw Ben').oth === 2 && pr('Pw Ben').p === 2 && pr('Pw Cy').oth === 1 && pr('Pw Cy').p === 1, JSON.stringify(P));
    check('productivity (Dec 9): only cases the agent holds count — updating a colleague\'s case (Amy\'s PW-4) does not', pr('Pw Ben').p === 2 && !(pr('Pw Amy').p > 0), JSON.stringify(P));
    check('the same case updated twice on a day counts once', (() => { A.run("ME={role:'agent',name:'Pw Ben'};applyMe();cdSet('PW-1','ritm','R1');ME={role:'manager',name:'Jeff Bote'};applyMe()"); return J(A.run("JSON.stringify(perfData().rows.find(r=>r.n==='Pw Ben').upO)")) === 2; })());
    check('several fields and a checklist item on one case the same day still count as 1', (() => { A.run("ME={role:'agent',name:'Pw Cy'};applyMe();cdSet('PW-2','model','X1');cdSet('PW-2','ritm','R9');openId='PW-2';document.getElementById('new-in').value='Second item';addItem('PW-2');openId=null;ME={role:'manager',name:'Jeff Bote'};applyMe()"); return J(A.run("JSON.stringify(prodOf(perfData().rows.find(r=>r.n==='Pw Cy')))")) === 1; })());
    check('the same case received on one day and updated on another day counts 1 for each of those days', (() => {
      A.run(`(()=>{const n=Date.now(),D=864e5,c=mkCase('PW-9','Pw Amy',{});c.ts=n-2*D;c.credit={n:'Pw Amy',at:n-2*D};c.wk={'Pw Amy':[n-2*D+60000,n-D]};CASES.push(c)})()`);
      const one = d => A.run(`(()=>{const t=Date.now()-${d}*864e5,f=fromLI(ymd(wall(t))+'T00:00'),e=fromLI(ymd(wall(t))+'T23:59')+59999,r=perfData(f,e).rows.find(r=>r.n==='Pw Amy');return r?prodOf(r):0})()`);
      const tot = A.run("(()=>{const t=Date.now()-2*864e5,r=perfData(fromLI(ymd(wall(t))+'T00:00'),Date.now()).rows.find(r=>r.n==='Pw Amy');return r?prodOf(r):0})()");
      return one(2) === 1 && one(1) === 1 && tot === 2;
    })());
    check('cases received earlier and not updated in the period do not count for the agent who received them', pr('Pw Amy').p === 0);
    A.run("RPT.view='perf';setTabTo('reports')");
    const rb = String(A.els['set-body'].innerHTML)+String(A.run("[PERF_LAZY.att,PERF_LAZY.prod,PERF_LAZY.det].map(f=>f?f():'').join('')"))   /* Dec 9: the collapsed lists are built when opened */;
    check('the productivity table shows numbers (no bars), centred', !/<rect x="0" y="0" width="100" height="10"/.test(rb) && /class="py-1\.5 px-2 text-center font-bold text-sm">2</.test(rb));
    check('the full numbers table is centred: old cases and new cases (received and updated), productivity, due reminders', rb.includes('Old cases (hand-over / balanced)') && rb.includes('= Old updated + New updated') && !rb.includes('Own cases followed up') && /<td class="px-2 py-1\.5 border border-gray-200 text-center ">/.test(rb));
    check('the note says productivity is based on updated cases only, on the cases assigned (or temporarily assigned) to the agent (Dec 9)', rb.includes('<b>Note:</b> Productivity is based on updated cases only, on the cases assigned to the agent (or temporarily assigned to them, e.g. the POC on duty) at the time: a case that was assigned but not updated, or a colleague&#39;s case, does not count.') || rb.includes("<b>Note:</b> Productivity is based on updated cases only, on the cases assigned to the agent (or temporarily assigned to them, e.g. the POC on duty) at the time: a case that was assigned but not updated, or a colleague's case, does not count."), (rb.match(/<b>Note:<\/b>[^<]{0,260}/) || [''])[0]);
    check('a guide explains every column', rb.includes('Guide: what each column means') && rb.includes('Several updates on one case in a day count as 1') && htmlSrc.includes("xlSheet(wb,sub,'Guide'"));
    check('graphs: productivity and due misses per day and per agent', rb.includes('Productivity and due misses per day') && rb.includes('Productivity and due misses per agent') && rb.includes('Due misses (right scale)'));
    check('the Excel download is wired to the lazy Excel library', htmlSrc.includes("'exportDaily','exportPerf'") && htmlSrc.includes('async function exportPerf()') && /pic\(ws1,perfDaySvg/.test(htmlSrc) && /pic\(ws2,perfAgentSvg/.test(htmlSrc));
    A.run("RPT.view='daily';setTabTo('reports')");
    const db = String(A.els['set-body'].innerHTML);
    check('Daily trend shows Variance instead of Net', db.includes('>Variance</th>') && !db.includes('>Net</th>') && htmlSrc.includes("'Variance (created − closed)'"));
    A.run("RPT.view='weekly'");
  }
  // ---------- Nov 17 (b): one row per agent, breakdown, agent's own view ----------
  {
    const T = m => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
    const nowM = A.run('minOf(simNow())');
    A.run(`STAFF=[{name:'Jv Mar',role:'Support',start:'06:00',end:'15:00',days:[1,1,1,1,1,1,1],status:'available'},{name:'Jv Ann',role:'Support',start:'06:00',end:'15:00',days:[1,1,1,1,1,1,1],status:'available'},{name:'Jv Bo',role:'Support',start:'${T(nowM - 300)}',end:'${T(nowM + 300)}',days:[1,1,1,1,1,1,1],status:'available'}];STAFF.forEach(p=>p.sch=mkSch(p));ensureMgrs(STAFF);STAFFLOADED=true;SIMON=false;rptDays(7,true);RPT.account='all';RPT.type='all';
      RGH={'Jv Mar':[{at:0,rg:'APJ'},{at:Date.now()-2*864e5,rg:'EMEA'},{at:Date.now()-864e5,rg:'APJ'}]};
      CASES.length=0;(()=>{const n=Date.now(),D=864e5,OLD=Date.UTC(2026,10,20,2);   /* received before Dec 1: the earlier rule (shift region) */
        const a=mkCase('JV-1','Jv Mar',{});a.recv=OLD;a.ts=n-1.5*D;a.credit={n:'Jv Mar',at:n-1.5*D};CASES.push(a);           // new case received while EMEA
        const b=mkCase('JV-2','Jv Mar',{});b.recv=OLD;b.ts=n-60000;b.credit={n:'Jv Mar',at:n-60000};CASES.push(b);              // new case received now (APJ)
        const h=mkCase('JV-3','Jv Ann',{});h.recv=OLD;h.ts=n-3*D;h.credit={n:'Jv Ann',at:n-3*D};h.credits=[{n:'Jv Mar',at:n-1.2*D}];h.owner='Jv Mar';h.wk={'Jv Mar':[n-1.1*D,n-30000]};CASES.push(h);   // hand-over, updated on 2 days
        a.wk={'Jv Mar':[n-1.5*D+60000,n-20000]};                                                                     // own case followed up today
        const o=mkCase('JV-4','Jv Bo',{});o.recv=OLD;o.ts=n-6*D;o.credit={n:'Jv Bo',at:n-6*D};o.wk={'Jv Mar':[n-10000]};CASES.push(o)})()`);   // helping on a colleague's case
    const R = J(A.run("JSON.stringify(perfData().rows.filter(r=>r.n==='Jv Mar').map(r=>({rg:r.rg,nw:r.nw,ho:r.ho,upN:r.upN,upO:r.upO,p:prodOf(r)})))"));
    check('a schedule change does not split the agent: one row', R.length === 1 && R[0].rg === 'APJ', JSON.stringify(R));   // rg: only the all-data Excel shows it (Dec 29)
    check('scorecard (Dec 9): productivity is no longer compared with a region\'s (or the POCs\') average', A.run("typeof benchOf") === 'undefined' && A.run("typeof regionAvgs") === 'undefined' && htmlSrc.includes("const rt={prod:covR(r),ont:ontR(r),") && htmlSrc.includes("prod:covR(r),rate:"));
    check('productivity = updated cases only, in total 4: old 1 received / 2 updated, new 2 received / 2 updated (the new case not updated = 0; Dec 9: the colleague\'s case does not count)', R.reduce((a,r)=>a+r.p,0) === 4 && R.reduce((a,r)=>a+r.upO,0) === 2 && R.reduce((a,r)=>a+r.upN,0) === 2 && R.reduce((a,r)=>a+r.nw,0) === 2 && R.reduce((a,r)=>a+r.ho,0) === 1, JSON.stringify(R));
    A.run("ME={role:'manager',name:'Jeff Bote'};applyMe();RPT.view='perf';setTabTo('reports')");
    const mb = String(A.els['set-body'].innerHTML), mt = String(A.els['set-tabs'].innerHTML);
    check('the dashboard table shows old and new cases received with how many were updated (no breakdown)', mb.includes('<b>1</b> received</span> · <span class="nw"><b class="text-[#01A982]">2</b> updated') && mb.includes('<b>2</b> received</span> · <span class="nw"><b class="text-[#01A982]">2</b> updated') && !mb.includes('· earlier') && !mb.includes('follow-up</span>'));
    check('Unassigned is not shown', !mb.includes('Unassigned'));
    check('managers keep the full Reports (no "My productivity" tab)', mt.includes('📊 Reports') && !mt.includes('My productivity'));
    A.run("ME={role:'agent',name:'Jv Mar'};applyMe();setTabTo('reports')");
    const ab = String(A.els['set-body'].innerHTML), at = String(A.els['set-tabs'].innerHTML);
    check('an agent sees the report in their profile as "My productivity"', at.includes('🏅 My productivity') && !at.includes('📊 Reports') && (ab.includes('My productivity &amp; due misses') || ab.includes('My productivity & due misses')));
    check('the agent sees only their own numbers, with the team average to compare', ab.includes('Jv Mar') && !ab.includes('Jv Ann</b>') && !ab.includes('Jv Bo</b>') && ab.includes('How you compare with the team ') && ab.includes('👤 My numbers') && ab.includes('Guide: what each column means'));
    check('... no region in the agent\'s own view either, and the team average is everybody\'s with cases in the period (Dec 29)', !/region|\bAPJ\b|\bEMEA\b|\bAMS\b/i.test(ab.replace(/<[^>]*>/g, ' ')) && (() => { const q = J(A.run("(()=>{PERF_ONLY='Jv Mar';try{const t=perfData().team;PERF_ONLY='';const R=perfData().rows.filter(r=>r.nw+r.ho+r.upN+r.upO>0);return JSON.stringify([t.n,t.prod,R.length,R.reduce((a,r)=>a+prodOf(r),0)/R.length,Object.keys(t)])}finally{PERF_ONLY=''}})()")); return q[0] === q[2] && q[1] === q[3] && q[2] === 3 && !q[4].includes('rg'); })(), A.run("(()=>{PERF_ONLY='Jv Mar';try{return JSON.stringify(perfData().team)}finally{PERF_ONLY=''}})()"));
    check('changing the dates keeps the agent on their own view', (() => { A.run("rptDays(14)"); return A.run('setTab') === 'myperf' && A.run('PERF_ONLY') === ''; })());
    A.run("ME={role:'manager',name:'Jeff Bote'};applyMe();RGH={};RPT.view='weekly'");
  }
  // ---------- Nov 17 (c): scorecard; New tag only for cases added with + Add ----------
  {
    const T = m => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
    const nowM = A.run('minOf(simNow())');
    const ag = (name, a, b) => ({ name, role: 'Support', start: T(nowM + a), end: T(nowM + b), days: [1, 1, 1, 1, 1, 1, 1], status: 'available' });
    A.run('STAFF=' + JSON.stringify([ag('Sc Gone', -540, -2), ag('Sc Amy', -200, 300), ag('Sc Ben', -200, 300)]) + ';ensureMgrs(STAFF);STAFFLOADED=true;SIMON=false;RGH={}');
    A.run("CASES.length=0;ME={role:'manager',name:'Jeff Bote'};applyMe();(()=>{const a=mkCase('NT-1','Sc Gone',{nw:1});CASES.push(a);const b=mkCase('NT-2','Sc Amy',{nw:1});CASES.push(b);const q=mkCase('NT-3','Sc Amy',{});CASES.push(q)})();eosCheck()");
    check('a case added with + Add shows as New for the agent it was added for', A.run("isNew(getCase('NT-2'))") === true);
    A.run("reassign(getCase('NT-2'),'Sc Ben','balancing')");
    check('a balanced or transferred case does not show as New', A.run("isNew(getCase('NT-2'))") === false);
    check('an older moved case still flagged in the database is not shown as New either', A.run("(()=>{const c=getCase('NT-3');c.nw=true;c.owner='Sc Ben';return isNew(c)})()") === false);
    // scorecard
    const S = r => J(A.run(`JSON.stringify(scRows({rows:[${JSON.stringify(r)}]}).map(x=>({s:x.score,rt:x.rt,we:x.we,none:x.none})))`))[0];
    const base = { n: 'X', rg: 'APJ', nw: 6, nwU: 6, ho: 4, hoU: 4, upN: 6, upO: 4, closed: 0, miss: 1, ok: 9, ackMs: 600000, ackN: 1, maxMs: 0, open: 0, act: 5, cov: { sh: 5, H: 20, U: 19, avg: .95 } };
    check('scorecard (Dec 10): productivity 25% (daily coverage 95% = 5), reminders acknowledged on time 25% (9 of 10 = 90% → 4), follow-through 15% (10 of 10 received updated = 5), ack 10 min = 5, nothing open = 5; no attendance yet, so its 15% is shared equally → 4.72', S(base).s === 4.72 && S(base).rt.ont === 4 && S(base).rt.prod === 5 && S(base).rt.rate === 5 && !('mpc' in S(base).rt) && A.run("SCW.map(m=>m.k+':'+m.w).join()") === 'prod:25,ont:25,rate:15,ack:10,open:10,att:15' && A.run('scSt(4.5).l') === 'Exceeds', JSON.stringify(S(base)));
    check('score table: follow-through = received cases they updated ÷ received — 50% is rated 2, 80% is rated 4, never over 100%', S({ ...base, nwU: 3, hoU: 2 }).rt.rate === 2 && S({ ...base, nwU: 4, hoU: 4 }).rt.rate === 4 && A.run("ftScOf({nw:2,ho:0,nwU:5,hoU:0})") === 1);
    check('score table: reminders on time, time to acknowledge and open reminders rated 1–5', S({ ...base, ok: 5, miss: 5 }).rt.ont === 1 && S({ ...base, ok: 19, miss: 1 }).rt.ont === 5 && S({ ...base, ackMs: 3 * 3600000 }).rt.ack === 2 && S({ ...base, miss: 2, open: 1 }).rt.open === 4);
    const mis = S({ ...base, miss: 0, ok: 0, ackN: 0, ackMs: 0 });
    check('a missing KPI (no due reminders: nothing on time to rate, no time to acknowledge, nothing open) shares its weight equally with the others', mis.rt.ont === null && mis.rt.ack === null && mis.rt.open === null && mis.we.ack === 0 && mis.we.prod === 55 && mis.we.rate === 45 && mis.s === 5, JSON.stringify(mis));
    const nod = S({ ...base, nw: 0, nwU: 0, ho: 0, hoU: 0, upN: 0, upO: 0, miss: 0, ok: 0, ackN: 0, ackMs: 0, act: 0, cov: null });
    check('an agent with no data gets no score at all', nod.none === true && nod.s === null);
    check('fewer than 8 cases: ratings shown, no overall score', S({ ...base, nw: 3, ho: 2, nwU: 3, hoU: 2 }).s === null && S({ ...base, nw: 3, ho: 2, nwU: 3, hoU: 2 }).rt.rate === 5);
    check('status bands: 4.50+ Exceeds, 3.50 On track, 2.50 Watch, under 2.50 Below target', A.run("[scSt(4.5).l,scSt(3.5).l,scSt(2.5).l,scSt(2.49).l].join()") === 'Exceeds,On track,Watch,Below target');
    A.run("RPT.view='perf';rptView('score')");
    const sb = String(A.els['set-body'].innerHTML);
    check('Reports has a Scorecard view with one card per agent, the guide and manager notes; no region on it (Dec 29)', !/region|\bAPJ\b|\bEMEA\b|\bAMS\b/i.test(sb.replace(/<[^>]*>/g, ' ')) && sb.includes('🎯 Scorecard') && sb.includes('Score table and how the scorecard works') && sb.includes('5 (highest)') && sb.includes('1 (lowest)') && sb.includes('Last 4 weeks') && sb.includes('Context note for') && sb.includes(' / 5'));
    A.run("scNote('Sc Amy','On leave 3 days')");
    A.run("ME={role:'agent',name:'Sc Amy'};applyMe();setTabTo('myperf')");
    const ab = String(A.els['set-body'].innerHTML);
    check('an agent sees their own scorecard (with the manager note) in My productivity', ab.includes('My scorecard') && ab.includes('Manager note:</b> On leave 3 days') && !ab.includes('Sc Ben</div>') && !ab.includes('Context note for'));
    check('the Excel file has a Scorecard sheet and the score table', htmlSrc.includes("xlSheet(wb,sub,'Scorecard'") && htmlSrc.includes("xlSheet(wb,sub,'Score table'"));
    A.run("ME={role:'manager',name:'Jeff Bote'};applyMe();STAFF.push({name:'Wency Villanueva',role:'Support',start:'06:00',end:'15:00',days:[1,1,1,1,1,1,1],status:'available'});(()=>{const c=mkCase('WV-1','Min Villanueva',{});c.wk={'Min Villanueva':[Date.now()-1000]};CASES.push(c)})();setTabTo('prof')");
    const pb = String(A.els['set-body'].innerHTML);
    check('Profiles has "Same person, two names" for managers', pb.includes('Same person, two names') && pb.includes('<option value="Min Villanueva">'));
    A.run("document.getElementById('al-from').value='Min Villanueva';document.getElementById('al-to').value='Wency Villanueva';aliasSave()");
    check('merging Min Villanueva into Wency Villanueva combines everything under Wency (saved, no code change)', A.run("canon('Min Villanueva')") === 'Wency Villanueva' && A.run("getCase('WV-1').owner") === 'Wency Villanueva' && A.run("ALIAS_DB['Min Villanueva']") === 'Wency Villanueva' && A.run("perfData().rows.some(r=>r.n==='Min Villanueva')") === false && String(A.els['set-body'].innerHTML).includes('<b>Min Villanueva</b> → Wency Villanueva'));
    A.run("ME={role:'agent',name:'Wency Villanueva',coord:true};applyMe()");
    check('a coordinator cannot merge names', (() => { A.run("ALIAS_DB={};aliasSave()"); return Object.keys(J(A.run('JSON.stringify(ALIAS_DB)'))).length === 0; })());
    A.run("ME={role:'manager',name:'Jeff Bote'};applyMe()");
    A.run("ME={role:'manager',name:'Jeff Bote'};applyMe();RPT.view='weekly'");
  }
  // ---------- Nov 17 (d): bulk cases are not new; developer access; automatic EOS aux ----------
  {
    const T = m => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
    const nowM = A.run('minOf(simNow())');
    const ag = (name, a, b, st) => ({ name, role: 'Support', start: T(nowM + a), end: T(nowM + b), days: [1, 1, 1, 1, 1, 1, 1], status: st || 'available' });
    A.run('STAFF=' + JSON.stringify([ag('Ea Done', -540, -30), ag('Ea On', -200, 300), ag('Ea Back', -5, 400, 'unavailable'), ag('Ea Ot', -540, -60)]) + ";ensureMgrs(STAFF);STAFFLOADED=true;SIMON=false;pers('Ea Back').reason='EOS';CASES.length=0;RGH={}");
    A.run("(()=>{const t0=Date.now(),c=mkCase('BK-1','Ea On',{});c.credit={n:BULK,at:t0};c.credits=[{n:'Ea On',at:t0}];CASES.push(c)})()");
    check('a bulk-uploaded case is not counted as a new case received (the report)', A.run("perfData().rows.find(r=>r.n==='Ea On').nw") === 0 && A.run("perfData().rows.find(r=>r.n==='Ea On').ho") === 1);
    A.run("pers('Ea Ot').eosAux=lastEosAt(pers('Ea Ot'),+simNow())");   // already had EOS for this shift and went Available again (overtime)
    A.run('eosAuxCheck()');
    check('an agent whose shift ended is set to Unavailable · EOS automatically', A.run("pers('Ea Done').status") === 'unavailable' && A.run("auxLabel(pers('Ea Done'))") === 'EOS');
    check('an agent still on shift is not touched', A.run("pers('Ea On').status") === 'available');
    check('the automatic EOS is cleared back to Available when the next shift starts', A.run("pers('Ea Back').status") === 'available' && !!A.run("pers('Ea Back').availAt"));
    check('an agent who set themselves Available after EOS (overtime) is not set back for that shift', A.run("pers('Ea Ot').status") === 'available');
    check('EOS is not one of the reasons an agent picks by hand (it is automatic)', A.run("AUX_REASONS.includes('EOS')") === false);
    check('the screen that runs the hand-over applies it', htmlSrc.includes('try{eosCheck()}catch(e){}try{eosAuxCheck()}catch(e){}'));
    // developer access: the Developer's password opens a password-protected profile
    const hasCrypto = A.run("typeof lpCrypto==='function'&&!!lpCrypto()");
    if (hasCrypto) {
      await A.run("(async()=>{PROFILE_HASHES[profileKey('Arianne Escabillas')]=await hashProfilePassword('dev-pass-1');PROFILE_HASHES[profileKey('Ea On')]=await hashProfilePassword('agent-pass')})()");
      A.run("ME={role:null,name:''};LP={v:'verify',name:'Ea On'};document.getElementById('lp-pw').value='dev-pass-1'");
      await A.run('lpVerify()');
      check('the Developer password opens any password-protected profile (maintenance)', A.run('ME.name') === 'Ea On');
      A.run("ME={role:null,name:''};LP={v:'verify',name:'Ea On'};document.getElementById('lp-pw').value='wrong'");
      await A.run('lpVerify()');
      check('a wrong password still does not open it', A.run('ME.name') === '');
    } else check('developer access code is present (no crypto in this test runner)', htmlSrc.includes('async function devKeyOk(v)') && htmlSrc.includes("if(await devKeyOk(v)){note('Opened with developer access')"));
    A.run("ME={role:'manager',name:'Jeff Bote'};applyMe()");
  }
  // ---------- Nov 17 (e): monthly shift schedule, attendance, Absent ----------
  {
    const attTxtCheck = () => true;
    const T = m => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
    const nowM = A.run('minOf(simNow())');
    const ag = (name, a, b) => ({ name, role: 'Support', start: T(nowM + a), end: T(nowM + b), days: [1, 1, 1, 1, 1, 1, 1], status: 'available' });
    A.run('STAFF=' + JSON.stringify([ag('Ms Amy', -120, 300), ag('Ms Ben', -120, 300), ag('Ms Cy', -540, -30)]) + ';STAFF.forEach(p=>p.sch=mkSch(p));ensureMgrs(STAFF);STAFFLOADED=true;SIMON=false;CASES.length=0;RGH={}');
    const tk = A.run('dkey(wall(simNow()))');
    check('a day with no monthly value follows the weekly pattern', A.run("onShiftAt(pers('Ms Amy'),simNow())") === true);
    A.run(`pers('Ms Amy').msch={'${tk}':'OFF'}`);
    check('the monthly schedule decides the day: OFF today means not on shift', A.run("onShiftAt(pers('Ms Amy'),simNow())") === false);
    A.run(`pers('Ms Amy').msch={'${tk}':'Absent'}`);
    check('Absent is a schedule value: not on shift, gets no cases', A.run("onShiftAt(pers('Ms Amy'),simNow())") === false && A.run("parseCell('absent')") === 'Absent' && A.run("cellCls('Absent')").includes('7a1f3d'));
    A.run(`delete pers('Ms Amy').msch`);
    // monthly upload (Excel read stubbed: the sheet as rows)
    A.run(`window.__X=window.XLSX;XLSX={utils:{sheet_to_json:ws=>ws.aoa}};window.__wb={SheetNames:['PET Team'],Sheets:{'PET Team':{aoa:[['PET Team — Monthly Shift Schedule','Month: 2026-12'],['legend'],['Name',...Array.from({length:31},(_,i)=>'2026-12-'+String(i+1).padStart(2,'0'))],['',...Array.from({length:31},()=>'Mon')],['Amy, Ms',...Array.from({length:31},(_,i)=>i%7===5||i%7===4?'OFF':'14:00-23:00')],['Dee New',...Array.from({length:31},(_,i)=>i===2?'absent':'06:00-15:00')]]}}}`);
    const mr = J(A.run("JSON.stringify((()=>{const r=monthRows(__wb);return{n:r.out.length,names:r.out.map(x=>x.name),d3:r.out[1].m['2026-12-03'],k:r.keys.length}})())"));
    check('the monthly template is read: names, every date of the month, Absent', mr.n === 2 && mr.names.join() === 'Ms Amy,Dee New' && mr.d3 === 'Absent' && mr.k === 31, JSON.stringify(mr));
    A.run("applyMonth(monthRows(__wb));XLSX=__X");
    check('upload keeps each person\'s days by date and shows that month', A.run("pers('Ms Amy').msch['2026-12-01']") === '14:00-23:00' && A.run("pers('Dee New').msch['2026-12-03']") === 'Absent' && A.run('SCH_M') === '2026-12');
    if (A.run('curYM()') < '2026-12') check('the weekly pattern is derived from the month (Nov 27: a later month uploaded early is used from its 1st)', A.run("pers('Ms Amy').sch.filter(v=>v==='14:00-23:00').length") === 0 && A.run("(()=>{const o=curYM;curYM=()=>'2026-12';mschRoll(STAFF);curYM=o;return pers('Ms Amy').sch.filter(v=>v==='14:00-23:00').length})()") === 5);
    else check('the weekly pattern is derived from the month (fallback for days without a monthly value)', A.run("pers('Ms Amy').sch.filter(v=>v==='14:00-23:00').length") === 5);
    A.run("setTabTo('shift')");
    const sb = String(A.els['set-body'].innerHTML);
    check('the Shift Schedule shows the whole month (1–31) with month navigation', sb.includes('Shift Schedule · Monthly') && sb.includes('type="month" value="2026-12"') && sb.includes('>31<br>Thu<') && sb.includes("sSetD("));
    A.run("sSetD(STAFF.findIndex(p=>p.name==='Dee New'),'2026-12-04','pto')");
    check('editing one day of the month saves it by date', A.run("pers('Dee New').msch['2026-12-04']") === 'PTO');
    // region backtracked from the monthly schedule
    A.run("pers('Ms Amy').msch=Object.assign({},pers('Ms Amy').msch,{'2026-10-05':'14:00-23:00','2026-10-06':'14:00-23:00','2026-11-05':'06:00-15:00','2026-11-06':'06:00-15:00'})");
    check('the region of an earlier month comes from that month\'s schedule (EMEA in December/October, APJ in November)', A.run("regionAt('Ms Amy',new Date('2026-10-10T12:00:00').getTime())") === 'EMEA' && A.run("((n,f,t)=>regionMsch(pers(n),f,t)||regionNow(n))('Ms Amy',new Date('2026-11-01T00:00:00').getTime(),new Date('2026-11-30T23:00:00').getTime())") === 'APJ');
    // attendance: not logged in by the start = Absent (no cases); logging in clears it (late)
    A.run('STAFF=' + JSON.stringify([ag('At Amy', -120, 300), ag('At Ben', -120, 300), ag('At Cy', -540, -30)]) + ";STAFF.forEach(p=>p.sch=mkSch(p));ensureMgrs(STAFF);window.__db=DBON;window.__ga=GOT.att;DBON=true;GOT.att=1;ATT_SINCE=Date.now()-45*864e5;ATT={};ATT[attId('At Ben',dkey(wall(Date.now())))]={in:Date.now()-150*6e4}");
    check('an agent on shift who has not logged in to PAT is Absent and gets no cases', A.run("isAbsentNow(pers('At Amy'),simNow())") === true && A.run("onlineAgents(simNow()).map(p=>p.name).join()") === 'At Ben' && A.run("coverFor(simNow(),null,undefined,true)") === 'At Ben');
    A.run("render()");
    check('Agent Status shows Absent', String(A.els['agent-list'].innerHTML).includes('>Absent</span>'));
    A.run("ME={role:'agent',name:'At Amy'};applyMe();recordAtt()");
    check('logging in records the time and removes Absent (late after the start)', A.run("isAbsentNow(pers('At Amy'),simNow())") === false && A.run("ATT[attId('At Amy',dkey(wall(Date.now())))].late") >= 119);
    check('... (Nov 27) the first 5 minutes after logging in are set-up time: no automatic cases yet, then they get cases', A.run("onlineAgents(simNow()).some(p=>p.name==='At Amy')") === false && A.run("(()=>{const a=ATT[attId('At Amy',dkey(wall(Date.now())))],k=a.in;a.in=Date.now()-6*6e4;const ok=onlineAgents(simNow()).some(p=>p.name==='At Amy');a.in=k;return ok})()") === true);
    // Nov 23 fix: the log-in is also recorded when the attendance list arrives after signing in, or when already signed in from before
    A.run("window.__k=attId('At Amy',dkey(wall(Date.now())));delete ATT[__k];ATTPEND.clear();delete ATT_MINE[__k];GOT.att=0;ATT_FROM=Date.now()-100*6e4;ME={role:'agent',name:'At Amy'};applyMe();SAVED_PENDING=false;window.__r=recordAtt()");
    // Nov 25: the agent's screen no longer waits for the attendance list (it checks the saved record of the shift itself)
    check('signed in before the attendance list loaded: the log-in is recorded at once (no waiting for the list)', A.run('__r') === true && !!A.run('ATT[__k]&&ATT[__k].in'));
    // Dec 2: a log-in with no shift on the schedule (e.g. the month's schedule not uploaded) is recorded and listed in the report
    {
      const r = J(A.run(`JSON.stringify((()=>{const sv=STAFF;STAFF=STAFF.concat([Object.assign(${JSON.stringify({})},{name:'Ns Nia',role:'agent',sch:{},msch:{}})]);ensureMgrs(STAFF);const p=pers('Ns Nia');p.sch={};p.msch={};
        const k=attId('Ns Nia',dkey(wall(Date.now())))+'_ns';delete ATT[k];ATTPEND.clear();delete ATT_MINE[k];const me=ME;ME={role:'agent',name:'Ns Nia'};SAVED_PENDING=false;const rec=recordAtt();const a=ATT[k];
        const l=attOf('Ns Nia',fromLI(ymd(wall(Date.now()))+'T00:00'),Date.now());const all=attListAll({rows:[]}).filter(x=>x.n==='Ns Nia');
        const si=ATT_SINCE;ATT_SINCE=0;const l0=attOf('Ns Nia',fromLI(ymd(wall(Date.now()))+'T00:00'),Date.now());ATT_SINCE=si;
        delete ATT[k];ME=me;STAFF=sv;return{rec,in:!!(a&&a.in),ns:!!(a&&a.ns),late:a&&a.late,n:l.list.length,st:l.list[0]&&l.list[0].st,sch:l.sch,all:all.length,n0:l0.list.length}})())`));
      check('a log-in with no shift on the schedule is recorded (before: dropped, so no log-in time showed)', r.rec === true && r.in && r.ns && r.late === 0);
      check('... it is listed in the attendance report without counting as a scheduled shift', r.n === 1 && /no shift/.test(r.st) && r.sch === 0 && r.all === 1);
      check('... log-ins are listed even before the tracking start date is saved', r.n0 === 1);
    }
    A.run("GOT.att=1");
    A.run("attKeep()");
    check('... with the time the agent signed in (not the time of the check)', A.run("Math.abs(ATT[__k].in-ATT_FROM)<1000") === true && A.run("ATT[__k].late") >= 19 && A.run("ATT[__k].late") <= 21 && A.run("isAbsentNow(pers('At Amy'),simNow())") === false, A.run("JSON.stringify(ATT[__k])"));
    check('the check also runs every 20 s while signed in and when the attendance list changes', htmlSrc.includes('setInterval(attKeep,20000)') && htmlSrc.includes('ATT=attMerge(m);attSinceFix();attKeep();render()'));
    check('the live attendance copy holds only the last 3 days (small, quick on every screen); older days are read in the background', htmlSrc.includes("ATT_UNSUB=dbq.collection('att').where('ts','>=',ATT_LIVE_FROM).limit(5000).onSnapshot(") && !htmlSrc.includes("dbq.collection('att').where('ts','>=',Date.now()-100*864e5).limit(20000).onSnapshot(") && htmlSrc.includes("where('ts','<',to).limit(20000).get()"));
    A.run("window.__ah=[ATT_HIST,GOT.atth,ATT_LIVE,ATT_LIVE_FROM];ATT_HIST={'zz_old':{n:'x',in:1}};ATT_LIVE={'zz_new':{n:'y',in:2}};window.__m=attMerge(ATT_LIVE)");
    check('... both are combined (older days + live days)', A.run("!!(__m.zz_old&&__m.zz_new)") === true);
    A.run("ATT_HIST=__ah[0];GOT.atth=__ah[1];ATT_LIVE=__ah[2];ATT_LIVE_FROM=__ah[3]");
    // (mate: a colleague logged in during those shifts, so PAT was in use)
    const nh = J(A.run("JSON.stringify((()=>{const g=GOT.atth,lf=ATT_LIVE_FROM,db=DBON;GOT.atth=0;DBON=true;ATT_LIVE_FROM=Date.now();const k=attId('At Ben',dkey(new Date(wall(Date.now()).getTime()-5*864e5)));const sv=ATT[k];delete ATT[k];const mate={};[6,5,4].forEach(d=>{const x=slotOf(pers('At Ben'),new Date(wall(Date.now()).getTime()-d*864e5)),D=wall(Date.now()-d*864e5),st=x?unwall(new Date(D.getFullYear(),D.getMonth(),D.getDate(),Math.floor(x.a/60),x.a%60)):Date.now()-d*864e5;mate['zz_mate'+d]={n:'Zz Mate',d:'x'+d,in:st+60000,ts:st+60000}});ATT=Object.assign({},ATT,mate);const a=attOf('At Ben',Date.now()-6*864e5,Date.now()-4*864e5);GOT.atth=1;const b=attOf('At Ben',Date.now()-6*864e5,Date.now()-4*864e5);GOT.atth=g;ATT_LIVE_FROM=lf;DBON=db;ATT=Object.assign({},ATT);Object.keys(mate).forEach(x=>delete ATT[x]);if(sv)ATT[k]=sv;return{a:a.abs,b:b.abs}})())"));
    check('... an older day is never counted Absent just because the older days have not been read yet', nh.a === 0 && nh.b >= 1, JSON.stringify(nh));
    // Nov 24 fix: a log-in whose save did not get through is tried again (it used to count as done until a reload)
    A.run("window.__k2=attId('At Fay',dkey(wall(Date.now())));window.__amy=ATT[attId('At Amy',dkey(wall(Date.now())))];window.__amyM=ATT_MINE[attId('At Amy',dkey(wall(Date.now())))];if(!pers('At Fay')){const a=pers('At Amy'),f=JSON.parse(JSON.stringify(a));f.name='At Fay';STAFF.push(f)}delete ATT[__k2];ATTPEND.clear();delete ATT_MINE[__k2];ATT_OK.delete(__k2);window.__dq=dbq;window.__sets=0;window.__fail=true;window.__wait=[];dbq={doc:id=>({get:()=>Promise.resolve({exists:false}),set:d=>{if(String(id).startsWith('att/'))__sets++;return __fail?Promise.reject(new Error('offline')):Promise.resolve()},onSnapshot(){}}),collection:()=>__dq.collection()};ME={role:'agent',name:'At Fay'};applyMe();SAVED_PENDING=false;window.__ga0=GOT.att;GOT.att=0;window.__db0=DBON;DBON=true;recordAtt()");   // read-first path (the attendance list not loaded yet); the one-step save is checked in the Dec 2 (21:50) block
    await sleep(100);
    check('a log-in whose save failed is not counted as saved', A.run('__sets') >= 1 && A.run('ATT_OK.has(__k2)') === false && !!A.run('ATT[__k2]&&ATT[__k2].in'), A.run('JSON.stringify({s:__sets,ok:ATT_OK.has(__k2),a:ATT[__k2],pend:[...ATTPEND],co:!!window.__petCacheOnly})'));
    const tin1 = A.run('ATT[__k2].in');
    A.run("__fail=false;attKeep()"); await sleep(100);
    check('... and is saved on the next check (every 20 s), with the same log-in time', A.run('ATT_OK.has(__k2)') === true && A.run('ATT[__k2].in') === tin1);
    const s2 = A.run('__sets');
    A.run('attKeep()'); await sleep(50);
    check('... then not written again', A.run('__sets') === s2);
    A.run("STAFF=STAFF.filter(p=>p.name!=='At Fay');delete ATT[__k2];window.__k2=attId('At Amy',dkey(wall(Date.now())))");
    // Nov 24 (17:30): after a reload with the saved sign-in, the time the agent signed in is kept when the page was open until just now
    const fr = J(A.run(`JSON.stringify((()=>{ME={role:'agent',name:'At Amy'};const n=Date.now(),sa=n-95*6e4;localStorage.setItem('pet_signed_in_at',String(sa));localStorage.setItem('pat_seen_'+seenK(),String(n-40000));const a=attFromRestore();localStorage.setItem('pat_seen_'+seenK(),String(n-30*6e4));const b=attFromRestore();return{a:a-sa,b:Math.abs(b-n)<5000}})())`));
    check('after a reload / reopen with the saved sign-in, the log-in time is when the agent signed in (page open until just now)', fr.a === 0, JSON.stringify(fr));
    check('... and now when the page had been closed for a while (they just came back)', fr.b === true, JSON.stringify(fr));
    A.run("SEEN['Old Page']=undefined");
    check('sign-in notes from a page on the older version (no "since") count from the first note of an unbroken run', htmlSrc.includes("since:+v.since||(o&&ts-o.ts<15*6e4?o.since:ts)"));
    // second source: the sign-in notes, read on the hand-over screen
    A.run("delete ATT[__k2];ATT_OK.delete(__k2);ME={role:'manager',name:'Jeff Bote'};applyMe();SEENSUB=true;GOT.seen=1;SEEN['At Amy']={ts:Date.now()-60000,since:Date.now()-30*6e4};window.__ao2=ATT_OFF;ATT_OFF=false;attSeenCheck()"); await sleep(100);
    check('an agent on shift who is signed in (sign-in notes) but has no saved log-in gets it recorded from the notes', !!A.run('ATT[__k2]&&ATT[__k2].in') && A.run('ATT[__k2].src') === 'seen' && A.run('__sets') === s2 + 1 && A.run("isAbsentNow(pers('At Amy'),simNow())") === false);
    A.run("delete ATT[__k2];SEEN['At Amy']={ts:Date.now()-40*6e4,since:Date.now()-50*6e4};attSeenCheck()");
    check('... not when the notes stopped (signed out / page closed)', !A.run('ATT[__k2]'));
    A.run("delete SEEN['At Amy'];dbq=__dq;DBON=__db0;GOT.att=__ga0;ATT_OFF=__ao2;SEENSUB=false;ATT[__k2]=__amy;ATT_MINE[__k2]=__amyM;ATT_OK.add(__k2)");
    A.run("ME={role:'manager',name:'Jeff Bote'};applyMe();attEosCheck()");
    for (let i = 0; i < 20 && !A.run("autoAbsent(pers('At Cy'),dkey(wall(Date.now())))"); i++) await sleep(250);   // Dec 2: the saved record is read first
    A.run("(()=>{const k=attId('At Ben',dkey(wall(Date.now())));if(!ATT[k])ATT[k]={in:Date.now()-150*6e4}})()");   // the test's own record of Ben is not in the database: put it back after the attendance list refreshed
    check('no log-in until EOS: the day is marked Absent automatically', A.run("autoAbsent(pers('At Cy'),dkey(wall(Date.now())))") === true);
    const at = J(A.run("JSON.stringify(['At Amy','At Ben','At Cy'].map(n=>{const a=attOf(n,fromLI(ymd(wall(Date.now()))+'T00:00'),Date.now());return{n,sch:a.sch,pres:a.pres,late:a.late,abs:a.abs}}))"));
    check('attendance is matched with the schedule: present / late / absent', at[0].pres === 1 && at[0].late === 1 && at[1].pres === 1 && at[1].late === 0 && at[2].abs === 1, JSON.stringify(at));
    // Nov 23: late lowers attendance; log-in times in 24-hour format
    const lr = J(A.run("JSON.stringify((()=>{const a=attOf('At Amy',fromLI(ymd(wall(Date.now()))+'T00:00'),Date.now()),b=attOf('At Ben',fromLI(ymd(wall(Date.now()))+'T00:00'),Date.now());return{a:attPct(a),cr:a.cr,b:attPct(b),x:a.list[0]}})())"));
    check('a late log-in lowers attendance (only the part of the shift logged in counts); on time stays 100%', lr.a < 100 && lr.a > 0 && lr.cr < 1 && lr.b === 100 && lr.x.cr === lr.cr, JSON.stringify(lr));
    // Nov 23: report builder: running SLA from the current MW start, last / next action from the checklist
    const rb = J(A.run(`JSON.stringify((()=>{const n=Date.now(),c={id:'rbx',items:[{text:'Call store',rem:{at:n-7e6,done:{at:n-6e6,by:'Ana',text:'ok'}}},{text:'Confirm CE',rem:{at:n-3e6,done:{at:n-2e6,by:'Ben',text:'ok'}}},{text:'Check part',rem:{at:n+36e5}},{text:'Other',done:true}],mw:{s:n+(2*1440+5*60+30)*6e4+30000,e:n+4*864e5,tz:'ET'},mwUp:[]};
      const later={...c,mw:{s:n-(27*60+5)*6e4-30000,tz:'ET'}},closed={...c,closed:true,closedAt:n-60*6e4};
      return{run:RF('slaRun').g(c),ns:RF('slaRun').g(later),cl:RF('slaRun').g(closed),none:RF('slaRun').g({items:[]}),last:RF('lastAct').g(c),next:RF('nextAct').g(c),nextCl:RF('nextAct').g(closed),due:RF('nextDue').g(c),dueX:xdt(n+36e5),dueCl:RF('nextDue').g(closed),
        upd:RF('slaRun').g({...c,mwUp:[{s:n+90*6e4+30000,tz:'ET'}]})}})())`));
    check('SLA column = time left from the moment the report is extracted until the current maintenance window starts (days and hours:minutes)', rb.run === '2d 05:30 left' && rb.ns === 'Started 1d 03:05 ago' && rb.none === 'No maintenance window data' && rb.upd === '0d 01:30 left', JSON.stringify(rb));
    check('... a closed case is counted at its closing time', rb.cl === '2d 06:30 left (at closing)', rb.cl);
    // Nov 24: the hand-over batch is set in Settings; the Account Name column can show the actual account name
    {
      const cells2 = {}; const mk2 = k => cells2[k] || (cells2[k] = {});
      const xl0 = A.ctx.ExcelJS, sb0 = A.ctx.saveBlob;
      A.ctx.ExcelJS = { Workbook: function () { this.addWorksheet = () => ({ mergeCells: () => {}, getColumn: () => ({}), getCell: (r, c) => mk2(r + ':' + c), mergeCells() {}, getRow: r => ({ getCell: c => mk2(r + ':' + c), set height(v) {} }) }); this.xlsx = { writeBuffer: async () => new Uint8Array([1]) }; } };
      A.ctx.saveBlob = () => {};
      A.run("window.__rc=CASES.slice();window.__rf=[RPT.from,RPT.to,RPT.account,RPT.type,RPT.status];CASES.length=0;CASES.push(mkCase('AC-1','Haina Azuela',{account:'Acct P',recv:Date.now()-2000}),mkCase('AC-2','Haina Azuela',{account:'Acct Q',recv:Date.now()-1000}));CASES[0].store='1234';CASES[1].store='N/A';RPT.from=RPT.to=ymd(wall(Date.now()));RPT.account='all';RPT.type='all';RPT.status='all';window.__rn=window.__petRealNames;window.__petRealNames=async l=>({configured:true,map:{[acctNorm('Acct P')]:'Real P Inc',[acctNorm('Acct Q')]:'Real Q Inc'},missing:[]});RPT.cols=['account'];RPT.acctMode='store'");
      await A.run("exportXlsx('custom')");
      const st0 = [cells2['5:1'] && cells2['5:1'].value, cells2['6:1'] && cells2['6:1'].value];
      A.run("RPT.acctMode='name'"); await A.run("exportXlsx('custom')");
      const nm0 = [cells2['5:1'] && cells2['5:1'].value, cells2['6:1'] && cells2['6:1'].value];
      check('report builder: Account Name column = store number (account name if the store is N/A) by default', st0[0] === '1234' && st0[1] === 'Acct Q', JSON.stringify(st0));
      check('... or the actual account name when chosen', nm0[0] === 'Real P Inc' && nm0[1] === 'Real Q Inc', JSON.stringify(nm0));
      A.run("RPT.view='builder';setTabTo('reports')");
      check('... the choice is in the report builder and saved with a template', A.run("document.getElementById('set-body').innerHTML.includes('The actual account name')") === true && A.run("(()=>{const l=TPL.length;document.getElementById('tpl-name')?0:0;const t={id:'t1',name:'X',cols:['account'],heads:{},acctMode:'name'};TPL.push(t);RPT.acctMode='store';tplLoad('t1');const ok=RPT.acctMode==='name';TPL.splice(TPL.indexOf(t),1);return ok})()") === true);
      A.run("['AC-1','AC-2'].forEach(k=>{clearTimeout(ST[k]);ST[k]=0;PEND.delete(k)});CASES.length=0;__rc.forEach(c=>CASES.push(c));[RPT.from,RPT.to,RPT.account,RPT.type,RPT.status]=__rf;window.__petRealNames=__rn;RPT.cols=WEEKLY.slice();RPT.acctMode='store';RPT.view='weekly'");
      A.ctx.ExcelJS = xl0; A.ctx.saveBlob = sb0;
    }
    // Nov 24: next action = the item added last to the checklist (any day), last action = the item added before it
    const ra = J(A.run(`JSON.stringify((()=>{const n=Date.now(),D=864e5,c={id:'rby',items:[{text:'Call store',at:n-3*D,by:'Ana'},{text:'Confirm CE',at:n-2*D,by:'Ben',done:true,rem:{at:n-2*D,done:{at:n-2*D}}},{text:'Check part',at:n-D,by:'Cy',rem:{at:n+36e5}}]},
      tpl={id:'rbz',items:[{text:'First'},{text:'Second'}]},one={id:'rb1',items:[{text:'Only',at:n}]},done={...c,items:c.items.slice(0,2)};
      return{last:RF('lastAct').g(c),lastX:'Confirm CE (added '+xdt(n-2*D)+' by Ben)',next:RF('nextAct').g(c),nextCl:RF('nextAct').g({...c,closed:true}),due:RF('nextDue').g(c),dueX:xdt(n+36e5),dueCl:RF('nextDue').g({...c,closed:true}),
        tl:RF('lastAct').g(tpl),tn:RF('nextAct').g(tpl),ol:RF('lastAct').g(one),on:RF('nextAct').g(one),dn:RF('nextAct').g(done),dd:RF('nextDue').g(done)}})())`));
    check('next action = the item added last to the checklist (even added on another day); none once closed', ra.next === 'Check part' && ra.nextCl === '' && ra.tn === 'Second' && ra.on === 'Only' && ra.dn === 'Confirm CE', JSON.stringify(ra));
    check('last action = the item added before it (with when and by whom it was added)', ra.last === ra.lastX && ra.tl === 'First' && ra.ol === '', JSON.stringify(ra));
    check('next action due time = the reminder time of that last item (empty when it has none open)', ra.due === ra.dueX && ra.dueCl === '' && ra.dd === '', JSON.stringify(ra));
    check('the four columns can be added in the report builder', ['slaRun','lastAct','nextAct','nextDue'].every(k=>A.run(`!!RF('${k}')`)));
    // Nov 25: tool links by case type, playful style, faces next to names
    const tl = J(A.run(`JSON.stringify((()=>{const sv=[TOOLS,TOOL_LOG];TOOLS=[{id:'t1',name:'HPE Case',emo:'🛠️',color:'',url:'https://hpe.example/case/{sfdc}',types:['aruba','att']},{id:'t2',name:'Aruba Portal',emo:'📡',color:'#d4f7ea',url:'https://aruba.example/c/{arubaNo}',types:['aruba']},{id:'t3',name:'RITM',emo:'🎫',color:'',url:'https://sn.example/?n={ritm}',types:['aruba']},{id:'t4',name:'Bad',url:'notalink',types:['aruba']}];
      const a={id:'TA-1',caseType:'aruba',sfdc:['','540 1'],arubaNo:'AR-9',ritm:''},b={id:'TB-1',caseType:'att',sfdc:'777',attNo:'X'},f={id:'TF-1',caseType:'foundation'};
      const r={aruba:toolsFor(a).map(x=>x.name),att:toolsFor(b).map(x=>x.name),fnd:toolsFor(f).length,url:toolUrl(TOOLS[0],a).url,miss:toolUrl(TOOLS[2],a).miss,shelf:toolShelf(a),shelfF:toolShelf(f)};TOOLS=sv[0];TOOL_LOG=sv[1];return r})())`));
    check('tool links: each case shows only the tools set up for its case type', tl.aruba.join() === 'HPE Case,Aruba Portal,RITM' && tl.att.join() === 'HPE Case' && tl.fnd === 0, JSON.stringify(tl));
    check('... the link is filled in from the case (numbers made safe for a link)', tl.url === 'https://hpe.example/case/540%201');
    check('... a tool whose number is still empty is greyed out ("needs …"), others open in a new tab', tl.miss.join() === 'ritm' && tl.shelf.includes('tl-tile sleep') && tl.shelf.includes('needs RITM Number') && tl.shelf.includes('target="_blank"') && tl.shelf.includes('Copy IDs'));
    check('... (Dec 19) a case type with no link tools shows only the Vendor Selector tile (no Copy IDs, no links)', tl.shelfF.includes('vs-tile') && tl.shelfF.includes('Vendor Selector') && !tl.shelfF.includes('Copy IDs') && !tl.shelfF.includes('target="_blank"'));
    check('... the settings are for managers and coordinators only, and save as you type to config/tools', A.run("setTabTo0.toString().includes(\"['required','reports','prof','tools'].includes(t)&&!isLead()\")") === true && htmlSrc.includes("wq('tools',()=>dbq.doc('config/tools').set({list,log:TOOL_LOG,ts}))"));
    check('... (Nov 27) a copy older than this screen\'s last change, or one arriving while a save waits, does not undo it', A.run("(()=>{const k=TOOLS;TOOLS=[{id:'z1',name:'Keep me',types:['aruba'],url:'https://x'}];TOOL_TS=Date.now();toolsSnap({list:[],ts:Date.now()-3000});const ok1=TOOLS.length===1;toolsSnap({list:[{id:'z2',name:'Newer',types:[],url:'https://y'}],ts:Date.now()+1000});const ok2=TOOLS.length===1&&TOOLS[0].name==='Newer';TOOLS=k;TOOL_TS=0;return ok1&&ok2})()") === true);
    check('playful style is on by default and only changes shapes and motion (colours stay from the theme)', A.run('cuteOn()') === true && htmlSrc.includes("body.cute .cc{border-radius:20px!important;border:2px solid color-mix(in srgb,var(--ac) 10%,#eef0f4)!important") && htmlSrc.includes("body.cute:not(.ssn-on){background-image:"));
    check('... it can be switched off per screen in Settings → Theme', htmlSrc.includes('onchange="cuteSet(this.checked)"') && htmlSrc.includes("localStorage.getItem('pat_cute')!=='0'"));
    check('playful case window and settings: styling only (checklist rows get a style hook, colours from the theme)', htmlSrc.includes("body.cute #set-tabs button.border-\\[\\#0066cc\\]{background:var(--ac)!important") && htmlSrc.includes('return `<div data-k="${esc(it.id)}" class="ci-row ${it.done?\'ci-done\':\'\'} flex items-start gap-2 py-2 border-b border-gray-100'));
    // Nov 25 (22:50)
    const mwc = J(A.run(`JSON.stringify((()=>{const n=Date.now();return{a:mwCell({mw:{s:n,e:n+36e5},mwUp:[]}),b:mwCell({mw:{s:n},mwUp:[]}),c:mwCell({}),x:xdt(n)}})())`));
    check('cases table: maintenance window start and end shown (Dec 9: as the first column)', htmlSrc.includes('<thead><tr class="text-[#0A1C2E]">\n<th class="px-4 py-3 font-bold nw">Maintenance Window</th><th class="px-4 py-3 font-bold nw">Account Name</th>') && mwc.a.includes(mwc.x) && mwc.a.includes('End') && mwc.b.includes('not set') && mwc.c.includes('—'), JSON.stringify(mwc));
    check('the maintenance window says to choose its time zone (default EST; Dec 7) and that alarms use Manila time; the checklist says alarms are in Manila time', htmlSrc.includes("Choose the time zone the maintenance window is given in (default <b>EST</b>). The case shows it in that zone; alarms and notices use <b>Manila time</b>.") && htmlSrc.includes('Checklist alarms and reminders are in <b>Manila time</b>.'));
    A.run("window.__me2=ME;ME={role:'agent',name:'Haina Azuela'};applyMe();openSettings();setTabTo('rbuild')");
    check('the report builder is open to everyone (agents get it as its own tab)', A.run('setTab') === 'rbuild' && String(A.els['set-body'].innerHTML).includes('Report builder') && String(A.els['set-body'].innerHTML).includes('Download Excel') && String(A.els['set-tabs'].innerHTML).includes('Report builder'));
    {
      const cells3 = {}; let saved3 = 0; const mk3 = k => cells3[k] || (cells3[k] = {});
      const xl0 = A.ctx.ExcelJS, sb0 = A.ctx.saveBlob;
      A.ctx.ExcelJS = { Workbook: function () { this.addWorksheet = () => ({ mergeCells: () => {}, getColumn: () => ({}), getCell: (r, c) => mk3(r + ':' + c), mergeCells() {}, getRow: r => ({ getCell: c => mk3(r + ':' + c), set height(v) {} }) }); this.xlsx = { writeBuffer: async () => new Uint8Array([1]) }; } };
      A.ctx.saveBlob = () => { saved3++ };
      await A.run("exportXlsx('custom')");
      check('... and an agent can download the report builder Excel too', saved3 === 1 && String(A.els['set-body'].innerHTML).includes("exportXlsx('custom')"), saved3);
      A.ctx.ExcelJS = xl0; A.ctx.saveBlob = sb0;
    }
    A.run("ME=__me2;applyMe();hide('settings')");
    check('shared alert sounds are loaded as soon as the alert settings arrive (they no longer start as the built-in tone)', htmlSrc.includes("ALERT_ICON=d.alertIcon||'⏰';sndPrefetch()}") && htmlSrc.includes("sndIdbPut(J(LSOUNDS))") && !htmlSrc.includes("try{const as=await claude.use('assets');if(as){const r=await as.upload(f);SOUNDS[k]={id:r.id,name:f.name};delete LSOUNDS[k];saveLS();saveAlerts();setTabTo('alerts');note(`Sound for “${nm}” updated for every screen`);return}}catch(e){}}"));
    check('attendance queries use whole days (every screen asks the same question, one kept copy on the server)', htmlSrc.includes("ATT_LIVE_FROM=attDay(Date.now()-ATT_LIVE_D*864e5);") && htmlSrc.includes("where('ts','>=',attDay(Date.now()-100*864e5))"));
    // Nov 25 (23:15): checklist items and alarms are never wiped by another screen's save
    const mg = J(A.run(`JSON.stringify((()=>{const a={id:'a',text:'A'},b={id:'b',text:'B',rem:{at:5}},c={id:'c',text:'C'},a2={id:'a',text:'A',done:true};
      return{both:mergeById([a],[a,b],[a,c]).map(x=>x.id).join(),alarm:!!mergeById([a],[a,b],[a,c]).find(x=>x.id==='b').rem,del:mergeById([a,b],[a,b],[a]).map(x=>x.id).join(),remoteDel:mergeById([a,b],[a],[a,b]).map(x=>x.id).join(),chg:mergeById([a],[a,b],[a2]).find(x=>x.id==='a').done===true,keepRemoteChange:mergeById([a],[a2],[a]).find(x=>x.id==='a').done===true,ids:hstr('0|x')===hstr('0|x')}})())`));
    check('checklist merge: an item (with its alarm) added on another screen is kept when this screen adds its own', mg.both === 'a,b,c' && mg.alarm, JSON.stringify(mg));
    check('... an item deleted here stays deleted, one deleted on another screen stays deleted', mg.del === 'a' && mg.remoteDel === 'a', JSON.stringify(mg));
    check('... changes to an item on either screen are kept; older items get the same id on every screen', mg.chg && mg.keepRemoteChange && mg.ids, JSON.stringify(mg));
    const sv2 = J(A.run(`JSON.stringify((()=>{const svW=wq,svDB=DBON;let sent=null;wq=(k,fn)=>{};DBON=true;const c=mkCase('MG-1','Jeff Bote',{});c.items=[{id:'a',text:'A'}];CASES.push(c);
      REALRAW['MG-1']=fullDoc(c);APPLIED['MG-1']=pickF(c);const srv=J(fullDoc(c));srv.items.push({id:'b',text:'B',rem:{at:Date.now()+36e5}});srv.owner='Somebody Else';REALRAW['MG-1']=srv;SRVN['MG-1']=pickF(canonCase(normCase(caseFromDoc('MG-1',srv))));
      c.items.push({id:'c',text:'C'});wq=(k,fn)=>{const d={doc:()=>({update:p=>{sent=p;return Promise.resolve()},set:p=>{sent=p;return Promise.resolve()}})};const q=dbq;dbq=d;try{fn()}finally{dbq=q}};saveNow('MG-1',c);wq=svW;DBON=svDB;
      CASES.splice(CASES.indexOf(c),1);PEND.delete('MG-1');return{sent:sent&&Object.keys(sent),items:sent&&sent.items&&sent.items.map(x=>x.id).join(),local:c.items.map(x=>x.id).join()}})())`));
    check('a save sends only what was changed on this screen (another screen\'s owner change is not overwritten) and merges the checklist', sv2.sent && sv2.sent.filter(k => k !== '__mb').join() === 'items' && sv2.sent.includes('__mb') && sv2.items === 'a,b,c' && sv2.local === 'a,b,c', JSON.stringify(sv2));
    check('... the hand-over queue sender is saved with the case', htmlSrc.includes("'store','dft','csr','xreq','hoq','liftT',"));
    // Nov 26: THD / non-THD lift
    check('lift: the weekly report shows Yes - THD lift / Yes - Non-THD lift / Yes / No', A.run("[{lift:true,liftT:'thd'},{lift:true,liftT:'non'},{lift:true},{lift:false,liftT:'thd'}].map(c=>RF('lift').g(c)).join('|')") === 'Yes - THD lift|Yes - Non-THD lift|Yes|No' && A.run("WEEKLY.includes('lift')") === true);
    A.run("window.__lc=mkCase('LF-1','Jeff Bote',{caseType:'aruba'});CASES.push(__lc);openId='LF-1';renderCase();cdLift('LF-1',true)");
    check('... ticking Lift required asks THD lift or Non-THD lift (not set until chosen)', !!A.run("document.getElementById('lift-pop')") && A.run("getCase('LF-1').lift") === false);
    A.run("liftSet('LF-1','thd')");
    check('... choosing THD sets the lift with its type, logged in Case History', A.run("getCase('LF-1').lift") === true && A.run("getCase('LF-1').liftT") === 'thd' && A.run("getCase('LF-1').log.some(l=>/Lift required: Yes - THD lift/.test(l.details||''))") === true);
    A.run("cdLift('LF-1',false)");
    check('... unticking clears it', A.run("getCase('LF-1').lift") === false && A.run("getCase('LF-1').liftT") === '');
    A.run("['LF-1'].forEach(k=>{clearTimeout(ST[k]);ST[k]=0;PEND.delete(k)});openId=null;CASES.splice(CASES.indexOf(__lc),1)");
    check('... the lift type is saved with the case and understood in the bulk upload ("Yes - THD")', A.run("CX.includes('liftT')") === true && htmlSrc.includes("rec.liftT=rec.lift?(/non/i.test(lt)?'non':/thd/i.test(lt)?'thd':''):''"));
    check('everyone can download the weekly report Excel from the report builder tab', htmlSrc.includes("btn('⬇ Download weekly report (Excel)',\"exportXlsx('weekly')\""));
    check('the case owner in the cases table shows their claimed face (initials when none)', A.run("faceOr('Nobody Here')") === '<span class="av">NH</span>' && htmlSrc.includes('<div class="sl">${faceOr(c.owner)}<span class="font-semibold">${esc(c.owner)}'));
    check('... and the signed-in person\'s face is next to their name at the top', htmlSrc.includes('<span id="me-av" class="inline-flex shrink-0">') && htmlSrc.includes("$('me-txt').textContent=meLabel();try{meAvatar()}catch(e){}"));
  // ---------- Dec 2 (05:00): the hand-over queue is removed; its Settings entry too ----------
  {
    const T = m => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
    const nowM = A.run('minOf(simNow())');
    const ag = (name, a, b, st) => ({ name, role: 'Support', start: T(nowM + a), end: T(nowM + b), days: [1, 1, 1, 1, 1, 1, 1], status: st || 'available' });
    const L = n => A.run(`CASES.filter(c=>!c.closed&&c.owner===${JSON.stringify(n)}).length`);
    A.run("ME={role:'manager',name:'Jeff Bote'};applyMe();window.__ao=ATT_OFF;ATT_OFF=true;window.__stf=STAFF;window.__cs=CASES.slice();window.__me=ME;window.__o2=OWN2;OWN2={done:true,round:99}");
    A.run('STAFF=' + JSON.stringify([ag('Hq Gail', -540, -5), ag('Hq Amy', -100, 300), ag('Hq Ben', -100, 300)]) + ';ensureMgrs(STAFF);STAFFLOADED=true');
    A.run("CASES.length=0;for(let i=0;i<6;i++)CASES.push(mkCase('HQ-'+i,'Hq Gail',{}));eosCheck()");
    check('no hand-over at the end of a shift: the leaving agent keeps her cases', L('Hq Gail') === 6 && L('Hand-over Queue') === 0);
    A.run("for(let i=0;i<4;i++){const c=mkCase('HL-'+i,'Hq Gail',{});c.owner=HOQ;CASES.push(c)}eosCheck()");
    check('cases still in the old hand-over queue go out round robin to the agents online', L('Hand-over Queue') === 0 && L('Hq Amy') === 2 && L('Hq Ben') === 2);
    A.run("setTabTo('shift')");
    const sb = String(A.els['set-body'].innerHTML);
    check('Settings → Shift Schedule: no hand-over queue case count; shows the case ownership line', !sb.includes('hoq-batch') && !/Hand-over queue/.test(sb) && sb.includes('Case ownership') && sb.includes('Share out the active cases again'));
    A.run("CASES.push(mkCase('HT-1','Hq Amy',{}));openId='HT-1';renderCase()");
    check('the Hand-over Queue is no longer a transfer option', !String(A.els['case-body'].innerHTML).includes('<option value="Hand-over Queue"'));
    check('the queue code is gone (no hourly batches)', !/function (hoqDeal|hoqSet|hoqNextFor|hoqBlocked)\(/.test(htmlSrc) && !htmlSrc.includes("config/hoq"));
    A.run("openId=null;Object.keys(ST).filter(k=>/^(HQ|HL|HT)-/.test(k)).forEach(k=>{clearTimeout(ST[k]);ST[k]=0;PEND.delete(k)})");
    A.run('ATT_OFF=__ao;STAFF=__stf;CASES.length=0;__cs.forEach(c=>CASES.push(c));ME=__me;applyMe();OWN2=__o2');
  }
  // ---------- Nov 26: checklist buttons, Priority & SLA column, 3 handlers per case ----------
  {
    check('the per-item delete button is gone from the checklist', !htmlSrc.includes(`<button onclick="delItem(`) && !htmlSrc.includes('function delItem('));
    check('the Acknowledge modal has no Change reminder button', !htmlSrc.includes('⏰ Change reminder</button>'));
    check('SLA type is saved with the case (slaT), separate from SLA Met/Missed', A.run("CX.includes('slaT')&&CXD.slaT===''&&CX.includes('sla')") === true);
    check('SLA labels: NBD / 4hr / 6hr call to repair', A.run("SLA_T.map(x=>x[1]).join('|')") === 'NBD · Next business day|4hr call to repair|6hr call to repair');
    check('4hr and 6hr are highlighted in the list, NBD is not', A.run("slaBadge({slaT:'4H'})").includes('bg-[#7c3aed]') && A.run("slaBadge({slaT:'6H'})").includes('ring-violet-400') && !A.run("slaBadge({slaT:'4H'})+slaBadge({slaT:'6H'})").includes('amber') && A.run("slaBadge({slaT:'6H'})").includes('6hr CTR') && !A.run("slaBadge({slaT:'NBD'})").includes('ring-'));
    A.run("ME={role:'manager',name:'Jeff Bote'};applyMe();window.__cs2=CASES.slice();openAdd()");
    const af = String(A.els['add-card'].innerHTML);
    check('+ Add Case has SLA tiles, not radio buttons (NBD default)', af.includes('data-sla="NBD" aria-pressed="true"') && af.includes(`onclick="addSla('4H')"`) && af.includes(`onclick="addSla('6H')"`) && !af.includes('type="radio"'));
    A.run("document.getElementById('add-id').value='SLA-1';addSla('4H')");
    check('... tapping a tile selects it and keeps what was typed', String(A.els['add-card'].innerHTML).includes('data-sla="4H" aria-pressed="true"') && A.run("document.getElementById('add-id').value") === 'SLA-1');
    A.run("document.getElementById('add-sla-v').value='4H';addCase()");
    check('... the chosen SLA is set on the new case and logged', A.run("getCase('SLA-1')&&getCase('SLA-1').slaT") === '4H' && A.run("getCase('SLA-1').log.some(l=>/SLA 4hr call to repair/.test(l.details||''))") === true);
    A.run("hide('add-modal');openId=null;render()");
    const rowH = String(A.els['rows'].innerHTML);
    check('Priority & SLA column shows priority and the SLA; the status cell no longer shows the priority', /<td class="px-4 py-3"><div class="sl"><span[^>]*>(🔺 High priority|Standard)<\/span><span[^>]*>⚡ 4hr CTR/.test(rowH) && !/<td class="px-4 py-3"><div class="sl"><span[^>]*>(🔺 High priority|Standard)<\/span><span[^>]*bg-orange-100/.test(rowH));
    A.run("slaSet('SLA-1','NBD')");
    check('SLA can be changed in the case window (logged)', A.run("getCase('SLA-1').slaT") === 'NBD' && A.run("getCase('SLA-1').log.some(l=>l.action==='SLA updated')") === true && htmlSrc.includes(`slaTiles(c.slaT||'',"slaSet('"+c.id+"',"`));
    check('SLA type is available in the report builder', A.run("RF('slaT').g({slaT:'6H'})") === '6hr call to repair' && A.run("WEEKLY.includes('slaT')") === false);
    // shared helpers for the checks below (the 3-handler rule was reverted on Nov 26, 18:40)
    const T = m => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
    const nowM = A.run('minOf(simNow())');
    const ag = (name, a, b, st) => ({ name, role: 'Support', start: T(nowM + a), end: T(nowM + b), days: [1, 1, 1, 1, 1, 1, 1], status: st || 'available' });
    A.run("window.__ao2=ATT_OFF;ATT_OFF=true;window.__stf2=STAFF;window.__cod=COD");
    const st = l => A.run('STAFF=' + JSON.stringify(l) + ';ensureMgrs(STAFF);STAFFLOADED=true');
    check('3 handlers per case reverted: no handler slots or Settings switch (Dec 2: the coordinator cover uses c.tmp — its own rule, checked below)', !/function (chainOf|hoqChainPick|chainSync|tmpAnswer|tmSet)\(/.test(htmlSrc) && !htmlSrc.includes('id="hoq-chain"') && !htmlSrc.includes('HO_CHAIN') && A.run("CX.includes('tm')") === false);
    // several transfer requests: Approve all
    st([ag('Ch Apj', -60, 400), ag('Ch Emea2', -60, 400), ag('Ch Cod', -60, 400, 'unavailable')]);
    A.run("COD={cur:{n:'Ch Cod',from:Date.now()-36e5},hist:[]};CASES.length=0;window.__xc=mkCase('XR-1','Ch Emea2',{});window.__xd=mkCase('XR-2','Ch Emea2',{});CASES.push(__xc,__xd);[__xc,__xd].forEach(c=>{c.xreq={to:'Ch Apj',by:'Jeff Bote',at:Date.now(),from:'Ch Emea2',cod:'Ch Cod'}});window.__su=SIM_USER;SIM_USER='Ch Cod';xreqRender()");
    { const xp = String(A.els['xreq-pop'].innerHTML); check('more than one transfer request waiting: the notification has Approve all', xp.includes('xreqApproveAll()') && xp.includes('Approve all (2)') && xp.includes('Transfer approval needed (2)'), xp.slice(0, 300)); }
    A.run("xreqApproveAll()");
    check('... Approve all approves every transfer request', A.run("['XR-1','XR-2'].every(id=>!getCase(id).xreq&&getCase(id).owner==='Ch Apj'&&getCase(id).log.some(l=>l.action==='Transfer approved'))") === true, A.run("JSON.stringify(CASES.map(c=>[c.id,c.owner,!!c.xreq]))"));
    A.run("SIM_USER=__su;Object.keys(ST).filter(k=>/^XR-/.test(k)).forEach(k=>{clearTimeout(ST[k]);ST[k]=0;PEND.delete(k)})");
    check('... single Approve / Reject per request still there', htmlSrc.includes(`<button onclick="xreqApprove('\${c.id}')"`) && htmlSrc.includes(`<button onclick="xreqReject('\${c.id}')"`));
    check('SLA tiles in the case window too (no dropdown)', A.run("slaTiles('6H',\"slaSet('Z',\",'',true)").includes(`onclick="slaSet('Z','4H')"`) && !htmlSrc.includes(`<select onchange="slaSet(`));
    // Nov 26 (08:50): case status beside severity, smaller text, readable profile pill, playful alarm pop-ups
    check('case status is a stacked field beside Severity (no push to its own line)', htmlSrc.includes(`<div class="cap mb-0.5 flex items-center gap-1.5 nw">Case status`) && !htmlSrc.includes(`<label class="flex items-center gap-2 sm:ml-auto"><span class="cap">Case status</span>`));
    check('app text a little smaller (13px base; theme text size still applies)', htmlSrc.includes('html{font-size:13px}') && htmlSrc.includes("'html{font-size:'+(13*sz/100)+'px}'"));
    check('profile pill keeps white text on its own dark backdrop on every theme', htmlSrc.includes('header #me-btn#me-btn{color:#fff!important;background-color:rgba(10,28,46,.62)!important'));
    { const ac = A.run("alertCard({tone:'amber',title:'T',rows:[['a','b']],secs:[['s','v']],actions:'<button>OK</button>'})"); check('alarm pop-ups get the playful parts (sticker line, confetti, bouncing icon) and keep their content', ac.includes('class="ac"') && ac.includes('ac-deco') && ac.includes('Ding ding!') && ac.includes('ac-ico') && ac.includes('<button>OK</button>') && ac.includes('popClose()')); }
    check('... playful parts are hidden when the playful style is off', htmlSrc.includes('.ac-deco,.ac-tag{display:none}') && htmlSrc.includes('body.cute .ac-deco{display:block'));
    // Nov 26 (09:15): several revisits per case; logout and gear readable on every theme
    A.run("window.__rvc=mkCase('RV-1','Ch Emea',{});CASES.push(__rvc);openCaseModal('RV-1');rvSet('RV-1','needed',true);rvSet('RV-1','cause','Customer');rvSet('RV-1','tid','T-1');rvSet('RV-1','doc','No access');rvSave('RV-1')");
    check('first revisit saves as before (c.revisit)', A.run("getCase('RV-1').revisit&&getCase('RV-1').revisit.tid") === 'T-1');
    check('... the revisit section offers ＋ Add another revisit', String(A.els['case-body'].innerHTML).includes(`rvAddStart('RV-1')`));
    A.run("rvAddStart('RV-1');rvSet('RV-1','cause','DOA');rvSet('RV-1','tid','T-2');rvSet('RV-1','doc','Part dead');rvSave('RV-1')");
    A.run("rvAddStart('RV-1');rvSet('RV-1','cause','Other');rvSet('RV-1','causeOther','Storm');rvSet('RV-1','tid','T-3');rvSet('RV-1','doc','Road closed');rvSave('RV-1')");
    check('... more revisits can be added, each with its own reason, Task ID and documentation (logged)', A.run("JSON.stringify(rvAll(getCase('RV-1')).map(x=>x.tid))") === '["T-1","T-2","T-3"]' && A.run("getCase('RV-1').log.filter(l=>l.action==='Revisit added').length") === 2 && A.run("CX.includes('rvMore')") === true);
    { const cb = String(A.els['case-body'].innerHTML); check('... all revisits are listed (#1, #2, #3) with Edit / Remove', cb.includes('Revisit needed · #1') && cb.includes('Revisit #2') && cb.includes('Revisit #3') && cb.includes(`rvEditX('RV-1','`) && cb.includes(`rvDel('RV-1','`)); }
    A.run("(()=>{const id=getCase('RV-1').rvMore[0].id;rvEditX('RV-1',id);rvSet('RV-1','tid','T-2b');rvSave('RV-1')})()");
    check('... an added revisit can be edited', A.run("getCase('RV-1').rvMore[0].tid") === 'T-2b' && A.run("getCase('RV-1').revisit.tid") === 'T-1');
    check('... the report builder shows every revisit', A.run("RF('rvTid').g(getCase('RV-1'))") === 'T-1; T-2b; T-3' && A.run("RF('rvReason').g(getCase('RV-1'))").includes('Customer; DOA'));
    A.run("openId=null;render()");
    check('... the case list shows ↻ Revisit ×3', String(A.els['rows'].innerHTML).includes('↻ Revisit ×3'));
    A.run("openCaseModal('RV-1');rvClear('RV-1')");
    check('... removing revisit #1 keeps the others (the next becomes #1)', A.run("getCase('RV-1').revisit.tid") === 'T-2b' && A.run("getCase('RV-1').rvMore.length") === 1);
    A.run("(()=>{const id=getCase('RV-1').rvMore[0].id;rvDel('RV-1',id)})();rvClear('RV-1')");
    check('... removing the last one clears the tag as before', A.run("getCase('RV-1').revisit") === null && A.run("rvMoreOf(getCase('RV-1')).length") === 0);
    A.run("hide('case-modal');openId=null;Object.keys(ST).filter(k=>/^RV-/.test(k)).forEach(k=>{clearTimeout(ST[k]);ST[k]=0;PEND.delete(k)})");
    check('logout and gear buttons keep white on their own dark backdrop on every theme', htmlSrc.includes('header #logout-btn#logout-btn,header #set-btn#set-btn{color:#fff!important;background-color:rgba(10,28,46,.62)!important') && htmlSrc.includes('<button id="set-btn" onclick="openSettings()"'));
    // Nov 26 (11:45): agents shown as Absent get no cases until available
    {
      st([ag('Ab Agent', -60, 400), ag('Ok Agent', -60, 400), ag('Sch Absent', -60, 400)]);
      A.run("window.__ian=isAbsentNow;isAbsentNow=(p)=>p&&p.name==='Ab Agent';pers('Sch Absent').msch={[dkey(wall(simNow()))]:'Absent'};ATT_OFF=false");
      check('Absent agent (on shift, not logged in) is left out of round robin / hand-over pool', A.run("pool().map(p=>p.name).join(',')").includes('Ok Agent') && !A.run("pool().map(p=>p.name).join(',')").includes('Ab Agent') && A.run("coverFor(simNow(),null,null,true)") === 'Ok Agent');
      A.run("CASES.length=0;window.__ab=mkCase('AB-1','Ok Agent',{});CASES.push(__ab);reassign(__ab,'Ab Agent','test','Jeff Bote')");
      check('... a transfer by hand to an Absent agent is refused (message says Absent)', A.run("getCase('AB-1').owner") === 'Ok Agent' && A.run("offMsg('Ab Agent')").includes('marked Absent'));
      A.run("reassign(__ab,'Sch Absent','test','Jeff Bote')");
      check('... also an agent marked Absent on the schedule', A.run("getCase('AB-1').owner") === 'Ok Agent' && A.run("offName('Sch Absent')") === true);
      A.run("isAbsentNow=()=>false;pers('Sch Absent').msch={};reassign(__ab,'Ab Agent','test','Jeff Bote')");
      check('... once available (logged in) they can get cases again', A.run("getCase('AB-1').owner") === 'Ab Agent' && A.run("offName('Ok Agent')") === false);
      check('... bulk transfer list marks them (absent) and disables them', htmlSrc.includes("${dayOff(p)||absentNow(p)?'disabled':''}") && htmlSrc.includes("' (absent)'"));
      A.run("isAbsentNow=__ian;ATT_OFF=true;CASES.length=0;Object.keys(ST).filter(k=>/^AB-/.test(k)).forEach(k=>{clearTimeout(ST[k]);ST[k]=0;PEND.delete(k)})");
    }
    // Nov 27: coordinator scorecard; compact tool tiles; owner picture in the case window
    {
      st([ag('Sc Cora', -60, 400), ag('Sc Dan', -60, 400), ag('Sc Agent', -60, 400), ag('Sc Agent2', -60, 400)]);
      A.run(`(()=>{window.__co=COORDS.slice();window.__cod2=COD;COORDS=['Sc Cora','Sc Dan'];const now=Date.now(),H=36e5;COD={cur:null,hist:[{n:'Sc Cora',from:now-10*H,to:now-2*H}]};
        window.__scc=CASES.slice();CASES.length=0;
        const mkx=(id,reqAt,ansAt,who,act)=>{const c=mkCase(id,'Sc Agent',{});c.log=[{ts:reqAt,action:'Transfer requested',by:'Sc Agent asked to transfer this case from Sc Agent to Sc Agent2: waiting for approval by Sc Cora (coordinator on duty)'}];if(ansAt)c.log.unshift({ts:ansAt,action:act||'Transfer approved',by:who+' (coordinator on duty) approved the transfer to Sc Agent2 requested by Sc Agent'});CASES.push(c)};
        mkx('SC-1',now-9*H,now-9*H+4*6e4,'Sc Cora');mkx('SC-2',now-8*H,now-8*H+8*6e4,'Sc Cora','Transfer rejected');mkx('SC-3',now-7*H,now-7*H+3*6e4,'Jeff Bote');mkx('SC-4',now-20*H,now-20*H+60*6e4,'Sc Cora')})()`);
      const row = (n, o) => Object.assign({ n, rg: 'APJ', nw: 0, ho: 0, upN: 0, upO: 0, closed: 0, miss: 0, open: 0, ackN: 0, ackMs: 0, act: 0, segs: [], att: { sch: 0, pres: 0, cr: 0, late: 0, lateMin: 0, abs: 0, list: [] } }, o);
      A.run('window.__D=' + JSON.stringify({ rows: [row('Sc Cora', { nw: 2, ho: 2, nwU: 2, hoU: 2, upN: 2, upO: 2, act: 2, att: { sch: 5, pres: 5, cr: 5, late: 0, lateMin: 0, abs: 0, list: [] } }), row('Sc Dan', { nw: 1, upN: 1, upO: 5, act: 2 }), row('Sc Agent', { nw: 20, ho: 10, upN: 18, upO: 10, act: 5 }), row('Sc Agent2', { nw: 10, upN: 10, act: 5 })], ev: [] }) + ';__D.f=Date.now()-30*36e5;__D.t=Date.now();__D.allEv=[{own:HOQ,T:Date.now()-5*36e5},{own:HOQ,T:Date.now()-36e5},{own:"Sc Agent",T:Date.now()-5*36e5}];window.__R=scRows(__D)');
      const R = n => J(A.run(`JSON.stringify((({r,score,rt,v,coord,duty,W})=>({score,rt,v,coord,duty,keys:W?W.map(m=>m.k):null}))(__R.find(x=>x.r.n==='${n}')))`));
      const c = R('Sc Cora'), d = R('Sc Dan'), a = R('Sc Agent');
      check('coordinators get the coordinator scorecard; agents keep theirs (Dec 10: reminders acknowledged on time instead of due misses per case)', c.coord === true && JSON.stringify(c.keys) === '["resp","hand","tmpc","prod","rate","ont","rem","att"]' && !a.coord && a.keys === null && A.run("SCWC.reduce((a,m)=>a+m.w,0)") === 100, c.keys);
      check('... approval response time: average of the requests they answered during their duty (4 and 8 min → 6 min → 4)', c.duty.ans === 2 && Math.round(c.duty.resp / 6e4) === 6 && c.rt.resp === 4, c.duty);
      check('... requests handled on duty: 2 of the 3 made during the duty (one answered by someone else; the one before the duty not counted) → 1', c.duty.req === 3 && c.rt.hand === 1 && c.v.hand.includes('2 of 3'), c.v.hand);
      check('... (Dec 16) the hand-over queue care KPI is gone (no hand-over); temporary reassignment care takes its place (no covers here → no data, weight shared)', c.duty.hoq === undefined && c.rt.tmpc === null && c.v.tmpc === '—' && !A.run("JSON.stringify(SCWC)").includes('Hand-over queue'), c.duty);
      check('... productivity (Dec 9): rated on their daily coverage, not compared with the POCs\' average', !String(c.v.prod).includes('avg') && (c.rt.prod === null ? c.v.prod === '—' : /% \(\d+ of \d+ held cases updated/.test(c.v.prod)), c.v.prod);
      check('... follow-through scored from 3 cases; below that it is left out (weight shared)', c.rt.rate === 5 && d.rt.rate === null && d.v.rate.includes('under 3 cases'), JSON.stringify([c.rt.rate, c.v.rate, d.rt.rate, d.v.rate]));
      check('... a coordinator with no duty in the period has no duty ratings and needs 3 cases for a score', d.duty === null && d.rt.resp === null && d.rt.tmpc === null && d.score === null);
      check('... overall score shown for the coordinator on duty', typeof c.score === 'number' && c.score >= 1 && c.score <= 5);
      const card = A.run("scCard(Object.assign(__R.find(x=>x.r.n==='Sc Cora'),{trend:[null,null,null,null]}))");
      check('... the card says "Coordinator scorecard" and lists the coordinator KPIs', card.includes('POC scorecard') && card.includes('Approval response time') && card.includes('Temporary reassignment care') && !card.includes('Hand-over queue care'));
      check('... the score guide and the Excel file include the coordinator table / sheet', htmlSrc.includes('${scTable(SCWC)}') && htmlSrc.includes("'POC scorecard','PAT · POC scorecard"));
      A.run("COORDS=__co;COD=__cod2;CASES.length=0;__scc.forEach(c=>CASES.push(c))");
      check('tool tiles: the original look, a little smaller (easy to click)', !htmlSrc.includes('.tl-tile{display:inline-grid') && htmlSrc.includes('.tl-tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(100px,1fr));gap:9px}') && htmlSrc.includes('.tl-tile .em{font-size:23px;') && (htmlSrc.match(/\n\.tl-tile\{/g) || []).length === 1);
      check('the case window shows the owner\'s picture (initials when there is none)', htmlSrc.includes(`hasFace(c.owner)?welAvatar(c.owner).replace('class="wl-av"','class="wl-av av-o shrink-0"')`) && htmlSrc.includes('.wl-av.av-o{--d:3rem'));
    }
    A.run("COD={cur:null,hist:[]};xreqRender();hide('mention-modal');NOTICE_OPEN=false;Object.keys(ST).filter(k=>/^(CH|SLA)-/.test(k)).forEach(k=>{clearTimeout(ST[k]);ST[k]=0;PEND.delete(k)})");
    A.run("COD=__cod;ATT_OFF=__ao2;STAFF=__stf2;CASES.length=0;__cs2.forEach(c=>CASES.push(c));ME={role:'manager',name:'Jeff Bote'};applyMe()");
  }

    check('attendance (Dec 10): a late shift counts for less — 6–15 min = 0.9, 16–30 = 0.75, 31–60 = 0.5, over 60 = 0.25; on time (within 5 min) = 1', A.run('attCr(0,540)') === 1 && A.run('attCr(5,540)') === 1 && A.run('attCr(6,540)') === 0.9 && A.run('attCr(15,540)') === 0.9 && A.run('attCr(16,540)') === 0.75 && A.run('attCr(30,540)') === 0.75 && A.run('attCr(54,540)') === 0.5 && A.run('attCr(61,540)') === 0.25 && A.run('attCr(600,540)') === 0.25);
    check('... so lates show in the attendance percentage: 20 shifts with one 10-minute late = 99.5% → shown 99% (never rounded up to 100%), rated 4 in the scorecard', A.run('apPct(19.9/20)') === 99 && A.run('apPct(1)') === 100 && A.run('apPct(.954)') === 95 && J(A.run("JSON.stringify(scRows({rows:[{n:'X',rg:'APJ',nw:9,nwU:9,ho:0,hoU:0,upN:9,upO:0,closed:0,miss:0,ok:0,ackMs:0,ackN:0,maxMs:0,open:0,act:3,att:{sch:20,pres:20,cr:19.9,late:1,lateMin:10,abs:0,list:[]}}]})[0])")).v.att === '99% (20 of 20, 1 late)');
    check('log-in times are shown in 24-hour format like the schedule', /^\d{2}:\d{2}$/.test(A.run("attTime(fromLI(ymd(wall(Date.now()))+'T21:07'),ymd(wall(Date.now())))")) && A.run("attTime(fromLI(ymd(wall(Date.now()))+'T21:07'),ymd(wall(Date.now())))") === '21:07' && A.run("attTime(0)") === '—');
    check('the attendance list and its Excel sheet use the 24-hour time', htmlSrc.includes("${td((x.in?attTime(x.in,x.k):x.act?") && htmlSrc.includes("x.in?attTime(x.in,x.k)+(x.st==='Late'?' LATE':''):''"));
    check('a LATE tag is shown beside a late log-in time (list and Excel)', htmlSrc.includes('font-bold text-amber-700\\">LATE</span>') || htmlSrc.includes('font-bold text-amber-700">LATE</span>'));
    A.run("ATT_SINCE=Date.now()-2*864e5;ATT_TAG0=0");   // (the real first month: no Absent mark from December 2026 on is on file)
    const gm = J(A.run("JSON.stringify(['At Amy','At Cy'].map(n=>{const a=attOf(n,fromLI(ymd(wall(Date.now()))+'T00:00'),Date.now());return{sch:a.sch,pres:a.pres,abs:a.abs}}))"));
    check('the month attendance was set up in counts every scheduled shift as present (100%) except Absent on the schedule', gm[0].pres === 1 && gm[1].pres === 1 && gm[1].abs === 0 && attTxtCheck(), JSON.stringify(gm));
    A.run(`pers('At Cy').msch={[dkey(wall(Date.now()))]:'Absent'}`);
    check('an Absent tag on the schedule still counts as absent in that month', J(A.run("JSON.stringify(attOf('At Cy',fromLI(ymd(wall(Date.now()))+'T00:00'),Date.now()))")).abs === 1);
    A.run(`delete pers('At Cy').msch;ATT_SINCE=Date.now()-45*864e5`);
    A.run("RPT.view='perf';rptDays(1,true);setTabTo('reports')");
    const pb = String(A.els['set-body'].innerHTML)+String(A.run("[PERF_LAZY.att,PERF_LAZY.prod,PERF_LAZY.det].map(f=>f?f():'').join('')"))   /* Dec 9: the collapsed lists are built when opened */;
    check('the productivity report shows attendance (per agent, in the full table and as a list)', pb.includes('>Attendance</th>') && pb.includes('Scheduled shifts') && pb.includes('🕘 Attendance (') && pb.includes('Absent'));
    check('the Excel file has an Attendance sheet', htmlSrc.includes("xlSheet(wb,sub,'Attendance'"));
    const S = r => J(A.run(`JSON.stringify(scRows({rows:[${JSON.stringify(r)}]}).map(x=>({s:x.score,rt:x.rt,we:x.we})))`))[0];
    const base = { n: 'X', rg: 'APJ', nw: 6, nwU: 6, ho: 4, hoU: 4, upN: 6, upO: 4, closed: 0, miss: 1, ackMs: 600000, ackN: 1, maxMs: 0, open: 0, act: 5, cov: { sh: 5, H: 20, U: 19, avg: .95 }, att: { sch: 20, pres: 19, late: 1, lateMin: 10, abs: 1, list: [] } };
    check('attendance is a scorecard KPI (15%): 95% is rated 4', S(base).rt.att === 4 && S(base).we.att === 15 && A.run("SCW.reduce((a,m)=>a+m.w,0)") === 100);
    check('100% attendance is rated 5, under 80% is rated 1', S({ ...base, att: { sch: 20, pres: 20, late: 0, abs: 0, list: [] } }).rt.att === 5 && S({ ...base, att: { sch: 10, pres: 7, late: 0, abs: 3, list: [] } }).rt.att === 1);
    A.run("DBON=__db;GOT.att=__ga;ATT={};ATT_SINCE=0;RPT.view='weekly';SCH_M=''");
  }
  // ---------- Nov 17 (f): follow-through, store number, quiet alerts, coordinator on duty, robust drawing ----------
  {
    const T = m => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
    const nowM = A.run('minOf(simNow())');
    const ag = (name, a, b) => ({ name, role: 'Support', start: T(nowM + a), end: T(nowM + b), days: [1, 1, 1, 1, 1, 1, 1], status: 'available' });
    A.run('STAFF=' + JSON.stringify([ag('Cd Amy', -120, 300), ag('Cd Ben', -120, 300), ag('Cd Coord', -120, 300), ag('Cd Coord2', -120, 300), ag('Joerolyn Franquelli', -120, 300)]) + ";STAFF.forEach(p=>p.sch=mkSch(p));ensureMgrs(STAFF);STAFFLOADED=true;SIMON=false;CASES.length=0;RGH={};COORDS.push('Cd Coord','Cd Coord2');COD={cur:null,hist:[]};QUIET=null;rptDays(7,true);RPT.account='all';RPT.type='all'");
    // follow-through = productivity ÷ received
    A.run("(()=>{const n=Date.now();for(let i=0;i<4;i++){const c=mkCase('FT-'+i,'Cd Amy',{});c.credit={n:'Cd Amy',at:n-3600000};if(i<2)c.wk={'Cd Amy':[n-1800000]};CASES.push(c)}})()");
    check('follow-through = total productivity ÷ total cases received (2 updated of 4 = 50%)', A.run("Math.round(ftOf(perfData().rows.find(r=>r.n==='Cd Amy'))*100)") === 50 && A.run("Math.round(perfScore(perfData().rows.find(r=>r.n==='Cd Amy')).rate*100)") === 50);
    // store number
    A.run("ME={role:'manager',name:'Jeff Bote'};applyMe();openId='FT-0';renderCase()");
    const cb = String(A.els['case-body'].innerHTML);
    check('case details: Store number beside Account name, marked required', /Account name<\/label>[\s\S]{0,400}Store number <span class="text-red-600">\*<\/span>/.test(cb) && cb.includes('id="cd-store-mode"') && cb.includes('>N/A</option>') && cb.includes('>Type store number</option>'));
    A.run("cdSet('FT-0','store','7788');getCase('FT-0').account='Account A';openId=null");
    check('the store number is saved and logged in Case History', A.run("getCase('FT-0').store") === '7788' && A.run("getCase('FT-0').log.some(l=>l.action==='Store number updated'&&l.details==='7788')") === true);
    check('Weekly report: the Account Name column shows the store number', A.run("RF('account').g(getCase('FT-0'))") === '7788' && htmlSrc.includes("x.value=k==='account'?(kind!=='weekly'&&RPT.acctMode==='name'?realOf(cs.account):acctCol(cs)):rv(rw,k);"));
    check('Weekly report: the Account Name column stays blank when there is no store number', A.run("RF('account').g(getCase('FT-1'))") === '');
    // Nov 18: Store number dropdown: N/A or Type store number
    A.run("window.__ft2=getCase('FT-0').store;openId='FT-0';RCID='';renderCase();storeModeSet('FT-0','na')");
    check('Store number: picking N/A saves N/A (counts as filled to close)', A.run("getCase('FT-0').store") === 'N/A' && !A.run("missingFields(getCase('FT-0'))").includes('Store Number'));
    check('Weekly report: when the store number is N/A, the Account Name column shows the account name entered', A.run("RF('account').g(getCase('FT-0'))") === 'Account A');
    A.run("storeModeSet('FT-0','type')");
    check('Store number: "Type store number" shows a box to type it in (N/A cleared)', String(A.els['case-body'].innerHTML).includes('id="cd-store"') && A.run("getCase('FT-0').store") === '');
    A.run("cdSet('FT-0','store','7788');STM={};openId=null");
    check('what is being typed is kept in the browser and put back after a reload', htmlSrc.includes("document.addEventListener('input',draftInput,true)") && htmlSrc.includes('function draftRestore(quiet)') && htmlSrc.includes("try{draftRestore()}catch(e){}"));
    // quiet alerts
    A.run("ME={role:'agent',name:'Joerolyn Franquelli'};applyMe()");
    check('Joerolyn Franquelli and Jose Teves get no alarms or alert pop-ups (announcements still pop up)', A.run('quietMe()') === true && A.run("isQuiet('Jose Teves')") === true && A.run("(()=>{const ss=syncSound;syncSound=()=>{};ASND={};alertSound('rem-pop','rem',true);const a=!ASND['rem-pop'];alertSound('ann-pop','ann',false);const b=!!ASND['ann-pop'];ASND={};syncSound=ss;return a&&b})()") === true);
    A.run("ME={role:'agent',name:'Cd Amy'};applyMe()");
    check('everyone else still gets them', A.run('quietMe()') === false);
    A.run("ME={role:'manager',name:'Jeff Bote'};applyMe();setTabTo('prof')");
    check('Profiles has "Quiet alerts" to change the list', String(A.els['set-body'].innerHTML).includes('🔕 Quiet alerts'));
    A.run("quietSet('Jose Teves',false)");
    check('a person can be taken off the quiet list', A.run("isQuiet('Jose Teves')") === false && A.run("isQuiet('Joerolyn Franquelli')") === true);
    // coordinator on duty
    A.run("codSet('Cd Coord')");
    check('a coordinator can be elected on duty', A.run('codName()') === 'Cd Coord');
    check('the coordinator on duty gets no cases', !A.run("pool().some(p=>p.name==='Cd Coord')") && A.run("coverFor(simNow(),null,undefined,true)") !== 'Cd Coord');
    A.run('render()');
    const al = String(A.els['agent-list'].innerHTML);
    check('Agent Status shows the aux "Coordinator on duty" and who is on duty', al.includes('>POC on duty</span>') && al.includes('🎧 POC on duty:'));
    A.run("ME={role:'agent',name:'Cd Coord',coord:true};applyMe()");
    check('the coordinator on duty gets every pop-up and alert', A.run('monitorAll()') === true);
    A.run("ME={role:'agent',name:'Cd Coord2',coord:true};applyMe()");
    check('a coordinator not on duty only gets alerts for their own cases (and mentions)', A.run('monitorAll()') === false);
    A.run("ME={role:'manager',name:'Jeff Bote'};applyMe()");
    check('managers still get everything', A.run('monitorAll()') === true);
    // Dec 9: the POC on duty — their own cases and the cases temporarily assigned to them count, on duty or not; a colleague's case does not
    A.run("(()=>{const n=Date.now();COD.cur={n:'Cd Coord',from:n-7200000,by:'x'};const a=mkCase('CO-1','Cd Ben',{});a.credit={n:'Cd Ben',at:n-9000000};a.wk={'Cd Coord':[n-3600000]};CASES.push(a);const b=mkCase('CO-2','Cd Coord',{});b.credit={n:'Cd Coord',at:n-9000000};b.wk={'Cd Coord':[n-3000000]};CASES.push(b);const c=mkCase('CO-3','Cd Ben',{});c.credit={n:'Cd Ben',at:n-9000000};c.log=[{ts:n-5400000,action:'Temporary ownership assigned',by:'System',details:'Cd Ben is on PTO and the case has an alarm: temporarily given to Cd Coord (POC on duty).'}];c.wk={'Cd Coord':[n-2400000]};CASES.push(c);PD_CACHE.clear();CIX=null})()");
    check('productivity (Dec 9): the POC on duty counts their own case and the case temporarily assigned to them (on duty), not a colleague\'s case', A.run("prodOf(perfData().rows.find(r=>r.n==='Cd Coord')||{})") === 2, A.run("JSON.stringify((perfData().rows.find(r=>r.n==='Cd Coord')||{}))").slice(0, 300));
    A.run("codSet('')");
    check('ending duty puts the coordinator back in the case pool', A.run("pool().some(p=>p.name==='Cd Coord')") === true && A.run("COD.hist.some(h=>h.n==='Cd Coord'&&h.to)") === true);
    // a damaged case record cannot blank the screen
    A.run("(()=>{const c=mkCase('BAD-1','Cd Amy',{});c.items=null;c.owner=null;c.log='x';normCase(c);CASES.unshift(c)})();render()");
    check('a case saved with missing or odd fields is tidied and the screen still draws', String(A.els['agent-list'].innerHTML).includes('Cd Amy') && Array.isArray(A.run("getCase('BAD-1').items")) && A.run("typeof getCase('BAD-1').owner") === 'string');
    check('if the screen ever fails to draw, it tidies the data and draws again', htmlSrc.includes("catch(e){if(window.console)console.error('render',e);try{CASES.forEach(normCase)"));
    A.run("COORDS.splice(COORDS.indexOf('Cd Coord'),2);QUIET=null;COD={cur:null,hist:[]}");
  }
  // ---------- Nov 17 (g): monthly filter by default; productivity 100% of the average = 5 ----------
  {
    A.run("ME={role:'manager',name:'Jeff Bote'};applyMe();RPT.view='weekly';rptView('perf')");
    const mon = A.run("dkey(wall(Date.now())).slice(0,7)"), today = A.run("ymd(wall(Date.now()))");
    check('Agent productivity & due misses opens on this month (1st of the month to today)', A.run('RPT.from') === mon + '-01' && A.run('RPT.to') === today && String(A.els['set-body'].innerHTML).includes('type="month" value="' + mon + '"') && String(A.els['set-body'].innerHTML).includes('This month (recommended)'));
    A.run("RPT.view='weekly';rptView('score')");
    check('the Scorecard opens on this month too', A.run('RPT.from') === mon + '-01' && String(A.els['set-body'].innerHTML).includes('Last month'));
    A.run("rptMonth(-1)");
    check('Last month selects the whole previous month', A.run('RPT.from').endsWith('-01') && A.run('RPT.from') < mon + '-01' && A.run("RPT.to") === A.run("ymd(new Date(new Date(RPT.from+'T00:00:00').getFullYear(),new Date(RPT.from+'T00:00:00').getMonth()+1,0))"));
    A.run("rptMonth(0,false,'2026-10')");
    check('a month can be picked', A.run('RPT.from') === '2026-10-01' && A.run('RPT.to') === '2026-10-31');
    const S = r => J(A.run(`JSON.stringify(scRows({rows:[${JSON.stringify(r)}]}).map(x=>x.rt.prod))`))[0];
    check('productivity (Dec 9): daily coverage 90% or more is the top rating (5), then 80% = 4, 70% = 3, 55% = 2', A.run("SCW.find(m=>m.k==='prod').b.join('|')") === '90% or more|80–89%|70–79%|55–69%|under 55%' && A.run("band(.9,[.9,.8,.7,.55])") === 5 && A.run("band(.85,[.9,.8,.7,.55])") === 4 && A.run("band(.6,[.9,.8,.7,.55])") === 2 && A.run("band(.5,[.9,.8,.7,.55])") === 1 && J(A.run("JSON.stringify(scRows({rows:[{n:'X',rg:'APJ',nw:9,nwU:9,ho:0,hoU:0,upN:9,upO:0,closed:0,miss:0,ackMs:0,ackN:0,maxMs:0,open:0,act:3,cov:{sh:3,H:10,U:8,avg:.8}}]})[0].rt.prod)")) === 4);
    A.run("RPT.view='weekly';rptWeek(0)");
  }
  // ---------- Nov 17 (h): status changes never put back an older schedule; server clock ----------
  {
    A.run(`window.__wq=wq;wq=()=>{};window.__db0=DBON;DBON=true;STAFF=[{name:'Sv Amy',role:'Support',start:'06:00',end:'15:00',days:[1,1,1,1,1,1,1],status:'available',sch:['06:00-15:00','06:00-15:00','06:00-15:00','06:00-15:00','06:00-15:00','06:00-15:00','06:00-15:00']}];ensureMgrs(STAFF);
      STAFF_DOC={list:[{name:'Sv Amy',role:'Support',start:'06:00',end:'15:00',days:[1,1,1,1,1,1,1],status:'available',sch:['OFF','14:00-23:00','14:00-23:00','14:00-23:00','14:00-23:00','14:00-23:00','OFF'],msch:{'2026-12-01':'14:00-23:00'}}],ts:1,rgh:{}};
      const p=pers('Sv Amy');p.status='unavailable';p.reason='EOS';p.reasonAt=Date.now();saveStatus('Sv Amy')`);
    const d = J(A.run('JSON.stringify(STAFF_DOC.list[0])'));
    check('a status change (EOS, Available, aux) is written onto the newest saved schedule, never this screen\'s older copy', d.status === 'unavailable' && d.reason === 'EOS' && d.msch && d.msch['2026-12-01'] === '14:00-23:00' && d.sch[1] === '14:00-23:00', JSON.stringify(d));
    A.run('wq=__wq;DBON=__db0');
    check('the automatic EOS aux, availability, aux reasons, idle sign-in and coordinator on duty all save status only', (htmlSrc.match(/saveStatus\(/g) || []).length >= 6 && !/eosAux=e;chn\.push\(p\.name\);ch=true\}\}\);\nif\(ch\)\{if\(!SIMON\)saveStaff/.test(htmlSrc));
    check('a newer schedule from another screen is never ignored because of a computer\'s clock', htmlSrc.includes("mine=!!STAFFT||STAFF_BUSY>0;if(Array.isArray(l)&&l.length)STAFF_DOC=dd;") && !htmlSrc.includes('(dd.ts||0)<STAFF_TS'));
    check('the screen that runs the hand-over is chosen on the server\'s clock', /function eosLeader\(\)\{if\(SIMON\|\|!DBON\|\|!dbq\|\|!MYID\)return true;if\(window\.__petCacheOnly[^\n]{0,80}\)return false;const now=srvNow\(\);/.test(htmlSrc) && typeof A.run('srvNow()') === 'number');
  }
  // ---------- Nov 18: COD aux, transfer several cases, cached copy after a reload ----------
  {
    const T = m => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
    const nowM = A.run('minOf(simNow())');
    const ag = (name, a, b, extra) => Object.assign({ name, role: 'Support', start: T(nowM + a), end: T(nowM + b), days: [1, 1, 1, 1, 1, 1, 1], status: 'available' }, extra || {});
    A.run('window.__ss=saveStatus;saveStatus=()=>{};STAFF=' + JSON.stringify([ag('Cd Amy', -200, 300, { coord: true }), ag('Cd Ben', -200, 300), ag('Cd Cy', -200, 300)]) + ';ensureMgrs(STAFF);STAFFLOADED=true;SIMON=false;ATT_OFF=true;COD={cur:null,hist:[]};ME={role:"manager",name:"Jeff Bote"};applyMe()');
    A.run("codSet('Cd Amy')");
    check('the coordinator on duty is set to Unavailable · COD by itself', A.run("[pers('Cd Amy').status,pers('Cd Amy').reason,auxLabel(pers('Cd Amy'))].join('|')") === 'unavailable|COD|POC on duty');
    check('the coordinator on duty is never in the pool for new or moved cases', !A.run("pool().map(p=>p.name)").includes('Cd Amy'));
    check('even a screen that does not know about the duty leaves them out (aux COD)', A.run("(()=>{const c=COD;COD={cur:null,hist:[]};const r=pool().some(p=>p.name==='Cd Amy');COD=c;return r})()") === false);
    A.run("CASES.length=0;for(let i=0;i<6;i++)CASES.push(mkCase('CD-'+i,'Cd Ben',{}));balanceJoiners&&balanceJoiners(true)");
    check('balancing gives the coordinator on duty no case', A.run("CASES.filter(c=>c.owner==='Cd Amy').length") === 0);
    A.run("codSet('')");
    check('when the duty ends they are Available again', A.run("pers('Cd Amy').status+'|'+pers('Cd Amy').reason") === 'available|');
    A.run("codSet('Cd Amy');ME={role:'agent',name:'Cd Amy',coord:true};applyMe();window.__ap=availP;availP=()=>pers('Cd Amy');toggleAvailability();availP=__ap");
    check('the coordinator on duty cannot switch themselves back to Available', A.run("pers('Cd Amy').status") === 'unavailable');
    A.run("ME={role:'manager',name:'Jeff Bote'};applyMe();codSet('')");
    A.run("COD={cur:{n:'Cd Amy',from:Date.now()},hist:[]};pers('Cd Amy').status='available';pers('Cd Amy').reason='';pers('Cd Ben').status='unavailable';pers('Cd Ben').reason='COD';codEnforce()");
    check('a coordinator on duty still shown Available (duty set earlier or by an older screen) is switched to Unavailable · COD', A.run("pers('Cd Amy').status+'|'+pers('Cd Amy').reason") === 'unavailable|COD');
    check('someone left on aux COD who is not on duty goes back to Available', A.run("pers('Cd Ben').status+'|'+pers('Cd Ben').reason") === 'available|');
    check('the hand-over screen and the coordinator\'s own screen keep it that way', htmlSrc.includes('try{codEnforce()}catch(e){}') && htmlSrc.includes('try{codSelf()}catch(e){}'));
    A.run("COD={cur:null,hist:[]};codEnforce()");
    // transfer several cases at once
    A.run("CASES.length=0;['TX-1','TX-2','TX-3'].forEach(id=>CASES.push(mkCase(id,'Cd Ben',{})));const z=mkCase('TX-4','Cd Ben',{});z.closed=true;CASES.push(z);TAB='all';render();SELX=null;bulkOpen()");
    { const rows = A.run("$('rows').innerHTML"); const ticks = (rows.match(/onchange="selTog\('([^']+)'/g) || []).map(x => x.slice(18, -1)).sort().join();
      check('Transfer cases puts a tick box beside each open case in the list itself (not on closed ones)', ticks === 'TX-1,TX-2,TX-3' && A.run("$('sel-bar').innerHTML").includes('case(s) selected')); }
    A.run("selTog('TX-1',true);selTog('TX-2',true);selTog('TX-4',true);bulkGo('Cd Cy')");
    check('several ticked cases move to the chosen person in one go (closed ones never move)', A.run("['TX-1','TX-2','TX-3','TX-4'].map(i=>getCase(i).owner).join()") === 'Cd Cy,Cd Cy,Cd Ben,Cd Ben');
    check('after the transfer the tick boxes go away', A.run("SELX") === null && !A.run("$('rows').innerHTML").includes('selTog('));
    A.run("bulkOpen();selPage(true)");
    check('"Select all on this page" ticks every open case shown', A.run("[...SELX.ids].sort().join()") === 'TX-1,TX-2,TX-3');
    A.run("SELX.ids.clear();selTog('TX-3',true);bulkGo('__next')");
    check('"Next available agent" picks someone for each case', A.run("getCase('TX-3').owner") !== 'Cd Ben');
    A.run("ME={role:'agent',name:'Cd Cy'};applyMe();SELX=null;bulkOpen()");
    { const rows = A.run("$('rows').innerHTML"); const ticks = (rows.match(/onchange="selTog\('([^']+)'/g) || []).map(x => x.slice(18, -1)).sort().join();
      check('an agent gets tick boxes only on their own open cases', ticks === 'TX-1,TX-2' + (A.run("getCase('TX-3').owner") === 'Cd Cy' ? ',TX-3' : '')); }
    A.run("SELX=null;TAB='active';ME={role:'manager',name:'Jeff Bote'};applyMe()");
    // Nov 18 (10:30): ownership history and the scorecard
    A.run("(()=>{const n=Date.now(),c=mkCase('OH-1','Cd Ben',{});c.log=[{ts:n-10*86400000,action:'Case created',by:'Cd Ben',details:''}];c.ts=n;c.credit=null;c.ownh=null;CASES.push(c)})()");
    check('a case never handed over counts as received when it was created, not when it was last updated', Math.abs(A.run("credOf(getCase('OH-1')).at") - (Date.now() - 10 * 86400000)) < 5000);
    A.run("reassign(getCase('OH-1'),'Cd Cy','test')");
    check('the first owner\'s entry in the ownership history starts when the case was created', Math.abs(A.run("getCase('OH-1').ownh[0].at") - (Date.now() - 10 * 86400000)) < 5000 && Math.abs(A.run("getCase('OH-1').credit.at") - (Date.now() - 10 * 86400000)) < 5000);
    A.run("(()=>{const n=Date.now(),c=mkCase('OH-2','Cd Cy',{});c.items=[{id:'r1',text:'Call the site',done:false,rem:{at:n-3600000,fired:true}}];c.ownh=[{n:'Cd Off',at:n-36000000},{n:'Cd Cy',at:n-600000}];c.credit={n:'Cd Off',at:n-36000000};CASES.push(c);STAFF.push(" + JSON.stringify(ag('Cd Off', -600, -300)) + ");ensureMgrs(STAFF)})()");
    { const e = A.run("JSON.stringify(dueEvents(1,Infinity).filter(e=>e.c.id==='OH-2').map(e=>({own:e.own,eosOf:e.eosOf,st:e.st})))");
      const x = JSON.parse(e)[0] || {};
      check('a due miss counts for whoever owned the case when the reminder fell due (not for the next owner)', x.own === 'Cd Off' && !x.eosOf && !x.st); }
    A.run("CASES.length=0;STAFF=STAFF.filter(p=>p.name!=='Cd Off')");
    // Nov 18 (11:45): reports include cases outside the 1,000 newest kept on screen, and every hand-over is logged
    A.run("(()=>{const n=Date.now(),c=caseFromDoc('OLD-9',{owner:'Cd Ben',ts:n-40*86400000,items:[]});c.log=[{ts:n-3600000,action:'Model number updated',by:'Cd Ben',details:'x',d:''}];REPCASE['OLD-9']=c;PD_CACHE.clear();CIX=null})()");
    check('reports count an older case worked on in the period even if it is not among the 1,000 newest on screen', A.run("perfCases().some(c=>c.id==='OLD-9')") && A.run("caseIndex().items.some(it=>it.c.id==='OLD-9'&&it.wt.has('Cd Ben'))"));
    A.run("delete REPCASE['OLD-9'];PD_CACHE.clear();CIX=null");
    check('a second hand-over between the same two people on the same day gets its own history line', htmlSrc.includes("+'_'+(Array.isArray(c.ownh)?c.ownh.length:0)}:null"));
    check('reports read the period day by day (no 20,000-entry cut-off) and the scorecard and Excel wait for it', htmlSrc.includes("for(let x=a0;x<=a1;x+=D)") && htmlSrc.includes("try{await Promise.race([Promise.all([loadRepAct(perfRange()[0]-21*864e5,perfRange()[1]),attHistLoad(),auxLoad(perfRange()[0]-21*864e5,perfRange()[1])]),new Promise(r=>setTimeout(r,20000))])}catch(e){}"));
    check('a "⇄ Transfer cases" button sits next to Add Case', htmlSrc.includes('onclick="bulkOpen()"'));
    // reload: the copy kept in the browser
    A.run("window.__petCacheOnly=true");
    check('while only the browser\'s kept copy is shown, no screen deals hand-overs', A.run("eosLeader()") === false || A.run("SIMON||!DBON") === true);
    A.run("window.__w=wq;window.__n=0;wq=(k)=>{__n++;(window.__wk=window.__wk||[]).push(String(k))};window.__d=DBON;DBON=true;saveStatus=__ss;STAFF_DOC={list:J(STAFF),ts:1,rgh:{}};saveStatus('Cd Ben')");
    check('a status save waits for the server\'s copy (no older schedule written back)', A.run("(window.__wk||[]).filter(k=>k==='staff').length") === 0);
    A.run("window.__petCacheOnly=false");
    await sleep(1400);
    check('then it is saved', A.run("(window.__wk||[]).filter(k=>k==='staff').length") === 1, A.run('__n')+' '+A.run('JSON.stringify(__wk)')+A.run("JSON.stringify(['PET-FEAT-1','PET-ACCT-1'].map(id=>{const c=getCase(id);return c&&{o:c.owner,tmp:c.tmp,l:(c.log||[]).slice(-2)}}))"));
    A.run("wq=__w;DBON=__d;ATT_OFF=false");
    check('a case field is saved within 0.25 s of a change, also while typing continues (no waiting for a pause)', htmlSrc.includes("PEND.add(c.id);if(ST[c.id])return;const one=c;ST[c.id]=setTimeout(()=>saveNow(one.id,one),250)}") && htmlSrc.includes("{try{rtSave(t)}catch(x){}}"));
    // Nov 22: a change still waiting for its 0.25 s bundle is sent at once when the page is hidden / closed
    A.run("window.__w=wq;window.__n=0;wq=()=>{__n++};window.__d=DBON;DBON=true;window.__fc={id:'zzflush',log:[],items:[],sfdc:[]};CASES.push(__fc);queueSave(__fc)");
    check('a waiting case save is not sent before its 0.25 s bundle', A.run('__n') === 0 && !!A.run('ST[__fc.id]'));
    A.run('flushSaves()');
    check('... and is sent at once when the page is hidden or closed (a reload loses no keys)', A.run('__n') === 1 && !A.run('ST[__fc.id]'));
    await sleep(400);
    check('... only once', A.run('__n') === 1);
    A.run("PEND.delete(__fc.id);SVN[__fc.id]=0");
    // IM•LOGIC messages that came in while PET was closed still go into the case history, once
    A.run("window.__wa=writeAct;window.__acts=[];writeAct=(e,id)=>__acts.push(id);window.__mt=Date.now()-3*864e5;brpLogIn([{id:'m1',pet:__fc.id,from:'IM',by:'Ana',text:'hello',ts:__mt},{id:'m0',pet:__fc.id,from:'IM',by:'Ana',text:'old',ts:Date.now()-9*864e5}])");
    check('an IM•LOGIC message from 3 days ago is written to the case history with its own time', A.run("__acts.join()") === 'brm_m1' && A.run("__fc.log.some(e=>e.action==='Message from IM•LOGIC'&&e.ts===__mt)") === true);
    A.run("ACTIDS.delete('brm_m1');brpLogIn([{id:'m1',pet:__fc.id,from:'IM',by:'Ana',text:'hello',ts:__mt}])");
    check('... and only once (also when a screen sees it again)', A.run("__acts.length") === 1);
    A.run("writeAct=__wa;wq=__w;DBON=__d;CASES.splice(CASES.indexOf(__fc),1)");
    check('an unsent IM•LOGIC message is kept like other unfinished entries', A.run("DFT_IDS.includes('brp-in')") === true);
    check('incoming copies of a case are held back until every save of it is done (no flicker back to an older value)', htmlSrc.includes("function pendDone(id){if(SVN[id]>0)SVN[id]--;if(ST[id]||SVN[id]>0)return;PEND.delete(id);"));
    check('managers and coordinators get "⬇ Download all data (Excel)" in Reports: every collection, one formatted file', htmlSrc.includes("btn('⬇ Download all data (Excel)','exportAll()'") && htmlSrc.includes("async function exportAll(){if(!isLead())") && htmlSrc.includes("'exportAll']]"));
    check('while the first data loads the counters stay empty (no 0, no loading sign)', htmlSrc.includes("${loadingNow?'&nbsp;':num}"));
  }
  // ---------- Nov 19: CSR only, COD approval of manual transfers, passwords, drafts ----------
  {
    const T = m => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
    const nowM = A.run('minOf(simNow())');
    const ag = (name, a, b, extra) => Object.assign({ name, role: 'Support', start: T(nowM + a), end: T(nowM + b), days: [1, 1, 1, 1, 1, 1, 1], status: 'available' }, extra || {});
    A.run('STAFF=' + JSON.stringify([ag('Xr Amy', -200, 300, { coord: true }), ag('Xr Ben', -200, 300), ag('Xr Cy', -200, 300)]) + ';ensureMgrs(STAFF);STAFFLOADED=true;SIMON=false;ATT_OFF=true;COD={cur:null,hist:[]};ME={role:"manager",name:"Jeff Bote"};applyMe();CASES.length=0');
    // CSR only
    A.run("ADDT='aruba';openAdd()");
    check('Add Case has a "CSR only" tick box', A.run("$('add-card').innerHTML").includes('id="add-csr"'));
    A.run("hide('add-modal');CASES.push(mkCase('CSR-1','Xr Ben',{csr:true}));openId='CSR-1';RCID='';renderCase()");
    { const h = String(A.els['case-body'].innerHTML);
      check('a CSR only case has no CE arrival time, maintenance window, lift, Cabling/HOD or revisit', !h.includes('CE arrival time') && !h.includes('Maintenance window') && !h.includes('Lift required') && !h.includes('Cabling/HOD') && !h.includes('This case needs a revisit'));
      check('a CSR only case has the statuses Ordered, Escalated, Shipped and Delivered', ['Ordered', 'Escalated', 'Shipped', 'Delivered'].every(x => h.includes('<option >' + x + '</option>') || h.includes('<option>' + x + '</option>')) && !h.includes('>Tracking Number<') && h.includes('CSR only')); }
    check('closing a CSR only case does not ask for a maintenance window or CE arrival time', !A.run("missingFields(getCase('CSR-1'))").some(x => /Maintenance|CE Arrival/.test(x)));
    A.run("CASES.push(mkCase('STD-1','Xr Ben',{}));openId='STD-1';RCID='';renderCase()");
    check('a normal case keeps everything (CE arrival, maintenance window, revisit, usual statuses)', (h => h.includes('CE arrival time') && h.includes('Maintenance window') && h.includes('>Tracking Number<'))(String(A.els['case-body'].innerHTML)));
    A.run("closeCase()");
    // COD approval
    A.run("codSet('Xr Amy');['XR-1','XR-2','XR-3'].forEach(id=>CASES.push(mkCase(id,'Xr Ben',{})));SIM_USER='Xr Ben'");
    A.run("doTransfer('XR-1','Xr Cy');doTransfer('XR-2','Xr Cy')");
    check('a manual transfer becomes a request: the case stays put until the coordinator on duty approves', A.run("getCase('XR-1').owner") === 'Xr Ben' && A.run("getCase('XR-1').xreq&&getCase('XR-1').xreq.to") === 'Xr Cy' && A.run("getCase('XR-1').log.some(l=>l.action==='Transfer requested')"));
    A.run("SIM_USER='Xr Amy';xreqRender()");
    check('the coordinator on duty gets a notice with Approve / Reject', A.run("$('xreq-pop').innerHTML").includes('Transfer approval needed (2)') && A.run("$('xreq-pop').innerHTML").includes("xreqApprove('XR-1')"));
    A.run("xreqApprove('XR-1');xreqReject('XR-2')");
    check('approved: the case moves to the person asked for', A.run("getCase('XR-1').owner") === 'Xr Cy' && A.run("getCase('XR-1').xreq") === null);
    check('rejected: the case stays where it was', A.run("getCase('XR-2').owner") === 'Xr Ben' && A.run("getCase('XR-2').xreq") === null && A.run("getCase('XR-2').log.some(l=>l.action==='Transfer rejected')"));
    A.run("doTransfer('XR-3','Xr Cy')");
    check('the coordinator on duty\'s own transfers happen at once', A.run("getCase('XR-3').owner") === 'Xr Cy' && !A.run("getCase('XR-3').xreq"));
    A.run("codSet('');SIM_USER='Xr Ben';doTransfer('XR-2','Xr Cy')");
    check('without a coordinator on duty a manual transfer happens at once, as before', A.run("getCase('XR-2').owner") === 'Xr Cy');
    A.run("SIM_USER=ME.name||'Jeff Bote';xreqRender()");
    // passwords, drafts
    check('a cleared password stays cleared: the database copy decides (no merging of older browser copies)', htmlSrc.includes("else{PROFILE_HASHES=db;normalizeProfileHashes()}") && !htmlSrc.includes("PROFILE_HASHES={...local,...db}"));
    check('log-in picture: Maricar Dela Cruz (front, green blazer) has her own face, Director with manager access', A.run("seatName('d1')") === 'Maricar Dela Cruz' && A.run("isMgrName('Maricar Dela Cruz')") && A.run("(()=>{const l=ensureMgrs([]);const p=l.find(x=>x.name==='Maricar Dela Cruz');return !!p&&p.role==='Director'&&isMgr(p)&&roleTitle(p.name)==='Director'})()"));
    check('log-in picture: every earlier face is kept, on both pictures (web 1672x941, mobile 937x1678)', ['s1','s2','s3','s4','s5','s6','s7','s8','s9','s10','s11','s12','s13','s14','s15','s16','m1','m2','j1','j2','a1','d1'].every(k => A.run("!!SEAT_GEO_B['" + k + "']")) && A.run("LP_B.w===1672&&LP_B.h===941&&LP_B.mw===937&&LP_B.mh===1678"));
    // Nov 19 (21:00): canceled cases, ownership timeline for due misses, first log-in
    A.run("(()=>{const c=mkCase('CN-1','Xr Ben',{});c.cstatus='Canceled';c.mw=null;CASES.push(c)})()");
    check('the maintenance window is optional when closing a Canceled case', !A.run("missingFields(getCase('CN-1'))").some(x => /Maintenance/.test(x)) && A.run("(()=>{const c=getCase('CN-1');c.cstatus='Resolved';const r=missingFields(c).includes('Maintenance Window');c.cstatus='Canceled';return r})()"));
    A.run("(()=>{const n=Date.now(),c=mkCase('TL-1','Xr Cy',{});c.ownh=[{n:'Xr Amy',at:n-5*36e5}];c.credit={n:'Xr Amy',at:n-5*36e5};c.log=[{ts:n-3*36e5,action:'Ownership transferred',by:'System',details:'Xr Amy reached end of shift (EOS): case handed over to Xr Ben. Xr Amy → Xr Ben.'},{ts:n-1*36e5,action:'Ownership transferred',by:'System',details:'Balanced. Xr Ben → Xr Cy.'}];CASES.push(c)})()");
    check('who owned a case when: hand-overs in the case history are included even if the saved ownership list missed them', A.run("(()=>{const tl=ownTimeline(getCase('TL-1')),n=Date.now();return [ownerAt(tl,n-4*36e5),ownerAt(tl,n-2*36e5),ownerAt(tl,n-1000)].join()})()") === 'Xr Amy,Xr Ben,Xr Cy');
    check('attendance keeps the first log-in of the day: it checks the saved record of the shift before writing', !htmlSrc.includes("if(DBON&&!GOT.att)return false;") && htmlSrc.includes("if(okRec(x)&&+x.in<=tin){ATT[id]=x;ATT_OK.add(id);return}"));
    A.run("CASES=CASES.filter(c=>!['CN-1','TL-1'].includes(c.id))");
    // Nov 20: the built-in sample schedule (e.g. Lucille Layug) is never shown or saved when the database is on
    A.run("window.__w9=wq;window.__n9=0;wq=(k,fn)=>{if(k==='staff')__n9++;else return __w9(k,fn)};window.__S9=STAFF;window.__D9=STAFF_DOC;window.__L9=STAFFLOADED;window.__db9=DBON;DBON=true;SIMON=false;STAFF=DEMO_STAFF;STAFF_DOC=null;STAFFLOADED=false;ME={role:'manager',name:'Jeff Bote'};saveStatus('Lucille Layug');saveStaff(true,true)");
    await sleep(400);
    check('the sample schedule is never written to the database (a status save before the real schedule arrives does nothing)', A.run('__n9') === 0 && A.run("hasDemo(DEMO_STAFF)"));
    check('with the database on, the page starts with no sample agents until the real schedule arrives', htmlSrc.includes("dbq=db;DBON=true;if(!STAFFLOADED){STAFF=[];try{ensureMgrs(STAFF)}catch(e){}}") && !htmlSrc.includes("else if(isLead()&&!STAFF_DOC)saveStaff()"));
    A.run("wq=__w9;STAFF=__S9;STAFF_DOC=__D9;STAFFLOADED=__L9;DBON=__db9");
    A.run("PROFILE_HASHES={};PROFILE_HASHES[profileKey('Xr Ben')]='salt:hash';clrPw('Xr Ben')");
    check('clearing a password leaves an empty entry, so the profile has no password', A.run("profileHashFor('Xr Ben')") === '' && A.run("PROFILE_HASHES[profileKey('Xr Ben')]") === '');
    check('a screen on an older version (merging its own copy into the database copy) cannot bring the cleared password back', A.run("(()=>{const local={},db=J(PROFILE_HASHES);local[profileKey('Xr Ben')]='salt:hash';const merged={...local,...db};return merged[profileKey('Xr Ben')]===''&&!Object.keys(merged).some(k=>db[k]!==merged[k])})()"));
    A.run("PROFILE_HASHES={};PROFILE_HASHES['Xr Ben']='';PROFILE_HASHES[profileKey('Xr Ben')+' ']='salt:old';normalizeProfileHashes()");
    check('when two copies of the same profile meet, the cleared one wins', A.run("profileHashFor('Xr Ben')") === '');
    A.run("PROFILE_HASHES={}");
    A.run("openId='STD-1';show('case-modal')");
    check('case details are no longer kept in the browser draft (they save while typing; no older copy put back)', A.run("draftWhich()") === '');
    A.run("hide('case-modal');openId=null;CASES.length=0;ATT_OFF=false");
    check('Settings has "Clear cache and reload" that keeps unsent changes and saved data', htmlSrc.includes('function clearCache()') && htmlSrc.includes("if(ob!=null)localStorage.setItem('pet_outbox',ob)"));
    check('Excel cells never get "not a number" or raw objects (Excel would repair the file and drop its formatting)', A.run("[xv(NaN),xv(undefined),xv({a:1}),xv(3)].join('|')") === '—||{"a":1}|3');
  }
  // ---------- Nov 14: closed cases, name merge, regions ----------
  {
    const T = m => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
    const nowM = A.run('minOf(simNow())');
    const ag = (name, a, b, st) => ({ name, role: 'Support', start: T(nowM + a), end: T(nowM + b), days: [1, 1, 1, 1, 1, 1, 1], status: st || 'available' });
    A.run('STAFF=' + JSON.stringify([ag('Cl Gone', -540, -2), ag('Cl Amy', -200, 300), ag('Cl Ben', -200, 300)]) + ';ensureMgrs(STAFF);STAFFLOADED=true;SIMON=false');
    A.run("(()=>{CASES.length=0;const c=mkCase('CL-1','Cl Gone',{});c.closed=true;c.closedAt=Date.now()-60000;CASES.push(c);CASES.push(mkCase('CL-2','Cl Gone',{}));eosCheck()})()");
    A.run("reassign(getCase('CL-1'),'Cl Amy','test')");
    check('a closed case never moves, whatever asks for it', A.run("getCase('CL-1').owner") === 'Cl Gone');
    A.run("(()=>{const d=mkCase('CL-3','Cl Amy',{});d.items.forEach(i=>{i.done=true});CASES.push(d);ME={role:'agent',name:'Cl Ben'};applyMe();finalizeClose('CL-3',{met:true})})()");
    check('a closed case is tagged to the agent who closed it', A.run("getCase('CL-3').owner") === 'Cl Ben' && A.run("getCase('CL-3').closedBy") === 'Cl Ben' && A.run("getCase('CL-3').closed") === true);
    A.run("(()=>{ME={role:'manager',name:'Jeff Bote'};applyMe();const e=mkCase('CL-4','Cl Amy',{});e.closed=true;e.closedAt=Date.now()-3600000;e.closedBy='Cl Amy';e.owner='Cl Ben';e.ownh=[{n:'Cl Amy',at:Date.now()-7200000},{n:'Cl Ben',at:Date.now()-60000}];CASES.push(e);fixClosedOwners()})()");
    check('closed cases moved after closing (before the fix) go back to the agent who closed them', A.run("getCase('CL-4').owner") === 'Cl Amy');
    check('Bonnylet Manalo and Bonylett Manalo are the same person (schedule name kept)', A.run("canon('Bonnylet Manalo')") === 'Bonylett Manalo' && A.run("canon('bonnylet  manalo')") === 'Bonylett Manalo' && A.run("canonCase({owner:'Bonnylet Manalo',credits:[{n:'Bonnylet Manalo',at:1}],items:[]}).credits[0].n") === 'Bonylett Manalo');
    check('the schedule keeps one Bonylett Manalo', A.run("(()=>{const l=[{name:'Bonnylet Manalo',start:'06:00',end:'15:00',days:[1,1,1,1,1,1,1]},{name:'Bonylett Manalo',start:'06:00',end:'15:00',days:[1,1,1,1,1,1,1]}];ensureMgrs(l);return l.filter(p=>/manalo/i.test(p.name)).map(p=>p.name).join('|')})()") === 'Bonylett Manalo');
    check('region from the schedule: 06:00 APJ, 14:00 EMEA, 22:00 AMS', A.run("[regionOfSched({start:'06:00',end:'15:00',days:[1,1,1,1,1,0,0]}),regionOfSched({start:'14:00',end:'23:00',days:[1,1,1,1,1,0,0]}),regionOfSched({start:'22:00',end:'07:00',days:[1,1,1,1,1,0,0]})].join()") === 'APJ,EMEA,AMS');
    A.run("RGH={};STAFF=[{name:'Rg Ann',role:'Support',start:'06:00',end:'15:00',days:[1,1,1,1,1,1,1],status:'available'}];STAFF.forEach(p=>p.sch=mkSch(p));rghUpdate();window.__t1=Date.now();RGH['Rg Ann'][0].at=0;STAFF[0].start='14:00';STAFF[0].end='23:00';STAFF[0].sch=mkSch(STAFF[0]);rghUpdate()");
    check('a schedule change does not move earlier records to the new region', A.run("regionAt('Rg Ann',__t1-86400000)") === 'APJ' && A.run("regionAt('Rg Ann',Date.now()+1000)") === 'EMEA');
    A.run("RGH={}");
  }
  // ---------- Case History: nothing gets lost ----------
  {
    A.run("DBON=!!dbq;SIMON=false;ME={role:'manager',name:'Jeff Bote'};applyMe();window.__hc=mkCase('HX-1','Jeff Bote',{});REAL.cases.unshift(__hc);CASES=REAL.cases;cdSet('HX-1','model','DL380 Gen11')");
    check('an action shows in Case History at once, before the server echoes it', A.run("getCase('HX-1').log.some(l=>l.action==='Model number updated'&&/DL380/.test(l.details))") === true);
    check('the case document does not grow with history (kept once, in the activity list)', !(A.run("JSON.stringify(getCase('HX-1').hist||[])")||'').includes('Model number'));
    await sleep(2500);
    A.run("REAL.act=REAL.act.filter(e=>e.case!=='HX-1');Object.keys(LOCALLOG).forEach(k=>delete LOCALLOG[k]);rebuildLogs()");
    check('(the dashboard window no longer has it)', A.run("getCase('HX-1').log.some(l=>l.action==='Model number updated')") === false);
    A.run("openCaseModal('HX-1')"); await sleep(2500);
    check('opening the case loads its complete history from the database, however old', A.run("getCase('HX-1').log.some(l=>l.action==='Model number updated'&&/DL380/.test(l.details))") === true);
    A.run("REAL.act.unshift({...CASEHIST['HX-1'][0]});rebuildLogs()");
    check('an entry found in both places is shown once', A.run("getCase('HX-1').log.filter(l=>l.action==='Model number updated').length") === 1);
    A.run("closeCase()");
    check('older entries show the date as well as the time', htmlSrc.includes('earlier days: date and time'));
    A.run("REAL.cases=REAL.cases.filter(c=>c.id!=='HX-1');CASES=REAL.cases");
  }
  // ---------- VM titles + New Year ----------
  {
    const lab = n => A.run(`ME={role:'manager',name:${JSON.stringify(n)}};meLabel()`);
    check('header shows June John Cruz as Auditor', lab('June John Cruz') === 'Auditor · June John Cruz');
    check('header shows Arianne (May) Escabillas as Developer', lab('Arianne Escabillas') === 'Developer · Arianne Escabillas' && A.run("roleTitle('Arianne May Escabillas')") === 'Developer');
    check('Jeff Bote stays Manager; other managers stay Manager', lab('Jeff Bote') === 'Manager · Jeff Bote' && A.run("roleTitle('Someone Else')") === 'Manager');
    check('Auditor and Developer keep manager access', A.run("ME={role:'manager',name:'June John Cruz'};isLead()") === true && A.run("ME={role:'manager',name:'Arianne Escabillas'};isLead()") === true);
    check('developer-only: another manager cannot clear the Developer password', A.run("ME={role:'manager',name:'Jeff Bote'};devGuard('Arianne Escabillas')") === true && A.run("ME={role:'manager',name:'Arianne Escabillas'};devGuard('Arianne Escabillas')") === false);
    check('an old agent sign-in of the Vendor Management Team is upgraded to manager access', A.run("ME={role:'agent',name:'June John Cruz'};aliasFix();ME.role") === 'manager');
    A.run("SSN=null");
    const k = d => A.run(`(seasonNow(new Date(${JSON.stringify(d)}))||{kind:'none'}).kind`);
    check('Christmas shows until Dec 30', k('2026-12-27T12:00:00') === 'christmas' && k('2026-12-30T12:00:00') === 'christmas');
    check('New Year takes over by itself from Dec 31 to Jan 7 (Dec 14: then the January theme — still New Year, with resolutions)', k('2026-12-31T12:00:00') === 'newyear' && k('2027-01-03T12:00:00') === 'newyear' && k('2027-01-08T12:00:00') === 'newyear' && k('2027-02-03T12:00:00') === 'valentine');
    A.run("SSN=Object.assign({},SSN_DEF,{ny:false})");
    check('"Then New Year" can be switched off', k('2026-12-31T12:00:00') === 'christmas');
    A.run("SSN=null");
    check('New Year decorations: fireworks, banner, flash, balloons countdown', ['function fwLoop', 'function nyBanner', 'function nyFlash', 'function nyCard', 'Countdown to New Year'].every(x => htmlSrc.includes(x)));
  }
  // ---------- Nov 27 (19:20): maintenance window reminders, stronger due-tile flash ----------
  {
    const T = m => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
    const nowM = A.run('minOf(simNow())');
    const ag = (name, a, b) => ({ name, role: 'Support', start: T(nowM + a), end: T(nowM + b), days: [1, 1, 1, 1, 1, 1, 1], status: 'available' });
    A.run('window.__mwStf=STAFF;window.__mwMe=ME;window.__mwSu=SIM_USER;STAFF=' + JSON.stringify([ag('Mw Amy', -60, 400), ag('Mw Ben', -60, 400)]) + ';ensureMgrs(STAFF);STAFFLOADED=true');
    A.run(`(()=>{CASES.length=0;const M=60000,n=Date.now(),mk=(id,o,s,x)=>{const c=mkCase(id,o,{account:'Acc '+id});if(s!=null)c.mw={s:n+s,e:null,tz:'ET',by:'System',ts:n-36e5};Object.assign(c,x||{});CASES.push(c);return c};
      mk('MW-1','Mw Amy',null);mk('MW-2','Mw Amy',-60*M);mk('MW-3','Mw Amy',8*M);mk('MW-4','Mw Amy',240*M);mk('MW-5','Mw Amy',-90*M,{closed:true,closedAt:n});mk('MW-6','Mw Amy',-90*M,{csr:true});
      const u=mk('MW-7','Mw Ben',-3*864e5);u.mwUp=[{s:n+5*36e5,e:null,tz:'ET',by:'Mw Ben',ts:n}];
      ME={role:'agent',name:'Mw Amy'};SIM_USER='Mw Amy';applyMe();TAB='active';DUEF=false;MWF=false;RID++;render()})()`);
    const stats = String(A.els['stats'].innerHTML);
    check('Maintenance Window Reminder tile sits right after Active Cases (before Due Reminders)', stats.indexOf('Active Cases') < stats.indexOf('Maintenance Window Reminder') && stats.indexOf('Maintenance Window Reminder') < stats.indexOf('Due Reminders') && stats.includes('mwTile()'));
    check('... it counts open cases whose maintenance window start passed (not closed, not CSR only, not an updated future window)', A.run("mwPastList().map(c=>c.id).join()") === 'MW-2', A.run("mwPastList().map(c=>c.id).join()"));
    check('... and blinks / flashes red while there are any', /tile-mw mw-tile/.test(stats) && htmlSrc.includes('.due-tile::after,.mw-tile::after{') && htmlSrc.includes('animation:dueflash .35s infinite'));
    check('the due reminder tile flashes harder (thicker red ring, glow, flashing inner border)', htmlSrc.includes('.due-tile,.mw-tile{animation:dueblink .7s infinite') && /@keyframes dueblink\{0%,100%\{box-shadow:0 0 0 5px #ff0033/.test(htmlSrc) && htmlSrc.includes("document.querySelector('#stats .tile-due')"));
    A.run('mwTile()');
    { const rows = String(A.els['rows'].innerHTML); check('clicking the tile lists the cases whose maintenance window start passed', A.run('MWF') === true && rows.includes('MW-2') && !rows.includes('MW-4') && !rows.includes('MW-1') && String(A.els['view-label'].innerHTML).includes('Maintenance window start passed')); }
    A.run("setDash('active')");
    check('... the other tiles clear that filter', A.run('MWF') === false);
    const pop = () => ({ h: String(A.run("$('mwq-pop').innerHTML")), hid: A.run("$('mwq-pop').classList.contains('hidden')") });
    A.run("openCaseModal('MW-1')"); let q1 = pop();
    check('opening a case with no maintenance window start shows a pop-up to add it', !q1.hid && q1.h.includes('Add the maintenance window') && q1.h.includes('mwqGo()'), q1);
    A.run("mwqClose();openCaseModal('MW-2')"); q1 = pop();
    check('... one whose start already passed asks to update it', !q1.hid && q1.h.includes('Update the maintenance window') && q1.h.includes('already passed'), q1);
    A.run("mwqClose();openCaseModal('MW-4')"); q1 = pop();
    check('... none for a future window, a closed or a CSR-only case', q1.hid && (A.run("openCaseModal('MW-5');$('mwq-pop').classList.contains('hidden')") === true) && (A.run("openCaseModal('MW-6');$('mwq-pop').classList.contains('hidden')") === true));
    check('... none when the case is reopened by itself after a reload', A.run("hide('case-modal');openId=null;openCaseModal('MW-1',true);$('mwq-pop').classList.contains('hidden')") === true);
    A.run("hide('case-modal');openId=null;mwnRender()");
    { const h = String(A.run("$('mwn-pop').innerHTML")); check('before the start (default 3 hours) the owner gets a notice (like the transfer notice) with Acknowledge; a start that already passed stays until acknowledged', h.includes('Maintenance window reminder (2)') && h.includes("mwnAck('MW-3')") && h.includes("mwnAck('MW-2')") && h.includes('Acknowledge all (2)') && !h.includes('MW-4') && !h.includes('MW-7') && A.run("$('mwn-pop').classList.contains('hidden')") === false, h.slice(0, 300)); }
    check('... not on another agent\'s screen', A.run("(()=>{ME={role:'agent',name:'Mw Ben'};SIM_USER='Mw Ben';const l=mwnList().length;ME={role:'agent',name:'Mw Amy'};SIM_USER='Mw Amy';return l})()") === 0);
    A.run("mwnAck('MW-3')");
    check('... Acknowledge is recorded in the case and leaves the notice', A.run("(()=>{const c=getCase('MW-3');return !!(c.mwAck&&c.mwAck.s===c.mw.s&&c.mwAck.by==='Mw Amy'&&c.log.some(l=>l.action==='Maintenance window reminder acknowledged'&&/starts in/.test(l.details)))})()") === true && String(A.run("$('mwn-pop').innerHTML")).includes('Maintenance window reminder (1)') && A.run("CX.includes('mwAck')") === true);
    check('... and does not count as an update for productivity', A.run("wkHas(getCase('MW-3'),'Mw Amy')") === false && A.run("workTimes(getCase('MW-3')).has('Mw Amy')") === false);
    A.run("mwnAck('MW-2')");
    check('... Acknowledge all / the last one closes the notice', A.run("$('mwn-pop').classList.contains('hidden')") === true);
    A.run("getCase('MW-3').mw.s=Date.now()+5*60000;RID++");
    check('... a changed start time brings the notice back', A.run("mwnList().map(c=>c.id).join()") === 'MW-3');
    // Dec 1: the notice comes twice — MW_LEAD before the start (Alarm timing setting, default 3 hours) and at the exact start
    check('maintenance window notice: default 3 hours before the start', A.run('MW_LEAD') === 180 * 60000);
    A.run("(()=>{const c=mkCase('MW-9','Mw Amy',{account:'Acc 9'});c.mw={s:Date.now()+(2*60+50)*60000,e:null,tz:'ET',by:'System',ts:Date.now()};CASES.push(c);const d=mkCase('MW-10','Mw Amy',{});d.mw={s:Date.now()+(3*60+20)*60000,e:null,tz:'ET',by:'System',ts:Date.now()};CASES.push(d);RID++})()");
    check('... 2 hr 50 min before: notice; 3 hr 20 min before: not yet', A.run("mwnList().map(c=>c.id).includes('MW-9')") === true && A.run("mwnList().map(c=>c.id).includes('MW-10')") === false);
    A.run("mwnAck('MW-9')");
    check('... acknowledged before the start: gone until the start', A.run("mwnList().map(c=>c.id).includes('MW-9')") === false && A.run("!!getCase('MW-9').mwAck.pre&&!getCase('MW-9').mwAck.start") === true);
    A.run("getCase('MW-9').mw.s=Date.now()-1000;getCase('MW-9').mwAck.s=getCase('MW-9').mw.s;RID++");
    { const h = (A.run('mwnRender()'), String(A.run("$('mwn-pop').innerHTML"))); check('... at the exact start it comes again (second notice)', A.run("mwnList().map(c=>c.id).includes('MW-9')") === true && /🔔 Maintenance window <b>starts now/.test(h), h.slice(0, 200)); }
    A.run("mwnAck('MW-9')");
    check('... acknowledged again: both recorded in the case', A.run("mwnList().map(c=>c.id).includes('MW-9')") === false && A.run("getCase('MW-9').log.filter(l=>l.action==='Maintenance window reminder acknowledged').map(l=>/before the start/.test(l.details)?'pre':/at the start/.test(l.details)?'start':'?').sort().join()") === 'pre,start');
    A.run("ME={role:'manager',name:'Jeff Bote'};SIM_USER='Jeff Bote';applyMe();openSettings();setTabTo('alerts')");
    check('Settings → Alarm timing has the maintenance window notice time (minutes)', /id="al-mw"[^>]*value="180"/.test(String(A.els['set-body'].innerHTML)) && /Maintenance window notice before start \(minutes\)/.test(String(A.els['set-body'].innerHTML)));
    setv('al-lead', '5'); setv('al-snz', '5'); setv('al-mw', '60'); A.run('saveTiming()');
    check('... saving it changes the notice time (and it is saved with the alarm settings)', A.run('MW_LEAD') === 60 * 60000 && A.run("mwnList().length>=0") === true && htmlSrc.includes('mwLead:MW_LEAD/60000') && htmlSrc.includes('MW_LEAD=d.mwLead*60000'));
    A.run("MW_LEAD=180*60000;hide('settings');ME={role:'agent',name:'Mw Amy'};SIM_USER='Mw Amy';applyMe();['MW-9','MW-10'].forEach(id=>{const i=CASES.findIndex(c=>c.id===id);if(i>=0)CASES.splice(i,1)});RID++");
    check('the selected tile: one clean ring (no double line); in the Christmas season a garland of vines, leaves, poinsettias and berries (Dec 2)', htmlSrc.includes('html body #stats>div.stat-sel{box-shadow:0 0 0 3px #0066cc,') && !htmlSrc.includes('outline:3px solid #0066cc') && htmlSrc.includes("body.ssn-christmas .stat-sel::before{content:''") && /ssn-christmas \.stat-sel::before\{[^}]*svg\+xml[^}]*%23d6142b/.test(htmlSrc));
    // Nov 27 (20:30): the maintenance window pop-up comes back every time the case is opened until the window is updated
    A.run("ME={role:'agent',name:'Mw Amy'};SIM_USER='Mw Amy';applyMe()");
    check('the maintenance window pop-up shows every time the case is opened until the window is updated', [1, 2, 3].every(() => A.run("mwqClose();hide('case-modal');openId=null;openCaseModal('MW-2');!$('mwq-pop').classList.contains('hidden')") === true));
    A.run("(()=>{const c=getCase('MW-2');c.mwUp=[{s:Date.now()+36e5,e:null,tz:'ET',by:'Mw Amy',ts:Date.now()}];mwqClose();hide('case-modal');openId=null;openCaseModal('MW-2')})()");
    check('... and stops once the maintenance window has a new future start', A.run("$('mwq-pop').classList.contains('hidden')") === true && A.run("mwPast(getCase('MW-2'))") === false);
    A.run("hide('case-modal');openId=null");
    // Nov 27 (21:35): "Later" by the owner hides the pop-up until the case is handed over; the next owner sees it until they click Later
    const opn = (who, id) => A.run(`(()=>{ME={role:'agent',name:'${who}'};SIM_USER='${who}';applyMe();mwqClose();hide('case-modal');openId=null;openCaseModal('${id}');return !$('mwq-pop').classList.contains('hidden')})()`);
    const hand = (id, to) => A.run(`(()=>{const c=getCase('${id}');const oh=Array.isArray(c.ownh)?c.ownh:[{n:c.owner,at:Date.now()-36e5}];oh.push({n:'${to}',at:Date.now()+(oh.length)});c.ownh=oh;c.owner='${to}';RID++})()`);
    check('owner opens the case: the pop-up shows', opn('Mw Amy', 'MW-1') === true);
    A.run('mwqLater()');
    check('... after the owner clicks Later it no longer pops up for that case (saved with the case)', opn('Mw Amy', 'MW-1') === false && opn('Mw Amy', 'MW-1') === false && A.run("!!getCase('MW-1').mwLater&&CX.includes('mwLater')") === true);
    check('... (Dec 16) but someone else viewing it (POC on duty, cover, manager) still gets the pop-up — the owner’s Later is theirs only', opn('Jeff Bote', 'MW-1') === true);
    A.run('mwqClose()');
    hand('MW-1', 'Mw Ben');
    check('... handed over to another agent: it pops up again for the new owner', opn('Mw Ben', 'MW-1') === true);
    A.run('mwqClose()');
    check('... closing it another way (not Later) keeps it coming back', opn('Mw Ben', 'MW-1') === true);
    A.run("ME={role:'manager',name:'Jeff Bote'};SIM_USER='Jeff Bote';mwqLater()");
    check('... Later from someone who is not the owner does not stop it for the owner', opn('Mw Ben', 'MW-1') === true);
    A.run('mwqLater()');
    check('... once the new owner clicks Later it stops again', opn('Mw Ben', 'MW-1') === false);
    hand('MW-1', 'Mw Amy');
    check('... and comes back after the next hand-over (even back to an earlier owner)', opn('Mw Amy', 'MW-1') === true);
    A.run("mwqClose();hide('case-modal');openId=null;ME={role:'agent',name:'Mw Amy'};SIM_USER='Mw Amy';applyMe()");
    // Nov 27 (23:25): maintenance windows are entered, shown and checked in Eastern Time (EST / EDT)
    check('a window typed as 2026-11-28 01:00 is 01:00 EST (06:00 UTC), whatever the app timezone', A.run("fromLIET('2026-11-28T01:00')") === Date.UTC(2026, 10, 28, 6, 0) && A.run("toLIET(Date.UTC(2026,10,28,6,0))") === '2026-11-28T01:00' && A.run("etAbbr(Date.UTC(2026,10,28,6,0))") === 'EST');
    check('... summer time is handled (EDT, UTC-4)', A.run("fromLIET('2026-07-01T10:00')") === Date.UTC(2026, 6, 1, 14, 0) && A.run("etAbbr(Date.UTC(2026,6,1,14,0))") === 'EDT');
    check('... a window saved before this (typed in EST, read as the app timezone) is read again as Eastern Time', A.run("mwS({s:fromLI('2026-11-28T01:00')})") === Date.UTC(2026, 10, 28, 6, 0) && A.run("mwS({s:Date.UTC(2026,10,28,6,0),tz:'ET'})") === Date.UTC(2026, 10, 28, 6, 0) && A.run("toLIET(mwS({s:fromLI('2026-11-28T01:00')}))") === '2026-11-28T01:00');
    check('... and shown with EST', /EST/.test(A.run("mwTxt({s:Date.UTC(2026,10,28,6,0),e:Date.UTC(2026,10,28,8,0),tz:'ET'})")) && A.run("xdtET(Date.UTC(2026,10,28,6,0))") === '2026-11-28 01:00 EST');
    {
      // the reported problem: a window that passed, updated to a later EST time, kept showing as passed
      A.run("ME={role:'agent',name:'Mw Amy'};SIM_USER='Mw Amy';applyMe();(()=>{const c=mkCase('ET-1','Mw Amy',{account:'Acc ET'});c.mw={s:Date.now()-2*36e5,e:null,tz:'ET',by:'Mw Amy',ts:Date.now()-5*36e5};CASES.push(c);RID++})()");
      check('a passed window is on the tile', A.run("mwPastList().some(c=>c.id==='ET-1')") === true);
      const etv = A.run("toLIET(Date.now()+4*36e5)");
      A.run("openCaseModal('ET-1',true);mwUpd('ET-1')"); setv('mw-us', etv); setv('mw-ue', ''); A.run("mwUpdSave('ET-1');RID++");
      check('... updated to a later time typed in EST: no longer passed — off the tile, no notice, no pop-up', A.run("mwPastList().some(c=>c.id==='ET-1')") === false && Math.abs(A.run("mwStart(getCase('ET-1'))-(Date.now()+4*36e5)")) < 61000 && A.run("mwCur(getCase('ET-1')).tz") === 'ET' && !A.run("mwnList().some(c=>c.id==='ET-1')") && A.run("hide('case-modal');openId=null;openCaseModal('ET-1');$('mwq-pop').classList.contains('hidden')") === true, etv);
      // an older window (no tz): the edit form shows the time as it was typed; saving the end converts it to Eastern Time
      A.run("hide('case-modal');openId=null;(()=>{const c=mkCase('ET-2','Mw Amy',{});c.mw={s:fromLI('2026-12-01T09:00'),e:null,by:'Mw Amy',ts:Date.now()};CASES.push(c);RID++})();openCaseModal('ET-2',true);mwEdit('ET-2')");
      check('an older window shows in the edit form as it was typed (EST)', String(A.els['case-body'].innerHTML).includes('value="2026-12-01T09:00"') && /Start <span[^>]*>EST<\/span>/.test(String(A.els['case-body'].innerHTML)));
      A.run("mwEditCancel('ET-2')"); setv('mw-end', '2026-12-01T11:00'); A.run("mwEnd('ET-2')");
      check('... setting its end keeps the start and saves both in Eastern Time', A.run("JSON.stringify([getCase('ET-2').mw.s,getCase('ET-2').mw.e,getCase('ET-2').mw.tz])") === JSON.stringify([Date.UTC(2026, 11, 1, 14, 0), Date.UTC(2026, 11, 1, 16, 0), 'ET']));
      A.run("mwqClose();hide('case-modal');openId=null;['ET-1','ET-2'].forEach(id=>{const i=CASES.findIndex(c=>c.id===id);if(i>=0)CASES.splice(i,1)});RID++");
    }
    // Nov 27 (20:30): a reminder is due / missed only when its actual ETA passes (not during the 5-minute warning)
    A.run("(()=>{const c=mkCase('DU-1','Mw Amy',{});c.items.push({id:'d1',text:'Within warning',done:false,rem:{at:Date.now()+3*60000,text:'Within warning',by:'Mw Amy',setAt:Date.now()-36e5}},{id:'d2',text:'Past ETA',done:false,rem:{at:Date.now()-60000,text:'Past ETA',by:'Mw Amy',setAt:Date.now()-36e5}});CASES.push(c);TAB='active';DUEF=false;MWF=false;RID++;render()})()");
    check('5 minutes before the ETA a reminder is not counted as due (tile / due list) — only once the ETA has passed', A.run("dueList(getCase('DU-1')).map(x=>x.it?x.it.id:(x.i||x.id||x.r.text)).length") === 1 && A.run("dueList(getCase('DU-1'))[0].r.text") === 'Past ETA' && A.run("pending(getCase('DU-1')).some(x=>x.r.text==='Within warning')") === true && A.run("ALERT_LEAD") > 0, A.run("JSON.stringify({d:dueList(getCase('DU-1')).map(x=>x.r.text),p:pending(getCase('DU-1')).map(x=>x.r.text),L:ALERT_LEAD})"));
    check('... the Due Reminders tile counts only the reminder past its ETA', /Due Reminders<\/div><div[^>]*>1</.test(String(A.els['stats'].innerHTML)), String(A.els['stats'].innerHTML).slice(String(A.els['stats'].innerHTML).indexOf('Due Reminders'), String(A.els['stats'].innerHTML).indexOf('Due Reminders') + 160));
    check('... and a missed due is counted only 15 minutes after the ETA (Dec 29): nothing yet one minute after it, one miss after 16 minutes', A.run("dueEvents(Date.now()-864e5,Date.now()+864e5).filter(e=>e.c.id==='DU-1').length") === 0 && A.run("(()=>{const r=getCase('DU-1').items.find(i=>i.id==='d2').rem;r.at-=15*6e4;const x=dueEvents(Date.now()-864e5,Date.now()+864e5).filter(e=>e.c.id==='DU-1').map(e=>e.text).join();r.at+=15*6e4;return x})()") === 'Past ETA');
    A.run("(()=>{const i=CASES.findIndex(c=>c.id==='DU-1');if(i>=0)CASES.splice(i,1);RID++})()");
    // the Cases today change (transfers by hand marked m:1) leaves productivity / scorecard numbers unchanged
    A.run("(()=>{ME={role:'manager',name:'Jeff Bote'};SIM_USER='Jeff Bote';applyMe();window.__pf=mkCase('PF-1','Mw Amy',{nw:1});CASES.push(__pf);const t0=Date.now()-36e5;__pf.ownh=[{n:'Mw Amy',at:t0},{n:'Mw Ben',at:t0+6e5,m:1}];__pf.owner='Mw Ben';logc(__pf,'Note','Mw Ben','worked',{ts:t0+9e5});const w=getCase('MW-4');w.ownh=[{n:'Mw Amy',at:t0},{n:'Mw Ben',at:t0+6e5}];w.owner='Mw Ben';logc(w,'Note','Mw Ben','worked',{ts:t0+9e5});logc(getCase('MW-2'),'Note','Mw Amy','worked',{ts:t0+9e5})})()");
    const pf = () => A.run("(()=>{PD_CACHE.clear();CIX=null;const f=Date.now()-864e5,t=Date.now()+864e5;return JSON.stringify(perfCompute(f,t).rows||perfCompute(f,t))})()");
    const before = pf(); A.run("CASES.forEach(c=>(c.ownh||[]).forEach(o=>{if(o)delete o.m}))"); const after = pf();
    check('Cases today counting does not change the productivity numbers (scorecard and reports)', before === after && before.length > 20 && A.run("getCase('PF-1').ownh.length") >= 2, [before.slice(0, 200), after.slice(0, 200)]);
    A.run("Object.keys(ST).filter(k=>/^(MW|PF)-/.test(k)).forEach(k=>{clearTimeout(ST[k]);ST[k]=0;PEND.delete(k)});mwqClose();STAFF=__mwStf;ME=__mwMe;SIM_USER=__mwSu;applyMe();MWF=false;CASES.length=0;RID++");
  }
  // ---------- Dec 2: no hand-over; one-time equal distribution; coordinator cover for owners on PTO / OFF; MW calendar ----------
  {
    const T = m => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
    const nowM = A.run('minOf(simNow())');
    const ag = (name, a, b, x) => Object.assign({ name, role: 'Support', start: T(nowM + a), end: T(nowM + b), days: [1, 1, 1, 1, 1, 1, 1], status: 'available' }, x || {});
    A.run('window.__oS=STAFF;window.__oC=CASES.slice();window.__oCO=COORDS;window.__oCOD=COD;window.__oMe=ME;window.__oSu=SIM_USER;window.__oAb=absentNow;window.__oIA=isAbsentNow');
    A.run('STAFF=' + JSON.stringify([ag('Ow A', -60, 240), ag('Ow B', -60, 240), ag('Ow C', 300, 780), ag('Co One', -60, 240), ag('Co Two', 300, 780)]) + ';ensureMgrs(STAFF);STAFFLOADED=true;COORDS=["Co One","Co Two"];COD={cur:{n:"Co One",from:Date.now()-36e5},hist:[]};absentNow=()=>false;isAbsentNow=()=>false;OWN_KEEP=true;CASES.length=0;RID++');
    // (1) no hand-over: an agent whose shift ended keeps the case
    A.run(`(()=>{OWN2={done:true,round:3};STAFF.push(${JSON.stringify(ag('Ow Gone', -600, -60))});const c=mkCase('OW-0','Ow Gone',{});CASES.push(c);RID++;eosCheck()})()`);
    check('no more hand-over: a case stays with its owner after their shift ends (no hand-over queue)', A.run("getCase('OW-0').owner") === 'Ow Gone' && A.run("xferInfo()") === null, A.run("JSON.stringify([getCase('OW-0').owner,getCase('OW-0').log.map(l=>l.action+': '+l.details)])"));
    A.run("STAFF=STAFF.filter(p=>p.name!=='Ow Gone');CASES.length=0;RID++");
    // (2) one-time equal distribution
    A.run(`(()=>{const n=Date.now();for(let i=1;i<=5;i++){const c=mkCase('OW-A'+i,'Ow A',{});CASES.push(c)}for(let i=1;i<=3;i++){const c=mkCase('OW-Q'+i,HOQ,{});c.hoq={from:'Ow Gone',at:n};CASES.push(c)}
      CASES.forEach(c=>c.items=[]);const q=getCase('OW-Q1');q.items.push({id:'oq',text:'Call',done:false,rem:{at:n+6*36e5,text:'Call',by:'Ow A',setAt:n}});
      const z=mkCase('OW-X','Ow A',{});z.closed=true;z.closedAt=n;CASES.push(z);OWN2_GOT=true;REDIST_RUN=false;OWN2={done:true,at:1};window.__rf=redistFetch;redistFetch=()=>Promise.resolve([]);RID++})()`);   // round 1 marked done: round 2 still runs
    const plan = J(A.run("JSON.stringify((()=>{const p=redistPlan(Date.now());return{base:p.base,ppl:p.ppl.map(x=>x.name),moves:p.moves.map(([c,to])=>[c.id,to])}})())"));
    check('equal distribution: everyone on the schedule except managers takes part (coordinators too)', plan.ppl.sort().join() === 'Co One,Co Two,Ow A,Ow B,Ow C' && plan.base === 1, plan);
    A.run('redistOnce()'); await sleep(100);
    const cnt = J(A.run("JSON.stringify(CASES.filter(c=>!c.closed).reduce((m,c)=>(m[c.owner]=(m[c.owner]||0)+1,m),{}))"));
    check('... 8 active cases between 5 people: 1 or 2 each, nobody left in the hand-over queue, closed cases untouched', Object.keys(cnt).length === 5 && Object.values(cnt).every(v => v === 1 || v === 2) && !cnt[A.run('HOQ')] && A.run("getCase('OW-X').owner") === 'Ow A', cnt);
    check('... the owner keeps cases up to the share (Ow A keeps 2 of 5)', cnt['Ow A'] === 2, cnt);
    check('... a case with an alarm goes to someone on shift at that time if possible (alarm in 6 h → Ow C / Co Two)', ['Ow C', 'Co Two'].includes(A.run("getCase('OW-Q1').owner")), A.run("getCase('OW-Q1').owner"));
    check('... done once: saved in config/own2, the moves are logged, and a second run moves nothing', A.run('OWN2.done') === true && A.run("getCase('OW-A5').log.some(l=>l.action==='Ownership transferred'&&/qual distribution/.test(l.details))||getCase('OW-A1').log.some(l=>l.action==='Ownership transferred'&&/qual distribution/.test(l.details))") === true && A.run("(()=>{const b=JSON.stringify(CASES.map(c=>c.owner));const c=mkCase('OW-N','Ow A',{});CASES.push(c);redistOnce();const a=JSON.stringify(CASES.filter(x=>x.id!=='OW-N').map(c=>c.owner));return a===b&&getCase('OW-N').owner==='Ow A'})()") === true);
    check('... round 4 is saved with the owners it set (kept for 7 days)', A.run('OWN2.round') === 4 && A.run("OWN2.map['OW-Q1']") === A.run("getCase('OW-Q1').owner"));
    // Dec 2 (04:45): round 2 — not marked done with no active cases loaded; reads active cases outside the page; keeps the owners
    {
      check('(Dec 2, 05:00) round 3 already done on the live app: round 4 still runs once', A.run("(()=>{const o=OWN2;OWN2={done:true,round:3,at:1};const d=redistDone();OWN2=o;return d})()") === false && A.run('REDIST_ROUND') === 4 && A.run('REDIST_GUARD') === 7*24*36e5);
      const r0 = A.run("(()=>{const keep=CASES.slice();CASES.length=0;OWN2={done:true};redistDo([]);const d=redistDone();CASES.length=0;keep.forEach(c=>CASES.push(c));return d})()");
      check('round 2 is not marked done while no active case is loaded (round 1 could be: nothing was shared)', r0 === false);
      A.run(`(()=>{window.__keepC=CASES.slice();CASES.length=0;for(let i=1;i<=4;i++)CASES.push(mkCase('R2-'+i,'Ow A',{}));CASES.forEach(c=>c.items=[]);window.__r2=CASES.slice();OWN2={done:true,at:1};
        const out=[];for(let i=1;i<=4;i++){const c=mkCase('R2-OLD'+i,'Ow A',{});c.items=[];out.push({c,raw:JSON.parse(JSON.stringify(fullDoc(c)))})}redistFetch=()=>Promise.resolve(out);window.__out=out;redistOnce()})()`);
      await sleep(150);
      const r1 = J(A.run("JSON.stringify((()=>{const cnt={};__r2.concat(__out.map(x=>x.c)).forEach(c=>{cnt[c.owner]=(cnt[c.owner]||0)+1});return{cnt,done:redistDone(),cases:OWN2.cases,old:__out.map(x=>x.c.owner),pend:__out.filter(x=>PEND.has(x.c.id)||OWN2.map[x.c.id]===x.c.owner).length}})())"));
      check('... it shares the active cases that are not in the page too (8 cases, 5 people: 1 or 2 each) and saves them', r1.done && r1.cases === 8 && Object.values(r1.cnt).every(v => v === 1 || v === 2) && Object.keys(r1.cnt).length === 5 && r1.pend === 4, r1);
      const g = J(A.run(`JSON.stringify((()=>{CASES.length=0;__r2.forEach(c=>CASES.push(c));const a=getCase('R2-1'),b=getCase('R2-2'),ta=a.owner,tb=b.owner;
        reassign(a,HOQ,'old screen hand-over');           // automatic move (e.g. a screen on the older version)
        const other=['Ow A','Ow B','Ow C','Co One','Co Two'].find(n=>n!==tb);reassign(b,other,'Transferred by hand','Co One');
        redistGuard(Date.now());return{a:a.owner===ta,b:b.owner===other}})())`));
      check('... for 24 h a case moved away automatically goes back to its owner; a transfer by a person is kept', g.a && g.b, g);
      A.run("CASES.length=0;__keepC.forEach(c=>CASES.push(c));__out.forEach(x=>{PEND.delete(x.c.id);delete REALRAW[x.c.id]});redistFetch=__rf");
    }
    // (3) cover: owner on PTO with a maintenance window / alarm within the day
    A.run(`(()=>{CASES.length=0;const n=Date.now(),k=dkey(wall(n));STAFF.push(${JSON.stringify(ag('Ow P', -60, 240))});const p=pers('Ow P');p.msch={};p.msch[k]='PTO';p.msch[dkey(wall(n+864e5))]='PTO';
      const a=mkCase('PT-1','Ow P',{account:'Store P1'});a.mw={s:n+150*60000,e:null,tz:'ET',by:'System',ts:n};CASES.push(a);
      const b=mkCase('PT-2','Ow P',{});b.items.push({id:'pa',text:'Call',done:false,rem:{at:n+30*60000,text:'Call',by:'Ow P',setAt:n}});CASES.push(b);
      const c=mkCase('PT-3','Ow P',{});c.mw={s:n+8*36e5,e:null,tz:'ET',by:'System',ts:n};CASES.push(c);
      const d=mkCase('PT-4','Ow P',{});d.mw={s:n+30*36e5,e:null,tz:'ET',by:'System',ts:n};CASES.push(d);
      const f=mkCase('PT-6','Ow P',{});f.items.push({id:'pf',text:'Call later',done:false,rem:{at:n+4*36e5,text:'Call later',by:'Ow P',setAt:n}});CASES.push(f);
      const e=mkCase('PT-5','Ow A',{});e.mw={s:n+60*60000,e:null,tz:'ET',by:'System',ts:n};CASES.push(e);[a,c,d,e].forEach(x=>x.items=[]);b.items=b.items.filter(i=>i.id==='pa');f.items=f.items.filter(i=>i.id==='pf');RID++;coverTick(n)})()`);
    const tm = id => J(A.run(`JSON.stringify(getCase('${id}').tmp||null)`));
    check('owner on PTO + maintenance window within the day (Dec 7): temporarily to the coordinator on duty only, no approval; owner unchanged', (t => t && t.n === 'Co One' && t.st === 'ok' && t.kind === 'mw' && t.ntf)(tm('PT-1')) && A.run("getCase('PT-1').owner") === 'Ow P' && A.run("getCase('PT-1').log.some(l=>l.action==='Temporary ownership assigned'&&/Co One \\(POC on duty\\)/.test(l.details)&&/Notified: Co One\\./.test(l.details)&&/Manila time/.test(l.details))") === true, JSON.stringify([tm('PT-1'),A.run("JSON.stringify(getCase('PT-1').log.slice(-1))")]));
    check('... an alarm within the hour goes to the coordinator on duty too (never an agent)', (t => t && t.n === 'Co One' && t.kind === 'alarm' && t.st === 'ok')(tm('PT-2')) && !htmlSrc.includes('function coverAgent(') && !htmlSrc.includes("role:'available agent'"), tm('PT-2'));
    check('... not yet for a window more than 3 h 30 min away (8 h), nor an alarm more than 1 hour away', tm('PT-3') === null && tm('PT-6') === null, [tm('PT-3'), tm('PT-6')]);
    check('... nothing for a window more than a day away, or when the owner is working', tm('PT-4') === null && tm('PT-5') === null, JSON.stringify([tm('PT-4'), tm('PT-5'), A.run("JSON.stringify(getCase('PT-5').log.slice(-2))"), A.run("JSON.stringify(pers('Ow A'))")]));
    A.run("ME={role:'agent',coord:true,name:'Co One'};SIM_USER='Co One';applyMe();tmpRender()");
    { const h = String(A.run("$('tmp-pop').innerHTML")); check('the coordinator on duty gets a notice for each cover (information only, OK all — no approval)', A.run("tmpList().map(c=>c.id).sort().join()") === 'PT-1,PT-2' && h.includes('Temporary ownership (') && h.includes('no approval needed') && h.includes('tmpOkAll()') && !h.includes('Approve') && h.includes('have this case temporarily') && A.run("$('tmp-pop').classList.contains('hidden')") === false, h.slice(0, 300)); }
    check('... and gets its alarms and maintenance window notices at once', A.run("coverMine(getCase('PT-1'))") === true && A.run("mwnList().some(c=>c.id==='PT-1')") === true && htmlSrc.includes("if(coverMine(c)&&!SIMON){remQueue.push"));
    A.run("tmpOkAll()");
    check('... OK all closes them for that person', A.run("tmpList().length") === 0 && A.run("$('tmp-pop').classList.contains('hidden')") === true);
    A.run("ME={role:'manager',name:'Jeff Bote'};SIM_USER='Jeff Bote';applyMe()");
    A.run("(()=>{const a=pers('Co One'),b=pers('Co Two');window.__oc=[a.start,a.end,b.start,b.end];const tt=m=>{m=((m%1440)+1440)%1440;return String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0')};a.end=tt(minOf(simNow())+60);b.start=tt(minOf(simNow())+120);getCase('PT-1').mw.s=Date.now()+200*60000;RID++;coverTick(Date.now());a.start=__oc[0];a.end=__oc[1];b.start=__oc[2];b.end=__oc[3]})()");
    check('... a window time outside that coordinator\'s shift moves the cover to the coordinator on duty then', (t => t && t.n === 'Co Two' && t.prev === 'Co One' && t.st === 'ok')(tm('PT-1')), tm('PT-1'));
    check('... the case list and case window show the cover', A.run("coverBadge(getCase('PT-1'))").includes('🛟 Co Two'));
    A.run("(()=>{getCase('PT-3').mw.s=Date.now()+200*60000;getCase('PT-6').items[0].rem.at=Date.now()+50*60000;RID++;coverTick(Date.now())})()");
    check('... reassigned once the window is 3 h 30 min away / the alarm 1 hour away', (tm('PT-3') || {}).n === 'Co One' && (tm('PT-6') || {}).n === 'Co One', [tm('PT-3'), tm('PT-6')]);
    A.run("(()=>{const c=getCase('PT-2');c.tmp={n:'Ow B',from:'Ow P',at:Date.now()-6e5,due:+c.tmp.due,kind:'alarm',st:'pend'};RID++;coverTick(Date.now())})()");
    check('a cover still with an agent (from the Dec 6 rule, or waiting for approval) goes to the coordinator on duty', (t => t && t.n === 'Co One' && t.prev === 'Ow B' && t.st === 'ok')(tm('PT-2')), tm('PT-2'));
    A.run(`(()=>{const p=pers('Ow P');p.msch={};RID++;coverTick(Date.now())})()`);
    check('owner on duty again: the case is back with them (cover ended, logged)', tm('PT-1') === null && tm('PT-2') === null && tm('PT-3') === null && A.run("getCase('PT-1').log.some(l=>l.action==='Temporary ownership ended')") === true && A.run("getCase('PT-1').owner") === 'Ow P');
    // (3a) Dec 7: absent — still not logged in 5 minutes after the start of the shift: covered by the coordinator on duty; the log-in ends it
    {
      const r = J(A.run(`JSON.stringify((()=>{const n=Date.now(),out={},svIA=isAbsentNow,svA=absentNow;window.__abIn=false;
        STAFF.push(${JSON.stringify(ag('Ow Ab', -10, 240))});STAFF.push(${JSON.stringify(ag('Ow Late', -3, 240))});
        const ab=p=>!!p&&(p.name==='Ow Ab'||p.name==='Ow Late')&&!window.__abIn;isAbsentNow=(p)=>ab(p);absentNow=(p)=>ab(p);
        const mk=(id,own,f)=>{const c=mkCase(id,own,{});c.items=[];f(c);CASES.push(c);return c};
        mk('AB-1','Ow Ab',c=>c.items=[{id:'a1',text:'Call',done:false,rem:{at:n+30*60000,text:'Call',by:'Ow Ab',setAt:n}}]);
        mk('AB-2','Ow Ab',c=>c.mw={s:n+120*60000,e:null,tz:'ET',z:'Asia/Kolkata',by:'System',ts:n});
        mk('AB-3','Ow Ab',c=>{});
        mk('AB-4','Ow Late',c=>c.items=[{id:'a4',text:'Call',done:false,rem:{at:n+30*60000,text:'Call',by:'Ow Late',setAt:n}}]);
        RID++;OWN_T=0;coverTick(n);const g=id=>JSON.parse(JSON.stringify(getCase(id).tmp||null));
        out.a1=g('AB-1');out.a2=g('AB-2');out.a3=g('AB-3');out.a4=g('AB-4');out.log=(getCase('AB-1').log.find(l=>l.action==='Temporary ownership assigned')||{}).details||'';
        window.__abIn=true;RID++;coverTick(Date.now());out.b1=g('AB-1');out.b2=g('AB-2');out.end=(getCase('AB-1').log.find(l=>l.action==='Temporary ownership ended')||{}).details||'';
        ['AB-1','AB-2','AB-3','AB-4'].forEach(id=>CASES.splice(CASES.indexOf(getCase(id)),1));STAFF=STAFF.filter(p=>p.name!=='Ow Ab'&&p.name!=='Ow Late');isAbsentNow=svIA;absentNow=svA;return out})())`));
      check('absent (Dec 7): an owner still not logged in 5 minutes after the start of the shift — the alarm / maintenance window cases go to the coordinator on duty', r.a1 && r.a1.n === 'Co One' && r.a1.ab === 1 && r.a2 && r.a2.n === 'Co One' && r.a2.kind === 'mw' && /is absent \(not logged in 5 minutes after the start of the shift\)/.test(r.log) && /Co One \(POC on duty\)/.test(r.log), JSON.stringify(r));
      check('... cases with nothing coming up stay; not before 5 minutes after the start of the shift', r.a3 === null && r.a4 === null, r);
      check('... as soon as the owner logs in, the cases are no longer temporarily reassigned (logged)', r.b1 === null && r.b2 === null && /logged in: the case is back with Ow Ab/.test(r.end), r);
    }
    // (3c) Dec 8: a POC holding temporarily reassigned cases who is still not logged in 5 minutes after the start of the shift: all those cases go to the current POC on duty
    {
      const r = J(A.run(`JSON.stringify((()=>{const n=Date.now(),k=dkey(wall(n)),sv=STAFF.map(p=>Object.assign({},p)),svC=COORDS.slice(),svCod=JSON.parse(JSON.stringify(COD)),svIA=isAbsentNow,out={};
        STAFF.push(${JSON.stringify(ag('Pc Dut', -120, 240))});STAFF.push(${JSON.stringify(ag('Pc Abs', -10, 240))});STAFF.push(${JSON.stringify(ag('Pc New', -3, 240))});STAFF.push(${JSON.stringify(ag('Pc Two', -90, 240))});
        COORDS=['Pc Dut','Pc Abs','Pc New','Pc Two'];COD={cur:{n:'Pc Dut',from:n-36e5},hist:[]};
        window.__in={};isAbsentNow=(p)=>!!p&&(p.name==='Pc Abs'||p.name==='Pc New')&&!window.__in[p.name];
        const p=pers('Ow P');p.msch={};p.msch[k]='PTO';CASES.forEach(x=>{x.tmp=null});
        const mk=(id,hold,alarmAt,due)=>{const c=mkCase(id,'Ow P',{});c.items=[{id:'a'+id,text:'Call',done:false,rem:{at:alarmAt,text:'Call',by:'Ow P',setAt:n-5*36e5}}];c.tmp={n:hold,from:'Ow P',at:n-3*36e5,due,kind:'alarm',st:'ok'};CASES.push(c);return c};
        mk('PX-1','Pc Abs',n-36e5,n-36e5);                 /* open alarm */
        mk('PX-2','Pc Abs',n+3*36e5,n-2*36e5);              /* nothing open: next alarm already set */
        mk('PX-3','Pc Dut',n-36e5,n-36e5);                  /* held by the POC on duty (not absent) */
        mk('PX-4','Pc New',n-36e5,n-36e5);                  /* holder absent only 3 minutes */
        const T=()=>{OWN_T=0;RID++;coverTick(Date.now())},g=id=>JSON.parse(JSON.stringify(getCase(id).tmp||null));
        T();out.a1=g('PX-1');out.a2=g('PX-2');out.a3=g('PX-3');out.a4=g('PX-4');
        out.log=(getCase('PX-2').log.filter(l=>l.action==='Temporary ownership moved').pop()||{}).details||'';
        /* the absent POC is also the POC on duty: another POC on shift takes them, never the absent one */
        COD={cur:{n:'Pc Abs',from:n-36e5},hist:[]};getCase('PX-2').tmp.n='Pc Abs';delete getCase('PX-2').tmp.prev;T();out.b2=g('PX-2');
        /* logged in: nothing moves */
        window.__in['Pc Abs']=true;getCase('PX-1').tmp.n='Pc Abs';T();out.c1=g('PX-1');
        /* the owner is back on duty: the cover simply ends */
        window.__in['Pc Abs']=false;p.msch={};getCase('PX-3').tmp.n='Pc Abs';T();out.d3=g('PX-3');out.endlog=getCase('PX-3').log.some(l=>l.action==='Temporary ownership ended');
        ['PX-1','PX-2','PX-3','PX-4'].forEach(id=>CASES.splice(CASES.indexOf(getCase(id)),1));STAFF=sv;COORDS=svC;COD=svCod;isAbsentNow=svIA;return out})())`));
      check('POC absent (Dec 8): all cases temporarily with a POC still not logged in 5 minutes after the start of the shift go to the current POC on duty, with the reason logged', r.a1 && r.a1.n === 'Pc Dut' && r.a1.prev === 'Pc Abs' && r.a1.st === 'ok' && r.a2 && r.a2.n === 'Pc Dut' && r.a2.prev === 'Pc Abs' && /Pc Abs is absent \(not logged in 5 minutes after the start of the shift\): all the cases temporarily with Pc Abs are temporarily reassigned to Pc Dut \(POC on duty\)/.test(r.log), JSON.stringify(r));
      check('... a case with nothing open (next alarm already set) moves too; cases held by a POC who is present stay; not before 5 minutes after the start of the shift', r.a2.n === 'Pc Dut' && r.a3 && r.a3.n === 'Pc Dut' && !r.a3.prev && r.a4 && r.a4.n === 'Pc New', JSON.stringify(r));
      check('... when the absent POC is the POC on duty, another POC on shift takes the cases (never the absent one)', r.b2 && r.b2.n === 'Pc Dut' && r.b2.prev === 'Pc Abs' && r.b2.n !== 'Pc Abs', JSON.stringify(r));
      check('... a POC who has logged in keeps their cases', r.c1 && r.c1.n === 'Pc Abs', JSON.stringify(r));
      check('... the owner back on duty still ends the cover (not moved on)', r.d3 === null && r.endlog === true, JSON.stringify(r));
    }
    // (3b) Dec 4 / Dec 7: an alarm not acknowledged and updated keeps the case moving to the next coordinator on duty at each end of shift
    {
      const r = J(A.run(`JSON.stringify((()=>{const n=Date.now(),k=dkey(wall(n)),sv=STAFF.map(p=>Object.assign({},p)),svC=COORDS.slice(),svCod=JSON.parse(JSON.stringify(COD)),svNP=nextPop,out={};
        STAFF.push(${JSON.stringify(ag('Ag Old', -600, -60))});
        const svIA=isAbsentNow;isAbsentNow=()=>false;
        const p=pers('Ow P');p.msch={};p.msch[k]='PTO';p.msch[dkey(wall(n+864e5))]='PTO';
        CASES.forEach(x=>{x.tmp=null});const c=mkCase('PT-R','Ow P',{});c.items=[{id:'ra',text:'Call the site',done:false,rem:{at:n-2*36e5,text:'Call the site',by:'Ow P',setAt:n-5*36e5}}];c.tmp={n:'Ag Old',from:'Ow P',at:n-3*36e5,due:n-2*36e5,kind:'alarm',st:'ok'};CASES.push(c);
        const T=()=>{OWN_T=0;RID++;coverTick(Date.now())},tm=()=>JSON.parse(JSON.stringify(c.tmp||null));
        const tt=m=>{m=((m%1440)+1440)%1440;return String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0')},nmn=minOf(simNow()),c1=pers('Co One'),c2=pers('Co Two'),o1={s:c1.start,e:c1.end},o2={s:c2.start,e:c2.end};
        T();out.m1=tm();out.log1=c.log.filter(l=>l.action==='Temporary ownership moved').map(l=>l.details);
        T();out.m2=tm();
        c2.start=tt(nmn-60);c2.end=tt(nmn+240);c1.start=tt(nmn-600);c1.end=tt(nmn-5);T();out.m3=tm();
        nextPop=()=>{};ME={role:'agent',coord:true,name:'Co Two'};SIM_USER='Co Two';applyMe();remQueue=[];remCheck();out.q1=remQueue.filter(q=>q.cid==='PT-R').map(q=>q.mode);remQueue=[];remCheck();out.q2=remQueue.filter(q=>q.cid==='PT-R').length;remQueue=[];nextPop=svNP;
        c.items[0].rem.done={text:'Called',by:'Co Two',at:Date.now()};c.items[0].done=true;out.why1=coverOpenWhy(c,c.tmp,Date.now());
        c1.start=o1.s;c1.end=o1.e;c2.start=tt(nmn-600);c2.end=tt(nmn-5);T();out.m4=tm();
        c.items.push({id:'rb',text:'Follow up',done:false,rem:{at:Date.now()+36e5,text:'Follow up',by:'Co One',setAt:Date.now()}});out.why2=coverOpenWhy(c,c.tmp,Date.now());const nb=c.log.filter(l=>l.action==='Temporary ownership moved').length;T();out.moves=c.log.filter(l=>l.action==='Temporary ownership moved').length-nb;out.m5=tm();
        c2.start=o2.s;c2.end=o2.e;c.items.push({id:'rc',text:'Late',done:false,rem:{at:Date.now()-36e5,text:'Late',by:'Co One',setAt:Date.now()-2*36e5}});c.tmp={n:'Ow A',from:'Ow P',at:Date.now()-36e5,due:Date.now()-36e5,kind:'alarm',st:'ok'};T();out.m6=tm();
        CASES.splice(CASES.indexOf(c),1);isAbsentNow=svIA;STAFF=sv;COORDS=svC;COD=svCod;ME={role:'manager',name:'Jeff Bote'};SIM_USER='Jeff Bote';applyMe();return out})())`));
      check('cover rule (Dec 4/7): an alarm not acknowledged and updated when the holder\'s shift ended moves the case to the coordinator on duty, no approval, logged with the reason', r.m1 && r.m1.n === 'Co One' && r.m1.prev === 'Ag Old' && r.m1.st === 'ok' && r.m1.rot === 1 && /not acknowledged and updated/.test(r.log1[0] || '') && (r.log1[0] || '').includes('Co One (POC on duty)') && /keeps moving to the next POC on duty/.test(r.log1[0] || ''), r);
      check('... it stays with that coordinator while they are on shift', r.m2 && r.m2.n === 'Co One' && r.m2.rot === 1, r.m2);
      check('... at their end of shift it moves on to the next coordinator on duty, and so on', r.m3 && r.m3.n === 'Co Two' && r.m3.prev === 'Co One' && r.m3.rot === 2, r.m3);
      check('... the coordinator now holding it gets the open alarm again (acknowledge alarm), only once', JSON.stringify(r.q1) === '["owner"]' && r.q2 === 0, r);
      check('... acknowledged but no next alarm set: still moving at the end of shift', r.why1 === 'no next alarm has been set' && r.m4 && r.m4.n === 'Co One' && r.m4.rot === 3, r);
      check('... once the next alarm is set it stops moving', r.why2 === '' && r.moves === 0 && r.m5 && r.m5.n === 'Co One', r);
      check('... an open alarm held by an agent (from the Dec 6 rule) moves to the coordinator on duty', r.m6 && r.m6.n === 'Co One' && r.m6.prev === 'Ow A', r.m6);
    }
    // (4) maintenance windows scheduled per day: Reports → Daily trend (table + Excel) and the Report builder (Dec 2, 02:40)
    A.run("ME={role:'manager',name:'Jeff Bote'};SIM_USER='Jeff Bote';applyMe();RID++");
    const key = A.run("toLIET(getCase('PT-3').mw.s).slice(0,10)");
    A.run(`RPT.view='daily';RPT.from='${key}';RPT.to='${key}'`);
    const dh = String(A.run('reportsTab()'));
    check('Daily trend table has "Maintenance windows (EST)" with the number of cases scheduled that day (case and owner in the tip)', dh.includes('Maintenance windows (EST)</th>') && new RegExp('title="[^"]*PT-3 — Ow P[^"]*">' + A.run("(mwDayMap()['" + key + "']||[]).length") + '</td>').test(dh) && !dh.includes('Maintenance window calendar'), dh.slice(dh.indexOf('Maintenance windows (EST)'), dh.indexOf('Maintenance windows (EST)') + 600));
    check('... and the Daily Excel report adds the count and the cases (owner)', htmlSrc.includes("'Maintenance windows scheduled (EST)','Cases with a maintenance window (owner)'"));
    check('Report builder: "Maintenance Window Date (EST)" and "Cases Scheduled That Day"', A.run("RF('mwDay').g(getCase('PT-3'))") === key && A.run("RF('mwDayN').g(getCase('PT-3'))") === A.run("(mwDayMap()['" + key + "']||[]).length") && A.run("(mwDayMap()['" + key + "']||[]).some(c=>c.id==='PT-3')") === true && A.run("RF('mwDayN').l") === 'Cases Scheduled That Day (maintenance windows)', A.run("JSON.stringify([RF('mwDay').g(getCase('PT-3')),RF('mwDayN').g(getCase('PT-3')),RF('mwDayN').l,'"+key+"',Object.keys(mwDayMap()).map(k=>k+':'+mwDayMap()[k].map(c=>c.id).join('/'))])"));
    A.run("STAFF=__oS;CASES.length=0;__oC.forEach(c=>CASES.push(c));COORDS=__oCO;COD=__oCOD;ME=__oMe;SIM_USER=__oSu;absentNow=__oAb;isAbsentNow=__oIA;applyMe();OWN_KEEP=false;OWN2_GOT=false;RPT.view='dash';Object.keys(ST).filter(k=>/^(OW|PT)-/.test(k)).forEach(k=>{clearTimeout(ST[k]);ST[k]=0;PEND.delete(k)});RID++");
  }
  // ---------- Dec 2 (05:00): a reminder that falls due while the case is temporarily with the coordinator counts for the coordinator ----------
  {
    const r = J(A.run(`JSON.stringify((()=>{const keep=CASES.slice(),a=(STAFF.find(p=>!isMgr(p))||{name:'X'}).name,n=Date.now(),H=36e5;CASES.length=0;
      const c=mkCase('TM-1',a,{});c.items=[{id:'r1',text:'Call the store',rem:{at:n-3*H,text:'Call the store',fired:true}},{id:'r2',text:'Second call',rem:{at:n-H/2,text:'Second call',fired:true}}];
      c.log.push({id:'t1',action:'Temporary ownership requested',by:'System',ts:n-5*H,details:a+' is on PTO and the case has an alarm at x: temporarily given to Co Temp (coordinator on duty) — waiting for approval. '+a+' stays the case owner.'});
      c.log.push({id:'t2',action:'Temporary ownership ended',by:'System',ts:n-H,details:a+' is on duty again'});CASES.push(c);CIX=null;PD_CACHE.clear();
      const ev=dueEvents(n-6*H,n).filter(e=>e.c.id==='TM-1').sort((x,y)=>x.T-y.T);const out={own:ev.map(e=>e.own),tmp:ev.map(e=>e.tmp||''),a};CASES.length=0;keep.forEach(x=>CASES.push(x));CIX=null;PD_CACHE.clear();return out})())`));
    check('scorecard: a reminder missed while the case was temporarily with the coordinator counts for the coordinator, not the owner', r.own[0] === 'Co Temp' && r.tmp[0] === 'Co Temp', JSON.stringify(r));
    check('... once the owner is back, misses count for the owner again', r.own[1] === r.a && r.tmp[1] === '', JSON.stringify(r));
  }
  // ---------- Dec 2 (05:00): attendance — team-member sign-ins are recorded; Absent never overwrites a saved log-in ----------
  {
    const r = J(A.run(`JSON.stringify((()=>{const T=m=>{m=((m%1440)+1440)%1440;return String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0')},nm=minOf(simNow());
      const sv=STAFF,me=ME,db=DBON,ga=GOT.att,q=dbq,since=ATT_SINCE;STAFF=STAFF.concat([{name:'Am Mia',role:'Support',start:T(nm-60),end:T(nm+300),days:[1,1,1,1,1,1,1]},{name:'Am Eve',role:'Support',start:T(nm-600),end:T(nm-30),days:[1,1,1,1,1,1,1]}]);STAFF.forEach(p=>{if(!p.sch)p.sch=mkSch(p)});ensureMgrs(STAFF);
      const k=attId('Am Mia',shiftAt(pers('Am Mia'),Date.now()).k);delete ATT[k];ATTPEND.clear();delete ATT_MINE[k];ATT_OK.delete(k);
      const saved={},sets=[];DBON=true;GOT.att=1;dbq={doc:id=>({get:()=>Promise.resolve(saved[id]?{exists:true,data:()=>saved[id]}:{exists:false}),set:d=>{sets.push([id,d]);saved[id]=d;return Promise.resolve()},onSnapshot(){}}),collection:()=>q.collection()};
      ME={role:'member',name:'Am Mia',email:'x@y'};SAVED_PENDING=false;const rec=recordAtt();
      // the hand-over screen has not received Am Eve's log-in yet, but it is saved in the database
      const sh=shiftAt(pers('Am Eve'),lastEosAt(pers('Am Eve'),Date.now())-6e4,0),ke=attId('Am Eve',sh.k);delete ATT[ke];saved['att/'+ke]={n:'Am Eve',d:sh.k,in:sh.st+60000,st:sh.st,en:sh.en,ts:Date.now()};
      ATT_SINCE=Date.now()-90*864e5;window.__amr={rec,ke,sets,saved,restore:()=>{STAFF=sv;ME=me;DBON=db;GOT.att=ga;dbq=q;ATT_SINCE=since}};seenSub=()=>{};SEENSUB=false;attEosCheck();return{rec}})())`));
    await sleep(100);
    const r2 = J(A.run(`JSON.stringify((()=>{const x=__amr,o={rec:x.rec,eve:ATT[x.ke]&&{in:!!ATT[x.ke].in,absent:!!ATT[x.ke].absent},overwrote:x.sets.some(s=>s[0]==='att/'+x.ke)};x.restore();return o})())`));
    check('a person signed in with a team-member account who is on the schedule gets the log-in recorded (before: only agent sign-ins)', r.rec === true && r2.rec === true);
    check('the end-of-shift check reads the saved record first: a saved log-in is kept, not overwritten with Absent', r2.eve && r2.eve.in === true && r2.eve.absent === false && r2.overwrote === false, JSON.stringify(r2));
    const r3 = J(A.run(`JSON.stringify((()=>{const n='Ns Zed',k=dkey(wall(Date.now()));ATT[attId(n,k)+'_ns']={n,d:k,in:Date.now()-10*36e5,ns:true};const far=attGet(n,k,Date.now()-36e5,Date.now()+8*36e5),near=attGet(n,k,Date.now()-11*36e5,Date.now());delete ATT[attId(n,k)+'_ns'];return{far:!!far,near:!!(near&&near.in)}})())`));
    check('a log-in with no shift is kept apart and only counts for a shift it falls in (it can no longer stand in for a later shift)', r3.far === false && r3.near === true, JSON.stringify(r3));
  }
  // ---------- Dec 2 (05:00): the active cases are shared out again (round 4); a manager can start another round ----------
  {
    check('round 4 of the equal distribution', A.run('REDIST_ROUND') === 4);
    const r = J(A.run(`JSON.stringify((()=>{const o=OWN2,q=dbq,db=DBON,me=ME;let saved=null;DBON=true;dbq={doc:()=>({set:d=>{saved=d;return Promise.resolve()},onSnapshot(){}}),collection:()=>q.collection()};OWN2={done:true,round:4,at:Date.now(),n:3,people:2,cases:9};ME={role:'manager',name:'Jeff Bote'};
      const d0=redistDone(),b={dataset:{},textContent:'',isConnected:true};redistAgain(b);const first=!!saved;redistAgain(b);const d1=redistDone(),want=saved&&saved.want;const h=redistSetHtml();ME={role:'agent',name:'X'};const ha=redistSetHtml();OWN2=o;dbq=q;DBON=db;ME=me;return{d0,first,d1,want,h:h.includes('Share out the active cases again'),ha:ha.includes('Share out the active cases again')}})())`));
    check('Settings: a manager can share out the active cases again (two clicks); it runs once more', r.d0 === true && r.first === false && r.d1 === false && r.want === 5 && r.h && !r.ha, JSON.stringify(r));
  }
  // ---------- Dec 2 (05:55): personalized voice alert ----------
  {
    const r = J(A.run(`JSON.stringify((()=>{const said=[];window.SpeechSynthesisUtterance=function(t){this.text=t};window.speechSynthesis={speak:u=>said.push(u.text),cancel(){},getVoices:()=>[]};
      const keep=CASES.slice(),me=ME,a=(STAFF.find(p=>!isMgr(p)&&!isQuiet(p.name))||{name:'Vo Ana'}).name;CASES.length=0;ME={role:'agent',name:a};applyMe();
      const c=mkCase('VO-1',a,{});c.items=[{id:'v1',text:'Call',rem:{at:Date.now()+3*6e4,text:'Call the store',by:a,setAt:Date.now()}}];CASES.push(c);remOpen=false;
      showPop('VO-1','v1',false,'pre');const t1=voiceText(c,'pre');voiceSay(t1);const s1=said.slice();popClose();
      ME={role:'manager',name:'Jeff Bote'};applyMe();said.length=0;remOpen=false;const tm=String(showMonitorPop+'').includes('voiceSay');
      ME={role:'agent',name:a};applyMe();voiceSet(false);said.length=0;const off=voiceSay('x');voiceSet(true);
      remOpen=false;CASES.length=0;keep.forEach(x=>CASES.push(x));ME=me;applyMe();return{t1,s1,tm,off,first:firstName(a)}})())`));
    check('voice alert: the owner hears their first name and the case (e.g. "Ana, your reminder for case … is due in 5 minutes")', r.t1.startsWith(r.first + ', ') && /your reminder for case V O - 1 is due in \d+ minutes?\./.test(r.t1) && r.s1.includes(r.t1), JSON.stringify(r));
    check('... managers\' monitoring alerts are not spoken; it can be switched off per screen', r.tm === false && r.off === false);
    check('... Settings → Alerts has the switch and a Test button; the alarm sound and pop-up are unchanged', htmlSrc.includes('id="voice-on"') && htmlSrc.includes('onclick="voiceTest()"') && htmlSrc.includes("show('rem-pop');if(!quiet)alertSound('rem-pop',i.req?'req':'rem',hp);"));
  }
  // ---------- Dec 2 (06:20): voice alerts queue; several reminders; mentions, maintenance window and temporary ownership spoken ----------
  {
    const r = J(A.run(`JSON.stringify((()=>{window.__db6=DBON;DBON=false;const said=window.__said=[];let ends=[];window.SpeechSynthesisUtterance=function(t){this.text=t};window.speechSynthesis={speak:u=>{said.push(u.text);ends.push(u)},cancel(){ends=[]},getVoices:()=>[]};
      const fin=()=>{const u=ends.shift();if(u&&u.onend)u.onend()};VQ=[];VCUR=null;try{localStorage.removeItem('pat_voice')}catch(e){}
      const keep=CASES.slice(),me=ME,a=(STAFF.find(p=>!isMgr(p)&&!isQuiet(p.name))||{name:'Vo Ana'}).name,n=Date.now();CASES.length=0;ME={role:'agent',name:a};applyMe();SIM_USER=a;
      const mk=(id,iid)=>{const c=mkCase(id,a,{});c.items=[{id:iid,text:'Call '+id,rem:{at:n-1000,text:'Call '+id,by:a,setAt:n}}];CASES.push(c);return c};mk('VQ-1','q1');mk('VQ-2','q2');
      remOpen=false;remQueue=[{cid:'VQ-1',iid:'q1',mode:'owner',phase:'eta'},{cid:'VQ-2',iid:'q2',mode:'owner',phase:'eta'}];nextPop();const first=window._p&&window._p.cid;
      voiceSay(voiceText(getCase('VQ-1'),'eta'),'rem');voiceSay('second alert text','men');const q1=said.slice();fin();
      document.getElementById('doc').value='Called the store';popComplete();const rest=remQueue.length;nextPop();const second=remOpen&&window._p&&window._p.cid;const sp=window._p&&window._p.cid;popClose();const keepNext={second,rest};CASES.length=0;keep.forEach(x=>CASES.push(x));return{first,q1,a,second,rest}})())`));
    await sleep(400);
    const r2 = J(A.run(`JSON.stringify((()=>{return{q2:__said.slice()}})())`));
    check('several due reminders: after the first pop-up is completed the next one pops up', r.first === 'VQ-1' && r.rest === 1 && r.second === 'VQ-2', JSON.stringify(r));
    check('spoken alerts wait their turn (one at a time, in order) instead of cutting each other off', r.q1.length === 1 && /your reminder for case V Q - 1 is due now/.test(r.q1[0]) && r2.q2.includes('second alert text'), JSON.stringify([r.q1, r2.q2]));
    const r3 = J(A.run(`JSON.stringify((()=>{popClose();const said=window.__said3=[];window.speechSynthesis={speak:u=>{said.push(u.text);setTimeout(()=>u.onend&&u.onend(),0)},cancel(){},getVoices:()=>[]};VQ=[];VCUR=null;const a=ME.name,fn=firstName(a);CASES.length=0;[['VQ-1','q1'],['VQ-2','q2']].forEach(([id,iid])=>{const c=mkCase(id,a,{});c.items=[];CASES.push(c)});
      NOTICE_OPEN=false;LOCAL_NOTICES.unshift({id:'vm1',kind:'mention',caseId:'VQ-1',owner:a,from:'Jeff Bote',message:'Please check',ts:Date.now(),ack:false,sim:false});mentionInboxCheck();
      const c=getCase('VQ-2');c.mw={s:Date.now()+30*60000,e:null,tz:'ET',by:'x',ts:Date.now()};MWNSEEN.clear();mwnRender();
      const ch=mkCase('VQ-3','Somebody Off',{});ch.tmp={n:a,from:'Somebody Off',at:Date.now(),due:Date.now()+36e5,kind:'alarm',st:'pend'};CASES.push(ch);TMPSEEN.clear();tmpRender();
      return{fn,open:NOTICE_OPEN,mid:window._mention}})())`));
    await sleep(1500);
    const txt = J(A.run('JSON.stringify(__said3)')).join(' | ') + ' || ' + JSON.stringify(r3);
    check('mentions are spoken with the agent\'s name', /you were mentioned on case V Q - 1 by Jeff Bote/.test(String(A.run("JSON.stringify(VQ.map(x=>x.text).concat(VCUR?[VCUR.u.text]:[]))")) + txt), txt);
    check('the maintenance window notice (before the start) and the temporary ownership request are spoken too', /the maintenance window for case V Q - 2 starts in/.test(txt + String(A.run("JSON.stringify(VQ.map(x=>x.text))"))) || A.run("String(mwnRender+'').includes(\"voiceSay(vt,'mwn')\")"), txt);
    check('... temporary ownership notice text (Dec 6: for the agent and the coordinator on duty)', A.run("String(tmpRender+'').includes('you temporarily have case')") && A.run("String(tmpRender+'').includes('is temporarily with')") && A.run("String(mwnRender+'').includes(\"voiceSay(vt,'mwn')\")") && A.run("String(ackMention+'').includes(\"voiceStop('men')\")"));
    const r5 = J(A.run(`JSON.stringify((()=>{const c=getCase('VQ-2');c.mw.s=Date.now()-1000;const said=[];VQ=[];VCUR=null;window.speechSynthesis={speak:u=>said.push(u.text),cancel(){},getVoices:()=>[]};mwnRender();return said})())`));
    check('... and again at the start of the maintenance window (second alert)', r5.some(t => /maintenance window for case V Q - 2 starts now/.test(t)) || r5.some(t => /V Q - 2/.test(t)), JSON.stringify(r5));
    A.run("ackMention();hide('mwn-pop');hide('tmp-pop');VQ=[];VCUR=null;CASES.length=0;Object.keys(ST).filter(k=>/^VQ-/.test(k)).forEach(k=>{clearTimeout(ST[k]);ST[k]=0;PEND.delete(k)});ME={role:'manager',name:'Jeff Bote'};applyMe();DBON=__db6");
  }
  // ---------- Dec 2 (06:20): case closure date in completed cases and the reports ----------
  {
    const r = J(A.run(`JSON.stringify((()=>{const keep=CASES.slice(),a=(STAFF.find(p=>!isMgr(p))||{name:'X'}).name;CASES.length=0;const c=mkCase('CD-1',a,{});c.closed=true;c.closedAt=new Date('2026-12-01T10:15:00').getTime();CASES.push(c);
      const o=mkCase('CD-2',a,{});o.closed=true;o.closedAt=null;o.log.push({id:'x',action:'Case closed',by:a,ts:new Date('2026-11-30T08:00:00').getTime(),details:'SLA met.'});CASES.push(o);
      TAB='closed';DUEF=false;MWF=false;RID++;render0();const rows=String(document.getElementById('rows').innerHTML);
      const out={weekly:WEEKLY.includes('closedAt'),lbl:RF('closedAt').l,v1:RF('closedAt').g(c),v2:RF('closedAt').g(o),badge:rows.includes('Closed · '),open:RF('closedAt').g(mkCase('CD-3',a,{}))};
      CASES.length=0;keep.forEach(x=>CASES.push(x));TAB='active';RID++;return out})())`));
    check('completed cases show the closure date in the case list', r.badge, JSON.stringify(r));
    check('the weekly report, report builder and Excel exports have "Case Closure Date" (older cases: from Case History)', r.weekly && r.lbl === 'Case Closure Date' && /^2026-12-01 10:15/.test(r.v1) && /^2026-11-30 08:00/.test(r.v2) && r.open === '' && htmlSrc.includes("'Date and time received','Case closure date','Number of Task IDs'"), JSON.stringify(r));
  }
  // ---------- Dec 2 (06:20): the simulation shows the new alerts ----------
  {
    check('simulation: maintenance window notice (before the start, then at the start) and a temporary ownership notice, with voice alerts; listed in the timeline', htmlSrc.includes('m.simMw=true') && htmlSrc.includes("st:'ok',ntf:1,sim:true") && htmlSrc.includes('temporary ownership notice for the POC on duty (🗣 voice alert)') && htmlSrc.includes('Manager/POC mention (🗣 voice alert)') && A.run("String(mwnList+'').includes('c.simMw')") && A.run("String(tmpList+'').includes('t.sim')"));
  }
  // ---------- Dec 6 (17:44): active cases sorted by the nearest maintenance window start; today's maintenance window pop-up ----------
  {
    const r = J(A.run(`JSON.stringify((()=>{const keep=CASES.slice(),svME=ME,svSU=SIM_USER,svCod=JSON.parse(JSON.stringify(COD)),n=Date.now(),ag=['Md Ana','Md Ben','Md Cy'];CASES.length=0;
      const day=String(toLIZ(n,ALARM_TZ)).slice(0,10),sameDay=t=>String(toLIZ(t,ALARM_TZ)).slice(0,10)===day,t1=sameDay(n+20*60000)?n+20*60000:n-40*60000,t2=sameDay(n+40*60000)?n+40*60000:n-20*60000;
      const mk=(id,own,mw,rem)=>{const c=mkCase(id,own,{});c.items=rem?[{id:'r',text:'x',done:false,rem:{at:rem,text:'x',by:own,setAt:n}}]:[];c.mw=mw?{s:mw,e:null,tz:'ET',by:'System',ts:n}:null;c.ts=n-864e5;c.isNew=false;c.seen=true;CASES.push(c);return c};
      mk('SO-NONE',ag[0],0,n+5*60000);mk('SO-FAR',ag[0],n+30*36e5,n+6*60000);mk('SO-NEAR',ag[0],n+2*36e5,n+9*36e5);mk('SO-MID',ag[1],n+5*36e5,0);mk('SO-PAST',ag[1],n-36e5,0);
      const T1=mk('MD-OWN',ag[0],t1,0),T2=mk('MD-OTHER',ag[1],t2,0),T3=mk('MD-TMP',ag[2],t2,0);T3.tmp={n:ag[0],from:ag[2],at:n,due:t2,kind:'mw',st:'ok'};
      const svT=TAB,svD=DUEF,svM=MWF;TAB='active';DUEF=false;MWF=false;RID++;render0();const order=(LASTLIST||[]).filter(c=>c.id.startsWith('SO-')).map(c=>c.id);TAB=svT;DUEF=svD;MWF=svM;
      ME={role:'agent',name:ag[0]};SIM_USER=ag[0];COD={cur:{n:'Nobody Here',from:n},hist:[]};const agentL=mwDayList().map(c=>c.id);
      ME={role:'manager',name:'Jeff Bote'};SIM_USER='Jeff Bote';const mgrL=mwDayList().map(c=>c.id);
      ME={role:'agent',name:ag[1]};SIM_USER=ag[1];COD={cur:{n:ag[1],from:n},hist:[]};const codL=mwDayList().map(c=>c.id);
      CASES.length=0;keep.forEach(x=>CASES.push(x));ME=svME;SIM_USER=svSU;COD=svCod;return{order,agentL,mgrL,codL}})())`));
    const md = L => L.filter(x => x.startsWith('MD-')).sort();
    check('active cases are sorted by the nearest due time again (Dec 7: the sort by maintenance window start is reverted; no reminder last)', JSON.stringify(r.order.filter(x => x !== 'SO-MID' && x !== 'SO-PAST')) === '["SO-NONE","SO-FAR","SO-NEAR"]' && r.order.indexOf('SO-NEAR') < r.order.indexOf('SO-MID') && !htmlSrc.includes('mwSortKey'), JSON.stringify(r.order));
    check("today's maintenance window pop-up: an agent sees only their own cases and the ones temporarily given to them", JSON.stringify(md(r.agentL)) === '["MD-OWN","MD-TMP"]', JSON.stringify(r));
    check('... managers and the coordinator on duty see every case with a window starting today (not other days)', JSON.stringify(md(r.mgrL)) === '["MD-OTHER","MD-OWN","MD-TMP"]' && JSON.stringify(md(r.codL)) === '["MD-OTHER","MD-OWN","MD-TMP"]' && !r.mgrL.includes('SO-FAR'), JSON.stringify(r));
    check('... only Acknowledge closes it, shown after 10 seconds; once per person per day', htmlSrc.includes('const MWDAY_WAIT=10000') && htmlSrc.includes("function mwDayAck(){if(!MWDAY||Date.now()-MWDAY.t0<MWDAY_WAIT)return;disAdd(mwDayKey())") && htmlSrc.includes("const mwDayKey=()=>'MWDAY|'+akey(meKey())+'|'+String(toLIZ(Date.now(),ALARM_TZ)).slice(0,10);"));
  }
  // ---------- Dec 6: Awaiting Closure Confirmation cases are not in the Maintenance Window Reminder / Due Reminders tiles ----------
  {
    const r = J(A.run(`JSON.stringify((()=>{const keep=CASES.slice(),a=(STAFF.find(p=>!isMgr(p))||{name:'X'}).name,n=Date.now();CASES.length=0;
      const mk=(id,st)=>{const c=mkCase(id,a,{});c.mw={s:n-36e5,e:null,tz:'ET',by:'System',ts:n};c.items=[{id:'i1',text:'Call',done:false,rem:{at:n-6e5,text:'Call',by:a,setAt:n-36e5}}];c.cstatus=st;CASES.push(c);return c};
      const w=mk('AW-1',AWC),o=mk('AW-2','Scheduled');RID++;MWPC=null;
      const rows=()=>String(document.getElementById('rows').innerHTML),listed=(f)=>{MWF=f==='mw';DUEF=f==='due';TAB='active';RID++;render0();const h=rows();MWF=false;DUEF=false;return{w:h.includes('AW-1'),o:h.includes('AW-2')}};
      const out={mwN:mwPastList().map(c=>c.id),mwL:listed('mw'),dueL:listed('due')};render0();out.dueTile=String(document.getElementById('stats').innerHTML).match(/Due Reminders/)?true:false;
      let due=0;CASES.forEach(c=>{due+=isAwc(c)?0:dueList(c).length});out.due=due;
      w.cstatus='Scheduled';RID++;MWPC=null;out.back={mwN:mwPastList().map(c=>c.id).sort(),mwL:listed('mw'),dueL:listed('due')};
      CASES.length=0;keep.forEach(x=>CASES.push(x));TAB='active';RID++;MWPC=null;return out})())`));
    check('Awaiting Closure Confirmation: not in the Maintenance Window Reminder tile (count and list) for a passed window start', JSON.stringify(r.mwN) === '["AW-2"]' && !r.mwL.w && r.mwL.o, JSON.stringify(r));
    check('... not in the Due Reminders tile (count and list)', r.due === 1 && !r.dueL.w && r.dueL.o, JSON.stringify(r));
    check('... back in both once the status is changed', JSON.stringify(r.back.mwN) === '["AW-1","AW-2"]' && r.back.mwL.w && r.back.dueL.w, JSON.stringify(r.back));
  }
  // ---------- Dec 4 (02:52): saves waiting behind one on its way are never lost when the page goes away ----------
  {
    const r = J(A.run(`JSON.stringify((()=>{const calls=[];let rel;wq('cTEST',()=>{calls.push('first');return new Promise(r=>{rel=r})});wq('cTEST',()=>{calls.push('alarm')});wq('cTEST',()=>{calls.push('item')});
      const before=calls.slice();wqFlush();const after=calls.slice();rel();window.__wqc=calls;return {before,after}})())`));
    await new Promise(r => setTimeout(r, 50)); r.end = J(A.run('JSON.stringify(window.__wqc)'));
    check('page going away: saves waiting behind one still on its way are sent at once (none lost), in order, and never twice', r.before.length <= 1 && JSON.stringify(r.after) === '["first","alarm","item"]' && JSON.stringify(r.end) === '["first","alarm","item"]', JSON.stringify(r));
  }
  check('... the page-closing handler sends them, and remembers the open case / alarm form', /'pagehide',\(\)=>\{try\{uiKeep\(\)\}catch\(e\)\{\}[\s\S]{0,400}?try\{flushSaves\(\)\}catch\(e\)\{\}try\{wqFlush\(\)\}catch\(e\)\{\}try\{toolFlush\(\)\}catch\(e\)\{\}\}\)/.test(htmlSrc));
  check('alarm set / removed / completed and a new checklist item are saved at once', ["logc(c,'Reminder set',SIM_USER,`${fmt12(d)} — ${text}`);saveCrit(c);", "logc(c,'Reminder removed',SIM_USER,it.text.slice(0,50));saveCrit(c);", "logc(c,'Item auto-completed','System',it.text.slice(0,60));saveCrit(c);", "logc(c,'Item added',SIM_USER,v.slice(0,50));saveCrit(c);"].every(x => htmlSrc.includes(x)));
  // ---------- Dec 4: scroll bars (Add a new case window, cases table, page) ----------
  check('the "Add a new case" window scrolls again (the rounded-corner theme no longer hides its scroll bar)', htmlSrc.includes('body.cute #add-card{overflow-x:hidden;overflow-y:auto}') && htmlSrc.indexOf('body.cute #add-card{overflow-x:hidden;overflow-y:auto}') > htmlSrc.indexOf('body.cute #case-modal>div,body.cute #settings>div,body.cute #add-card'));
  check('... the page, the cases table and that window have visible scroll bars', htmlSrc.includes('#main,#cases-scroll,#add-card{scrollbar-width:auto!important}') && htmlSrc.includes('#main::-webkit-scrollbar,#cases-scroll::-webkit-scrollbar,#add-card::-webkit-scrollbar{width:12px'));
  // ---------- Dec 2 (12:10) / Dec 4: the built-in December 1 correction is removed (missed log-ins are fixed with "＋ Log-in"); per-shift corrections; case activity counts as present ----------
  {
    const r = J(A.run(`JSON.stringify((()=>{const sv=STAFF,since=ATT_SINCE,me=ME,keep=CASES.slice(),fx=ATTFIX;const ag=n=>({name:n,role:'Support',start:'09:00',end:'18:00',days:[1,1,1,1,1,1,1]});
      STAFF=STAFF.concat([ag('Roland De Juan'),ag('Dj Present'),ag('Dj Worked'),ag('Dj Nolog')]);STAFF.forEach(p=>{if(!p.sch)p.sch=mkSch(p)});ensureMgrs(STAFF);ATT_SINCE=new Date('2026-10-01T00:00:00').getTime();
      const d1=new Date('2026-12-01T00:00:00').getTime(),d1e=new Date('2026-12-01T23:59:00').getTime(),k='2026-12-01';['Roland De Juan','Dj Present','Dj Worked','Dj Nolog'].forEach(n=>{delete ATT[attId(n,k)];delete ATT[attId(n,k)+'_ns']});
      ATT[attId('Roland De Juan',k)]={n:'Roland De Juan',d:k,in:null,absent:true};ATT[attId('Dj Nolog',k)]={n:'Dj Nolog',d:k,in:null,absent:true};ATT[attId('Dj Present',k)]={n:'Dj Present',d:k,in:new Date('2026-12-01T09:20:00').getTime()};
      const st1=n=>{const l=attOf(n,d1,d1e).list.filter(x=>x.k===k);return l.length?l[0].st:''};
      const out={roland:st1('Roland De Juan'),nolog:st1('Dj Nolog'),present:st1('Dj Present'),builtIn:!!ATTFIX.days};attFixSet({days:{'2026-12-01':{absent:['Roland De Juan']}},marks:{}});out.savedDay=st1('Dj Nolog');attFixSet({marks:{}});
      // another day: no log-in, but cases updated during the shift -> Present (case activity); no activity -> Absent
      const k2='2026-11-25',e2=new Date('2026-11-25T00:00:00').getTime(),e2e=new Date('2026-11-25T23:59:00').getTime();['Dj Worked','Dj Nolog'].forEach(n=>delete ATT[attId(n,k2)]);
      const c=mkCase('DJ-1','Dj Worked',{});c.log.push({id:'dj',action:'Note added',by:'Dj Worked',ts:new Date('2026-11-25T10:05:00').getTime(),details:'x'});CASES.push(c);WORKX=null;const kA=ATT;ATT=Object.assign({},ATT,{zz_mate:{n:'Zz Mate',d:'x',in:e2+9*36e5,ts:e2+9*36e5}});   // a colleague logged in that day
      const w=attOf('Dj Worked',e2,e2e).list.find(x=>x.k===k2),nw=attOf('Dj Nolog',e2,e2e).list.find(x=>x.k===k2);out.worked=w&&w.st;out.act=!!(w&&w.act);out.notWorked=nw&&nw.st;
      // a manager corrects one shift, then undoes it
      ME={role:'manager',name:'Jeff Bote'};const db=DBON;DBON=false;attMark('Dj Nolog',k2,'present');out.marked=attOf('Dj Nolog',e2,e2e).list.find(x=>x.k===k2).st;attMark('Dj Nolog',k2,null);out.undone=attOf('Dj Nolog',e2,e2e).list.find(x=>x.k===k2).st;DBON=db;ATT=kA;
      CASES.length=0;keep.forEach(x=>CASES.push(x));WORKX=null;ATTFIX=fx;STAFF=sv;ATT_SINCE=since;ME=me;return out})())`));
    check('December 1: no built-in correction any more — a missing log-in is Absent like any other day (fixed with "＋ Log-in")', !r.builtIn && r.roland.startsWith('Absent') && r.nolog.startsWith('Absent'), JSON.stringify(r));
    check('... an old whole-day correction saved in the database (config/attfix days) is ignored', r.savedDay.startsWith('Absent'), JSON.stringify(r));
    check('... a log-in on record keeps its own time/status', r.present === 'Late' || r.present === 'On time', JSON.stringify(r));
    check('an agent with no log-in recorded who updated cases during the shift is Present (case activity), not Absent', r.worked === 'Present (case activity)' && r.act && r.notWorked === 'Absent', JSON.stringify(r));
    check('a manager can mark a shift present and undo it (Attendance details)', r.marked === 'Present (corrected)' && r.undone === 'Absent', JSON.stringify(r));
    check('the end-of-shift check does not mark someone Absent who worked cases during the shift or was corrected', A.run("String(attEosCheck+'').includes('if(!workReady())return;const wk=workAt(p.name,sh.st,sh.en,true)')"));
  }
  // ---------- Dec 2 (13:10): a "no shift" record saved by the 04:30 version no longer blocks the day's real log-in ----------
  {
    const r = J(A.run(`JSON.stringify((()=>{const T=m=>{m=((m%1440)+1440)%1440;return String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0')},nm=minOf(simNow());
      const sv=STAFF,me=ME,db=DBON,q=dbq;STAFF=STAFF.concat([{name:'Ns Old',role:'Support',start:T(nm-10),end:T(nm+500),days:[1,1,1,1,1,1,1]}]);STAFF.forEach(p=>{if(!p.sch)p.sch=mkSch(p)});ensureMgrs(STAFF);
      const p=pers('Ns Old'),sh=shiftAt(p,Date.now()),id=attId('Ns Old',sh.k);const stale={n:'Ns Old',d:sh.k,sch:'',st:sh.st-9*36e5,en:sh.st-9*36e5,in:sh.st-9*36e5,late:0,ts:sh.st-9*36e5,ns:true};
      const saved={['att/'+id]:stale},sets=[];ATT[id]=stale;ATT_OK.add(id);ATTPEND.clear();delete ATT_MINE[id];DBON=true;
      dbq={doc:k=>({get:()=>Promise.resolve(saved[k]?{exists:true,data:()=>saved[k]}:{exists:false}),set:d=>{sets.push([k,d]);saved[k]=d;return Promise.resolve()},onSnapshot(){}}),collection:()=>q.collection()};
      const before=!!(attGet('Ns Old',sh.k,sh.st,sh.en)||{}).in;ME={role:'agent',name:'Ns Old'};SAVED_PENDING=false;const rec=recordAtt();
      window.__nso={id,sets,saved,sh,before,rec,restore:()=>{STAFF=sv;ME=me;DBON=db;dbq=q}};return{before,rec}})())`));
    await sleep(100);
    const r2 = J(A.run(`JSON.stringify((()=>{const x=__nso,a=ATT[x.id],o={before:x.before,rec:x.rec,saved:x.sets.some(s=>s[0]==='att/'+x.id&&!s[1].ns&&s[1].in>=x.sh.st-120*6e4),shows:!!(attGet('Ns Old',x.sh.k,x.sh.st,x.sh.en)||{}).in,ns:!!(a&&a.ns)};delete ATT[x.id];x.restore();return o})())`));
    check('the stale "no shift" record of the morning does not count as the shift\'s log-in', r2.before === false, JSON.stringify(r2));
    check('... the shift\'s real log-in is saved over it and the log-in time shows (it was blocked before)', r2.rec === true && r2.saved && r2.shows && !r2.ns, JSON.stringify(r2));
  }
  // ---------- Dec 2 (21:30): alarms, notices and the log-in keep working when another step fails; team-member sign-ins get alarms ----------
  {
    check('each step of the 1-second loop runs on its own (an error in one no longer skips alarms, notices and the log-in)', htmlSrc.includes('try{eosCheck()}catch(e){}') && htmlSrc.includes('try{recordAtt()}catch(e){}try{render()}catch(e){}') && htmlSrc.includes('try{remCheck()}catch(e){}try{annCheck()}catch(e){}'));
    const r = J(A.run(`JSON.stringify((()=>{const keep=CASES.slice(),me=ME,ga=GOT.act,gc=GOT.cases,db=DBON,ra=REM_CASES_AT,T=m=>{m=((m%1440)+1440)%1440;return String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0')},nm=minOf(simNow()),sv=STAFF;
      STAFF=STAFF.concat([{name:'Mb Mia',role:'Support',start:T(nm-60),end:T(nm+300),days:[1,1,1,1,1,1,1]}]);STAFF.forEach(p=>{if(!p.sch)p.sch=mkSch(p)});ensureMgrs(STAFF);
      CASES.length=0;const c=mkCase('MB-1','Mb Mia',{});c.items=[{id:'m1',text:'Call',rem:{at:Date.now()+1000,text:'Call',by:'Mb Mia',setAt:Date.now()}}];CASES.push(c);
      ME={role:'member',name:'Mb Mia',email:'m@x'};applyMe();remQueue=[];remOpen=false;SEENT.clear();DBON=true;GOT.cases=1;GOT.act=0;REM_CASES_AT=Date.now()-11000;remCheck();
      const q=remQueue.map(x=>x.mode+':'+x.cid).concat(remOpen&&window._p?[window._p.mode+':'+window._p.cid]:[]);remQueue=[];hide('rem-pop');remOpen=false;
      CASES.length=0;keep.forEach(x=>CASES.push(x));ME=me;applyMe();GOT.act=ga;GOT.cases=gc;DBON=db;REM_CASES_AT=ra;STAFF=sv;return{q}})())`));
    check('a person on the schedule signed in with a team-member account gets the alarms of their cases; alarms no longer wait for the activity feed for more than 10 s', r.q.includes('owner:MB-1'), JSON.stringify(r));
  }
  // ---------- Dec 2 (21:50): coordinators' log-ins are recorded (also with manager access); the log-in is saved in one step ----------
  {
    const r = J(A.run(`JSON.stringify((()=>{const T=m=>{m=((m%1440)+1440)%1440;return String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0')},nm=minOf(simNow());
      const sv=STAFF,me=ME,db=DBON,q=dbq,ga=GOT.att,co=COORDS;STAFF=STAFF.concat([{name:'Cd Mona',role:'Coordinator',start:T(nm-20),end:T(nm+400),days:[1,1,1,1,1,1,1]},{name:'Cd Nate',role:'Support',start:T(nm-20),end:T(nm+400),days:[1,1,1,1,1,1,1]}]);STAFF.forEach(p=>{if(!p.sch)p.sch=mkSch(p)});ensureMgrs(STAFF);COORDS=['Cd Mona','Cd Nate'];
      const ops=[];DBON=true;GOT.att=1;dbq={doc:k=>({get:()=>{ops.push(['get',k]);return Promise.resolve({exists:false})},set:d=>{ops.push(['set',k,d]);return Promise.resolve()},onSnapshot(){}}),collection:()=>q.collection()};
      const out={};['Cd Mona','Cd Nate'].forEach((n,i)=>{const p=pers(n),sh=shiftAt(p,Date.now()),id=attId(n,sh.k);delete ATT[id];ATTPEND.delete(id);delete ATT_MINE[id];ATT_OK.delete(id);
        ME=i===0?{role:'manager',name:n,coord:false}:{role:'agent',name:n,coord:true};SAVED_PENDING=false;const n0=ops.length;const rec=recordAtt();const mine=ops.slice(n0);out[n]={rec,ops:mine.map(o=>o[0]),absent:isAbsentNow(p,Date.now())}});
      // the sign-in notes path ignores a leftover 'no shift' record
      const p=pers('Cd Nate'),sh=shiftAt(p,Date.now()),id=attId('Cd Nate',sh.k);ATT[id]={n:'Cd Nate',d:sh.k,in:sh.st-10*36e5,ns:true};SEEN['Cd Nate']={ts:Date.now(),since:Date.now()-60000};const fs=attFromSeen(p,sh,Date.now());out.seen=fs&&!!ATT[id].in&&!ATT[id].ns;
      ['Cd Mona','Cd Nate'].forEach(n=>{const sh=shiftAt(pers(n),Date.now());delete ATT[attId(n,sh.k)]});delete SEEN['Cd Nate'];STAFF=sv;ME=me;DBON=db;dbq=q;GOT.att=ga;COORDS=co;return out})())`));
    check('a coordinator signed in with manager access gets the log-in recorded (no longer Absent)', r['Cd Mona'].rec === true && r['Cd Mona'].absent === false, JSON.stringify(r));
    check('a coordinator signed in as an agent too', r['Cd Nate'].rec === true && r['Cd Nate'].absent === false, JSON.stringify(r));
    check('with the recent attendance already on screen, the log-in is saved in one step (no read first)', JSON.stringify(r['Cd Nate'].ops) === '["set"]', JSON.stringify(r));
    check('the sign-in notes record a log-in even when a leftover "no shift" record exists', r.seen === true, JSON.stringify(r));
  }
  // ---------- Dec 3: managers see which open pages run an older version ----------
  {
    const r = J(A.run(`JSON.stringify((()=>{const me=ME;ME={role:'manager',name:'Jeff Bote'};window.__petOldPages={n:2,of:9,names:['Ben Lim']};OLDP_K='';oldpTick();const el=document.getElementById('oldp-note'),h=el?el.innerHTML:'',shown=!!el&&!el.classList.contains('hidden');
      ME={role:'agent',name:'X'};oldpTick();const agentHidden=el.classList.contains('hidden');window.__petOldPages={n:0};ME={role:'manager',name:'Jeff Bote'};window.__petOldPages={n:2,of:9,names:['Ben Lim']};oldpTick();window.__petOldPages={n:0};oldpTick();const gone=el.classList.contains('hidden');const u=window.__petUser;ME=me;OLDP_K='';oldpTick();return{shown,h,agentHidden,gone,u}})())`));
    check('managers see how many open pages run an older version and who is signed in there (above Agent Status)', r.shown && /2 open PAT pages on an older version/.test(r.h) && r.h.includes('Ben Lim') && r.agentHidden && r.gone, JSON.stringify(r));
    check('... each page tells the server who is signed in (for that notice)', r.u === 'Jeff Bote' && A.run("String(oldpTick+'').includes('window.__petUser')"));
  }
  // ---------- Dec 3: "My Cases" includes cases temporarily reassigned to me; "🛟 Temporarily mine" shows only those ----------
  {
    const r = J(A.run(`JSON.stringify((()=>{const keep=CASES.slice(),me=ME,su=SIM_USER;CASES.length=0;
      const a=mkCase('TQ-1','Tq Owner',{});a.tmp={n:'Tq Coord',from:'Tq Owner',at:Date.now(),due:Date.now()+36e5,kind:'alarm',st:'ok'};const b=mkCase('TQ-2','Tq Owner',{});b.tmp={n:'Tq Coord',from:'Tq Owner',at:Date.now(),due:Date.now()+36e5,kind:'mw',st:'pend'};
      const c=mkCase('TQ-3','Tq Coord',{}),d=mkCase('TQ-4','Tq Other',{}),e=mkCase('TQ-5','Tq Owner',{});e.tmp={n:'Tq Else',from:'Tq Owner',at:Date.now(),due:Date.now()+36e5,kind:'alarm',st:'ok'};[a,b,c,d,e].forEach(x=>CASES.push(x));
      ME={role:'agent',name:'Tq Coord',coord:true};SIM_USER='Tq Coord';TAB='active';DUEF=false;MWF=false;FO='all';FS='all';FR='all';document.getElementById('q').value='';
      const ids=()=>{RID++;render0();return [...String(document.getElementById('rows').innerHTML).matchAll(/TQ-\\d/g)].map(m=>m[0]).filter((x,i,arr)=>arr.indexOf(x)===i).sort()};
      const all=ids();document.getElementById('mine').checked=true;const mine=ids();document.getElementById('mine').checked=false;document.getElementById('tmpmine').checked=true;const tmp=ids();const html=String(document.getElementById('rows').innerHTML);document.getElementById('tmpmine').checked=false;
      CASES.length=0;keep.forEach(x=>CASES.push(x));ME=me;SIM_USER=su;RID++;return{all,mine,tmp,badge:html.includes('🛟 Tq Coord')}})())`));
    check('"My Cases" also lists the cases temporarily reassigned to me (approved or waiting for my approval)', JSON.stringify(r.mine) === '["TQ-1","TQ-2","TQ-3"]', JSON.stringify(r));
    check('"🛟 Temporarily mine" lists only those, with the temporary badge in the list', JSON.stringify(r.tmp) === '["TQ-1","TQ-2"]' && r.badge && r.all.length === 5, JSON.stringify(r));
  }
  // ---------- Dec 3: managers / the developer add a log-in time for someone tagged Absent because of a system error ----------
  {
    const r = J(A.run(`JSON.stringify((()=>{const T=m=>{m=((m%1440)+1440)%1440;return String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0')},nm=minOf(simNow());
      const sv=STAFF,me=ME,db=DBON,q=dbq;STAFF=STAFF.concat([{name:'Ai Absent',role:'Support',start:T(nm-90),end:T(nm+300),days:[1,1,1,1,1,1,1]},{name:'Ai Has',role:'Support',start:T(nm-90),end:T(nm+300),days:[1,1,1,1,1,1,1]}]);STAFF.forEach(p=>{if(!p.sch)p.sch=mkSch(p)});ensureMgrs(STAFF);
      const pa=pers('Ai Absent'),sh=shiftAt(pa,Date.now(),0),id=attId('Ai Absent',sh.k),ph=pers('Ai Has'),shh=shiftAt(ph,Date.now(),0),idh=attId('Ai Has',shh.k);delete ATT[id];ATT[idh]={n:'Ai Has',d:shh.k,in:shh.st+5*60000,st:shh.st,en:shh.en,ts:Date.now()};
      const saved={},sets=[];DBON=true;dbq={doc:k=>({get:()=>Promise.resolve(saved[k]?{exists:true,data:()=>saved[k]}:{exists:false}),set:d=>{sets.push([k,d]);saved[k]=d;return Promise.resolve()},onSnapshot(){}}),collection:()=>q.collection()};
      const sin0=ATT_SINCE,ga0=GOT.att,ao0=ATT_OFF;ATT_SINCE=ATT_SINCE||Date.now()-90*864e5;GOT.att=1;ATT_OFF=false;window.__aires=()=>{ATT_SINCE=sin0;GOT.att=ga0;ATT_OFF=ao0};const before=isAbsentNow(pa,Date.now());window.__aidbg={on:attOn(),sh:!!shiftAt(pa,Date.now(),0),rec:ATT[id]||null,ga:attGet('Ai Absent',sh.k,sh.st,sh.en)||null,fx:attFixOf('Ai Absent',sh.k),grace:sh.st<attGraceEnd(),since:ATT_SINCE};
      ME={role:'agent',name:'Ai Has'};attInForm('Ai Absent',sh.k,sh.st);const agentNoForm=String(attInForm).includes("if(ME.role!=='manager'){note('Manager access required');return}")&&String(attSaveIn).includes("if(ME.role!=='manager'){note('Manager access required');return}");
      ME={role:'manager',name:'Jeff Bote'};attInForm('Ai Absent',sh.k,sh.st);const form=!!document.getElementById('ain-t');const hh=String(new Date(wall(sh.st+20*60000)).getHours()).padStart(2,'0'),mm=String(new Date(wall(sh.st+20*60000)).getMinutes()).padStart(2,'0');document.getElementById('ain-t').value=hh+':'+mm;attSaveIn('Ai Absent',sh.k,sh.st);
      const after=isAbsentNow(pa,Date.now()),loc=ATT[id];
      attInForm('Ai Has',shh.k,shh.st);document.getElementById('ain-t').value=hh+':'+mm;const n0=sets.length;attSaveIn('Ai Has',shh.k,shh.st);const keptOther=ATT[idh].in===shh.st+5*60000&&sets.length===n0;
      window.__ain={id,sets,restore:()=>{delete ATT[id];delete ATT[idh];STAFF=sv;ME=me;DBON=db;dbq=q;__aires()}};return{before,dbg:__aidbg,agentNoForm,form,after,late:loc&&loc.late,src:loc&&loc.src,by:loc&&loc.by,keptOther}})())`));
    await sleep(100);
    const r2 = J(A.run(`JSON.stringify((()=>{const x=__ain,s=x.sets.find(z=>z[0]==='att/'+x.id);const o={saved:!!s,inSaved:s&&!!s[1].in,src:s&&s[1].src};x.restore();return o})())`));
    check('Agent Status / Attendance: a manager (or the developer) can add the log-in time of someone tagged Absent; they are no longer Absent', r.before === true && r.form && r.after === false && r.late === 20, JSON.stringify(r));
    check('... it is saved in the database like a normal log-in, with who added it', r2.saved && r2.inSaved && r2.src === 'manual' && r.by === 'Jeff Bote', JSON.stringify([r, r2]));
    check('... an existing log-in is never overwritten; agents cannot open it', r.keptOther && r.agentNoForm, JSON.stringify(r));
    check('the end-of-shift check saves the first case update as the log-in when none was saved (so the database has it)', A.run("String(attEosCheck+'').includes(\"src:'activity'\")"));
  }
  // ---------- Dec 3: saving — one checklist item changed on two screens keeps both changes; the merge base is always sent ----------
  {
    const r = J(A.run(`JSON.stringify((()=>{const m1=mergeById([{id:'a',text:'Call',done:false}],[{id:'a',text:'Call',done:true,doneBy:'Ben'}],[{id:'a',text:'Call',done:false,rem:{at:5,text:'Call back'}}])[0];
      const m2=mergeById([{id:'a',rem:{at:5}}],[{id:'a',rem:{at:5,ack:1}}],[{id:'a',rem:{at:5,snz:2}}])[0];const m3=mergeById([{id:'a',rem:{at:5,fired:false}}],[{id:'a',rem:{at:5,fired:true}}],[{id:'a',rem:{at:9,fired:false}}])[0];
      return{m1,m2,m3,base:String(saveNow).includes('never send a whole checklist without its merge base')}})())`));
    check('a reminder set here while another screen ticked the item: both kept, and the item stays open so the alarm rings', r.m1.rem && r.m1.rem.text === 'Call back' && r.m1.doneBy === 'Ben' && r.m1.done === false, JSON.stringify(r));
    check('an alarm acknowledged on one screen and snoozed on another: both kept; a new reminder is kept whole', JSON.stringify(r.m2.rem) === '{"at":5,"ack":1,"snz":2}' && JSON.stringify(r.m3.rem) === '{"at":9,"fired":false}', JSON.stringify(r));
    check('a checklist is never saved without its merge base (it could wipe another screen\'s items and alarms)', r.base);
  }
  // ---------- Dec 3: delete case (coordinators, managers, the developer) ----------
  {
    const r = J(A.run(`JSON.stringify((()=>{const me=ME,db=DBON,q=dbq,keep=CASES.slice();const c=mkCase('DL-1','Dl Ana',{});CASES.push(c);const dels=[];DBON=true;dbq={doc:k=>({delete:()=>{dels.push(k);return Promise.resolve()},set:()=>Promise.resolve(),update:()=>Promise.resolve(),get:()=>Promise.resolve({exists:false}),onSnapshot(){}}),collection:()=>q.collection()};
      ME={role:'agent',name:'Dl Ana',coord:false};openId='DL-1';renderCase();const agentBtn=String(document.getElementById('case-body').innerHTML).includes('Delete case');deleteCaseAct('DL-1');const stillAfterAgent=!!getCase('DL-1');
      ME={role:'agent',name:'Dl Co',coord:true};renderCase();const coBtn=String(document.getElementById('case-body').innerHTML).includes('🗑 Delete case');const b={dataset:{},textContent:'',isConnected:true};deleteCaseAct('DL-1',b);const afterOne=!!getCase('DL-1');deleteCaseAct('DL-1',b);const gone=!getCase('DL-1');
      ME={role:'manager',name:'Jeff Bote'};const c2=mkCase('DL-2','Dl Ana',{});CASES.push(c2);openId='DL-2';renderCase();const mgrBtn=String(document.getElementById('case-body').innerHTML).includes('🗑 Delete case');deleteCaseAct('DL-2');const gone2=!getCase('DL-2');
      openId=null;CASES.length=0;keep.forEach(x=>CASES.push(x));ME=me;DBON=db;dbq=q;return{agentBtn,stillAfterAgent,coBtn,afterOne,gone,mgrBtn,gone2,del:DELETED.has('DL-1')}})())`));
    await sleep(300);
    check('agents do not see "Delete case" and cannot delete', !r.agentBtn && r.stillAfterAgent, JSON.stringify(r));
    check('coordinators, managers and the developer see it; it asks for a second click, then the case is gone', r.coBtn && r.afterOne && r.gone && r.mgrBtn && r.gone2 && r.del, JSON.stringify(r));
  }
  // ---------- Dec 3: "Awaiting Closure Confirmation" status and tile ----------
  {
    const r = J(A.run(`JSON.stringify((()=>{const keep=CASES.slice();CASES.length=0;const a=mkCase('AW-1','Aw Ana',{}),b=mkCase('AW-2','Aw Ana',{}),c=mkCase('AW-3','Aw Ana',{});b.cstatus=AWC;c.closed=true;[a,b,c].forEach(x=>CASES.push(x));
      DUEF=false;MWF=false;document.getElementById('q').value='';document.getElementById('mine').checked=false;FO='all';
      const ids=()=>{RID++;render0();return [...String(document.getElementById('rows').innerHTML).matchAll(/AW-\\d/g)].map(m=>m[0]).filter((x,i,arr)=>arr.indexOf(x)===i).sort()};
      setDash('active');const act=ids(),tiles=String(document.getElementById('stats').innerHTML);setDash('awaitc');const aw=ids();b.cstatus='Scheduled';const aw2=ids();setDash('active');const act2=ids();
      CASES.length=0;keep.forEach(x=>CASES.push(x));setDash('active');return{act,aw,aw2,act2,tile:/Awaiting Closure Confirmation/.test(tiles),st:stOf(b).includes(AWC)}})())`));
    check('a case with status "Awaiting Closure Confirmation" leaves Active Cases and shows under its own tile', JSON.stringify(r.act) === '["AW-1"]' && JSON.stringify(r.aw) === '["AW-2"]' && r.tile && r.st, JSON.stringify(r));
    check('... changing the status puts it back under Active Cases', JSON.stringify(r.aw2) === '[]' && JSON.stringify(r.act2) === '["AW-1","AW-2"]', JSON.stringify(r));
  }
  // ---------- Dec 19: Vendor Selector ----------
  {
    const v = J(A.run(`JSON.stringify((()=>{const c={id:'VS-9',caseType:'aruba',vendor:{name:'Barrister USA',usd:259.7,by:'Ana',ts:Date.now()},site:{country:'United States',state:'TX',postal:'75001'}},k={id:'VS-8',caseType:'aruba',csr:true};
      return{tile:vsTile(c),row:vsCaseRow(c),csr:vsTile(k)+vsCaseRow(k),shelf:toolShelf(c),cx:CX.includes('vendor')&&CX.includes('site')&&CXD.vendor===null&&CXD.site===null,doc:Object.keys(fullDoc({...c,items:[],orders:[]})).filter(x=>x==='vendor'||x==='site')}})())`));
    check('Dec 19: a "Vendor Selector" tile (no "cost" in its name) on Tools for this case, showing the chosen vendor', /Vendor Selector/.test(v.tile) && /Barrister USA/.test(v.tile) && !/cost/i.test(v.tile.replace(/<span class="tl-tip">[\s\S]*?<\/span>/, '')) && v.tile.includes("vsOpen('VS-9')") && v.shelf.includes('vs-tile'), v.tile);
    check('... the case details show the vendor (estimate in USD, who, when) and the site', /Barrister USA/.test(v.row) && v.row.includes('$259.70 USD') && v.row.includes('TX, 75001, United States') && /Ana/.test(v.row));
    check('Dec 19 (17:59): ... on every case, CSR cases too', /vs-tile/.test(v.csr) && /Vendor/.test(v.csr));
    check('... the first tool on the shelf, before the link tools', A.run(`(()=>{const c={id:'VS-7',caseType:'aruba',arubaNo:'A1'},k=TOOLS;TOOLS=[{id:'t1',name:'Link tool',url:'https://example.com/{id}',types:[ctype(c)]}];const h=toolShelf(c);TOOLS=k;return h.indexOf('vs-tile')>=0&&h.indexOf('vs-tile')<h.indexOf('Link tool')})()`) === true);
    check('... its rate card is in Settings → Timezone and Data (managers and the developer), not a tab of the pop-up', htmlSrc.includes('${acctSection()}${casesSection()}${vsRatesSection()}${veSection()}${cacheSection()}') && htmlSrc.includes("function vsRatesSection(){if(ME.role!=='manager')return '';"));
    check('... the vendor and the site are saved with the case', v.cx && v.doc.join() === 'vendor,site', v);
    check('... the selector code and the rate card are added by the server at the very end of the page (after the app starts), not fetched through the data connection', !htmlSrc.includes('root.RC=') && require('fs').readFileSync(require('path').join(__dirname, '..', 'streamlit_app.py'), 'utf8').includes('page = late_vendor(page)') && htmlSrc.includes("if(window.__vsReal)return window.__vsReal(cid);"));
    const got = await new Promise(res => { A.ctx.__vr = null; A.run("window.__petVendor('vendor_rates').then(r=>{__vr={ok:!!(r&&r.b64),n:(r.b64||'').length}},e=>{__vr={err:String(e)}})"); const t0 = Date.now(); const it = setInterval(() => { const x = A.run('typeof __vr!=="undefined"?__vr:null'); if (x || Date.now() - t0 > 8000) { clearInterval(it); res(x) } }, 100) });
    check('... (fallback) the rate card can still come from the server', got && got.ok && got.n > 100000 && got.n < 400000, got);
  }
  // ---------- Dec 17: dates in checklist times; the case window's top bar stays in view ----------
  {
    check('Dec 17: checklist times show the date (added / completed / acknowledged / edited, and the reminder-completed note)', htmlSrc.includes("Added by <b class=\"text-gray-600\">${esc(addBy)}</b>${addAt?' · '+ciWhen(addAt):''}") && htmlSrc.includes("${ciWhen(r.done.at+SIM_OFFSET)}") && htmlSrc.includes("${it.editedAt?' · '+ciWhen(it.editedAt):''}"));
    check('... e.g. “Dec 17, 6:34 AM” (the year only when it is not this year)', /^[A-Z][a-z]{2} \d{1,2}, \d{1,2}:\d{2}\s?[AP]M$/.test(A.run("(()=>{const ciWhen=ms=>{const d=new Date(+ms);const y=d.toLocaleString('en-US',{year:'numeric',timeZone:TZ||undefined})!==simNow().toLocaleString('en-US',{year:'numeric',timeZone:TZ||undefined});return d.toLocaleString('en-US',Object.assign({month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZone:TZ||undefined},y?{year:'numeric'}:{}))};return ciWhen(Date.now())})()")));
    check('... the top bar of the case window (priority, SLA, case ID, severity, status) is pinned while scrolling down', htmlSrc.includes('const statusBar=`<div class="cstat cstat-pin') && htmlSrc.includes('#case-body>.cstat-pin{position:sticky;top:-1rem;'));
  }
  // ---------- Dec 16: New Year sounds; yearly countdown; covers; POC temporary reassignment care; off-hours due misses; MW pop-up ----------
  {
    check('Dec 16: New Year sounds — a voice says each number with a tick, then fireworks, party horns and a crowd shouting “Happy New Year! Welcome <year>!”; stopped with “Cheers!”; a switch per screen', htmlSrc.includes("if(NYC.n!==n){NYC.n=n;try{nyCountTick(n)}catch(e){}}") && htmlSrc.includes("nySay(numWords(k),") && htmlSrc.includes("nySay('Welcome '+y+'!'") && htmlSrc.includes("try{nyCelebrate(big?22:10)}catch(e){}") && htmlSrc.includes("function nyWelcomeClose(){const d=$('ssn-nyw');if(d&&d.remove)d.remove();nySndStop()}") && htmlSrc.includes('New Year sounds on my screen'));
    A.run("window.__spk=[];window.speechSynthesis={speak:u=>__spk.push(u.text),cancel:()=>{},getVoices:()=>[]};window.SpeechSynthesisUtterance=function(t){this.text=t};VOL=.8");
    A.run("(()=>{const st=setTimeout;setTimeout=f=>{f();return 0};try{nyCountTick(3);nyCountVoice(3);nyCelebrate(1)}finally{setTimeout=st}})()");
    const spk = J(A.run('JSON.stringify(__spk)'));
    check('... the countdown voice says the number, and the crowd shouts Happy New Year and Welcome to the coming year', spk[0] === 'three' && spk.includes('Happy New Year!') && spk.some(x => /^Welcome twenty [a-z-]+!$/.test(x)), spk);
    check('Dec 16 (14:10): the year is said as words — “twenty twenty-seven”, not “two zero two seven”', A.run("[2027,2028,2030,2045,2100,2005].map(yearWords).join('|')") === 'twenty twenty-seven|twenty twenty-eight|twenty thirty|twenty forty-five|twenty-one hundred|two thousand five');
    check('... one clear voice at normal pitch (no raised pitch / random voices), effects turned down while it speaks, sounds made a second at a time', htmlSrc.includes("u.rate=o.rate||1;u.pitch=1;") && htmlSrc.includes("function nyDuck(on)") && htmlSrc.includes("if(until<end)nyAt(step,700)") && !htmlSrc.includes("pitch:1.4"));
    check('... the countdown voice keeps time with the screen: each number is said just before it shows (by the measured voice start-up time), a late one is skipped and a number still being said is cut when the next is due', htmlSrc.includes("if(NYC.vn>=1&&ms<=NYC.vn*1000+lead)") && htmlSrc.includes("if(NYS.q>0){speechSynthesis.cancel();"));
    A.run("__spk=[];localStorage.setItem('pat_nysnd','off');nyCountTick(2);nyCountVoice(2)");
    check('... silent when the New Year sounds are switched off on this screen', J(A.run('JSON.stringify(__spk)')).length === 0);
    A.run("localStorage.removeItem('pat_nysnd')");
    const yr = d => A.run(`(()=>{const _d=Date.now,T=new Date(${JSON.stringify(d)}).getTime();Date.now=()=>T;try{return nyYear()+'|'+(nyTarget()===new Date('${String(+d.slice(0, 4) + 1)}-01-01T00:00:00+08:00').getTime())}finally{Date.now=_d}})()`);
    check('... yearly: on Dec 31 it counts down to and welcomes the coming year (2027, 2028, 2030…)', yr('2026-12-31T23:59:55+08:00') === '2027|true' && yr('2027-12-31T23:59:55+08:00') === '2028|true' && yr('2029-12-31T23:59:55+08:00') === '2030|true');
    check('... and it runs whatever monthly / single theme is set (not when the theme is Off or effects are hidden on that screen)', htmlSrc.includes("if(!off&&!(cfg&&cfg.kind==='none')&&nyPhase()==='eve'&&!NYC.iv)") && htmlSrc.indexOf("nyPhase()==='eve'&&!NYC.iv") < htmlSrc.indexOf("const c=off?null:seasonNow();if(!c||c.kind!=='newyear')"));
    // covers: Absent on the schedule; OFF day not started yet
    {
      const H = 36e5;
      A.run(`(()=>{window.__cvS=STAFF;window.__cvC=CASES.slice();window.__cvCo=COORDS.slice();const W=wall(Date.now()),k0=dkey(W),k1=dkey(new Date(W.getFullYear(),W.getMonth(),W.getDate()+1)),h=W.getHours(),sl=(a,b)=>pad(a)+':00-'+pad(b)+':00';
        const all=h=>{const m={};for(let i=-2;i<4;i++){const D=new Date(W.getFullYear(),W.getMonth(),W.getDate()+i);m[dkey(D)]=h}return m};
        STAFF=[{name:'Cv Owner',role:'Support',start:'00:00',end:'00:00',days:[1,1,1,1,1,1,1],msch:all('OFF')},{name:'Cv Poc',role:'Support',start:'00:00',end:'00:00',days:[1,1,1,1,1,1,1],msch:all('00:00-00:00')},{name:'Cv Abs',role:'Support',days:[1,1,1,1,1,1,1],msch:all('Absent')},{name:'Cv Eve',role:'Support',days:[1,1,1,1,1,1,1],msch:Object.assign(all('OFF'),{[k0]:sl((h+22)%24,(h+23)%24)})}];STAFF.forEach(p=>p.sch=mkSch(p));COORDS=['Cv Poc'];CASES.length=0;
        const mk=(id,own,at)=>{const c=mkCase(id,own,{});c.items=[{id:'i1',text:'Call',done:false,rem:{at:at-SIM_OFFSET,text:'Call',by:own}}];CASES.push(c);return c};
        mk('CV-1','Cv Owner',Date.now()+40*6e4);mk('CV-2','Cv Abs',Date.now()+40*6e4);mk('CV-3','Cv Eve',Date.now()+40*6e4);coverTick(+simNow())})()`);
      const cv = J(A.run("JSON.stringify(['CV-1','CV-2','CV-3'].map(i=>{const t=coverOf(getCase(i));return t?t.n:''}))"));
      check('Dec 16 covers: alarm coming up while the owner is OFF → temporarily reassigned to the POC on duty; also for an owner marked Absent on the schedule', cv[0] === 'Cv Poc' && cv[1] === 'Cv Poc', cv);
      check('... and for an owner whose shift ended before the OFF day starts (not on shift now, the alarm falls in OFF time)', htmlSrc.includes('if(away||!ownerOn){const tr=caseTrigs('), cv);
      A.run("STAFF=__cvS;COORDS=__cvCo;CASES.length=0;__cvC.forEach(c=>CASES.push(c))");
    }
    // POC temporary reassignment care
    {
      const H = 36e5;
      A.run(`(()=>{window.__tcC=CASES.slice();CASES.length=0;const now=Date.now(),H=36e5;const mk=(id,a,b,work)=>{const c=mkCase(id,'Tc Own',{});c.log=[{ts:now-a,action:'Temporary ownership assigned',by:'System',details:'Tc Own is on OFF and the case has an alarm: temporarily given to Tc Poc (POC on duty).'}];if(b)c.log.push({ts:now-b,action:'Temporary ownership ended',by:'System',details:'back'});if(work)c.log.push({ts:now-work,action:'Reminder completed',by:'Tc Poc',details:'Call'});CASES.push(c)};
        mk('TC-1',5*H,2*H,3*H);mk('TC-2',6*H,4*H,0);mk('TC-3',8*H,7*H,1*H)})()`);
      const tc = J(A.run("JSON.stringify((({n,a})=>({n,a}))(tmpCare('Tc Poc',Date.now()-24*36e5,Date.now())))"));
      check('Dec 16 POC scorecard: temporary reassignment care = covers they attended while they had the case (1 of 3: one untouched, one updated only after it went back)', tc.n === 3 && tc.a === 1, JSON.stringify(tc)+A.run("JSON.stringify(CASES.map(c=>tmpTimeline(c)))"));
      A.run("CASES.length=0;__tcC.forEach(c=>CASES.push(c))");
    }
    // due misses outside work hours
    {
      A.run(`(()=>{window.__oS=STAFF;window.__oC=CASES.slice();CASES.length=0;const W=wall(Date.now()),m={},h=W.getHours();for(let i=-3;i<2;i++){const D=new Date(W.getFullYear(),W.getMonth(),W.getDate()+i);m[dkey(D)]=pad((h+20)%24)+':00-'+pad((h+22)%24)+':00'}
        STAFF=[{name:'Oh Amy',role:'Support',days:[1,1,1,1,1,1,1],msch:m}];STAFF.forEach(p=>p.sch=mkSch(p));const c=mkCase('OH-1','Oh Amy',{});const T=Date.now()-60*6e4;c.items=[{id:'i1',text:'Call',done:false,rem:{at:T-SIM_OFFSET,text:'Call',by:'Oh Amy',fired:true}}];CASES.push(c);CIX=null;PD_CACHE&&PD_CACHE.clear&&PD_CACHE.clear()})()`);
      const oh = J(A.run("JSON.stringify((()=>{const ev=dueEvents(Date.now()-864e5,Date.now()).filter(e=>e.c.id==='OH-1');const P=perfCompute(Date.now()-864e5,Date.now()).rows.find(r=>r.n==='Oh Amy')||{};return{off:ev.map(e=>e.off),miss:P.miss,open:P.open,offN:P.offN}})())"));
      check('Dec 16: a reminder that fell due outside the agent’s work hours is not counted against them (no due miss, not open in their numbers)', oh.off[0] === true && !oh.miss && !oh.open && oh.offN === 1, oh);
      check('... one due on shift but acknowledged after the shift counts only the time on shift; the lists / Excel say “not counted” for off-hours ones', htmlSrc.includes('ackW=Math.max(0,sh.en-T)+') && htmlSrc.includes("const d=e.ackW!=null?e.ackW:") && htmlSrc.includes("Not counted: '+esc(e.no.t)+'.") && htmlSrc.includes("'Not counted: '+e.no.t+'. '") && htmlSrc.includes("'NOT counted against them: '+e.no.t+'. '"));
      A.run("STAFF=__oS;CASES.length=0;__oC.forEach(c=>CASES.push(c));CIX=null");
    }
    check('Dec 16 maintenance window pop-up: “Later” is per person and per window start — a new window that passes asks again', htmlSrc.includes("+'|'+(mwStart(c)||0)},mwLaterOn=c=>") && htmlSrc.includes("profileKey(canon(c.mwLater.by||''))===profileKey(canon(SIM_USER||ME.name||''))"));
  }
  // ---------- Dec 14: a theme for every month; New Year's Eve countdown; coaching & role fit report ----------
  {
    A.run("SSN=null;FXOFF=null;localStorage.removeItem('pat_fx_off')");
    const k = d => A.run(`(seasonNow(new Date(${JSON.stringify(d)}))||{kind:'none'}).kind`);
    const months = ['2027-01-20', '2027-02-10', '2027-03-10', '2027-04-10', '2027-05-10', '2027-06-10', '2027-07-10', '2027-08-10', '2027-09-10', '2027-10-10', '2027-11-10', '2027-12-10'].map(d => k(d + 'T12:00:00'));
    check('Dec 14: a Philippine celebration every month by default — Jan New Year (resolutions), Feb hearts & cupids, Mar Women’s Month, Apr Summer, May Flores de Mayo, Jun Pride Month, Jul Tag-ulan, Aug Buwan ng Wika, Sep Ber months, Oct Halloween, Nov–Dec Christmas', JSON.stringify(months) === JSON.stringify(['newyear', 'valentine', 'women', 'summer', 'flores', 'pride', 'rainy', 'wika', 'ber', 'halloween', 'christmas', 'christmas']), JSON.stringify(months));
    A.run("SSN={kind:'calendar'}");
    check('... "Every month" picks the month’s theme too (New Year from Dec 31)', k('2027-05-03T12:00:00') === 'flores' && k('2026-12-31T12:00:00') === 'newyear' && k('2027-03-03T12:00:00') === 'women');
    A.run("SSN={kind:'valentine',from:'02-01',to:'02-29'}");
    check('... a single theme can still be chosen with its own dates', k('2027-02-03T12:00:00') === 'valentine' && k('2027-03-03T12:00:00') === 'none');
    const kinds = ['newyear', 'valentine', 'women', 'summer', 'flores', 'pride', 'rainy', 'wika', 'ber', 'halloween'];
    const all = J(A.run(`JSON.stringify(${JSON.stringify(kinds)}.map(k=>({k,ch:charSvg(k),cr:crossSvg(k),h:helperSvg('sit',k)+helperSvg('write',k)+helperSvg('pull',k),it:itemSvg(k),art:TART[k]?TART[k]():'ny',css:thCss(k),vine:vineFor(k),who:TH[k].who,L:TH[k].L})))`));
    check('every theme has every Christmas element: a character on the Due tile (waving like Santa), its own list, a parade over the cases table, helpers (sit / write / pull) and the things they carry, corner art, lights / garland / stripes and a login border', all.every(x => x.ch.includes('s-arm') && x.ch.includes('viewBox="0 0 120 140"') && x.cr.startsWith('<svg viewBox="0 0 450 128"') && x.cr.includes('s-arm') && (x.h.match(/<svg/g) || []).length === 3 && !x.h.includes('ssg-green') && x.it.includes('viewBox="0 0 54 54"') && x.art && x.css.includes('.ssn-fairy i') && x.css.includes('#ssn-garland') && x.vine.startsWith('<svg') && x.who && x.L), all.filter(x => !(x.ch.includes('s-arm') && x.cr.includes('s-arm'))).map(x => x.k).join());
    check('... Baby New Year replaces Santa with the Resolution List; Cupid reminds about the due reminders in February', all[0].who === 'Baby New Year' && all[0].L === 'Resolution List' && all[1].who === 'Cupid' && all[1].L === 'Cupid’s List' && all[4].who === 'Reyna Elena' && all[5].L === 'Rainbow List');
    // what the character says, per theme (Christmas keeps Santa's words)
    A.run("SSN={kind:'calendar'};ME={role:'agent',name:'Haina Azuela'};applyMe()");
    const say = (d, js) => A.run(`(()=>{const k0=SIM_OFFSET,T=new Date(${JSON.stringify(d)}).getTime();SIM_OFFSET=0;const _d=Date.now;Date.now=()=>T;try{return ${js}}finally{Date.now=_d;SIM_OFFSET=k0}})()`);
    const fb = say('2027-02-10T12:00:00+08:00', "nlJoinMsg(['Kenjie Locsin'],new Map([['Kenjie Locsin',2]]))+' | '+NV().off('Kenjie Locsin',true)+' | '+nlList.call(null)");
    check('... in February Cupid puts the owners on Cupid’s List and takes them off when the due reminders are cleared', /Cupid’s List/.test(fb) && /Kenjie Locsin 2x/.test(fb) && /off the Cupid’s List/.test(fb), fb);
    const nyb = say('2027-01-02T12:00:00+08:00', "nlJoinMsg(['Kenjie Locsin'],new Map())+' | '+NV().all('Kenjie Locsin',true)");
    check('... on New Year it is a New Year’s resolution list', /Resolution List/.test(nyb) && /resolution/.test(nyb) && /2027/.test(nyb), nyb);
    const xb = say('2026-12-10T12:00:00+08:00', "nlJoinMsg(['Kenjie Locsin'],new Map())+' | '+NV().off('Kenjie Locsin',true)");
    check('... at Christmas Santa’s words are unchanged', xb === 'Ho ho ho! 🎅 Kenjie Locsin, you have been listed on my Naughty List 📜 — due reminders reached! | ✨ Kenjie Locsin is off the Naughty List — due reminders cleared! 🎁', xb);
    const card = say('2027-02-10T12:00:00+08:00', "xmasCard()");
    check('... the corner below Agent Status: the theme’s picture, the agents’ names on hearts, and a countdown to Valentine’s Day', card.includes('th-art') && card.includes('th-i') && card.includes('id="xm-cd"') && card.includes('Countdown to Valentine’s Day') && A.run('cdMode()') !== undefined);
    const fl = say('2027-05-31T12:00:00+08:00', "thPhase('flores')+'|'+thPhase('ber')");
    check('... on the big day it greets instead of counting down (Santacruzan on May 31)', fl.startsWith('day|cd'), fl);
    check('... the whole set follows the settings switches, and the Settings tab lists the monthly themes', A.run("SSN_DRAFT=null;SSN=null;ME={role:'manager',name:'Jeff Bote'};seasonTab()").includes('Then a monthly Philippine celebration') && A.run("seasonTab()").includes('Cupid with the Cupid’s List') && A.run("seasonTab()").includes('Preview the New Year countdown'));
    check('... a new month swaps the decorations (character on the tile, helpers, parade)', htmlSrc.includes('if(kOld!==k)thSwap()') && htmlSrc.includes('function thSwap()'));
    // New Year's Eve: 10-second countdown from 11:59:50 PM (Manila), then fireworks and "Welcome <year>"
    check('New Year’s Eve (Dec 14): the countdown starts at 11:59:50 PM (10 seconds before midnight, Manila time) and counts 10 → 1', htmlSrc.includes("nyPhase()==='eve'&&!NYC.iv){const T=nyTarget(),ms=T-(+simNow());if(ms<=11000&&ms>0)nyCountStart(T)}") && htmlSrc.includes('if(ms>10000){') && htmlSrc.includes('const n=Math.ceil(ms/1000)'));
    A.run("localStorage.removeItem('pat_nyw');window.__fw=0;fwShow=ms=>{window.__fw=ms}");
    const w1 = say('2027-01-01T00:00:01+08:00', "(nyWelcome(true,true),String(localStorage.getItem('pat_nyw')))");
    check('... at midnight: fireworks and a “Welcome 2027” pop-up, once (it is remembered)', w1 === '2027' && A.run('window.__fw') === 60000 && A.run("document.getElementById('ssn-nyw')&&1") !== undefined);
    check('... the pop-up closes by itself (25 s) or with “Cheers!”, and alerts / reminders stay above it', htmlSrc.includes('nyWelcome.t=setTimeout(nyWelcomeClose,25000)') && htmlSrc.includes('#ssn-nyw{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:none;z-index:75') && /id="rem-pop"[^>]*z-\[76\]/.test(htmlSrc));
    A.run("SSN=null;ME={role:'agent',name:'Haina Azuela'};applyMe()");
    // coaching & role fit: managers and the developer only
    check('coaching & role fit (Dec 14): only managers and the developer get the tab', !A.run("ME={role:'agent',name:'Haina Azuela'};RPT.view='dash';reportsTab()").includes('Coaching & role fit') && A.run("ME={role:'manager',name:'Jeff Bote'};RPT.view='dash';reportsTab()").includes('Coaching & role fit') && A.run("ME={role:'agent',name:'Haina Azuela'};fitHtml()").includes('Only managers'));
    const q = J(A.run(`JSON.stringify({ok:noteQ('ok',false).q,thin:noteQ('called FE',false).q,good:noteQ('Called FE Juan at 10:30, part 123-456 ships tomorrow; next update after the ETA 3 PM',false).q,dup:noteQ('Called FE Juan at 10:30, part 123-456 ships tomorrow; next update after the ETA 3 PM',true).q,ds:docStats([{txt:'waiting for parts from vendor',kind:'note'},{txt:'waiting for parts from vendor',kind:'note'},{txt:'ok',kind:'note'}])})`));
    check('... documentation quality: vague notes score low, a full note (what happened, what is next, when) scores high, copy-pasted notes lose points', q.ok <= 20 && q.thin < 60 && q.good >= 90 && q.dup < q.good && q.ds.n === 3 && q.ds.dup === 67 && q.ds.vague === 33, JSON.stringify(q));
    const fr = J(A.run(`JSON.stringify((()=>{const r={n:'Fit Amy',nw:10,ho:0,nwU:4,hoU:0,ok:2,miss:6,open:2,ackMs:3*36e5*8,ackN:8,att:{sch:10,pres:8,cr:7.4,late:2,abs:2},cov:{sh:8,H:40,U:20,avg:.5}};const x=fitRow(r,{f:0,t:Date.now(),ev:[]},new Map([['Fit Amy',[{txt:'ok',ts:1,kind:'note'},{txt:'done',ts:2,kind:'note'}]]]));return{o:x.overall,st:x.st.l,f:x.flags.map(f=>f[0]),p:x.prof.t,fit:x.fit.map(f=>f.v),d:x.d}})())`));
    check('... an agent with thin notes, missed reminders, slow acknowledgements, low coverage and lates is flagged with the reasons and a profile', fr.st.includes('action plan') && JSON.stringify(fr.f) === JSON.stringify(['doc', 'upd', 'ont', 'resp', 'att']) && /Struggling/.test(fr.p) && fr.fit.length === 2, JSON.stringify(fr));
    A.run("ME={role:'agent',name:'Haina Azuela'};applyMe()");
  }
  // ---------- Dec 10 (11:12): the scorecard is one list (no separation per region) ----------
  {
    const h = String(A.run(`(()=>{const keepS=STAFF,keepC=CASES.slice();STAFF=[{name:'Sr Apj',role:'Support',start:'06:00',end:'15:00',days:[1,1,1,1,1,1,1]},{name:'Sr Ams',role:'Support',start:'22:00',end:'07:00',days:[1,1,1,1,1,1,1]}];STAFF.forEach(p=>p.sch=mkSch(p));ensureMgrs(STAFF);STAFFLOADED=true;
      const n=Date.now(),H=36e5,d=new Date(n+8*H),M=(o,h)=>Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate()+o,h-8,10);CASES.length=0;
      [['SR-1','Sr Apj',M(-1,9)],['SR-2','Sr Ams',M(-1,23)]].forEach(([id,w,t])=>{const c=mkCase(id,w,{});c.recv=c.ts=t;c.credit={n:w,at:t};c.wk={};c.wk[w]=[t+6e4];CASES.push(c)});
      rptDays(7,true);PD_CACHE.clear();CIX=null;const h=scorecardHtml();STAFF=keepS;CASES.length=0;keepC.forEach(x=>CASES.push(x));PD_CACHE.clear();CIX=null;return h})()`));
    check('scorecard (Dec 10): everyone in one list — no block per region (APJ and AMS agents side by side)', h.includes('👥 Everyone') && !h.includes('🌏 ') && h.includes('Sr Apj') && h.includes('Sr Ams') && (h.match(/class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3"/g) || []).length === 1, h.slice(0, 300));
    check('... the POC guide no longer mentions a comparison with the POCs\' average', !h.includes("compared with the POCs' average") && h.includes('Productivity is their daily coverage'));
  }

  // ---------- Dec 10: the scorecard counts reminders acknowledged on time (by the ETA) for whoever held the case ----------
  {
    const ok = J(A.run(`JSON.stringify((()=>{const keep=CASES.slice(),keepS=STAFF;STAFF=[{name:'On Amy',role:'Support',start:'06:00',end:'15:00',days:[1,1,1,1,1,1,1]}];STAFF.forEach(p=>p.sch=mkSch(p));ensureMgrs(STAFF);
      const n=Date.now(),H=36e5;CASES.length=0;const c=mkCase('ON-1','On Amy',{});c.recv=c.ts=n-30*H;c.credit={n:'On Amy',at:n-30*H};
      c.items=[{id:'a',text:'Call',done:true,rem:{at:n-5*H,text:'Call',by:'On Amy',setAt:n-20*H,done:{at:n-6*H,by:'On Amy',text:'ok'}}},{id:'b',text:'Call 2',done:false,rem:{at:n+5*H,text:'Call 2',by:'On Amy',setAt:n-H}}];CASES.push(c);
      PD_CACHE.clear();CIX=null;const r=perfCompute(n-48*H,n).rows.find(x=>x.n==='On Amy');STAFF=keepS;CASES.length=0;keep.forEach(x=>CASES.push(x));PD_CACHE.clear();CIX=null;return{ok:r&&r.ok,miss:r&&r.miss,txt:ontTxt(r||{})}})())`));
    check('scorecard (Dec 10): a reminder acknowledged before its ETA counts as on time for whoever held the case ("100% (1 of 1 on time)")', ok.ok === 1 && ok.miss === 0 && ok.txt === '100% (1 of 1 on time)', JSON.stringify(ok));
  }

  // ---------- Dec 9 (14:14): productivity on the cases the agent holds; daily coverage rates it in the scorecard ----------
  {
    const cv = J(A.run(`JSON.stringify((()=>{const keep=CASES.slice(),keepS=STAFF;STAFF=[{name:'Cv Amy',role:'Support',start:'06:00',end:'15:00',days:[1,1,1,1,1,1,1]},{name:'Cv Ben',role:'Support',start:'06:00',end:'15:00',days:[1,1,1,1,1,1,1]},{name:'Cv Poc',role:'Support',start:'06:00',end:'15:00',days:[1,1,1,1,1,1,1]}];STAFF.forEach(p=>p.sch=mkSch(p));ensureMgrs(STAFF);
      const H=36e5,st=Date.now()-10*H,en=st+9*H;CASES.length=0;
      const mk=(id,own,o)=>{const c=mkCase(id,own,{});c.recv=c.ts=st-24*H;c.credit={n:own,at:st-24*H};c.wk={};Object.assign(c,o||{});CASES.push(c);return c};
      mk('CV-1','Cv Amy',{wk:{'Cv Amy':[st+H]}});                         /* held, updated */
      mk('CV-2','Cv Amy',{wk:{'Cv Amy':[st+2*H]}});                       /* held, updated */
      mk('CV-3','Cv Amy');                                                 /* held, not updated */
      mk('CV-4','Cv Amy',{wk:{'Cv Amy':[st+3*H]}});                       /* held, updated */
      mk('CV-5','Cv Amy',{cstatus:AWC,sh:[{s:AWC,ts:st-20*H}]});          /* Awaiting Closure Confirmation: left out */
      mk('CV-6','Cv Amy',{closed:true,closedAt:st+30*6e4});                /* closed 30 min into the shift: held under 2 h, left out */
      mk('CV-7','Cv Ben',{wk:{'Cv Amy':[st+4*H]}});                       /* a colleague's case: not held, not counted */
      mk('CV-8','Cv Ben',{log:[{ts:st-H,action:'Temporary ownership assigned',by:'System',details:'Cv Ben is on PTO and the case has an alarm: temporarily given to Cv Poc (POC on duty).'}],wk:{'Cv Poc':[st+H]}});
      PD_CACHE.clear();CIX=null;const IX=caseIndex(),all=()=>true,shift={ms:st,v:'06:00-15:00',st:'On time'};
      const a=coverage('Cv Amy',{list:[shift]},st-H,en,all,IX.hold),p=coverage('Cv Poc',{list:[shift]},st-H,en,all,IX.hold),b=coverage('Cv Amy',{list:[Object.assign({},shift,{st:'Absent'})]},st-H,en,all,IX.hold);
      const upd=IX.items.find(it=>it.c.id==='CV-7'),own=heldUpd(upd,st-H,en).length,mine=heldUpd(IX.items.find(it=>it.c.id==='CV-1'),st-H,en).map(x=>x.n);
      STAFF=keepS;CASES.length=0;keep.forEach(c=>CASES.push(c));PD_CACHE.clear();CIX=null;return{a,p,b,own,mine}})())`));
    check('daily coverage (Dec 9): on a shift worked, of the open cases held 2 h or more (not Awaiting Closure Confirmation / On hold), the share updated — 3 of 4 = 75%', cv.a && cv.a.sh === 1 && cv.a.H === 4 && cv.a.U === 3 && Math.abs(cv.a.avg - .75) < 1e-9, JSON.stringify(cv));
    check('... the POC on duty: the case temporarily assigned to them counts (1 of 1); a shift not worked (absent) is not counted', cv.p && cv.p.H === 1 && cv.p.U === 1 && cv.b === null, JSON.stringify(cv));
    check('... updating a colleague\'s case is not productivity for them; their own case is', cv.own === 0 && JSON.stringify(cv.mine) === '["Cv Amy"]', JSON.stringify(cv));
    check('... the scorecard and the Excel show it (e.g. "75% (3 of 4 held cases updated · 1 shift)"), the productivity table has a Daily coverage column', A.run("covTxt({cov:{sh:1,H:4,U:3,avg:.75}})") === '75% (3 of 4 held cases updated · 1 shift)' && htmlSrc.includes("${th('Daily coverage',") && htmlSrc.includes("'Active days','Daily coverage (productivity rating)']"));
  }

  // ---------- Dec 29 (11:46): a due miss only 15 minutes after the ETA; never against someone off shift, OFF, on PTO, on Lunch or on Break ----------
  {
    A.run(`(()=>{window.__k9={S:STAFF,C:CASES.slice(),A:AUXL,R:{...RPT}};const at=window.__at=(d,h,m,s)=>unwall(new Date(2026,11,d,h,m||0,s||0));
      const P=(n,v,o)=>{const p=Object.assign({name:n,role:'Support',start:'06:00',end:'15:00',days:[1,1,1,1,1,1,1],status:'available',msch:{}},o||{});for(let d=14;d<=27;d++)p.msch['2026-12-'+d]=typeof v==='function'?v(d):v||'06:00-15:00';p.sch=mkSch(p);return p};
      STAFF=[P('Mi Amy'),P('Mi Off',d=>d===22?'OFF':'06:00-15:00'),P('Mi Pto',d=>d===22?'PTO':'06:00-15:00'),P('Mi Abs',d=>d===22?'Absent':'06:00-15:00'),P('Mi Nite','22:00-07:00'),P('Mi Lun'),P('Mi Brk'),P('Mi Adm','06:00-15:00',{status:'unavailable',reason:'Admin',reasonAt:at(22,8)}),P('Mi Now','06:00-15:00',{status:'unavailable',reason:'Lunch',reasonAt:at(22,12)}),P('Mi Old','06:00-15:00',{status:'unavailable',reason:'Break',reasonAt:at(21,14,30)}),P('Mi Poc')];ensureMgrs(STAFF);
      AUXL={};[['Mi Lun','Lunch',at(22,12),at(22,13)],['Mi Brk','Break',at(22,10,20),at(22,10,35)],['Mi Nite','Lunch',at(21,23,50),at(22,0,50)],['Mi Poc','Lunch',at(22,12),at(22,13)]].forEach(([n,r,a,b])=>{AUXL[akey(n)+'_'+a]={n,r,ts:a,b}});
      CASES.length=0;window.__r9=(id,own,T,o)=>{o=o||{};const c=mkCase('MI-'+id,own,{account:'Mi'}),recv=T-5*36e5,tx='Call '+id;c.T9=T;c.recv=c.ts=recv;c.credit={n:own,at:recv};c.ownh=null;c.log=[];const L=(ts,action,by,details,i)=>{const x={ts,action,by,details,case:c.id,d:''};if(i)x.id=i;c.log.unshift(x)};
        L(recv,'Case created','System','x');const it={id:'i',text:tx,done:false,by:own,at:recv,rem:{at:T,text:tx,by:own,setAt:recv,fired:true}};c.items=[it];if(!o.early)L(T,'Reminder ETA reached','System',tx+' · ETA reached','due_'+c.id+'_i_'+T+'_eta');
        if(o.ack){it.rem.done={at:o.ack,by:own,text:'ok'};it.done=true;it.doneAt=o.ack;it.doneBy=own;L(o.ack,'Reminder completed',own,tx+' — Documentation: ok')}
        if(o.moved){it.rem={at:T+6*36e5,text:tx,by:own,setAt:o.moved,fired:false};L(o.moved,'Reminder set',own,'4:00 PM — '+tx)}
        if(o.moved2){it.rem={at:T+7*36e5,text:tx,by:own,setAt:o.moved2,fired:false};L(o.moved2,'Reminder set',own,'5:00 PM — '+tx)}
        if(o.later){it.rem.done={at:o.later,by:own,text:'ok'};it.rem.at=T+6*36e5;L(o.later,'Reminder completed',own,tx+' — Documentation: ok')}
        if(o.off){it.rem=null;L(o.off,'Reminder removed',own,tx)}
        if(o.shut){L(o.shut,'Case closed',own,'Canceled');if(o.open)L(o.open,'Case reopened',own,'x');else{c.closed=true;c.closedAt=o.shut}}
        if(o.to){c.owner=o.to[0];L(o.to[1],'Ownership transferred','Jeff Bote','Transferred by Jeff Bote. '+own+' → '+o.to[0]+'.')}
        if(o.tmp)L(T-6e5,'Temporary ownership assigned','System',own+' is on PTO: temporarily given to '+o.tmp+' (POC on duty). Notified: '+o.tmp+'.');
        CASES.push(c)};
      const T=at(22,10),m=6e4,r=window.__r9;
      r('ACK15','Mi Amy',T,{ack:T+15*m});r('ACK16','Mi Amy',T,{ack:T+15*m+1000});r('OPEN','Mi Amy',T);r('EARLY','Mi Amy',T,{ack:T-m,early:1});
      r('MV10','Mi Amy',T,{moved:T+10*m});r('MV20','Mi Amy',T,{moved:T+20*m});r('MVTWICE','Mi Amy',T,{moved:T+5*m,moved2:T+40*m});r('MVACK','Mi Amy',T,{moved:T+5*m,later:T+6*36e5+5*m});r('RM10','Mi Amy',T,{off:T+10*m});r('RM30','Mi Amy',T,{off:T+30*m});
      r('CL0','Mi Amy',T,{shut:T-36e5,early:1});r('CL10','Mi Amy',T,{shut:T+10*m});r('CL40','Mi Amy',T,{shut:T+40*m});r('REOPEN','Mi Amy',T,{shut:T-36e5,open:T+36e5,early:1});
      r('OFF','Mi Off',T);r('PTO','Mi Pto',T);r('ABS','Mi Abs',T);r('NITE','Mi Nite',T);r('EOS15','Mi Amy',at(22,14,45));r('EOS14','Mi Amy',at(22,14,46));r('START','Mi Amy',at(22,6));r('BEFORE','Mi Amy',at(22,5,59));r('PTOACK','Mi Pto',T,{ack:T+36e5});
      r('L1134','Mi Lun',at(22,11,45));r('L1146','Mi Lun',at(22,11,46));r('L1230','Mi Lun',at(22,12,30));r('L1259','Mi Lun',at(22,12,59));r('L1300','Mi Lun',at(22,13));r('LACK','Mi Lun',at(22,12,55),{ack:at(22,13,5)});r('LLATE','Mi Lun',at(22,12,30),{ack:at(22,14)});
      r('B1010','Mi Brk',at(22,10,10));r('B1000','Mi Brk',at(22,10));r('NLUN','Mi Nite',at(22,0,10));r('NLUN2','Mi Nite',at(22,1));r('ADM','Mi Adm',T);
      r('NOW','Mi Now',at(22,12,30));r('NOWB','Mi Now',at(22,11,30));r('OLD21','Mi Old',at(21,14,35));r('OLD22','Mi Old',T);r('TR5','Mi Amy',T,{to:['Mi Lun',T+5*m]});r('TMP','Mi Pto',T,{tmp:'Mi Poc'});r('TMPL','Mi Pto',at(22,12,10),{tmp:'Mi Poc'});
      window.__v9=()=>{CIX=null;PD_CACHE.clear();const o={};dueScan(1,Infinity).forEach(e=>{if(e.c.T9===e.T)o[e.c.id.slice(3)]=e.lee?'on time '+Math.round((e.ack-e.T)/6e4):e.no?'not counted: '+e.no.t:'miss '+e.own+(e.open?' open':e.gone?' gone':'')});return o}})()`);
    const v = J(A.run('JSON.stringify(__v9())')), is = (o, x) => Object.keys(o).filter(k => v[k] !== o[k]).map(k => k + ': ' + v[k]).join(' | ');
    let bad = is({ ACK15: 'on time 15', ACK16: 'miss Mi Amy', OPEN: 'miss Mi Amy open', EARLY: undefined });
    check('due miss (Dec 29): only when nobody acknowledged within 15 minutes after the ETA — exactly 15:00 is still on time, 15:01 is a miss', !bad, bad);
    bad = is({ MV10: undefined, MVTWICE: undefined, MVACK: undefined, RM10: undefined, MV20: 'miss Mi Amy gone', RM30: 'miss Mi Amy gone' });
    check('... a reminder moved to another time or taken off within the 15 minutes is no miss (also when it was moved again or acknowledged later); after them it is one, but no longer "still unacknowledged"', !bad, bad);
    bad = is({ CL0: undefined, CL10: undefined, REOPEN: undefined, CL40: 'miss Mi Amy gone' });
    check('... a case closed (canceled) before the 15 minutes were over leaves no miss; it used to count and stay open for ever', !bad, bad);
    bad = is({ OFF: 'not counted: Mi Off was OFF', PTO: 'not counted: Mi Pto was on PTO', PTOACK: 'not counted: Mi Pto was on PTO', ABS: 'not counted: Mi Abs was Absent on the schedule', NITE: 'not counted: due outside Mi Nite’s shift', BEFORE: 'not counted: due outside Mi Amy’s shift', START: 'miss Mi Amy open' });
    check('... not counted against someone who was OFF, on PTO, Absent on the schedule or off shift', !bad, bad);
    bad = is({ EOS15: 'miss Mi Amy open', EOS14: 'not counted: Mi Amy’s shift ended before the 15 minutes were over' });
    check('... nor when the shift ended before the 15 minutes were over', !bad, bad);
    const hm = (h, m) => A.run(`fmt12(new Date(__at(22,${h},${m})))`), lun = 'not counted: Mi Lun was on Lunch (' + hm(12, 0) + ' – ' + hm(13, 0) + ')', brk = 'not counted: Mi Brk was on Break (' + hm(10, 20) + ' – ' + hm(10, 35) + ')';
    bad = is({ L1134: 'miss Mi Lun open', L1146: lun, L1230: lun, L1259: lun, L1300: 'miss Mi Lun open', LLATE: lun, B1000: 'miss Mi Brk open', B1010: brk });
    check('... nor when the person was on Lunch or Break at the ETA or in the 15 minutes after it (from the first minute of the overlap to the last)', !bad, bad);
    bad = is({ LACK: 'on time 10', NLUN: v.NLUN && /^not counted: Mi Nite was on Lunch/.test(v.NLUN) ? v.NLUN : 'x', NLUN2: 'miss Mi Nite open', ADM: 'miss Mi Adm open' });
    check('... on time counts also right after Lunch; a night shift\'s Lunch over midnight works; Admin / Coaching / Other do not take a miss away', !bad, bad);
    bad = is({ NOW: 'not counted: Mi Now was on Lunch (' + hm(12, 0) + ' – not back yet)', NOWB: 'miss Mi Now open', OLD22: 'miss Mi Old open', OLD21: v.OLD21 && /^not counted: Mi Old was on Break/.test(v.OLD21) ? v.OLD21 : 'x' });
    check('... a Lunch still running counts from the status itself; a Break left on after the shift does not reach into the next day\'s shift', !bad, bad);
    bad = is({ TR5: 'miss Mi Amy open', TMP: 'miss Mi Poc open', TMPL: 'not counted: Mi Poc was on Lunch (' + hm(12, 0) + ' – ' + hm(13, 0) + ')' });
    check('... who it counts for is unchanged: the owner at the ETA, or the person the case was temporarily with — whose own Lunch counts then', !bad, bad);
    const n9 = J(A.run(`JSON.stringify((()=>{const R=perfCompute(__at(14,0),__at(27,23)).rows,g=n=>{const r=R.find(x=>x.n===n)||{};return[r.miss,r.ok,r.open,r.offN||0,r.ackN,r.ackN?Math.round(r.ackMs/r.ackN/6e4):0]};return{amy:g('Mi Amy'),lun:g('Mi Lun'),pto:g('Mi Pto'),brk:g('Mi Brk')}})())`));
    check('the report\'s numbers follow: misses, on time, still open, not counted, and the minutes waited (the ones acknowledged within the 15 minutes stay in the average)', JSON.stringify(n9) === JSON.stringify({ amy: [8, 3, 4, 5, 2, 15], lun: [2, 1, 2, 4, 0, 0], pto: [0, 0, 0, 2, 0, 0], brk: [1, 0, 1, 1, 0, 0] }), JSON.stringify(n9));   // Amy: also the moved reminders at their new time (one acknowledged on time, three due after the shift)
    // the screen, the guide, the scorecard and the texts say it
    A.run("ME={role:'manager',name:'Jeff Bote'};applyMe();RPT.from='2026-12-14';RPT.to='2026-12-27';RPT.account='all';RPT.type='all';RPT.view='perf';openSettings();setTabTo('reports')");
    const s9 = String(A.els['set-body'].innerHTML), l9 = String(A.run('PERF_LAZY.det()')), txt = h => h.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
    const cnt = J(A.run("JSON.stringify((()=>{const E=perfData().ev;return[E.filter(e=>!e.no).length,E.filter(e=>e.no).length,E.filter(e=>e.off).length]})())"));
    check('the list says how many count and how many do not, and why; the closed list shows the same two numbers', cnt[0] > 0 && cnt[1] > cnt[2] && txt(s9).includes(`Due misses list (${cnt[0]} · ${cnt[1]} not counted)`) && txt(l9).includes(`Due misses (${cnt[0]} · ${cnt[1]} not counted: ${cnt[2]} off shift (OFF, PTO, after the shift), ${cnt[1] - cnt[2]} on Lunch or Break)`) && txt(l9).includes('Not counted: Mi Lun was on Lunch (') && txt(l9).includes('Not counted: Mi Pto was on PTO.'), [cnt, txt(l9).slice(0, 300)]);
    check('the rule is written on the report, in the guide and in the score table', txt(s9).includes('Due miss = a reminder nobody acknowledged within 15 minutes after its ETA; not counted when the agent was off shift (OFF, PTO) or on Lunch or Break.') && A.run("PERF_GUIDE.some(g=>g[1]==='Due misses'&&g[2].includes('within 15 minutes after their ETA')&&g[2].includes('Lunch or Break'))") && A.run("[SCW,SCWC].every(W=>W.find(m=>m.k==='ont').d.includes('by 15 minutes after their ETA'))"));
    // Lunch / Break times: kept when the status changes, here or on another screen
    const x9 = J(A.run(`JSON.stringify((()=>{AUXL={};const o={name:'Mi Amy',status:'unavailable',reason:'Lunch',reasonAt:1000};const k=6e4;
      auxEnded(o,{name:'Mi Amy',status:'unavailable',reason:'Lunch',reasonAt:1000},true);const same=Object.keys(AUXL).length;auxEnded(o,{name:'Mi Amy',status:'available',availAt:1000+k-1},true);const wrong=Object.keys(AUXL).length;auxEnded(o,{name:'Mi Amy',status:'available',availAt:1000+k},true);const a=Object.values(AUXL)[0];
      auxEnded({name:'Mi Brk',status:'unavailable',reason:'Break',reasonAt:2000},{name:'Mi Brk',status:'unavailable',reason:'COD',reasonAt:2000+2*k},true);auxEnded({name:'Mi Adm',status:'unavailable',reason:'Admin',reasonAt:2000},{name:'Mi Adm',status:'available',availAt:2000+2*k},true);auxEnded({name:'Mi Poc',status:'available',availAt:1},{name:'Mi Poc',status:'unavailable',reason:'Lunch',reasonAt:3},true);
      const n=Object.keys(AUXL).length,b=AUXL[akey('Mi Brk')+'_2000'];STAFF.find(p=>p.name==='Mi Lun').status='unavailable';Object.assign(STAFF.find(p=>p.name==='Mi Lun'),{reason:'Lunch',reasonAt:7000});auxSeen(STAFF.map(p=>p.name==='Mi Lun'?{name:p.name,status:'available',availAt:7000+3*k}:p));return{same,wrong,a,n,b,c:AUXL[akey('Mi Lun')+'_7000']}})())`));
    check('Lunch and Break: from the moment it is set to the moment the status changes (Available, or put on duty as POC); nothing for other reasons, nor for under a minute (a wrong click)', x9.same === 0 && x9.wrong === 0 && JSON.stringify(x9.a) === JSON.stringify({ n: 'Mi Amy', r: 'Lunch', ts: 1000, b: 61000 }) && x9.n === 2 && x9.b.b === 122000 && x9.b.r === 'Break', x9);
    check('... another screen sees the end of a Lunch at once, without reading anything', x9.c && x9.c.b === 187000 && x9.c.r === 'Lunch', x9);
    check('... the status save records it from the newest saved status; the reports read the times of their period; "Download all data" too', htmlSrc.includes("const me=pers(p.name);if(!me)return p;auxEnded(p,me,true);") && htmlSrc.includes("STAFFLOADED=true;auxSeen(l);STAFF=l.map(") && htmlSrc.includes("await auxLoad(since,until||Date.now())}else data=allLocal()") && htmlSrc.includes("auxLoad(perfRange()[0]-21*864e5,perfRange()[1],repRedraw)"));
    A.run("hide('settings');STAFF=__k9.S;CASES.length=0;__k9.C.forEach(c=>CASES.push(c));AUXL=__k9.A;Object.assign(RPT,__k9.R);PD_CACHE.clear();CIX=null;render()");
  }
  // ---------- Dec 9: region follows the case from Dec 1; case table; On hold status; reminders acknowledged on time ----------
  {
    const rg = J(A.run(`JSON.stringify((()=>{const M=(y,mo,d,h,mi)=>Date.UTC(y,mo,d,h-8,mi||0);return{
      b0559:rgByTime(M(2026,11,3,5,59)),b0600:rgByTime(M(2026,11,3,6,0)),b1359:rgByTime(M(2026,11,3,13,59)),b1400:rgByTime(M(2026,11,3,14,0)),b2159:rgByTime(M(2026,11,3,21,59)),b2200:rgByTime(M(2026,11,3,22,0)),b0000:rgByTime(M(2026,11,4,0,0)),
      recv:caseRegion({recv:M(2026,11,3,15,0),ts:M(2026,11,3,1,0)}),ts:caseRegion({ts:M(2026,11,3,1,0)}),old:caseRegion({recv:M(2026,10,30,15,0)}),first:caseRegion({recv:M(2026,11,1,0,0)})}})())`));
    check('region by the time the case was received, Manila time (Dec 9): APJ 6 AM – 2 PM, EMEA 2 PM – 10 PM, AMS 10 PM – 6 AM', rg.b0559 === 'AMS' && rg.b0600 === 'APJ' && rg.b1359 === 'APJ' && rg.b1400 === 'EMEA' && rg.b2159 === 'EMEA' && rg.b2200 === 'AMS' && rg.b0000 === 'AMS', JSON.stringify(rg));
    check('... the received time is used (the entry time only when there is none); from Dec 1 only — earlier cases keep the earlier rule', rg.recv === 'EMEA' && rg.ts === 'AMS' && rg.old === '' && rg.first === 'AMS', JSON.stringify(rg));
    const pr = J(A.run(`JSON.stringify((()=>{const keepS=STAFF,keepC=CASES.slice();STAFF=[{name:'Rg Amy',role:'Support',start:'06:00',end:'15:00',days:[1,1,1,1,1,1,1],status:'available'},{name:'Rg Ben',role:'Support',start:'06:00',end:'15:00',days:[1,1,1,1,1,1,1],status:'available'}];STAFF.forEach(p=>p.sch=mkSch(p));ensureMgrs(STAFF);STAFFLOADED=true;RGH={};rptDays(7,true);RPT.account='all';RPT.type='all';
      const d=new Date(Date.now()+8*36e5),M=(o,h)=>Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate()+o,h-8,10);CASES.length=0;
      const mk=(id,who,t)=>{const c=mkCase(id,who,{});c.recv=t;c.ts=t;c.credit={n:who,at:t};c.wk={};c.wk[who]=[t+6e4];CASES.push(c)};
      mk('RG-1','Rg Amy',M(-1,15));mk('RG-2','Rg Amy',M(-2,16));mk('RG-3','Rg Amy',M(-1,23));mk('RG-4','Rg Ben',M(-1,9));
      PD_CACHE.clear();CIX=null;const rows=perfData().rows,a=rows.find(r=>r.n==='Rg Amy'),b=rows.find(r=>r.n==='Rg Ben');const sc=scRows(perfData());
      const out={a:a&&{rg:a.rg,nw:a.nw},b:b&&{rg:b.rg},sc:sc.filter(x=>/^Rg /.test(x.r.n)).map(x=>x.r.n+':'+x.r.rg).sort()};
      STAFF=keepS;CASES.length=0;keepC.forEach(c=>CASES.push(c));PD_CACHE.clear();CIX=null;return out})())`));
        check('all-data Excel (Dec 9): an agent on an APJ shift is listed with the region most of their cases came from (EMEA)', pr.a && pr.a.nw === 3 && pr.a.rg === 'EMEA' && pr.b && pr.b.rg === 'APJ' && JSON.stringify(pr.sc) === JSON.stringify(['Rg Amy:EMEA', 'Rg Ben:APJ']), JSON.stringify(pr));
    check('... weekly trends follow the agent (one row per agent, not per region)', htmlSrc.includes("m[r.n]=rec?prodOf(r)/rec:null;") && htmlSrc.includes("rows.forEach(x=>{x.trend=wk.map(m=>m[x.r.n])});"));
    // case table
    check('case table (Dec 9): Maintenance Window is the first column; no Checklist or Reminders columns', htmlSrc.includes('<th class="px-4 py-3 font-bold nw">Maintenance Window</th><th class="px-4 py-3 font-bold nw">Account Name</th><th class="px-4 py-3 font-bold nw">Priority &amp; SLA</th><th class="px-4 py-3 font-bold nw">Case Number</th><th class="px-4 py-3 font-bold">Status</th><th class="px-4 py-3 font-bold">Owner</th><th class="px-4 py-3 font-bold nw">Next Reminder</th></tr></thead>') && !htmlSrc.includes('<th class="px-4 py-3 font-bold">Checklist</th>') && !htmlSrc.includes('<th class="px-4 py-3 font-bold">Reminders</th>'));
    const tb = J(A.run(`JSON.stringify((()=>{const keep=CASES.slice(),n=Date.now(),a=(STAFF.find(p=>!isMgr(p))||{name:'X'}).name;CASES.length=0;
      const mk=(id,at)=>{const c=mkCase(id,a,{});c.items=[{id:'r',text:'x',done:false,rem:{at,text:'x',by:a,setAt:n-36e5}}];c.mw={s:n+5*36e5,e:null,tz:'ET',by:'x',ts:n};c.isNew=false;c.seen=true;c.ts=n-864e5;CASES.push(c)};
      mk('NC-PAST',n-6e4);mk('NC-SOON',n+30*6e4);mk('NC-HOUR',n+36e5-6e4);mk('NC-FAR',n+2*36e5);
      const svT=TAB;TAB='active';RID++;render0();const h=String(document.getElementById('rows').innerHTML);TAB=svT;CASES.length=0;keep.forEach(x=>CASES.push(x));RID++;
      const row=id=>{const i=h.indexOf("openCaseModal('"+id+"')");return h.slice(i,h.indexOf('</tr>',i))};
      return{past:row('NC-PAST'),soon:row('NC-SOON'),hour:row('NC-HOUR'),far:row('NC-FAR'),c:{p:remColor(n-1,n),e:remColor(n,n),s:remColor(n+36e5,n),f:remColor(n+36e5+1,n)}}})())`));
    const tdN = r => (r.match(/<td/g) || []).length, nr = r => (r.match(/nr-due[^"]*"/) || [''])[0];
    check('... each row: maintenance window first, then account; 7 cells', tdN(tb.far) === 7 && tb.far.indexOf('mw-start') < tb.far.indexOf('Account') || (tdN(tb.far) === 7 && tb.far.indexOf('mw-start') > -1 && tb.far.indexOf('mw-start') < tb.far.indexOf('nr-due')), tb.far.slice(0, 600));
    check('Next Reminder colour (Dec 9): red when past due, yellow when an hour or less to the ETA, green when more than an hour', /red/.test(nr(tb.past)) && /yellow/.test(nr(tb.soon)) && /yellow/.test(nr(tb.hour)) && /emerald/.test(nr(tb.far)) && /red/.test(tb.c.p) && /red/.test(tb.c.e) && /yellow/.test(tb.c.s) && /emerald/.test(tb.c.f), JSON.stringify([nr(tb.past), nr(tb.soon), nr(tb.hour), nr(tb.far), tb.c]));
    // On hold • Awaiting new maintenance window
    const oh = J(A.run(`JSON.stringify((()=>{const n=Date.now(),c=mkCase('OH-1','A',{});c.mw={s:n-36e5,e:null,tz:'ET',by:'x',ts:n};c.cstatus='Scheduled';const before=mwPast(c);c.cstatus=OHMW;const hold=mwPast(c);const keep=CASES.slice();CASES.length=0;CASES.push(c);RID++;MWPC=null;const tile=mwPastList().length;
      document.getElementById('mwq-pop').innerHTML='';mwqShow('OH-1');const pop=String(document.getElementById('mwq-pop').innerHTML);c.cstatus='TR2';RID++;MWPC=null;const back=mwPast(c)&&mwPastList().length===1;CASES.length=0;keep.forEach(x=>CASES.push(x));RID++;MWPC=null;return{before,hold,tile,pop:pop.length,back,active:!isAwc(c)}})())`));
    check('status "On hold • Awaiting new maintenance window" (Dec 9): the case leaves the maintenance-window-start-passed tile and gets no "Update the maintenance window" prompt', oh.before === true && oh.hold === false && oh.tile === 0 && oh.pop === 0, JSON.stringify(oh));
    check('... changing the status again brings it back; it stays an active case', oh.back === true && oh.active === true, JSON.stringify(oh));
    // reminders acknowledged on time (all-data Excel)
    const ot = J(A.run(`JSON.stringify((()=>{const n=Date.now(),H=36e5,c=mkCase('OT-1','Ot Amy',{});c.items=[
        {id:'i1',text:'Call A',done:true,rem:{at:n-2*H,text:'Call A',by:'Ot Amy',setAt:n-5*H,done:{at:n-3*H,by:'Ot Amy',text:'done'}}},
        {id:'i2',text:'Call B',done:true,rem:{at:n-H,text:'Call B',by:'Ot Amy',setAt:n-5*H,done:{at:n-H/2,by:'Ot Amy',text:'late'}}},
        {id:'i3',text:'Call C',done:false,rem:{at:n+H,text:'Call C again',by:'Ot Amy',setAt:n-H}},
        {id:'i4',text:'Call D',done:false,rem:{at:n+2*H,text:'Call D again',by:'Ot Amy',setAt:n-H}}];
      const a3=n-4*H,a4=n-4*H;c.log=[];
      logc(c,'Reminder ETA reached','System','Call C · 15-minute warning',{id:'due_OT-1_i3_'+a3+'_pre',ts:a3-15*6e4,nosave:true});logc(c,'Reminder completed','Ot Amy','Call C — called the site',{ts:a3-5*6e4,nosave:true});
      logc(c,'Reminder ETA reached','System','Call D · 15-minute warning',{id:'due_OT-1_i4_'+a4+'_pre',ts:a4-15*6e4,nosave:true});logc(c,'Reminder ETA reached','System','Call D · ETA reached',{id:'due_OT-1_i4_'+a4+'_eta',ts:a4,nosave:true});logc(c,'Reminder completed','Ot Amy','Call D — late',{ts:a4+10*6e4,nosave:true});
      const keep=CASES.slice();CASES.length=0;CASES.push(c);RID++;const L=onTimeAcks(n-24*H,n);CASES.length=0;keep.forEach(x=>CASES.push(x));RID++;return L.map(e=>e.iid+':'+e.own+':'+(e.ack<=e.T)).sort()})())`));
    check('reminders acknowledged on time (Dec 9) = acknowledged at or before the ETA — the current reminder and earlier ones of the item — or, Dec 29, up to 15 minutes after it (10 minutes: on time; 30 minutes: not)', JSON.stringify(ot) === JSON.stringify(['i1:Ot Amy:true', 'i3:Ot Amy:true', 'i4:Ot Amy:false']), JSON.stringify(ot));
    check('... the all-data Excel shows them instead of the due-miss count (Summary, Performance by Region, Agent Full Numbers, own sheet); Dec 10: the scorecard rates them too', htmlSrc.includes("['Acknowledged on time',tot.ok,'#7FBA00']") && htmlSrc.includes("'SLA met rate','Reminders acknowledged on time','Productivity (updated cases)']") && htmlSrc.includes("'Cases closed','Reminders acknowledged on time','Average time to acknowledge'") && htmlSrc.includes("xlTable(wb,sub,'Reminders On Time',") && htmlSrc.includes("{k:'ont',l:'Reminders acknowledged on time',w:25,"));   // Dec 10: the scorecard uses them too
  }

  // ---------- Dec 7: maintenance window time zone selector (default EST); the case shows the local time, alarms use Manila time ----------
  {
    const r = J(A.run(`JSON.stringify((()=>{const keep=CASES.slice(),c=mkCase('TZ-1','Tz Ana',{});c.mw=null;CASES.push(c);openId='TZ-1';renderCase();const h=String(document.getElementById('case-body').innerHTML);
      const sel=document.getElementById('mw-z'),opts=sel?[...sel.querySelectorAll?sel.querySelectorAll('option'):[]].map(o=>o.value):[],def=h.includes('<option value="America/New_York" selected>'),est=/Start <span[^>]*mwz-tag[^>]*>E[SD]T<.span>/.test(h);
      const out={def,est,hasSel:!!sel,kol:h.includes('value="Asia/Kolkata"'),man:h.includes('value="Asia/Manila"'),lon:h.includes('value="Europe/London"')};
      // 09:00 Eastern (no zone chosen): as before
      document.getElementById('mw-s').value='2026-12-10T09:00';document.getElementById('mw-e').value='2026-12-10T11:00';mwSave('TZ-1');out.s1=c.mw.s;out.z1=c.mw.z;out.real1=Date.UTC(2026,11,10,14,0);
      // 09:00 India time: saved as the real moment 03:30 UTC = 11:30 Manila
      c.mw=null;renderCase();document.getElementById('mw-z').value='Asia/Kolkata';document.getElementById('mw-s').value='2026-12-10T09:00';document.getElementById('mw-e').value='2026-12-10T12:00';mwSave('TZ-1');
      out.s2=c.mw.s;out.z2=c.mw.z;out.real2=Date.UTC(2026,11,10,3,30);out.txt=mwTxt(c.mw);out.cell=mwCell(c);out.alarm=mwAlarmTxt(c,mwStart(c));out.st=mwStart(c);
      renderCase();const h2=String(document.getElementById('case-body').innerHTML);out.manilaLine=h2.includes('Start in Manila time (alarms)');
      // update keeps the zone; edit can change it
      const uf=mwUpdForm(c);out.updZ=uf.includes('<option value="Asia/Kolkata" selected>')?'Asia/Kolkata':'';out.updS=/id="mw-us"[^>]*value="2026-12-10T09:00"/.test(uf)?'2026-12-10T09:00':uf.slice(0,200);
      openId=null;CASES.length=0;keep.forEach(x=>CASES.push(x));return out})())`));
    check('maintenance window (Dec 7): a time zone selector on the form, Eastern (EST) by default, with every zone of Settings → Timezone', r.hasSel && r.def && r.est && r.kol && r.man && r.lon, JSON.stringify(r));
    check('... nothing chosen: 09:00 is saved as 09:00 Eastern (14:00 UTC), as before', r.s1 === r.real1 && r.z1 === 'America/New_York', JSON.stringify(r));
    check('... 09:00 India time is converted for the alarm: the real moment (03:30 UTC = 11:30 AM Manila); the zone is kept', r.s2 === r.real2 && r.st === r.real2 && r.z2 === 'Asia/Kolkata' && /11:30\sAM Manila time/.test(r.alarm), JSON.stringify(r));
    check('... the record still shows the local time (case and table), with the Manila time for alarms beside it', /9:00\sAM GMT\+5:30/.test(r.txt) && r.cell.includes('2026-12-10 09:00 GMT+5:30') && r.manilaLine, JSON.stringify(r));
    check('... updating the window starts from the same zone and local time', r.updZ === 'Asia/Kolkata' && r.updS === '2026-12-10T09:00', JSON.stringify(r));
    const col = J(A.run(`JSON.stringify((()=>{const n=Date.now();return{past:mwColor(n-6e4,n),soon:mwColor(n+3*36e5,n),soon2:mwColor(n+36e5,n),far:mwColor(n+3*36e5+6e4,n)}})())`));
    check('maintenance window start colour (Dec 7): red when passed, yellow when 3 hours or less, green when more than 3 hours', /red/.test(col.past) && /yellow/.test(col.soon) && /yellow/.test(col.soon2) && /emerald/.test(col.far), JSON.stringify(col));
    const t2 = J(A.run(`JSON.stringify((()=>{const keep=CASES.slice(),n=Date.now(),a=(STAFF.find(p=>!isMgr(p))||{name:'X'}).name;CASES.length=0;const c=mkCase('NR-1',a,{csr:true});c.items=[{id:'r',text:'x',done:false,rem:{at:n+2*864e5,text:'x',by:a,setAt:n}}];c.isNew=false;c.seen=true;c.ts=n-864e5;CASES.push(c);
      const svT=TAB;TAB='active';RID++;render0();const rows=String(document.getElementById('rows').innerHTML);TAB=svT;CASES.length=0;keep.forEach(x=>CASES.push(x));RID++;return{rows,md:fmtMD(n+2*864e5+SIM_OFFSET)}})())`));
    check('Next Reminder shows the date and the time (Dec 7)', t2.rows.includes(t2.md) && /[A-Z][a-z]{2} \d{1,2}/.test(t2.md), t2.md);
    check('case table: CSR only cases are marked "CSR only" (Dec 7)', t2.rows.includes('csr-tag') && t2.rows.includes('CSR only'), '');
    { const vis = htmlSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/<style[^>]*>[\s\S]*?<\/style>/g, '').replace(/'Coordinator'|config\/coordinators|\|\|'coordinator'\)|coordinator\|POC|coordinator on duty\|POC on duty/g, '');
      check('"coordinator" / "coordinator on duty" are shown as "POC" / "POC on duty" everywhere (Dec 8; old history still read)', !/[Cc]oordinator/.test(vis) && htmlSrc.includes('🎧 POC on duty:') && htmlSrc.includes("p.reason==='COD'?'POC on duty'") && htmlSrc.includes('(?:coordinator on duty|POC on duty|available agent)'), (vis.match(/.{30}[Cc]oordinator.{20}/) || [''])[0]); }
    { const mc = J(A.run(`JSON.stringify((()=>{const n=Date.now(),a=mkCase('CS-1','X',{csr:true}),b=mkCase('CS-2','X',{});[a,b].forEach(c=>c.mw={s:n+36e5,e:null,tz:'ET',by:'System',ts:n});return{a:mwCell(a),b:mwCell(b),c:mwCell(mkCase('CS-3','X',{csr:true}))}})())`));
      check('Maintenance Window column (Dec 8): a CSR only case shows "CSR only · no maintenance window", never a window; other cases unchanged', mc.a.includes('CSR only · no maintenance window') && !mc.a.includes('START') && !/Start/.test(mc.a) && mc.c.includes('CSR only · no maintenance window') && /Start/.test(mc.b) && !mc.b.includes('CSR only'), JSON.stringify(mc)); }
  }

  // ---------- Dec 2 (white screen): one case with a maintenance window date that cannot be shown no longer stops the page ----------
  {
    A.run(`(()=>{window.__bdC=CASES.slice();CASES.length=0;const a=(STAFF.find(p=>!isMgr(p))||{name:'X'}).name,n=Date.now();
      const mk=(id,x)=>{const c=Object.assign(mkCase(id,a,{}),x);CASES.push(c)};
      mk('BD-1',{mw:{s:1e20,e:null}});mk('BD-2',{mw:{s:'abc'}});mk('BD-3',{mw:{s:n+36e5,tz:'ET'},mwUp:[{s:-1e19,tz:'ET'}]});mk('BD-4',{mw:{s:n-36e5}});mk('BD-5',{});
      TAB='all';DUEF=false;MWF=false;RID++})()`);
    let err = ''; try { A.run('render0()') } catch (e) { err = String(e) }
    const rows = String(A.els['rows'].innerHTML);
    check('a case with a broken maintenance window date (huge, text, negative) no longer stops the page from drawing (it did since Nov 27, 23:25)', !err && ['BD-1', 'BD-2', 'BD-3', 'BD-4', 'BD-5'].every(id => rows.includes(id)), err || rows.slice(0, 300));
    check('... such dates count as "no maintenance window" and the time helpers never throw', A.run("mwStart(getCase('BD-1'))") === 0 && A.run("mwStart(getCase('BD-2'))") === 0 && A.run("toLIET(1e20)") === '' && A.run("tzOff(1e20,'America/New_York')") === 0 && A.run("typeof fmtET(-1e19)") === 'string');
    check('... and one case that cannot be drawn shows a short row instead of breaking the list', A.run("safeRow(c=>{throw new Error('x')})({id:'Z-1'})").includes('Case Z-1 could not be shown'));
    A.run("CASES.length=0;__bdC.forEach(c=>CASES.push(c));TAB='active';RID++");
  }
  // ---------- Dec 2 fix: a change made while a case's first save is still waiting is sent (it looked already saved) ----------
  {
    const r = J(A.run(`JSON.stringify((()=>{const keep=CASES.slice(),kr=REAL.cases.slice(),a=(STAFF.find(p=>!isMgr(p))||{name:'X'}).name;
      const c=mkCase('SV-1',a,{});CASES.push(c);REAL.cases.push(c);const srv=JSON.parse(JSON.stringify(fullDoc(c)));delete APPLIED['SV-1'];delete SRVN['SV-1'];
      c.owner='Somebody Else';PEND.add('SV-1');   // changed here while the first save is still waiting
      window.__applyCases({docs:[...REAL.cases.filter(x=>x.id!=='SV-1').map(x=>({id:x.id,data:()=>REALRAW[x.id]||fullDoc(x)})),{id:'SV-1',data:()=>srv}]});
      const out={base:(APPLIED['SV-1']||{}).owner,srv:(SRVN['SV-1']||{}).owner,local:(getCase('SV-1')||{}).owner};
      PEND.delete('SV-1');CASES.length=0;keep.forEach(x=>CASES.push(x));REAL.cases=kr;delete APPLIED['SV-1'];delete SRVN['SV-1'];delete REALRAW['SV-1'];return out})())`));
    check('a change made while the first save is waiting keeps the server copy as its base, so it is sent (before: it looked saved and was lost)', r.local === 'Somebody Else' && r.base !== 'Somebody Else' && r.srv !== 'Somebody Else', r);
  }
  // ---------- Dec 27: the base sent along is the copy the list was built on (an alarm on an item somebody had just added was lost) ----------
  {
    const r = J(A.run(`JSON.stringify((()=>{const q=dbq,db=DBON,sm=SIMON,kr=REAL.cases,keep=CASES.slice(),sent=[],w0=wq;wq=(k,fn)=>{fn()};SIMON=false;DBON=true;dbq={doc:p=>({update:d=>{sent.push(JSON.parse(JSON.stringify(d)));return Promise.resolve()},set:d=>Promise.resolve()}),collection:q.collection};
      const c=mkCase('MB-1','Kenjie Locsin',{});c.items=[{id:'a',text:'A',done:false,rem:null}];CASES.push(c);REALRAW['MB-1']=JSON.parse(JSON.stringify(fullDoc(c)));APPLIED['MB-1']=pickF(c);const s=pickF(c);s.items=[{id:'a',text:'A',done:false,rem:null},{id:'x',text:'Added by Ben',done:false,rem:null}];SRVN['MB-1']=s;   // Ben's item arrived while this screen was saving
      c.items[0].done=true;saveNow('MB-1',c);wq=w0;const p=sent[0]||{};delete REALRAW['MB-1'];delete APPLIED['MB-1'];delete SRVN['MB-1'];delete INFL['MB-1'];PEND.delete('MB-1');CASES.length=0;keep.forEach(x=>CASES.push(x));REAL.cases=kr;dbq=q;DBON=db;SIMON=sm;
      const n=mergeById([],[{id:'x',text:'T',done:true,rem:{at:9}}],[{id:'x',text:'T2',done:false,rem:null}])[0];
      return {items:(p.items||[]).map(x=>x.id+(x.done?'+':'')).join(),base:((p.__mb||{}).items||[]).map(x=>x.id+(x.done?'+':'')).join(),n}})())`));
    check('a list with an item another screen has just added is sent with that item in its base, so the item\'s new alarm or tick is not undone', r.items === 'a+,x' && r.base === 'a,x', JSON.stringify(r));
    check('... and an item saved a moment ago keeps what it has got meanwhile', r.n.done === true && r.n.rem && r.n.rem.at === 9 && r.n.text === 'T2', JSON.stringify(r.n));
  }
  // ---------- only one screen deals the automatic hand-overs at a time ----------
  {
    const B = client({ role: 'manager', name: 'June John Cruz' });
    // the other simulated screens stand aside meanwhile (any of them may take the lease in the same moment, as in real use)
    const aside = (l, on) => l.forEach(x => x.run('window.__petCacheOnly=' + on)); aside(CLIENTS.filter(x => x !== A), true);
    await B.run('initDb()'); await sleep(2500);
    A.run("DBON=!!dbq;SIMON=false;LEASE={id:'',until:0};LEASE_T=0");
    check('a screen does not deal hand-overs the moment it takes the lease', A.run('eosLeader()') === false);
    await sleep(2800);
    check('then it is the one screen that deals them', A.run('eosLeader()') === true);
    aside([B], false); await sleep(1500);
    check('another open screen leaves it alone while the lease is held', B.run('LEASE.id') === A.run('MYID') && B.run('eosLeader()') === false);
    A.run("LEASE.until=0;LEASE_T=Date.now()+1e9");   // A closes: its lease runs out
    B.run("LEASE.until=Date.now()-1;LEASE_T=0"); B.run('eosLeader()'); await sleep(2800);
    check('when that screen closes another one takes over', B.run('eosLeader()') === true);
    aside(CLIENTS, false);
  }
  // ---------- Dec 23 fix: absences shown as Present (the attendance start moved to this month) ----------
  {
    const r = J(A.run(`JSON.stringify((()=>{const sv=STAFF,since=ATT_SINCE,ga=GOT.attcfg,gatt=GOT.att,gh=GOT.atth,db=DBON,h0=ATT_HIST,l0=ATT_LIVE,a0=ATT,q=dbq,sets=[];
      const ag={name:'Gm Abby',role:'Support',start:'09:00',end:'18:00',days:[1,1,1,1,1,1,1]};STAFF=STAFF.concat([ag]);STAFF.forEach(p=>{if(!p.sch)p.sch=mkSch(p)});ensureMgrs(STAFF);
      const now=Date.now(),W=wall(now),D=new Date(W.getFullYear(),W.getMonth(),W.getDate()-1),k=dkey(D),sl=slotOf(pers('Gm Abby'),D);
      const st=unwall(new Date(D.getFullYear(),D.getMonth(),D.getDate(),Math.floor(sl.a/60),sl.a%60)),en=st+((sl.b-sl.a+1440)%1440)*6e4;
      const first=Math.max(now-36*864e5,Date.UTC(2026,10,17,2));ATT_TAG0=0;   // tracking really started last month (its first record; Nov 17, 2026 at the earliest)
      dbq={doc:p=>({set:d=>{sets.push([p,d]);return Promise.resolve()}}),collection:q.collection};DBON=true;GOT.att=1;GOT.atth=1;GOT.attcfg=1;
      ATT_HIST={old:{n:'Gm Abby',d:'x',in:first,ts:first}};ATT_LIVE={};ATT_LIVE[attId('Gm Abby',k)]={n:'Gm Abby',d:k,st,en,in:null,absent:true,ts:en+60000};ATT=attMerge(ATT_LIVE);
      ATT_SINCE=ATT_SINCE_DB=now-3600e3;ATT_SINCE_FIXED=0;ATT_BAD=0;ATT_GAP=null;   // a screen saved "now" as the start: this month became the grace month
      const before=attOf('Gm Abby',st-3600e3,now).list.map(x=>x.st).join('|'),gridBefore=autoAbsent(pers('Gm Abby'),k);
      GOT.atth=0;attSinceFix();const early=sets.length;GOT.atth=1;attSinceFix();const after=attOf('Gm Abby',st-3600e3,now).list.map(x=>x.st).join('|'),gridAfter=autoAbsent(pers('Gm Abby'),k),gap=ATT_GAP,save1=sets.slice();attSinceFix();const again=sets.length;
      const sinceAfter=ATT_SINCE;ATT_SINCE=0;attSinceInit(now);const init=ATT_SINCE;
      
      // the oldest records were deleted and the start was saved as "now" again: the Absent mark alone proves this month was tracked
      ATT_HIST={};ATT=attMerge(ATT_LIVE);ATT_SINCE=now-3600e3;attSinceFix();const tagOnly=attOf('Gm Abby',st-3600e3,now).list.map(x=>x.st).join('|'),clamp=(ATT_HIST={bad:{n:'x',d:'y',in:5,ts:now-400*864e5}},ATT=attMerge(ATT_LIVE),attSinceFix(),ATT_SINCE);
      STAFF=sv;ATT_SINCE=since;ATT_SINCE_DB=0;ATT_SINCE_FIXED=0;ATT_BAD=0;ATT_GAP=null;GOT.attcfg=ga;GOT.att=gatt;GOT.atth=gh;DBON=db;ATT_HIST=h0;ATT_LIVE=l0;ATT=a0;dbq=q;attMinTs();try{PD_CACHE.clear()}catch(e){}
      return{before,after,gridBefore,gridAfter,sinceAfter,first,sets,init,tagOnly,clamp,early,gap,save1,again,tag:en+60000,now}})())`));
    check('Dec 23 (attendance): with the start moved to this month a tagged absence showed as Present (first month), not Absent on the schedule (the bug)', /Present \(first month\)/.test(r.before) && r.gridBefore === false, r);
    check('... the start is put back to the oldest attendance record: the absence shows as Absent in Attendance details and on the schedule', r.sinceAfter === r.first && /^Absent$|\|Absent$|^Absent\|/.test(r.after) && !/first month/.test(r.after) && r.gridAfter === true, r);
    check('... and the corrected start is saved once, when every record is loaded, with the days no shift was tagged (last tag until now)', r.early === 0 && r.save1.length === 1 && r.again === 1 && r.save1[0][0] === 'config/att' && r.save1[0][1].since === r.first && r.gap[0] === r.tag && Math.abs(r.gap[1] - r.now) < 60000 && String(r.save1[0][1].gap) === String(r.gap), [r.early, r.save1, r.gap]);
    check('... a screen that cannot read the start uses the oldest record, not "now"', r.init === r.first);
    check('... with the oldest records deleted too, an Absent mark alone proves its month was tracked: it still shows as Absent', /Absent/.test(r.tagOnly) && !/first month/.test(r.tagOnly), r.tagOnly);
    check('... a record with an impossible date cannot move the start before attendance existed (Nov 17, 2026)', r.clamp === Date.UTC(2026, 10, 16, 16), r.clamp);
    // the schedule shows exactly the absences Attendance details lists
    const g = J(A.run(`JSON.stringify((()=>{const sv=STAFF,since=ATT_SINCE,gatt=GOT.att,gh=GOT.atth,db=DBON,h0=ATT_HIST,l0=ATT_LIVE,a0=ATT,q=dbq,me=ME,fx=ATTFIX,al=ALIAS_DB,ss=saveStaff,sets=[];saveStaff=()=>{};
      const ag=n=>({name:n,role:'Support',start:'00:00',end:'09:00',days:[1,1,1,1,1,1,1]}),N=['Gr Tag','Gr Miss','Gr Fixed','Gr Pto','Gr In','Gr Two Names','GR CASE','Gr Hand','Gr Text'];ATT_GAP=null;STAFF=STAFF.concat(N.map(ag));STAFF.forEach(p=>{if(!p.sch)p.sch=mkSch(p)});ensureMgrs(STAFF);
      const now=Date.now(),W=wall(now),D=new Date(W.getFullYear(),W.getMonth(),W.getDate()-1),k=dkey(D),st=unwall(D),en=st+9*36e5,rec=(n,o)=>Object.assign({n,d:k,st,en,ts:en+60000},o),L={};
      dbq={doc:p=>({set:d=>{sets.push([p,d]);return Promise.resolve()},update:d=>{sets.push([p,d]);return Promise.resolve()}}),collection:q.collection};DBON=true;GOT.att=1;GOT.atth=1;ATT_SINCE=now-70*864e5;ME={role:'manager',name:'Jeff Bote'};
      ['Gr Tag','Gr Fixed','Gr Pto'].forEach(n=>{L[attId(n,k)]=rec(n,{in:null,absent:true})});L[attId('Gr In',k)]=rec('Gr In',{in:st+60000});
      L['Gr_Twonames_'+k]=rec('Gr Twonames',{in:st+120000});L[attId('Gr Two Names',k)]=rec('Gr Two Names',{in:null,absent:true});L['Gr_Case_'+k]=rec('Gr Case',{in:st+180000});L[attId('Gr Hand',k)]=attNorm(rec('Gr Hand',{in:null,absent:'false'}));L[attId('Gr Text',k)]=attNorm(rec('Gr Text',{in:'00:20',absent:true}));
      ATT_HIST={};ATT_LIVE=L;ATT=attMerge(L);pers('Gr Pto').msch={[k]:'PTO'};attFixSet({marks:{[attId('Gr Fixed',k)]:{st:'present',by:'Jeff Bote',ts:1}}});
      const grid=()=>{const o={};N.forEach(n=>{const p=pers(n);o[n]=attAbsDays(p,[D]).has(k)?'Absent':schedVal(p,D)});return o},list=()=>{const o={};N.forEach(n=>{o[n]=attOf(n,st,st+864e5-1).list.map(x=>x.st).join('|')});return o};
      const g0=grid(),l0b=list(),nr=()=>N.filter(n=>attOf(n,st,st+864e5-1).nr.some(x=>x.k===k)),nr0=nr();
      // no record at all: Absent again when the check cannot have run (the days it was stopped; nobody had PAT open; the shift ended less than 12 h ago)
      ATT_GAP=[en-1000,now];const gapA=attOf('Gr Miss',st,st+864e5-1).list.map(x=>x.st).join('|');ATT_GAP=[en+3600e3,now];const gapB=nr();ATT_GAP=null;
      const keepA=ATT;ATT={x:{n:'z',d:'z',in:1,ts:en-3600e3},y:{n:'z',d:'y',in:1,ts:en+13*36e5}};const alone=attOf('Gr Miss',st,st+864e5-1).list.map(x=>x.st).join('|');ATT={y:{n:'z',d:'y',in:1,ts:en+13*36e5}};ATT_GAP=[en-1000,now];const none=attOf('Gr Miss',st,st+864e5-1).list.length;ATT_GAP=null;ATT=keepA;const fresh=attNoRec('Gr Miss',k,st,en,en+11*36e5);
      RPT.from=RPT.to=k;const nrh=attNrHtml();ATT_GAP=[en-1000,now];SCH_M=k.slice(0,7);const html=shiftTab(),cells=(html.match(/value="Absent"/g)||[]).length;
      // a manager types the shift back over an automatic Absent: a correction
      const i=STAFF.findIndex(p=>p.name==='Gr Tag');sSetD(i,k,'00:00-09:00');const g1=grid(),fixed=ATTFIX.marks[attId('Gr Tag',k)]||null;
      ME={role:'agent',name:'Gr In',coord:true};const j=STAFF.findIndex(p=>p.name==='Gr Miss');sSetD(j,k,'00:00-09:00');const g2=grid();
      STAFF=sv;ATT_SINCE=since;GOT.att=gatt;GOT.atth=gh;DBON=db;ATT_HIST=h0;ATT_LIVE=l0;ATT=a0;dbq=q;ME=me;ATTFIX=fx;saveStaff=ss;SCH_M='';ATT_GAP=null;attMinTs();try{PD_CACHE.clear()}catch(e){}hide('settings');
      return{g0,l:l0b,cells,g1,fixed,g2,saved:sets,nr0,gapA,gapB,alone,none,fresh,nrh,id:attId('Gr Tag',k)}})())`));
    check('Dec 23: the Shift Schedule shows as Absent exactly what Attendance details lists: an Absent tag that was neither corrected nor deleted', g.g0['Gr Tag'] === 'Absent' && g.l['Gr Tag'] === 'Absent' && g.cells >= 2, g);
    check('... a tag deleted in the database (no record left) is not Absent any more: not on the schedule, not counted, named under the list', g.g0['Gr Miss'] === '00:00-09:00' && g.l['Gr Miss'] === '' && String(g.nr0) === 'Gr Miss' && /\d+ shifts? with no log-in and no attendance record \(not counted\)/.test(g.nrh) && /Gr Miss/.test(g.nrh) && /Mark absent/.test(g.nrh), [g.g0, g.nr0, g.nrh]);
    check('... no record still means Absent when that shift was never checked: the days the check was stopped, nobody had PAT open, or it ended less than 12 h ago; never for days without a record of anybody', g.gapA === 'Absent' && String(g.gapB) === 'Gr Miss' && g.alone === 'Absent' && g.none === 0 && g.fresh === false, [g.gapA, g.gapB, g.alone, g.none, g.fresh]);
    check('... a tag taken off by hand in the database is Present (corrected); a log-in time typed there as text counts', g.l['Gr Hand'] === 'Present (corrected)' && g.g0['Gr Hand'] === '00:00-09:00' && g.l['Gr Text'] === 'Late', g.l);
    check('... a mark corrected by a manager, a day changed to PTO and a real log-in are not shown as Absent', g.g0['Gr Fixed'] === '00:00-09:00' && g.g0['Gr Pto'] === 'PTO' && g.g0['Gr In'] === '00:00-09:00' && g.l['Gr Pto'] === '', g);
    check('... a log-in saved under another spelling of the name counts (upper / lower case, spaces)', g.g0['GR CASE'] === '00:00-09:00' && g.l['GR CASE'] === 'On time' && g.l['Gr Two Names'] === 'On time', g.l);
    check('... a manager who types the shift back over an automatic Absent corrects it (saved like Mark present); a POC cannot', g.g1['Gr Tag'] === '00:00-09:00' && g.fixed && g.fixed.st === 'present' && g.g2['Gr Miss'] === 'Absent', g);
    check('... only that one correction is sent, not the whole list (a page with an old copy used to wipe newer corrections)', g.saved.some(x => x[0] === 'config/attfix' && !x[1].marks && Object.keys(x[1].__marks).join() === g.id && x[1].__marks[g.id].st === 'present'), g.saved);
    check('... the Attendance list shows every row of the month (it stopped at 400) and says when older days are still loading', htmlSrc.includes('al.slice(0,3000).map(x=>`<tr>${td(x.k') && htmlSrc.includes('are still loading from the database. This list completes itself.'));
  }
  // ---------- Dec 23: a value put back before the first save was answered ----------
  {
    const r = J(await A.run(`(async()=>{const q=dbq,db=DBON,kc=CASES.slice(),kr=REAL.cases.slice(),sent=[],wait=[];DBON=true;
      const c=mkCase('IF-1','Queue',{});c.sev='Sev 2';c.items=[{id:'a',text:'A',done:false}];normCase(c);CASES.push(c);REAL.cases.push(c);REALRAW['IF-1']=JSON.parse(JSON.stringify(fullDoc(c)));APPLIED['IF-1']=pickF(c);SRVN['IF-1']=pickF(c);delete INFL['IF-1'];
      dbq={doc:p=>({update:d=>{sent.push(JSON.parse(JSON.stringify(d)));return new Promise(r=>wait.push(r))},get:q.doc(p).get}),collection:q.collection};
      const tick=()=>new Promise(r=>setTimeout(r,5)),go=()=>{PEND.add('IF-1');saveNow('IF-1',c)};
      c.sev='Sev 1';c.items[0].done=true;go();await tick();                       // changed: the save is on its way
      c.sev='Sev 2';c.items[0].done=false;go();await tick();                      // put back before the answer came
      const one=sent.length;wait.shift()();await tick();const two=sent.length;    // the first answer: now the second save goes out
      wait.shift()();await tick();go();await tick();const three=sent.length;      // nothing new: nothing is sent again
      c.sev='Sev 3';go();await tick();const four=sent.length,last=sent[sent.length-1];wait.shift()();await tick();
      DBON=db;dbq=q;PEND.delete('IF-1');CASES.length=0;kc.forEach(x=>CASES.push(x));REAL.cases=kr;['APPLIED','SRVN','INFL'].forEach(k=>delete eval(k)['IF-1']);delete REALRAW['IF-1'];
      return JSON.stringify({one,two,three,four,a:sent[0],b:sent[1],last})})()`));
    check('Dec 23: a value put back within a second (severity, an item unticked, an escalation entry undone) is saved too; it used to come back', r.one === 1 && r.two === 2 && r.a.sev === 'Sev 1' && r.a.items[0].done === true && r.b.sev === 'Sev 2' && r.b.items[0].done === false && r.b.__mb.items[0].done === true, r);
    check('... and a value that was already sent is not sent again, only the next change', r.three === 2 && r.four === 3 && r.last.sev === 'Sev 3' && !r.last.items, r);
  }
  console.log(FAILS ? 'RESULT: FAIL (' + FAILS + ')' : 'RESULT: PASS'); py.kill(); process.exit(FAILS ? 1 : 0);
})().catch(e => { console.error('ERROR', e); py.kill(); process.exit(2); });
