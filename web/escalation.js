/* Vendor Escalation (Dec 23, 2026) — a tile next to the Vendor Selector opens it as a pop-up. It shows who to contact for the
   vendor recorded on the case, one level at a time, in two separate parts:
     1. the vendor's OWN contacts (workbook sheet "Vendor Contacts"): as many levels as the vendor has given, 1 to 20;
     2. only when every one of them was tried: the Vendor Management team (sheet "VM Team by Vendor": who covers the vendor and
        country, 1st, 2nd, 3rd ...; on shift by the monthly schedule in Manila time, else the usual week), the back-up when
        nobody else is on shift, and Management Support last.
   A level is used up when every type of communication in it was tried without a response; only then the next one appears.
   Every attempt is saved on the case (c.esc, entry by entry) and shows on every screen at once.
   No contact is in this file: the workbook is imported in Settings → Timezone and Data and kept in the database. */
(function(){
'use strict';
const VE={pack:null,ts:0,meta:null,busy:null,cid:'',tab:'esc',sel:'',lv:'',pick:{},acct:{},imp:null,month:'',sig:'',err:'',span:2,view:'lv'};
window.__VE=VE;
const $=i=>document.getElementById(i),p2=n=>String(n).padStart(2,'0'),low=s=>String(s==null?'':s).trim().toLowerCase();
const ok=()=>!!(typeof DBON!=='undefined'&&DBON&&!SIMON&&dbq);
const call=(op,a)=>typeof window.__petVendor==='function'?window.__petVendor(op,a||{}):Promise.reject(new Error('Vendor Escalation needs the PAT server'));
const canSet=()=>typeof ME!=='undefined'&&ME&&ME.role==='manager';
const DN=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'],MN=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const REG=['AMS','EMEA','APJ'],MAXLV=20,VMP=['p1','p2','p3','p4','p5'],ORD=['1st','2nd','3rd','4th','5th'];

/* ================= names, countries, regions ================= */
const plain=s=>low(s).normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,' ').trim();
const nice=n=>{const m=/^([^,]+),\s*([^,]+)$/.exec(String(n||'').trim());return m?m[2].trim()+' '+m[1].trim():String(n||'').trim()};
const nk=s=>plain(s).split(' ').filter(Boolean).sort().join(' ');   /* "Cruz, Ana Maria" = "Ana Maria Cruz" */
const CALIAS={us:'united states',usa:'united states','united states of america':'united states',uk:'united kingdom','great britain':'united kingdom',england:'united kingdom',scotland:'united kingdom',czechia:'czech republic',uae:'united arab emirates',turkiye:'turkey',korea:'south korea','republic of korea':'south korea','korea south':'south korea','viet nam':'vietnam','hong kong sar':'hong kong','the netherlands':'netherlands',holland:'netherlands',aus:'australia',nz:'new zealand','russian federation':'russia','ivory coast':'cote d ivoire'};
const ck=s=>{const p=plain(s);return CALIAS[p]||p};
const L=s=>s.split(',');
const AMSC=new Set(L('united states,canada,puerto rico,mexico,brazil,argentina,chile,colombia,peru,ecuador,bolivia,paraguay,uruguay,venezuela,guatemala,honduras,el salvador,nicaragua,costa rica,panama,dominican republic,jamaica,trinidad and tobago,bahamas,the bahamas,barbados,haiti,belize,guyana,suriname,cuba,aruba,curacao,cayman islands,bermuda,saint lucia,grenada,antigua and barbuda,martinique,guadeloupe,us virgin islands,british virgin islands'));
const APJC=new Set(L('australia,new zealand,japan,china,hong kong,macau,macao,taiwan,south korea,india,pakistan,bangladesh,sri lanka,nepal,bhutan,maldives,singapore,malaysia,indonesia,thailand,philippines,vietnam,brunei,cambodia,laos,myanmar,mongolia,timor leste,papua new guinea,fiji,guam,new caledonia,french polynesia,samoa,tonga,vanuatu,solomon islands'));
const SEA=new Set(L('singapore,malaysia,indonesia,thailand,philippines,vietnam,brunei,cambodia,laos,myanmar,timor leste')),AEC=new Set(L('bangladesh,sri lanka,pakistan,nepal,bhutan,maldives,myanmar,cambodia,laos,brunei,mongolia'));
const regionOfC=c=>{const k=ck(c);return !k?'':AMSC.has(k)?'AMS':APJC.has(k)?'APJ':'EMEA'};
const regKey=r=>{const k=plain(r).toUpperCase();return /\b(AMS|NA|LAC|LATAM|AMERICAS|AMER)\b/.test(k)?'AMS':/\b(APJ|APAC)\b/.test(k)?'APJ':/\b(EMEA|MEA|EU)\b/.test(k)?'EMEA':''};
const isAll=c=>/^(all|any|\*|all countries)?$/i.test(String(c==null?'':c).trim());
/* does a "Country / coverage" text cover the country? ("Korea, Taiwan, Hong Kong", "All AMS", "Southeast Asia & AEC", "LATAM and Mexico") */
function covers(cov,country,region){
  const t=String(cov==null?'':cov),k=ck(country);if(isAll(t))return true;const m=/^all\s+(.+)$/i.exec(t.trim());if(m&&regKey(m[1]))return regKey(m[1])===region;
  return t.split(/[,;\/+&\n]|\band\b/i).map(ck).filter(Boolean).some(x=>x===k||(x==='southeast asia'&&SEA.has(k))||(/^aec\b/.test(x)&&AEC.has(k))||(x==='north america'&&(k==='united states'||k==='canada'))||(/^(latam|latin america|caribbean)$/.test(x)&&AMSC.has(k)&&!/^(united states|canada|brazil)$/.test(k))||(x==='na'&&(k==='united states'||k==='canada'))||(/^(ams|americas|emea|apj|apac)$/.test(x)&&regKey(x)===region))}
/* the rate card says "Barrister USA", "IT ServicePoint", "Hemmersbach US"; the workbook "Barrister", "ServicePoint", "Hemmersbach" */
const VSTOP=/^(usa|us|canada|ca|global|worldwide|it|inc|ltd|llc|gmbh|the|and|co|corp|company|sa|ag|group|services?|solutions?|technologies)$/;
const vtok=s=>{const a=plain(String(s||'').replace(/\([^)]*\)/g,' ')).split(' ').filter(Boolean),b=a.filter(x=>!VSTOP.test(x));return b.length?b:a};
function vsame(a,b){const x=vtok(a),y=vtok(b);if(!x.length||!y.length)return false;const p=x.length<=y.length?x:y,q=p===x?y:x;return p.every(t=>q.includes(t))}
const uniq=a=>[...new Set(a)];
const EUC=new Set(L('united kingdom,ireland,france,germany,austria,switzerland,belgium,netherlands,luxembourg,denmark,norway,sweden,finland,iceland,spain,portugal,italy,greece,poland,hungary,romania,bulgaria,czech republic,slovakia,slovenia,croatia,serbia,estonia,latvia,lithuania,ukraine,turkey,israel,saudi arabia,united arab emirates,qatar,kuwait,bahrain,oman,jordan,egypt,morocco,tunisia,algeria,nigeria,kenya,south africa,kazakhstan,cyprus,malta,georgia,armenia,azerbaijan,lebanon,iraq'));
const isC=k=>AMSC.has(k)||APJC.has(k)||EUC.has(k);
/* the rows of a vendor: exactly this name if there is one ("Barrister Canada"), else the short form ("Barrister"), never the
   vendor's company in another country ("Selectium Croatia" for "Selectium Serbia") */
const vctry=s=>{const a=plain(s).split(' ');return uniq(a.map((x,i)=>{const two=ck(x+' '+(a[i+1]||''));return isC(two)?two:isC(ck(x))?ck(x):''}).filter(Boolean))};
function vrows(list,vendor){const x=plain(vendor);if(!x)return [];const e=list.filter(r=>plain(r.vendor)===x);if(e.length)return e;const c=vctry(vendor);return list.filter(r=>{if(!vsame(r.vendor,vendor))return false;const d=vctry(r.vendor);return !c.length||!d.length||c.some(y=>d.includes(y))})}
/* the rows for a country: a row for the country is used instead of the "All" rows (sheet by level: of the same level) */
function forC(rows,country,region,byLevel){const own=rows.filter(r=>!isAll(r.country)&&covers(r.country,country,region)),all=rows.filter(r=>isAll(r.country)&&(!region||!regKey(r.region)||regKey(r.region)===region));if(!byLevel)return own.length?own:all;const lv=new Set(own.map(r=>+r.level));return own.concat(all.filter(r=>!lv.has(+r.level)))}

/* ================= the workbook's data ================= */
const LS='pat_esc_pack';
function fromCache(ts){if(VE.pack)return;try{const k=JSON.parse(localStorage.getItem(LS)||'null');if(k&&k.pack&&(!ts||k.ts===ts)){VE.pack=norm(k.pack);VE.meta=k;VE.ts=k.ts}}catch(e){}}
function norm(p){p=p||{};['vend','vm','team','sc','om','flows','apjooh','emeaooh','apjc','carriers','special'].forEach(k=>{if(!Array.isArray(p[k]))p[k]=[]});if(!p.months||typeof p.months!=='object')p.months={};
  p.team.forEach(x=>{x.key=nk(x.n);x.n=nice(x.n)});p.mkey={};Object.keys(p.months).forEach(ym=>{const m=p.mkey[ym]={};Object.keys(p.months[ym]||{}).forEach(n=>{m[nk(n)]=p.months[ym][n]})});return p}
const metaTs=()=>{try{return ESC_META&&+ESC_META.ts||0}catch(e){return 0}};
async function load(force){
  const want=metaTs();if(VE.pack&&!force&&(!want||want===VE.ts))return VE.pack;if(VE.busy)return VE.busy;
  VE.busy=(async()=>{const r=await call('esc_get');VE.pack=norm((r&&r.pack)||{});VE.meta={ts:r&&r.ts||0,by:r&&r.by||'',name:r&&r.name||'',acct:!!(r&&r.acct),rows:r&&r.rows||{}};VE.ts=VE.meta.ts;VE.acct={};
    try{const q=Object.assign({},VE.meta,{pack:Object.assign({},r&&r.pack)});delete q.pack.mkey;localStorage.setItem(LS,JSON.stringify(q))}catch(e){}return VE.pack})();
  try{return await VE.busy}finally{VE.busy=null}}
/* config/esc changed on any screen (a new workbook): an open pop-up or settings page reads it again */
window.__veMeta=()=>{const t=metaTs();if(!t||t===VE.ts)return;if(isOpen())load(true).then(()=>draw(),()=>{});else if($('ve-set')&&$('ve-set').dataset.on)load(true).then(()=>{if(!VE.imp)setDraw()},()=>{});else if(VE.pack){VE.pack=null}};
const empty=()=>!VE.pack||(!VE.pack.vend.length&&!VE.pack.vm.length&&!VE.pack.team.length);

/* ================= schedule (Manila time; a night shift belongs to the day it starts) ================= */
const iso=d=>d.getUTCFullYear()+'-'+p2(d.getUTCMonth()+1)+'-'+p2(d.getUTCDate()),dOf=s=>{const p=s.split('-').map(Number);return new Date(Date.UTC(p[0],p[1]-1,p[2]))},addD=(s,n)=>{const d=dOf(s);d.setUTCDate(d.getUTCDate()+n);return iso(d)};
function mnl(ms){const d=new Date((ms==null?(typeof srvNow==='function'?srvNow():Date.now()):ms)+8*36e5);return{d:iso(d),h:d.getUTCHours()+d.getUTCMinutes()/60,t:DN[d.getUTCDay()]+' '+p2(d.getUTCHours())+':'+p2(d.getUTCMinutes())}}
const SHIFT=/^(\d{1,2}):?(\d{2})?\s*(?:-|–|—|to)\s*(\d{1,2}):?(\d{2})?$/i;
function shiftOf(v){const m=SHIFT.exec(String(v||'').trim());if(!m)return null;const a=+m[1]+(+m[2]||0)/60;let b=+m[3]+(+m[4]||0)/60;if(b===0)b=24;return a>24||b>24?null:[a,b]}
const cleanVal=v=>{const t=String(v==null?'':v).trim();if(!t)return '';if(/^(off|rd|rest( ?day)?|day ?off|x)$/i.test(t))return 'OFF';if(/^(pto|vl|sl|al|leave|vacation|holiday)$/i.test(t))return 'PTO';const m=SHIFT.exec(t);return m?p2(+m[1])+':'+(m[2]||'00')+'-'+p2(+m[3]%24)+':'+(m[4]||'00'):t};
function dayVal(p,day){const M=VE.pack&&VE.pack.mkey[day.slice(0,7)],r=M&&M[p.key],v=r&&r[String(+day.slice(8))];return v||(Array.isArray(p.week)&&p.week[dOf(day).getUTCDay()])||''}
const planned=p=>!!p&&((Array.isArray(p.week)&&p.week.some(Boolean))||Object.values(VE.pack.mkey).some(m=>m[p.key]&&Object.keys(m[p.key]).length));
function duty(p,at){at=at||mnl();const t=shiftOf(dayVal(p,at.d));if(t){if(t[1]>t[0]){if(at.h>=t[0]&&at.h<t[1])return 'on'}else if(at.h>=t[0])return 'on'}
  const y=shiftOf(dayVal(p,addD(at.d,-1)));if(y&&y[1]<y[0]&&at.h<y[1])return 'on';return String(dayVal(p,at.d)).toUpperCase()==='PTO'?'PTO':'off'}
function nextOn(p,at){at=at||mnl();for(let i=0;i<21;i++){const d=addD(at.d,i),t=shiftOf(dayVal(p,d));if(t&&(i>0||t[0]>at.h))return DN[dOf(d).getUTCDay()]+' '+(+d.slice(8))+' '+MN[+d.slice(5,7)-1]+' '+p2(Math.floor(t[0]))+':'+p2(Math.round(t[0]%1*60))}return ''}

/* ================= the levels for a case ================= */
const MGMT=/management support|^final$|^mgmt/i,BACK=/back-?\s?up/i,LVN=s=>{const m=/(\d)/.exec(String(s||''));return m?+m[1]:MGMT.test(s)?90:BACK.test(s)?80:50};
const inReg=(p,r)=>!r||String(p.th||'').split(/[\/,&]/).some(x=>regKey(x)===r);
const chKey=x=>nk(x.who)+'|'+low(x.t)+'|'+low(x.det).replace(/[^a-z0-9@.+]/g,'');
const queueOf=n=>{const m=/vendor queue:\s*(.+?)\.?\s*$/i.exec(String(n||''));return m?m[1].trim():''},hoursOf=n=>noteOf(String(n||'').replace(/\s*vendor queue:.*$/i,''));
/* remarks about where the data came from are not for the agent */
const noteOf=n=>String(n||'').split(/(?<=[.;])\s+/).filter(x=>x&&!/not supplied|not provided|pattern supplied|as requested|retained from|carried over|\.xlsx|per source note|^source\b|only; not included|^weekly reference|^management support[;.]?$/i.test(x)).join(' ').replace(/[;\s]+$/,'').trim();
function teamOf(who){const k=nk(who);return k?VE.pack.team.find(p=>p.key===k)||null:null}
/* everything the workbook has for a person of the team: phone, email, Teams */
function teamCh(p){const o=[];if(p.phone)o.push({t:'Phone',who:p.n,det:p.phone});if(p.email)o.push({t:'Email',who:p.n,det:p.email});if(p.teams||(!p.phone&&!p.email))o.push({t:'Microsoft Teams',who:p.n,det:teamsDet(p.teams,p.n)});return o}
const teamsDet=(v,n)=>/^(yes|y|x|teams|microsoft teams)?$/i.test(String(v||'').trim())?'Teams chat with '+n:String(v).trim();
/* a vendor's contact: one button per way to reach them; "Other" may name the type: "SFDC queue: Barrister_US", "WhatsApp: +1 555 ..." */
function vendCh(r){const n=noteOf([r.hours,r.note].filter(Boolean).join(' · ')),who=r.who||r.pos||'',o=[],add=(t,det)=>o.push({t,who,det,note:n});
  if(r.phone)add('Phone',r.phone);if(r.email)add('Email',r.email);if(r.teams)add('Microsoft Teams',teamsDet(r.teams,who));if(r.other){const m=/^([A-Za-z][A-Za-z /-]{1,24}):\s*(.+)$/.exec(r.other);add(m?m[1].trim():'Other',m?m[2].trim():r.other)}
  if(!o.length)add('Other','');return o}
const ctx=c=>{const pk=VE.pick[c.id]||{},L=(Array.isArray(c.esc)?c.esc:[]).filter(x=>x&&x.v),z=L[L.length-1];
  const vendor=pk.v||(c.vendor&&c.vendor.name)||(z&&z.v)||'',vc=vctry(vendor),country=pk.c||(c.site&&c.site.country)||(z&&z.co)||(vc.length===1?vc[0].replace(/\b[a-z]/g,x=>x.toUpperCase()):'');   /* no site on the case: "Barrister USA" says it itself */
  let region=regionOfC(country);if(!region&&vendor){const r=uniq(vrows(VE.pack.vm,vendor).map(x=>regKey(x.region)||regionOfC(isAll(x.country)?'':x.country)).filter(Boolean));if(r.length===1)region=r[0]}
  /* needC: this vendor has contacts for certain countries only, and the case has no country yet: it has to be chosen first */
  return{vendor,country,region:pk.r||region,needC:!country&&vrows(VE.pack.vend,vendor).some(r=>!isAll(r.country))}};
function ladder(c,at){
  at=at||mnl();const X=ctx(c),E=(Array.isArray(c.esc)?c.esc:[]).filter(e=>e&&e.o),round=E.reduce((m,e)=>Math.max(m,+e.r||1),1),mine=E.filter(e=>(+e.r||1)===round&&e.o!=='round'&&(!e.v||!X.vendor||vsame(e.v,X.vendor))).sort((a,b)=>(+a.at||0)-(+b.at||0));
  const last=new Map();mine.forEach(e=>last.set(chKey(e),e));const tried=ch=>{const e=last.get(chKey(ch));return e&&(e.o==='no'||e.o==='stop')?e.o:''},state=ch=>{const e=last.get(chKey(ch));return e?e.o:''};
  const hold=[...last.values()].filter(e=>e.o==='yes'||e.o==='still').pop()||null;
  const out={...X,round,own:0,ownDone:false,levels:[],cur:null,hold,entries:E,queue:'',tried,state,last,at};if(!X.vendor||X.needC)return out;
  /* walk the levels: done and skipped ones stay visible, the first open one is the current level, nothing after it is shown */
  let vmSeen=false;
  const walk=l=>{l.chs.forEach(ch=>{const p=l.team?teamOf(ch.who):null;ch.off=p&&planned(p)&&!MGMT.test(p.lv||'')?(duty(p,at)==='on'?'':duty(p,at)):''});
    const av=l.chs.filter(ch=>!ch.off||tried(ch)||state(ch));l.n0=l.chs.filter(ch=>tried(ch)).length;l.tot=av.length;l.done=av.length>0&&l.n0>=av.length;
    if(l.done){if(l.vm)vmSeen=true;out.levels.push(l);return false}
    if(!av.length){l.skip=l.chs.every(ch=>ch.off==='PTO')?'PTO':'off';const p=teamOf(l.ppl[0]);l.next=p?nextOn(p,at):'';out.levels.push(l);return false}
    if(l.vm)vmSeen=true;out.levels.push(l);out.cur=l;return true};
  /* 1. the vendor's own contacts, level by level */
  const by={};forC(vrows(VE.pack.vend,X.vendor),X.country,X.region,true).forEach(r=>{const n=Math.max(1,Math.min(MAXLV,+r.level||1)),l=by[n]=by[n]||{k:'v'+n,n,part:'vendor',name:'Level '+n,ppl:[],pos:[],chs:[]};
    if(r.pos&&!l.pos.includes(r.pos))l.pos.push(r.pos);if(r.who&&!l.ppl.includes(r.who))l.ppl.push(r.who);vendCh(r).forEach(ch=>{if(!l.chs.some(x=>chKey(x)===chKey(ch)))l.chs.push(ch)})});
  const own=Object.values(by).sort((a,b)=>a.n-b.n);own.forEach(l=>{l.sub=uniq(l.pos.concat(l.ppl)).join(' · ')});out.own=own.length;
  /* 2. the Vendor Management team, only when every contact of the vendor was tried */
  const cov=forC(vrows(VE.pack.vm,X.vendor),X.country,X.region);out.queue=uniq(cov.map(r=>r.queue).filter(Boolean)).join(' · ');
  for(const l of own)if(walk(l))return out;
  out.ownDone=true;
  const mk=(n,ord,o)=>{const p=teamOf(n)||{n:nice(n),key:nk(n)};return{k:'m:'+p.key,part:'vm',name:'Vendor Management · '+ord,sub:p.n,ppl:[p.n],vm:true,team:true,chs:teamCh(p).map(x=>({...x,note:noteOf(p.note)})),...o}};
  const names=[],boss=[];cov.forEach(r=>{VMP.forEach((f,i)=>{if(r[f]&&!names.some(x=>nk(x[0])===nk(r[f])))names.push([r[f],ORD[i]])});if(r.boss&&!boss.some(x=>nk(x)===nk(r.boss)))boss.push(r.boss)});
  const inM=new Set(names.map(x=>nk(x[0])).concat(boss.map(nk))),reg=VE.pack.team.filter(p=>inReg(p,X.region)&&!inM.has(p.key)&&!MGMT.test(p.lv||'')),ord=(a,b)=>LVN(a.lv)-LVN(b.lv)||(plain(a.th)===low(X.region)?0:1)-(plain(b.th)===low(X.region)?0:1);
  for(const x of names)if(walk(mk(x[0],x[1])))return out;
  if(!vmSeen){for(const p of reg.filter(p=>!BACK.test(p.lv||'')).sort(ord))if(walk(mk(p.n,p.lv||'team')))return out;if(!vmSeen)for(const p of reg.filter(p=>BACK.test(p.lv||'')).sort(ord))if(walk(mk(p.n,'back-up')))return out}
  /* 3. Management Support */
  for(const n of boss.length?boss:VE.pack.team.filter(p=>MGMT.test(p.lv||'')&&inReg(p,X.region)).map(p=>p.n))if(walk(mk(n,'',{name:'Management Support',part:'boss',vm:false})))return out;
  return out}

/* ================= the pop-up ================= */
const Q=':is(#ve-modal,#ve-set) ';
const CSS=('#ve-modal{position:fixed;inset:0;z-index:62;background:rgba(10,28,46,.72);display:flex;align-items:center;justify-content:center;padding:8px;font-family:Inter,system-ui,-apple-system,Segoe UI,sans-serif;color:#10262d}#ve-set{font-size:13px;color:#10262d}'+
'@*{box-sizing:border-box;min-width:0}@.bx{background:#f3f6f7;border-radius:16px;box-shadow:0 20px 60px rgba(0,0,0,.45);width:100%;max-width:1080px;max-height:96vh;display:flex;flex-direction:column;overflow:hidden}'+
'@.hd{background:linear-gradient(90deg,#0b4d5c,#0a3f4f,#072c3b);color:#fff;padding:9px 14px 0;display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px}@.mk{width:30px;height:30px;border-radius:9px;background:#f59e0b;display:grid;place-items:center;font-size:16px;flex:none}@.hd h2{margin:0;font-size:15px;font-weight:800}@.hd p{margin:0;font-size:11px;opacity:.85}@.x{margin-left:auto;background:rgba(255,255,255,.14);border:0;color:#fff;width:32px;height:32px;border-radius:9px;font-size:16px;cursor:pointer}'+
'@.tabs{width:100%;display:flex;gap:2px;flex-wrap:wrap}@.tabs button{background:none;border:0;color:#cfe3e8;padding:7px 11px 9px;font-weight:700;font-size:12.5px;cursor:pointer;border-bottom:3px solid transparent}@.tabs button[aria-selected=true]{color:#fff;border-color:#f59e0b}@.bd{overflow:auto;padding:10px 12px 14px;flex:1;font-size:13px}'+
'@.card{background:#fff;border:1px solid #dde6e9;border-radius:14px}@.bar{display:flex;flex-wrap:wrap;gap:5px 16px;align-items:center;padding:7px 12px;margin-bottom:10px;font-size:12px;color:#5d7179}@.bar b{color:#10262d;font-weight:700}@.bar select{border:1px solid #d1d5db;border-radius:8px;padding:3px 7px;font-size:12px;background:#fff;color:#10262d;max-width:220px}'+
'@.grid{display:grid;grid-template-columns:minmax(0,300px) minmax(0,1fr);gap:12px;align-items:start}@media(max-width:820px){@.grid{grid-template-columns:minmax(0,1fr)}}@.pad{padding:11px 12px}@h3{margin:0 0 2px;font-size:14px;font-weight:800}@h4{margin:12px 0 4px;font-size:12.5px;font-weight:800;color:#0b4d5c}@.mut{color:#5d7179;font-size:11.5px;margin:0}'+
'@.sec{display:flex;justify-content:space-between;align-items:baseline;gap:8px;margin-top:11px;padding-bottom:3px;border-bottom:2px solid #dde6e9;font-size:12px;color:#0b4d5c}@.sec b{font-weight:800;flex:1}@.sec span{font-size:11px;color:#5d7179;white-space:nowrap;flex:none}@.lv{display:flex;gap:9px;width:100%;text-align:left;border:1px solid #dde6e9;border-radius:11px;background:#fff;padding:7px 9px;margin-top:6px;cursor:pointer;font:inherit;color:inherit;align-items:flex-start}@.lv.cur{border:2px solid #f59e0b;background:#fffaf0}@.lv.done{background:#f7faf9}@.lv.skip{opacity:.72;cursor:default;background:#f6f7f8}@.lv.on{outline:2px solid #0b4d5c;outline-offset:-1px}@.dot{width:22px;height:22px;border-radius:50%;background:#8a9ba1;color:#fff;font-weight:800;font-size:11px;display:grid;place-items:center;flex:none;margin-top:1px}@.cur .dot{background:#f59e0b}@.done .dot{background:#17a863}@.lv b{display:block;font-size:12.5px}@.lv span.s{display:block;font-size:11px;color:#5d7179}'+
'@.chs{display:flex;flex-wrap:wrap;gap:6px;margin:5px 0 9px}@.ch{border:1px solid #cfd9dd;border-radius:10px;background:#fff;padding:5px 10px;font:inherit;font-size:12px;cursor:pointer;text-align:left;color:#10262d}@.ch b{display:block;font-size:12.5px}@.ch span{font-size:10.5px;color:#5d7179}@.ch[aria-pressed=true]{border:2px solid #0b4d5c;padding:4px 9px;background:#eef6f8}@.ch.no span{color:#a35b00}@.ch.stop span{color:#b3261e}@.ch.yes span,@.ch.still span{color:#0f7a47;font-weight:700}@.ch[disabled]{opacity:.5;cursor:not-allowed}'+
'@.who{border:1px solid #bfe6cf;background:#f2fbf6;border-radius:12px;padding:9px 12px;display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 12px;align-items:center}@.lab{font-size:10.5px;font-weight:700;color:#5d7179}@.nm{font-size:14px;font-weight:800}@.det{font-size:15px;font-weight:700;color:#0b4d5c;overflow-wrap:anywhere}@.hrs{grid-column:1/-1;font-size:11.5px;color:#5d7179;border-top:1px dashed #cfe6d9;padding-top:5px;margin-top:2px}'+
'@.btn{min-height:30px;border-radius:8px;border:1px solid #d1d5db;background:#fff;padding:4px 11px;font:inherit;font-weight:700;cursor:pointer;font-size:12.5px;color:#10262d;text-decoration:none;display:inline-flex;align-items:center;gap:5px}@.btn.p{background:#0b4d5c;border-color:#0b4d5c;color:#fff}@.btn.g{background:#17a863;border-color:#17a863;color:#fff}@.btn.w{background:#f59e0b;border-color:#f59e0b;color:#1f1300}@.btn.r{background:#b3261e;border-color:#b3261e;color:#fff}@.btn[disabled]{opacity:.5;cursor:not-allowed}@.btn.s{min-height:24px;padding:1px 8px;font-size:11.5px}@.acts{display:flex;flex-wrap:wrap;gap:7px;margin-top:9px}'+
'@label.f{display:block;font-size:11px;font-weight:700;color:#5d7179;margin:10px 0 3px}@textarea{width:100%;min-height:46px;border:1px solid #d1d5db;border-radius:9px;padding:6px 9px;font:inherit;font-size:12.5px;resize:vertical;background:#fff;color:#10262d}@.box{font-size:12px;border-radius:10px;padding:8px 11px;margin-top:9px;background:#eef3f4}@.box.ok{background:#e6f6ee;color:#0f5c38}@.box.wa{background:#fff4e0;color:#7a4500}@.box.er{background:#fdeceb;color:#b3261e}'+
'@.st{display:inline-block;border-radius:999px;padding:1px 9px;font-weight:700;font-size:11px;background:#eef3f4;color:#5d7179}@.st.ok{background:#d9f3e4;color:#0f5c38}@.st.wa{background:#ffe7bf;color:#7a4500}@.st.er{background:#fbd9d7;color:#8f1d17}'+
'@.le{display:grid;grid-template-columns:92px minmax(0,1fr);gap:1px 9px;padding:5px 0;border-bottom:1px dashed #dde6e9;font-size:12px}@.le:last-child{border-bottom:0}@.le .t{color:#5d7179;font-size:11px}@.le .n{grid-column:2;color:#42565e;font-size:11.5px;white-space:pre-wrap}@.oc{font-weight:700}@.oc.no{color:#a35b00}@.oc.stop{color:#b3261e}@.oc.yes,@.oc.still{color:#0f7a47}@.lk{background:none;border:0;padding:0;font:inherit;font-size:11.5px;font-weight:700;color:#0066cc;text-decoration:underline;cursor:pointer}'+
'@table{border-collapse:collapse;width:100%;font-size:12px}@th,@td{text-align:left;padding:5px 7px;border-bottom:1px solid #e3eaec;vertical-align:top}@th{font-size:10.5px;color:#5d7179;font-weight:700;background:#f4f7f8;position:sticky;top:0}@.sc{overflow:auto;max-height:340px;border:1px solid #dde6e9;border-radius:10px;margin-top:6px}@.p2{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,340px),1fr));gap:10px;align-items:start}@ol{margin:4px 0 0;padding-left:20px;font-size:12px;list-style:decimal}@ol li{margin:4px 0}@.ct{padding:6px 0;border-bottom:1px solid #e3eaec}@.ct:last-child{border-bottom:0}@.cn{font-weight:700;font-size:13px}@.cd{display:flex;flex-wrap:wrap;gap:4px 7px;align-items:center;margin-top:2px}@.cd span{color:#0b4d5c;font-weight:600;overflow-wrap:anywhere}'+
'@.cal td,@.cal th{padding:3px 2px;text-align:center;font-size:10px;border:1px solid #e8eef0;min-width:26px}@.cal td:first-child,@.cal th:first-child{position:sticky;left:0;background:#fff;text-align:left;min-width:170px;font-size:11.5px;z-index:1;padding:3px 7px}@.cal .o{background:#eef0f2;color:#8a9399}@.cal .p{background:#ffe2b3;color:#8a4b00;font-weight:800}@.cal .w{background:#dff4e8;color:#0f5c38;font-weight:700}@.cal .we{color:#b3261e}@.cal .now{outline:2px solid #0b4d5c;outline-offset:-2px}'+
'@.kp{display:flex;flex-wrap:wrap;gap:7px;margin:7px 0}@.kp div{border:1px solid #dde6e9;border-radius:10px;padding:5px 11px;background:#fff}@.kp b{display:block;font-size:15px}@.kp span{font-size:10.5px;color:#5d7179}@.iss{max-height:200px;overflow:auto;font-size:11.5px;margin-top:6px}@.iss div{padding:3px 0;border-bottom:1px solid #e3eaec}@.iss .err{color:#b3261e;font-weight:700}@.iss .warn{color:#a35b00}@.plus{color:#0f7a47;font-weight:700}@.minus{color:#b3261e;font-weight:700}@.emp{padding:26px 14px;text-align:center;color:#5d7179}').replace(/@(?!media)/g,Q);
function css(){if($('ve-css'))return;const s=document.createElement('style');s.id='ve-css';s.textContent=CSS;document.head.appendChild(s)}
const isOpen=()=>{const m=$('ve-modal');return !!m&&m.style.display!=='none'};
function shell(){
  let m=$('ve-modal');if(m)return m;css();m=document.createElement('div');m.id='ve-modal';m.setAttribute('role','dialog');m.setAttribute('aria-modal','true');m.setAttribute('aria-labelledby','ve-title');m.style.display='none';
  m.innerHTML='<div class="bx"><div class="hd"><div class="mk">📞</div><div><h2 id="ve-title">Vendor Escalation</h2><p id="ve-sub"></p></div><button type="button" class="x" id="ve-x" aria-label="Close">✕</button><div class="tabs" role="tablist"><button type="button" role="tab" data-tab="esc">Escalation</button><button type="button" role="tab" data-tab="path">Supply chain, order management and after hours</button></div></div><div class="bd" id="ve-bd"></div></div>';
  document.body.appendChild(m);m.addEventListener('mousedown',e=>{if(e.target===m)close()});$('ve-x').onclick=close;
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&isOpen()){e.stopImmediatePropagation();e.preventDefault();close()}},true);
  m.addEventListener('click',onClick);m.addEventListener('change',onChange);m.addEventListener('input',e=>e.stopPropagation());return m}
function close(){const m=$('ve-modal');if(m)m.style.display='none';VE.cid='';VE.sel='';VE.lv=''}
window.__veClose=close;
window.__veReal=async function(cid){
  const c=getCase(cid);if(!c){note('Case not found');return}
  const m=shell();VE.cid=cid;VE.tab='esc';VE.sel='';VE.lv='';VE.sig='';m.style.display='flex';watch();fromCache(metaTs());
  if(VE.pack)draw();else $('ve-bd').innerHTML='<div class="emp">Loading the contacts…</div>';
  try{await load();if(VE.cid===cid)draw()}catch(e){if(!VE.pack)$('ve-bd').innerHTML='<div class="emp">'+esc(e&&e.message||'Could not load the contacts')+'<div class="acts" style="justify-content:center"><button type="button" class="btn" data-act="again">Try again</button></div></div>'}};
/* the open case changed on another screen, or a shift started / ended: drawn again (what is being typed stays) */
let WT=null;function watch(){if(WT)return;WT=setInterval(()=>{try{if(!isOpen()||!VE.pack||VE.tab!=='esc')return;const c=getCase(VE.cid);if(c&&sigOf(c)!==VE.sig)draw()}catch(e){}},1500)}
const sigOf=c=>{const a=mnl();return JSON.stringify([c.esc||null,c.vendor&&c.vendor.name,c.site&&c.site.country,c.closed,VE.ts,a.d,Math.floor(a.h*4)])};
const telOf=s=>{const m=/\+?[\d][\d\s().-]{5,}/.exec(String(s||''));if(!m)return '';let t=m[0].replace(/[^\d+]/g,'').replace(/^\+630/,'+63');return t.length>=7?t:''},mailOf=s=>{const m=/[\w.+'-]+@[\w-]+(?:\.[\w-]+)+/.exec(String(s||''));return m?m[0]:''};
function links(t,det,c,lad){const mail=mailOf(det),tel=mail?'':telOf(det);let h='';
  if(tel)h+='<a class="btn p s" href="tel:'+esc(tel)+'">Call</a>';
  if(mail){const id=(Array.isArray(c&&c.sfdc)&&c.sfdc.find(x=>String(x||'').trim()))||(c&&c.id)||'',tried=lad?lad.entries.filter(e=>e.o==='no'||e.o==='stop').map(e=>'- '+(e.lv||'')+', '+e.t+', '+e.who+': '+VEOUT[e.o]):[];
    const sub='Vendor escalation: '+(lad&&lad.vendor||'vendor')+' - case '+id,body='Hello,\n\nWe need your help with '+(lad&&lad.vendor||'the vendor')+(lad&&lad.country?' ('+lad.country+')':'')+' for case '+id+'.\n'+(tried.length?'\nContacted so far:\n'+tried.join('\n')+'\n':'')+'\nThank you,\n'+(SIM_USER||'');
    h+=low(t)==='microsoft teams'?'<a class="btn p s" target="_blank" rel="noopener" href="https://teams.microsoft.com/l/chat/0/0?users='+encodeURIComponent(mail)+'">Open Teams chat</a>':'<a class="btn p s" href="mailto:'+esc(mail)+'?subject='+encodeURIComponent(sub)+'&body='+encodeURIComponent(body)+'">Write email</a>'}
  return h+(det?'<button type="button" class="btn s" data-copy="'+esc(det)+'">Copy</button>':'')}
const when=ts=>{try{return typeof fmtDT==='function'?fmtDT(ts):new Date(ts).toLocaleString()}catch(e){return ''}};

function draw(){
  if(!isOpen())return;const c=getCase(VE.cid);if(!c){close();return}const bd=$('ve-bd');VE.sig=sigOf(c);
  document.querySelectorAll('#ve-modal [data-tab]').forEach(b=>b.setAttribute('aria-selected',b.dataset.tab===VE.tab));
  $('ve-sub').textContent='Case '+c.id+(c.account?' · '+c.account:'');
  if(empty()){bd.innerHTML='<div class="card emp"><b>The contacts are not in PAT yet.</b><br>A manager imports the escalation workbook once in Settings → Timezone and Data → Vendor escalation.'+(canSet()?'<div class="acts" style="justify-content:center"><button type="button" class="btn p" data-act="settings">Open that section</button></div>':'')+'</div>';return}
  const keep=$('ve-note')?$('ve-note').value:VE.note||'',foc=document.activeElement&&document.activeElement.id==='ve-note'?[document.activeElement.selectionStart,document.activeElement.selectionEnd]:null,top=bd.scrollTop;
  bd.innerHTML=VE.tab==='path'?pathHtml(c):escHtml(c);VE.note='';
  const n=$('ve-note');if(n&&keep){n.value=keep}if(n&&foc){n.focus();try{n.setSelectionRange(foc[0],foc[1])}catch(e){}}bd.scrollTop=top}

function barHtml(c,X,lad){
  const M=VE.pack.vend.concat(VE.pack.vm),vs=uniq(M.map(r=>r.vendor)).sort(),opts=vs.filter(v=>!X.country||forC(vrows(M,v),X.country,X.region).length);
  const cs=uniq(M.flatMap(r=>isAll(r.country)?[]:String(r.country).split(/[,;]/).map(s=>s.trim())).concat(VE.pack.om.flatMap(r=>String(r.country||'').split(',').map(s=>s.trim())))).filter(Boolean).sort();
  const vSel=!(c.vendor&&c.vendor.name),cSel=!(c.site&&c.site.country);
  return '<div class="card bar"><span>Vendor <b>'+(vSel?'':esc(X.vendor))+'</b>'+(vSel?'<select id="ve-v" aria-label="Vendor"><option value="">Choose the vendor…</option>'+uniq(opts.concat(vs)).map(v=>'<option'+(v===X.vendor?' selected':'')+'>'+esc(v)+'</option>').join('')+'</select>':'')+'</span>'+
    '<span>Country <b>'+(cSel?'':esc(X.country))+'</b>'+(cSel?'<select id="ve-c" aria-label="Country"><option value="">Choose the country…</option>'+uniq((X.country?[X.country]:[]).concat(cs)).map(v=>'<option'+(ck(v)===ck(X.country)?' selected':'')+'>'+esc(v)+'</option>').join('')+'</select>':'')+'</span>'+
    (X.region?'<span>Region <b>'+esc(X.region)+'</b></span>':'')+(lad&&lad.queue?'<span>Vendor queue <b>'+esc(lad.queue)+'</b> <button type="button" class="btn s" data-copy="'+esc(lad.queue)+'">Copy</button></span>':'')+
    '<span style="margin-left:auto">Manila time <b>'+esc(mnl().t)+'</b></span></div>'}

function escHtml(c){
  const lad=ladder(c),X=lad;let h=barHtml(c,X,lad);
  if(!X.vendor)return h+'<div class="card emp"><b>Choose the vendor first.</b><br>The levels follow the vendor recorded on the case.<div class="acts" style="justify-content:center"><button type="button" class="btn p" data-act="vs">Open the Vendor Selector</button></div><div class="mut" style="margin-top:8px">A vendor that is not in the rate card can be chosen in the list above.</div></div>';
  if(!X.region||X.needC)return h+'<div class="card emp"><b>Choose the site country.</b><br>'+(X.needC?'The contacts of '+esc(X.vendor)+' are different per country.':'The levels and the team on shift depend on it.')+'</div>';
  const O=lad.levels;let v=O.find(l=>l.k===VE.lv&&!l.skip)||lad.cur||O.filter(l=>!l.skip).pop()||null;if(lad.hold&&!VE.lv){const l=O.find(y=>y.chs.some(ch=>chKey(ch)===chKey(lad.hold)));if(l)v=l}
  /* left: the levels reached so far: the vendor's own contacts, then the Vendor Management team */
  const whereT=esc(X.vendor)+(X.country?' in '+esc(X.country):''),head=(t,s)=>'<div class="sec"><b>'+t+'</b>'+(s?'<span>'+s+'</span>':'')+'</div>';
  const row=l=>{const cur=l===lad.cur,sub=l.skip?'Skipped: '+(l.skip==='PTO'?'on PTO':'not on shift now')+(l.next?' · back '+l.next+' Manila':''):l.done?'No response · every contact tried':lad.hold&&l.chs.some(x=>chKey(x)===chKey(lad.hold))?'Responding · on hold':l.n0+' of '+l.tot+' contacts tried';
    return '<button type="button" class="lv'+(l.done?' done':'')+(l.skip?' skip':'')+(cur?' cur':'')+(l===v?' on':'')+'" data-lv="'+esc(l.k)+'"'+(l.skip?' aria-disabled="true"':'')+'><span class="dot">'+(l.done?'✓':l.skip?'–':l.n||(l.vm?'VM':'★'))+'</span><span><b>'+esc(l.name)+'</b><span class="s">'+esc(l.sub||'')+'</span><span class="s">'+esc(sub)+'</span></span></button>'};
  h+='<div class="grid"><div class="card pad"><h3>Levels'+(lad.round>1?' · round '+lad.round:'')+'</h3>'+head('1 · Contacts of '+whereT,lad.own?lad.own+' level'+(lad.own>1?'s':''):'');
  h+=lad.own?O.filter(l=>l.part==='vendor').map(row).join(''):'<div class="box">No contacts of this vendor are in PAT yet'+(X.country?' for '+esc(X.country):'')+', so it starts with the Vendor Management team.'+(canSet()?' <button type="button" class="lk" data-act="settings">Add them</button>':' A manager adds them when the vendor has given them.')+'</div>';
  h+=head('2 · Vendor Management team',lad.ownDone?'':'locked');
  h+=lad.ownDone?(lad.own?'<p class="mut" style="margin-top:4px">Every contact of the vendor was tried.</p>':'')+O.filter(l=>l.part!=='vendor').map(row).join(''):'<p class="mut" style="margin-top:4px">🔒 Opens when every contact of '+esc(X.vendor)+' was tried without a response.</p>';
  h+='<p class="mut" style="margin-top:9px">'+(lad.cur?'The next level appears when every contact here was tried without a response.':'Every level was tried.')+'</p></div><div class="card pad">';
  /* right: the level being worked on */
  const ro=!!c.closed;
  if(v){
    const list=v.chs;let ch=list.find(x=>chKey(x)===VE.sel);if(!ch&&lad.hold)ch=list.find(x=>chKey(x)===chKey(lad.hold));if(!ch)ch=list.find(x=>!x.off&&!lad.state(x))||list.find(x=>!x.off)||list[0];VE.sel=chKey(ch);VE.lvK=v.k;
    const st=lad.state(ch),p=v.team?teamOf(ch.who):null,d=p&&planned(p)&&!MGMT.test(p.lv||'')?dayVal(p,lad.at.d):'',multi=uniq(list.map(x=>nk(x.who))).length>1;
    h+='<h3>'+esc(v.name)+(v.sub?' · '+esc(v.sub):'')+'</h3><p class="mut">Try every type of communication. '+(v.vm?'On shift by the schedule in Manila time.':'')+'</p><div class="lab" style="margin-top:8px">Type of communication</div><div class="chs">'+
      list.map(x=>{const s=lad.state(x);return '<button type="button" class="ch '+esc(s)+'" data-ch="'+esc(chKey(x))+'" aria-pressed="'+(x===ch)+'"'+(x.off&&!s?' disabled':'')+'><b>'+esc(x.t)+(multi?' · '+esc(x.who):'')+'</b><span>'+(x.off&&!s?(x.off==='PTO'?'On PTO':'Not on shift'):s==='no'?'Tried · no response':s==='stop'?'Stopped responding':s?'Responding':'Not tried yet')+'</span></button>'}).join('')+'</div>'+
      '<div class="who"><div><div class="lab">Contact person</div><div class="nm">'+esc(ch.who||'—')+'</div></div><div></div><div><div class="lab">'+(low(ch.t)==='phone'?'Phone number':low(ch.t)==='email'?'Email address':low(ch.t)==='sfdc queue'?'Queue':'Contact detail')+'</div><div class="det">'+esc(ch.det||'No detail in the workbook')+'</div></div><div class="acts" style="margin:0">'+links(ch.t,ch.det||'',c,lad)+'</div>'+
      (ch.note||d?'<div class="hrs">'+(d?'Today '+esc(d)+' Manila'+(ch.off?'':' · on shift now')+(ch.note?' · ':''):'')+esc(ch.note||'')+'</div>':'')+'</div>';
    const H=lad.hold,isH=H&&chKey(H)===chKey(ch);
    if(ro)h+='<div class="box">The case is closed: the record below can be read, nothing new is added.</div>';
    else{
      h+='<label class="f" for="ve-note">What you did and what was said (optional)</label><textarea id="ve-note" placeholder="For example: called twice, left a voicemail with the case number" maxlength="600"></textarea>';
      if(H&&!isH)h+='<div class="box ok"><b>'+esc(H.who)+' ('+esc(H.t)+') is responding.</b> The escalation is on hold. If they stop, record it on their contact.</div><div class="acts"><button type="button" class="btn p" data-act="hold">Go to '+esc(H.who)+'</button></div>';
      else if(isH)h+='<div class="box ok"><b>'+esc(H.who)+' is responding.</b> The escalation is on hold. Record each follow-up; if they stop answering, record that too and it continues.</div><div class="acts"><button type="button" class="btn g" data-o="still">Still responding</button><button type="button" class="btn r" data-o="stop">Stopped responding</button></div>';
      else if(st==='no'||st==='stop')h+='<div class="box wa">'+(st==='stop'?'This contact stopped responding.':'Already tried without a response.')+(lad.cur===v?' Choose one that was not tried yet.':'')+'</div><div class="acts"><button type="button" class="btn g" data-o="yes">They responded after all</button></div>';
      else h+='<div class="acts"><button type="button" class="btn w" data-o="no">Contacted, no response</button><button type="button" class="btn g" data-o="yes">Got a response</button></div>'}}
  if(!lad.cur&&!lad.hold&&!ro)h+='<div class="box er"><b>Every level was tried.</b> Tell the POC on duty, or start a new round when there is a new reason to contact them again.</div>';
  if(!ro&&lad.entries.length&&(!lad.cur||lad.hold||lad.levels.some(l=>l.done)))h+='<div class="acts"><button type="button" class="btn s" data-act="round" title="For a new visit or a new problem: the levels start again, the record stays">Start a new round</button></div>';
  /* the record */
  const E=lad.entries.slice().sort((a,b)=>(+b.at||0)-(+a.at||0)),mineLast=E[0]&&!ro&&nk(E[0].by)===nk(SIM_USER)&&srvNow()-(+E[0].at||0)<10*60000?E[0].id:'';
  h+='<h4>Escalation record ('+E.filter(e=>e.o!=='round').length+')</h4>'+(E.length?E.map(e=>'<div class="le"><span class="t">'+esc(when(e.at))+'</span><span>'+(e.o==='round'?'<b>New round started</b>':'<b>'+esc(e.lv||'')+'</b> · '+esc(e.t)+' · '+esc(e.who)+(e.det?' ('+esc(e.det)+')':'')+' · <span class="oc '+esc(e.o)+'">'+esc(VEOUT[e.o]||e.o)+'</span>')+(e.v&&X.vendor&&!vsame(e.v,X.vendor)?' · '+esc(e.v):'')+' · by '+esc(e.by||'')+(e.id===mineLast?' · <button type="button" class="lk" data-undo="'+esc(e.id)+'">undo</button>':'')+'</span>'+(e.note?'<span class="n">'+esc(e.note)+'</span>':'')+'</div>').join(''):'<p class="mut">Nothing yet. Every attempt is saved on the case and shows to everyone.</p>');
  return h+'</div></div>'}

/* ---------- other pathways for the case's region and country ---------- */
function pathHtml(c){
  const lad=ladder(c),X=lad,P=VE.pack,r=X.region,k=X.country;let h=barHtml(c,X,null);if(!r)return h+'<div class="card emp"><b>Choose the site country.</b><br>These contacts depend on it.</div>';
  const inC=cov=>k?covers(cov,k,r):true,line=(a,b,d,n)=>'<div class="ct"><div class="lab">'+esc(a||'')+'</div>'+(b?'<div class="cn">'+esc(b)+'</div>':'')+(n?'<div class="mut">'+esc(n)+'</div>':'')+[].concat(d||[]).filter(Boolean).map(x=>'<div class="cd"><span>'+esc(x)+'</span>'+links('',x,c,null)+'</div>').join('')+'</div>',tb=rows=>rows.join('');
  const lvN=x=>{const m=/\b(?:l|level\s*)(\d)\b/i.exec(String(x.role||''));return m?+m[1]:/lead/i.test(x.role||'')?9:8};
  const S=P.sc.filter(x=>regKey(x.region)===r&&inC(x.cov)).map((x,i)=>[lvN(x),i,x]).sort((a,b)=>a[0]-b[0]||a[1]-b[1]).map(x=>x[2]),O=r==='APJ'?P.om.filter(x=>k&&covers(x.country,k,r)):[],A=r==='APJ'?P.apjc.filter(x=>k&&covers(x.cov,k,r)):[],card=(t,sub,b)=>b?'<div class="card pad"><h3>'+t+'</h3>'+(sub?'<p class="mut">'+sub+'</p>':'')+b+'</div>':'';
  h+='<div class="p2">';
  h+=card('Supply chain and order management','Level 1 first, then the next level.',(O.length||S.length||A.length)?tb(O.map(x=>line('Order management, level 1',/@/.test(x.l1)?'':x.l1,/@/.test(x.l1)?mailOf(x.l1):'',[x.how,x.cov].filter(Boolean).join(' · '))).concat(O.filter(x=>x.l2&&!/^not specified/i.test(x.l2)).map(x=>line('Level 2, country lead',x.l2,'',''))).concat(S.map(x=>line(x.role,x.who,x.det,[x.purpose,x.hours].filter(Boolean).join(' · ')))).concat(A.map(x=>line('Regional contact',x.who,x.email,'')))):'');
  const oa=r==='APJ'?P.apjooh.filter(x=>inC(x.cov)):[],oe=r==='EMEA'?P.emeaooh:[];
  h+=card('After hours',oa.length||oe.length?'':'',oa.length?tb(oa.map(x=>line('First escalation contact',x.who,'',x.cov)).concat(uniq(oa.map(x=>x.dl)).filter(Boolean).map(d=>line('Always copy','Distribution list',d,uniq(oa.map(x=>x.how)).join(' '))))):oe.length?tb(oe.map(x=>line(x.type,[x.win,x.hours].filter(Boolean).join(' · '),'',x.how))):'');
  const Cr=r==='AMS'?P.carriers.filter(x=>inC(x.cov)||/international/i.test(x.ship||'')):[];
  h+=card('Carriers','Choose the carrier of the shipment.',Cr.length?tb(Cr.map(x=>line(x.carrier,[x.ship,x.who].filter(Boolean).join(' · '),x.det,x.note))):'');
  const F={};P.flows.filter(x=>regKey(x.region)===r).forEach(x=>{(F[x.scenario]=F[x.scenario]||[]).push(x)});
  h+=card('What to do, step by step','',Object.keys(F).map(s=>'<details'+(Object.keys(F).length<3?' open':'')+' style="margin-top:6px"><summary style="cursor:pointer;font-weight:700;font-size:12.5px">'+esc(s)+'</summary><ol>'+F[s].sort((a,b)=>(+a.seq||0)-(+b.seq||0)).map(x=>'<li><b>'+esc(x.action||'')+'</b>'+(x.info?'<div class="mut">'+esc(x.info)+'</div>':'')+'</li>').join('')+'</ol></details>').join(''));
  const sp=P.special.filter(x=>regKey(x.region)===r&&x.country&&k&&covers(x.country,k,r)),ac=VE.acct[acctK(c)];
  if(ac===undefined&&VE.meta&&VE.meta.acct&&c.account){VE.acct[acctK(c)]=null;call('esc_account',{name:c.account}).then(x=>{VE.acct[acctK(c)]=x||{};if(VE.tab==='path')draw()},()=>{delete VE.acct[acctK(c)]})}
  const spA=(ac&&ac.special||[]).filter(x=>!x.country||!k||covers(x.country,k,r)),all=sp.concat(spA);
  h+=card('Special handling','',all.length?all.map(x=>'<div class="box wa"><b>'+esc(x.scenario||'')+(x.country?' · '+esc(x.country):'')+'</b><br>'+esc(x.path||'')+(x.more&&!/^source instruction/i.test(x.more)?'<div class="mut" style="margin-top:3px">'+esc(x.more)+'</div>':'')+'</div>').join(''):'');
  if(ac&&((ac.queues||[]).length||(ac.people||[]).length||(ac.cpr||[]).length)){
    const st=c.site&&c.site.state||'',cp=(ac.cpr||[]).slice().sort((a,b)=>String(a.state).localeCompare(b.state)),pick=VE.cprS||(cp.find(x=>stName(x.state)===stName(st))||{}).state||'';
    h+=card('This account','The customer\'s name stays hidden (•••). Copy gives the full queue name or address.',tb((ac.queues||[]).flatMap((q,i)=>[['PET queue','pet'],['Network operations (T2 NOC)','noc'],['NOC email','mail']].filter(f=>q[f[1]]&&!/^not specified$/i.test(q[f[1]])).map(f=>'<div class="ct"><div class="lab">'+f[0]+'</div><div class="cd"><span>'+esc(q[f[1]])+'</span><button type="button" class="btn s" data-val="'+i+'|'+f[1]+'">Copy</button></div></div>'))
      .concat((ac.people||[]).map(p=>line(p.role,p.n,[p.phone,p.email],p.tag||''))))+
      (cp.length?'<h4>CPR ticket by state</h4><div class="bar" style="padding:0;margin:0"><select id="ve-cpr" aria-label="State"><option value="">Choose the state…</option>'+cp.map(x=>'<option'+(x.state===pick?' selected':'')+'>'+esc(x.state)+'</option>').join('')+'</select>'+(pick?'<b style="font-size:15px">'+esc((cp.find(x=>x.state===pick)||{}).cpr||'')+'</b><button type="button" class="btn s" data-copy="'+esc((cp.find(x=>x.state===pick)||{}).cpr||'')+'">Copy</button>':'')+'</div>':''))}
  return h+'</div>'}
const acctK=c=>low(c.account).replace(/\s+/g,' ');
const STN={AL:'Alabama',AK:'Alaska',AZ:'Arizona',AR:'Arkansas',CA:'California',CO:'Colorado',CT:'Connecticut',DE:'Delaware',DC:'District of Columbia',FL:'Florida',GA:'Georgia',HI:'Hawaii',ID:'Idaho',IL:'Illinois',IN:'Indiana',IA:'Iowa',KS:'Kansas',KY:'Kentucky',LA:'Louisiana',ME:'Maine',MD:'Maryland',MA:'Massachusetts',MI:'Michigan',MN:'Minnesota',MS:'Mississippi',MO:'Missouri',MT:'Montana',NE:'Nebraska',NV:'Nevada',NH:'New Hampshire',NJ:'New Jersey',NM:'New Mexico',NY:'New York',NC:'North Carolina',ND:'North Dakota',OH:'Ohio',OK:'Oklahoma',OR:'Oregon',PA:'Pennsylvania',RI:'Rhode Island',SC:'South Carolina',SD:'South Dakota',TN:'Tennessee',TX:'Texas',UT:'Utah',VT:'Vermont',VA:'Virginia',WA:'Washington',WV:'West Virginia',WI:'Wisconsin',WY:'Wyoming'},stName=s=>low(STN[String(s||'').trim().toUpperCase()]||s);

/* ---------- actions ---------- */
function copyTxt(t){const done=()=>note('Copied');try{if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(t).then(done,()=>old(t,done));return}}catch(e){}old(t,done)}
function old(t,done){try{const a=document.createElement('textarea');a.value=t;a.style.cssText='position:fixed;opacity:0';document.body.appendChild(a);a.select();document.execCommand('copy');a.remove();done()}catch(e){note('Could not copy: '+t)}}
const nid=()=>'e'+Date.now().toString(36)+Math.random().toString(36).slice(2,6);
function save(c,list,action,text){c.esc=list.slice(-400);logc(c,action,SIM_USER,text);queueSave(c);try{if(openId===c.id&&typeof caseRedraw==='function')caseRedraw()}catch(e){}try{render()}catch(e){}}
function record(o){
  const c=getCase(VE.cid);if(!c||c.closed)return;const lad=ladder(c),l=lad.levels.find(x=>x.k===VE.lvK),ch=l&&l.chs.find(x=>chKey(x)===VE.sel);if(!ch)return;
  const txt=($('ve-note')&&$('ve-note').value||'').trim().slice(0,600),cur=lad.cur;
  const e={id:nid(),at:srvNow(),by:SIM_USER,v:lad.vendor,co:lad.country,k:l.k,lv:l.name,t:ch.t,who:ch.who,det:ch.det,o,r:lad.round};if(txt)e.note=txt;if($('ve-note'))$('ve-note').value='';
  save(c,(Array.isArray(c.esc)?c.esc:[]).concat([e]),'Vendor escalation',lad.vendor+' · '+l.name+' · '+ch.t+' · '+ch.who+(ch.det?' ('+ch.det+')':'')+' · '+VEOUT[o]+(txt?' · '+txt:''));
  const n=ladder(c);if(o==='yes')note('Recorded: '+ch.who+' responded. The escalation is on hold.');else if(o==='still')note('Follow-up recorded');
  else if(n.cur&&(!cur||n.cur.k!==cur.k))note('This level is used up. Next: '+n.cur.name+' · '+n.cur.sub);else if(!n.cur)note('Recorded. Every level was tried.');else note(o==='stop'?'Recorded: '+ch.who+' stopped responding. The escalation continues.':'Recorded');
  if(o==='no'||o==='stop'){VE.sel='';VE.lv=''}VE.note='';draw()}
function onClick(e){
  const t=e.target.closest('[data-tab],[data-lv],[data-ch],[data-o],[data-copy],[data-act],[data-undo],[data-val]');if(!t)return;const D=t.dataset;
  if(D.copy!=null){copyTxt(D.copy);return}
  if(D.val){const c=getCase(VE.cid),q=D.val.split('|');call('esc_value',{name:c&&c.account,i:q[0],f:q[1]}).then(r=>{if(r&&r.v)copyTxt(r.v);else note('Could not read it')},()=>note('Could not read it'));return}
  if(D.tab){VE.note=$('ve-note')?$('ve-note').value:VE.note;VE.tab=D.tab;draw();$('ve-bd').scrollTop=0;return}
  if(D.lv){if(t.classList.contains('skip')){note('Skipped by the schedule: not on shift now');return}VE.lv=D.lv;VE.sel='';draw();return}
  if(D.ch){VE.sel=D.ch;VE.lv=VE.lvK;draw();return}
  if(D.o){record(D.o);return}
  if(D.undo){const c=getCase(VE.cid),x=c&&(c.esc||[]).find(y=>y.id===D.undo);if(!x)return;VE.sel='';VE.lv='';save(c,c.esc.filter(y=>y.id!==D.undo),'Vendor escalation entry removed',(x.lv||'')+' · '+(x.t||'')+' · '+(x.who||'')+' · '+(VEOUT[x.o]||'new round'));note('Entry removed');draw();return}
  if(D.act==='hold'){VE.lv='';VE.sel='';draw()}
  else if(D.act==='round'){const c=getCase(VE.cid);if(!c||!confirm2(t))return;const lad=ladder(c);VE.sel='';VE.lv='';save(c,(c.esc||[]).concat([{id:nid(),at:srvNow(),by:SIM_USER,v:lad.vendor,co:lad.country,o:'round',r:lad.round+1}]),'Vendor escalation','New round started for '+lad.vendor);draw()}
  else if(D.act==='vs'){const id=VE.cid;close();vsOpen(id)}
  else if(D.act==='again'){window.__veReal(VE.cid)}
  else if(D.act==='settings'){close();try{openSettings();setTabTo('tz');setTimeout(()=>{const x=$('ve-set');if(x)x.scrollIntoView({block:'center'})},300)}catch(x){}}}
/* a second press confirms (no browser dialog) */
function confirm2(b){if(b.dataset.sure)return true;b.dataset.sure='1';b.textContent='Press again to start a new round';setTimeout(()=>{if(b.isConnected){delete b.dataset.sure;b.textContent='Start a new round'}},4000);return false}
function onChange(e){const id=e.target.id,c=getCase(VE.cid);e.stopPropagation();if(!c)return;
  if(id==='ve-v'||id==='ve-c'){const p=VE.pick[c.id]=VE.pick[c.id]||{};p[id==='ve-v'?'v':'c']=e.target.value;VE.lv='';VE.sel='';draw()}else if(id==='ve-cpr'){VE.cprS=e.target.value;draw()}}

/* ================= the workbook: one description for reading, checking and building every sheet ================= */
/* [field, header, width, hint, other headers that mean the same] */
const SHEETS=[
 {k:'vend',n:'Vendor Contacts',tab:'FF17A863',sig:['vendor','level','contactperson','phone','email'],t:'Step 1: each vendor\'s own escalation contacts',
  d:'One row = one contact person of the vendor. Level 1 is contacted first, then 2, 3 and so on: as many levels as the vendor has given (up to 20). To add a level, add a row with the next number. To remove a level, delete its rows. The yellow rows wait for the vendor\'s contacts; they are ignored until they are filled in.',
  c:[['vendor','Vendor',28,'Choose from the list'],['country','Country',20,'All, or the country'],['level','Level',8,'1 = first'],['who','Contact person',28,'A name, or a desk like Dispatch'],['pos','Position',24,'For example Service manager'],['phone','Phone',24,'With country code'],['email','Email',34,''],['teams','Microsoft Teams',22,'Yes, or the Teams address'],['other','Other way to reach',34,'Type: detail, like WhatsApp: +1 555 ...',['otherwaytoreach','other']],['hours','Hours',26,'When they can be reached'],['note','Note',40,'Shown to the agent']]},
 {k:'vm',n:'VM Team by Vendor',tab:'FF5B3FD0',sig:['vendor','country','1st','2nd'],t:'Step 2: the Vendor Management team by vendor and country',
  d:'Who covers the vendor in that country, in the order they are contacted. PAT offers them only after every contact of the vendor (sheet "Vendor Contacts") was tried, and skips people who are OFF or on PTO. A vendor without a row here goes to the people on shift for the region. Phone, email and Teams of these people are in "VM Team".',
  c:[['vendor','Vendor',28,'Choose from the list'],['country','Country',24,'All, or countries with commas'],['region','Region',10,'AMS, EMEA or APJ'],['p1','1st',26,'Contacted first'],['p2','2nd',26,'When the 1st did not respond'],['p3','3rd',26,''],['p4','4th',22,''],['p5','5th',22,''],['boss','Management Support',26,'Always last'],['queue','Vendor queue',38,'Shown to the agent'],['note','Note',46,'Shown to the agent']]},
 {k:'team',n:'VM Team',tab:'FF5B3FD0',sig:['name','theater','level','sun','sat'],t:'Vendor Management team and its usual week (Manila time)',
  d:'One row per person: the usual week and how to reach them. "VM Team by Vendor" says who covers which vendor; for any other vendor PAT takes the people on shift for the region (1st, 2nd, 3rd). The back-up is contacted only when nobody else is on shift, Management Support last. The usual week counts for every day without an entry in a month sheet.',
  c:[['n','Name',28,'First and last name'],['th','Theater',18,'AMS, EMEA, APJ, or several: EMEA / AMS'],['lv','Level',20,'1st, 2nd, 3rd, Back-up or Management Support'],...['SUN','MON','TUE','WED','THU','FRI','SAT'].map((d,i)=>['w'+i,d,13,'Shift or OFF']),['phone','Phone',20,'With country code'],['email','Email',32,''],['teams','Teams',20,'Yes, or how to reach them'],['note','Note',46,'Shown to the agent']]},
 {k:'sc',n:'Supply Chain Contacts',tab:'FF0B4D5C',sig:['region','escalationrole'],t:'Supply chain and order management contacts',d:'Shown in the second tab of Vendor Escalation for the region and country of the case. Coverage: countries with commas, or All AMS / All EMEA / All APJ.',
  c:[['region','Region',10,'AMS, EMEA or APJ'],['cov','Country / Coverage',44,'Countries, or All AMS',['countrycoverage']],['role','Escalation role',28,'For example Level 1'],['who','Contact / Team',30,'',['contactteam','contact']],['det','Email / Contact detail',34,'',['emailcontactdetail','email']],['purpose','Purpose / Level',28,'',['purposelevel','purpose']],['hours','Hours',18,'',['hourssource','hours']]]},
 {k:'om',n:'APJ OM Country Routing',tab:'FF0B4D5C',sig:['country','ordermanagementl1'],t:'APJ order management by country',d:'Order management level 1 and the country lead (level 2).',
  c:[['country','Country',26,'Countries with commas'],['l1','Order Management L1',38,'',['ordermanagementl1']],['l2','Country Lead / OM L2',28,'',['countryleadoml2']],['how','Routing instruction',44,'',['routinginstruction']],['cov','Coverage',22,'Hours']]},
 {k:'apjc',n:'APJ Regional Contacts',tab:'FF0B4D5C',sig:['countrycoverage','contact','email'],t:'APJ regional contacts',d:'',
  c:[['cov','Country / Coverage',36,'Countries with commas or +',['countrycoverage']],['who','Contact',30,''],['email','Email',36,'']]},
 {k:'apjooh',n:'APJ OOH Contacts',tab:'FFB45309',sig:['countrycoverage','firstescalationcontact'],t:'APJ after-hours contacts',d:'',
  c:[['cov','Country / Coverage',36,'',['countrycoverage']],['who','First escalation contact',30,'',['firstescalationcontact']],['dl','Mandatory copied distribution list',42,'',['mandatorycopieddistributionlist','mandatorycopied']],['how','Instruction',46,'']]},
 {k:'emeaooh',n:'EMEA OOH Pathway',tab:'FFB45309',sig:['coveragetype','windowfunction'],t:'EMEA after-hours pathway',d:'',
  c:[['type','Coverage type',24,''],['win','Window / Function',36,'',['windowfunction']],['hours','Contact / Hours',30,'',['contacthours']],['how','Required action / Notes',60,'',['requiredactionnotes','requiredaction']]]},
 {k:'flows',n:'Operational Communication Flows',tab:'FF0B4D5C',sig:['region','scenario','sequence'],t:'What to do, step by step',d:'Steps of one scenario share the same Region and Scenario; Sequence is the order.',
  c:[['region','Region',10,'AMS, EMEA or APJ'],['scenario','Scenario',38,''],['seq','Sequence',10,'1, 2, 3 ...'],['action','Action / Channel',54,'',['actionchannel','action']],['info','Decision / Required information',70,'',['decisionrequiredinformation','decision']]]},
 {k:'carriers',n:'Carrier Contacts',tab:'FF0B4D5C',sig:['carrier','shipment'],t:'Carrier contacts (AMS)',d:'',
  c:[['carrier','Carrier',16,''],['ship','Shipment',36,'',['shipmentservice']],['cov','Country / Coverage',26,'',['countrycoverage']],['who','Contact',30,''],['det','Contact detail',42,''],['note','Note',36,'']]},
 {k:'special',n:'Special Handling Rules',tab:'FFB45309',sig:['region','accountcountry','scenario'],t:'Special handling',d:'Account / Country: the account, the country, or both. A rule for an account is shown only on cases of that account.',
  c:[['region','Region',10,'AMS, EMEA or APJ'],['ac','Account / Country',30,'',['accountcountry']],['scenario','Scenario',28,''],['path','Required pathway',70,'',['requiredpathway']],['more','Additional instructions',60,'',['additionalinstructions','additional']]]},
 {k:'queues',n:'Account PET and NOC Routing',tab:'FF7F1D1D',sig:['account','region','petqueue'],acct:1,t:'Account queues and network operations',d:'Accounts are stored under their PAT pseudonym. An account without a pseudonym in the app\'s Secrets is not stored.',
  c:[['acct','Account',34,'Real name or PAT pseudonym'],['region','Region',10,''],['pet','PET Queue',38,'',['petqueue']],['noc','T2 NOC Team',32,'',['t2nocteam']],['mail','T2 NOC Email',36,'',['t2nocemail']]]},
 {k:'msmown',n:'MSM Customer Ownership',tab:'FF7F1D1D',sig:['customeraccount','primarycxm'],acct:1,t:'Customer ownership',d:'Accounts are stored under their PAT pseudonym. An account without a pseudonym in the app\'s Secrets is not stored.',
  c:[['acct','Customer / Account',44,'Real name or PAT pseudonym',['customeraccount']],['cxm','Primary CXM',30,''],['msm1','Primary MSM',30,''],['msm2','Secondary MSM',38,''],['sme1','Primary SME (MCS)',24,'',['primarysmemcs','primarysme']],['sme2','Secondary SME (MCS)',24,'',['secondarysmemcs','secondarysme']],['cp','CP Lead (MPS)',20,'',['cpleadmps','cplead']]]},
 {k:'msmdir',n:'MSM Contact Directory',tab:'FF7F1D1D',sig:['position','name','phone','email'],t:'MSM and CXM contact details',d:'',c:[['pos','Position',14,'MSM or CXM'],['n','Name',30,''],['phone','Phone',24,''],['email','Email',38,'']]},
 {k:'mcd',n:'CPR Routing by State',tab:'FF7F1D1D',sig:['account','state','cprticket'],acct:1,t:'CPR ticket by state',d:'Accounts are stored under their PAT pseudonym.',
  c:[['acct','Account',28,'Real name or PAT pseudonym'],['state','State',26,''],['cpr','CPR Ticket',18,'',['cprticket']],['how','Routing instruction',50,'']]}];
/* the first consolidated workbook had one sheet for both; it is still accepted (see parseBook) */
const OLDMX={k:'matrix',n:'Vendor Escalation Matrix',sig:['vendor','level','communication'],c:[['vendor','Vendor'],['region','Region'],['country','Country'],['level','Level'],['lname','Level name'],['type','Communication','','',['communicationtype']],['who','Contact person'],['det','Contact detail','','',['contactdetailphone']],['note','Hours / note','','',['hoursnote','hours']]]};
const hk=s=>low(s).replace(/[^a-z0-9]/g,'');
const headAt=(rows,sig)=>{for(let i=0;i<Math.min(rows.length,14);i++){const h=(rows[i]||[]).map(hk);if(sig.every(n=>h.some(x=>x===n||(n.length>4&&x.startsWith(n)))))return i}return -1};
function colOf(h,c){const w=[hk(c[1])].concat(c[4]||[]);for(const n of w){const i=h.indexOf(n);if(i>=0)return i}for(const n of w){const i=h.findIndex(x=>x&&n.length>3&&x.startsWith(n));if(i>=0)return i}return -1}
function dateOf(v){if(typeof v==='number'&&v>30000&&v<80000)return iso(new Date(Math.round((v-25569)*864e5)));if(v instanceof Date&&!isNaN(v))return iso(new Date(Date.UTC(v.getFullYear(),v.getMonth(),v.getDate())));const m=/^(20\d\d)-(\d\d)-(\d\d)/.exec(String(v||'').trim());return m?m[0]:''}
function monthOf(v){const d=dateOf(v);if(d)return d.slice(0,7);const s=low(v);let m=/^(20\d\d)[-\/ ](\d{1,2})$/.exec(s);if(m)return m[1]+'-'+p2(+m[2]);m=/^(\d{1,2})[-\/ ](20\d\d)$/.exec(s);if(m)return m[2]+'-'+p2(+m[1]);m=/^([a-z]{3})[a-z]*[ .,-]*(20\d\d)$/.exec(s)||null;if(m){const i=MN.findIndex(x=>low(x)===m[1]);if(i>=0)return m[2]+'-'+p2(i+1)}return ''}
const txt=v=>v==null?'':v instanceof Date?iso(v):String(v).replace(/\s+$/,'').trim();
/* "Account Denmark" style cells: the country is separated from the account */
function splitAC(t){let country='';const words=String(t||'').trim().split(/\s+/);for(let n=Math.min(3,words.length);n>0;n--){const tail=words.slice(-n).join(' ');if(AMSC.has(ck(tail))||APJC.has(ck(tail))||EUC.has(ck(tail))){country=tail;words.splice(-n,n);break}}return{country,acct:words.join(' ').replace(/[,\/-]+$/,'').trim()}}
/* the supply-chain sheet has rows whose cells moved one to the left where no email was given: read by what each cell is */
function scRow(r,ci){const v=['who','det','purpose','hours'].map(f=>txt(r[ci[f]])),extra=txt(r[(ci.hours>=0?ci.hours:0)+1]);let a=v.slice(1).concat([extra]).filter(x=>x&&!/^SC (AMS|EMEA|APJ)/i.test(x)),det='',hours='';const i=a.findIndex(x=>/@/.test(x)||/^\+?\d[\d\s().-]{6,}$/.test(x));if(i>=0)det=a.splice(i,1)[0];const j=a.findIndex(x=>/^(in-?hours|out-?of-?hours|ooh|escalation|24x7|\d\d:\d\d)/i.test(x));if(j>=0)hours=a.splice(j,1)[0];return{det,hours,purpose:a.join(' · ')}}

/* reads the sheets (arrays of rows) into { pack, found, issues }. The layout of a sheet is recognised by its headers, so the
   template, a downloaded "current" file and the first consolidated workbook are all accepted. */
function parseBook(sheets){
  const pack={},found=[],iss=[],note=(l,s,r,m)=>iss.push({l,s,r,m}),names=Object.keys(sheets),used=new Set();let old=[],blank=0;
  const read=(s,name,rows,hi)=>{const h=rows[hi].map(hk),ci={};s.c.forEach(c=>{ci[c[0]]=colOf(h,c)});const out=[];
    rows.slice(hi+1).forEach((r,i)=>{if(!r)return;const o={},n=hi+2+i;s.c.forEach(c=>{const j=ci[c[0]];if(j>=0){const v=txt(r[j]);if(v)o[c[0]]=v}});const keys=Object.keys(o);if(!keys.length)return;if(s.c.slice(0,4).some(c=>/^example\b/i.test(o[c[0]]||'')))return;   /* the grey example rows of the template */
      if(s.k==='sc'&&h.includes('hourssource'))Object.assign(o,scRow(r,ci));o._r=n;out.push(o)});return out};
  SHEETS.forEach(s=>{for(const nm of names){if(used.has(nm))continue;const rows=sheets[nm]||[],hi=headAt(rows,s.sig);if(hi<0)continue;if(s.k==='apjc'&&(rows[hi]||[]).filter(x=>txt(x)).length>4)continue;used.add(nm);const got=read(s,nm,rows,hi);found.push({k:s.k,name:nm,n:got.length});if(got.length)pack[s.k]=got;break}});
  for(const nm of names){if(used.has(nm))continue;const rows=sheets[nm]||[],hi=headAt(rows,OLDMX.sig);if(hi<0)continue;used.add(nm);old=read(OLDMX,nm,rows,hi);found.push({k:'matrix',name:nm,n:old.length});break}   /* a sheet with no rows (or only the grey examples) changes nothing */
  /* months: one sheet per month with real dates, or rows with a Month column and the days 1 to 31 */
  const months={},put=(ym,n,d,v,s,r)=>{v=cleanVal(v);if(!v)return;if(v!=='OFF'&&v!=='PTO'&&!shiftOf(v)){note('err',s,r,n+', day '+d+': "'+v+'" is not a shift like 15:00-00:00, OFF or PTO');return}((months[ym]=months[ym]||{})[n]=months[ym][n]||{})[String(d)]=v};let extra=[];
  names.forEach(nm=>{if(used.has(nm))return;const rows=sheets[nm]||[];for(let hi=0;hi<Math.min(rows.length,14);hi++){const H=rows[hi]||[],h=H.map(hk),ni=h.indexOf('name');if(ni<0)continue;const dates=H.map(dateOf);
      if(dates.filter(Boolean).length>=7){used.add(nm);found.push({k:'months',name:nm});rows.slice(hi+1).forEach((r,i)=>{const n=txt(r&&r[ni]);if(!n||/^example/i.test(n)||r.slice(ni+1).every(x=>!txt(x)))return;dates.forEach((d,j)=>{if(d)put(d.slice(0,7),n,+d.slice(8),r[j],nm,hi+2+i)});if(teamKeyMissing(n))note('warn',nm,hi+2+i,'"'+n+'" is not in the VM Team sheet')});return}
      const days=h.map(x=>/^\d{1,2}$/.test(x)&&+x>=1&&+x<=31?+x:0),mi=h.indexOf('month');
      if(mi>=0&&days.filter(Boolean).length>=28){used.add(nm);found.push({k:'months',name:nm});const g=k=>h.indexOf(k);rows.slice(hi+1).forEach((r,i)=>{const n=txt(r&&r[ni]);if(!n||/^example/i.test(n))return;extra.push({n,th:txt(r[g('theater')]),lv:txt(r[g('level')]),phone:txt(r[g('phone')]),email:txt(r[g('email')]),teams:txt(r[g('teams')]),note:txt(r[g('note')])});
          const has=days.some((d,j)=>d&&txt(r[j])),ym=monthOf(r[mi]);if(!has)return;if(!ym){note('err',nm,hi+2+i,n+': the Month is missing (for example 2027-01)');return}days.forEach((d,j)=>{if(d&&txt(r[j]))put(ym,n,d,r[j],nm,hi+2+i)})});return}}});
  function teamKeyMissing(n){const T=pack.team||(VE.pack&&VE.pack.team)||[];return T.length>0&&!T.some(p=>nk(p.n)===nk(n))}
  if(pack.team){pack.team=pack.team.map(o=>{const w=[0,1,2,3,4,5,6].map(i=>{const v=cleanVal(o['w'+i]);if(v&&v!=='OFF'&&v!=='PTO'&&!shiftOf(v)){note('err','VM Team',o._r,o.n+', '+DN[i]+': "'+v+'" is not a shift like 15:00-00:00 or OFF');return ''}return v}),x={n:o.n,th:o.th,lv:o.lv,phone:o.phone,email:o.email,teams:o.teams,note:o.note,_r:o._r};if(w.some(Boolean))x.week=w;return x})}
  if(extra.length){const T=pack.team||(pack.team=[]);extra.forEach(o=>{const p=T.find(x=>nk(x.n)===nk(o.n));if(!p)T.push(o);else['th','lv','phone','email','teams'].forEach(f=>{if(!p[f]&&o[f])p[f]=o[f]})})}
  if(Object.keys(months).length)pack.months=months;
  const T=(pack.team||[]).concat(VE.pack&&VE.pack.team||[]),inT=n=>T.find(p=>nk(p.n)===nk(n));
  /* the first consolidated workbook: rows with a person of the Vendor Management team (or "Management Support") say who covers
     the vendor in that country; every other row is a contact of the vendor itself */
  if(old.length){const vend=[],cov={},S='Vendor Escalation Matrix';old.forEach(o=>{const n=+(/(\d+)/.exec(o.level||'')||[])[1]||0,isB=MGMT.test(o.lname||''),p=o.who&&inT(o.who);
      if(!o.vendor){note('err',S,o._r,'Vendor is missing');return}
      const f=/teams/i.test(o.type||'')?'teams':/mail/i.test(o.type||'')?'email':/phone|call|mobile/i.test(o.type||'')?'phone':'other',det=o.det?(f==='other'&&o.type?o.type+': '+o.det:o.det):'';
      if(isB||p){const k=plain(o.vendor)+'|'+plain(o.country),c=cov[k]=cov[k]||{vendor:o.vendor,country:o.country||'All',region:o.region,_r:o._r,ps:[]},q=queueOf(o.note);if(q){if(/_/.test(q))c.queue=q;else c.note=q}if(isB||MGMT.test(p.lv||''))c.boss=c.boss||o.who;else if(!c.ps.some(x=>nk(x[1])===nk(o.who)))c.ps.push([n||9,o.who]);
        if(p&&det&&(pack.team||[]).includes(p)&&f!=='other'&&!p[f])p[f]=o.det;return}
      const pos=o.lname&&!/^(level\s*)?\d+(st|nd|rd|th)?$/i.test(o.lname)?o.lname:'',was=vend.find(x=>plain(x.vendor)===plain(o.vendor)&&plain(x.country)===plain(o.country||'All')&&x.level===o.level&&o.who&&nk(x.who)===nk(o.who)&&!x[f]);
      if(was){if(det)was[f]=det;return}const x={vendor:o.vendor,country:o.country||'All',level:o.level,who:o.who,pos,hours:hoursOf(o.note),_r:o._r,_s:S};if(det)x[f]=det;vend.push(x)});
    const vm=Object.values(cov).map(c=>{const x={vendor:c.vendor,country:c.country,region:c.region,boss:c.boss,queue:c.queue,note:c.note,_r:c._r,_s:S};c.ps.sort((a,b)=>a[0]-b[0]).slice(0,5).forEach((p,i)=>{x[VMP[i]]=p[1]});return x});
    if(vend.length)pack.vend=(pack.vend||[]).concat(vend);if(vm.length)pack.vm=(pack.vm||[]).concat(vm)}
  /* checks */
  const seen=new Set(),lvls={};if(pack.vend){pack.vend=pack.vend.filter(o=>{if(o.who||o.phone||o.email||o.teams||o.other)return true;blank++;return false});if(!pack.vend.length)delete pack.vend}   /* the yellow rows still waiting for a contact */
  (pack.vend||[]).forEach(o=>{const S=o._s||'Vendor Contacts',n=o._r,m=/^\s*(?:level\s*)?(\d+)(?:st|nd|rd|th)?\s*$/i.exec(o.level||''),nm=(o.vendor||'')+': '+(o.who||o.phone||o.email||'contact');o.level=m?+m[1]:0;if(!o.country)o.country='All';
    if(!o.vendor)note('err',S,n,'Vendor is missing');if(!(o.level>=1&&o.level<=MAXLV))note('err',S,n,nm+': Level must be a number from 1 to '+MAXLV);
    if(!o.phone&&!o.email&&!o.teams&&!o.other)note('warn',S,n,nm+': no phone, email, Teams or other way to reach them');
    if(o.email&&!mailOf(o.email))note('warn',S,n,nm+': "'+o.email+'" does not look like an email address');if(o.phone&&!telOf(o.phone))note('warn',S,n,nm+': "'+o.phone+'" does not look like a phone number');
    if(inT(o.who||''))note('warn',S,n,nm+' is in the Vendor Management team. This sheet is for the vendor\'s own people');
    const k=[plain(o.vendor),plain(o.country),o.level,nk(o.who),low(o.phone),low(o.email),low(o.teams),low(o.other)].join('|');if(seen.has(k))note('warn',S,n,'The same row is there twice');seen.add(k);if(o.vendor&&o.level)(lvls[o.vendor+' · '+o.country]=lvls[o.vendor+' · '+o.country]||new Set()).add(o.level)});
  Object.keys(lvls).forEach(k=>{const a=[...lvls[k]].sort((x,y)=>x-y);for(let i=1;i<=a[a.length-1];i++)if(!lvls[k].has(i)){note('warn','Vendor Contacts',0,k+': level '+i+' is missing (there is a level '+a[a.length-1]+')');break}});
  if(pack.vm){const sv=new Set();pack.vm=pack.vm.filter(o=>VMP.some(f=>o[f])||o.boss||o.queue||o.note);pack.vm.forEach(o=>{const S=o._s||'VM Team by Vendor',n=o._r;if(!o.country)o.country='All';if(!o.vendor)note('err',S,n,'Vendor is missing');if(o.region&&!regKey(o.region))note('warn',S,n,'Region should be AMS, EMEA or APJ');
      VMP.concat('boss').forEach(f=>{if(o[f]&&!inT(o[f]))note('warn',S,n,'"'+o[f]+'" is not in the VM Team sheet (no shift and no contact details)')});const k=plain(o.vendor)+'|'+plain(o.country);if(sv.has(k))note('warn',S,n,o.vendor+' · '+o.country+' is there twice');sv.add(k)});if(!pack.vm.length)delete pack.vm}
  (pack.team||[]).forEach(o=>{if(!o.th||!REG.some(r=>inReg(o,r)))note('err','VM Team',o._r||0,o.n+': Theater must be AMS, EMEA, APJ or several of them');if(!o.lv)note('warn','VM Team',o._r||0,o.n+': Level is missing');if(!o.phone&&!o.email&&!o.teams)note('warn','VM Team',o._r||0,o.n+': no phone, email or Teams (shown as a Teams chat by name)')});
  if(pack.special)pack.special=pack.special.map(o=>{const x=splitAC(o.ac);return{region:o.region,country:x.country,acct:x.acct,scenario:o.scenario,path:o.path,more:o.more}});
  if(pack.msmown)pack.msmown.forEach(o=>{const m=(String(o.acct||'').match(/\(([^)]*)\)/g)||[]).map(x=>x.slice(1,-1)).filter(x=>/solution|support|services|only/i.test(x)&&!/\bfor\b/i.test(x)).join(', ');if(m)o.tag=m});
  Object.keys(pack).forEach(k=>{if(Array.isArray(pack[k]))pack[k].forEach(o=>{delete o._r;delete o._s;Object.keys(o).forEach(f=>{if(o[f]===undefined||o[f]==='')delete o[f]})})});
  return{pack,found,issues:iss,blank,ignored:names.filter(n=>!used.has(n))}}

/* ---------- building the formatted workbook (ExcelJS) ---------- */
const TEAL='FF0B4D5C',LINE={style:'thin',color:{argb:'FFD5DEE2'}},BOX={top:LINE,left:LINE,bottom:LINE,right:LINE},fill=c=>({type:'pattern',pattern:'solid',fgColor:{argb:c}}),bg=c=>({type:'pattern',pattern:'solid',bgColor:{argb:c}});
const LVC=['FFD9F3E4','FFFFF3C4','FFFFDDB0','FFFBC9C4','FFE3D7FB','FFD3E8FF','FFCDEFEF','FFF5D3EA','FFE4E7C8','FFD9DEE3'],TOFILL='FFFFFBE3';
function frame(ws,s,cols){
  ws.getCell(1,1).value=s.t;ws.getCell(1,1).font={name:'Calibri',size:16,bold:true,color:{argb:TEAL}};ws.getRow(1).height=26;
  ws.mergeCells(2,1,2,Math.min(cols.length,9));const n=ws.getCell(2,1);n.value=s.d||'';n.font={name:'Calibri',size:10.5,color:{argb:'FF42565E'}};n.alignment={wrapText:true,vertical:'top'};const wide=cols.slice(0,9).reduce((a,c)=>a+c[2],0);ws.getRow(2).height=s.d?Math.ceil(s.d.length/(wide*1.05))*14.5+5:16;
  cols.forEach((c,i)=>{const a=ws.getCell(3,i+1);a.value=c[3]||'';a.font={name:'Calibri',size:9,italic:true,color:{argb:'FF7A8A90'}};a.alignment={wrapText:true,vertical:'bottom'};const h=ws.getCell(4,i+1);h.value=c[1];h.font={name:'Calibri',size:11,bold:true,color:{argb:'FFFFFFFF'}};h.fill=fill(TEAL);h.alignment={wrapText:true,vertical:'middle',horizontal:'left'};h.border=BOX;ws.getColumn(i+1).width=c[2]});
  ws.getRow(3).height=26;ws.getRow(4).height=24;
  ws.pageSetup={orientation:'landscape',fitToPage:true,fitToWidth:1,fitToHeight:0,printTitlesRow:'4:4'}}
const cell=(ws,r,c,v,o)=>{const x=ws.getCell(r,c);x.value=v===undefined?null:v;x.font=Object.assign({name:'Calibri',size:10.5},o&&o.font||{});x.alignment=Object.assign({wrapText:true,vertical:'middle'},o&&o.al||{});x.border=BOX;if(o&&o.fill)x.fill=fill(o.fill);return x};
const pickList=(ws,r,c,list,strict,what)=>{ws.getCell(r,c).dataValidation={type:'list',allowBlank:true,formulae:['"'+list.join(',')+'"'],showErrorMessage:true,errorStyle:strict?'stop':'information',errorTitle:'Check the value',error:what||'Choose one of: '+list.join(', ')}};
const fromList=(ws,r,c,col,n)=>{ws.getCell(r,c).dataValidation={type:'list',allowBlank:true,formulae:['Lists!$'+col+'$2:$'+col+'$'+(n+1)],showErrorMessage:false}};
const EX={vend:[['Example Vendor','United States','1','Dispatch desk','Dispatch','+1 555 010 0100','dispatch@vendor.example','','','24 hours, 7 days','Give the case number and the site'],['Example Vendor','United States','2','Jane Doe','Service manager','+1 555 010 0101','','Yes','','Mon-Fri 08:00-17:00 CT',''],['Example Vendor','United States','3','John Doe','Account manager','','john.doe@vendor.example','','WhatsApp: +1 555 010 0102','',''],['Example Vendor','United States','4','Ana Doe','Regional manager','+1 555 010 0103','ana.doe@vendor.example','','','',''],['Example Vendor','United States','5','Sam Doe','Director','+1 555 010 0104','','','','',''],['Example Vendor','United States','6','Max Doe','Vice president','','max.doe@vendor.example','','','','More than 5 levels are fine']],
 vm:[['Example Vendor','United States','AMS','Example Person One','Example Person Two','','','','Example Manager','Example_SubK_US','']],
 team:[['Example Person One','AMS','1st','23:00-08:00','23:00-08:00','23:00-08:00','23:00-08:00','23:00-08:00','OFF','OFF','+63 900 000 0000','one@example.com','Yes',''],['Example Person Two','EMEA / AMS','2nd','OFF','15:00-00:00','15:00-00:00','15:00-00:00','15:00-00:00','15:00-00:00','OFF','','two@example.com','Yes',''],['Example Manager','AMS / EMEA / APJ','Management Support','','','','','','','','','manager@example.com','','No shifts: always available']],
 sc:[['EMEA','All EMEA','Level 1','Example support team','team@example.com','First level','In-hours']],om:[['Example country','example@example.com','Example lead','Email to OM L1','08:30-17:30 APAC']],apjc:[['Example country','Example person','person@example.com']],apjooh:[['Example country','Example person','list@example.com','Reach the first contact and copy the list']],emeaooh:[['Example','Monday-Friday','18:00-08:00 CET','Phone call mandatory']],
 flows:[['Example','Part is late','1','Post in Chatter to Order Management','If no response, use Microsoft Teams']],carriers:[['Example','All shipments','United States, Canada','Example person','person@example.com','']],special:[['Example','Example account Denmark','Parts request','What to do','']],queues:[['Example account','AMS','Example-PET-Team','Example NOC','noc@example.com']],msmown:[['Example account','Example person','','','','','']],msmdir:[['Example','Example person','+1 555 010 0102','person@example.com']],mcd:[['Example account','Texas','00000000','']]};
function rowsOut(s,p){const a=p[s.k]||[];if(s.k==='team')return a.map(o=>s.c.map(c=>/^w\d$/.test(c[0])?(o.week&&o.week[+c[0].slice(1)])||'':o[c[0]]||''));if(s.k==='special')return a.map(o=>s.c.map(c=>c[0]==='ac'?[o.acct,o.country].filter(Boolean).join(' '):o[c[0]]||''));const b=s.k==='vend'||s.k==='vm'?a.slice().sort((x,y)=>low(x.vendor).localeCompare(low(y.vendor))||low(x.country).localeCompare(low(y.country))||(+x.level||0)-(+y.level||0)):a;return b.map(o=>s.c.map(c=>o[c[0]]==null?'':o[c[0]]))}
/* vendors that have no contact yet: five empty levels each, ready to be filled in */
function vendForms(have,names){const out=[];names.forEach(v=>{if(v&&!vrows(have.concat(out).map(x=>({vendor:x})),v).length)out.push(v)});return out}
/* vendors: the names of the rate card (Vendor Selector) */
async function buildBook(p,tpl,span,start,vendors){
  await needLib('exceljs');const wb=new ExcelJS.Workbook();wb.creator='PAT';wb.created=new Date();
  const byN=(a,b)=>low(a).localeCompare(low(b)),vNames=uniq((p.vend||[]).concat(p.vm||[]).map(r=>r.vendor)),forms=vendForms(uniq((p.vend||[]).map(r=>r.vendor)),uniq((p.vm||[]).map(r=>r.vendor)).concat(vendors||[])),lists={v:uniq(vNames.concat(vendors||[])).sort(byN),n:tpl?['Example Person One','Example Person Two']:uniq((p.team||[]).map(x=>nice(x.n))).sort(byN)};
  const months=[];{let ym=start||mnl().d.slice(0,7);for(let i=0;i<span;i++){months.push(ym);const [y,m]=ym.split('-').map(Number);ym=m===12?(y+1)+'-01':y+'-'+p2(m+1)}}
  /* first sheet: how it works */
  const g=wb.addWorksheet('Start Here',{properties:{tabColor:{argb:'FFF59E0B'}},views:[{showGridLines:false}]});g.pageSetup={orientation:'landscape',fitToPage:true,fitToWidth:1,fitToHeight:0};g.getColumn(1).width=5;g.getColumn(2).width=36;g.getColumn(3).width=96;let r=1;
  const T=(t,size,color)=>{g.getCell(r,1).value=t;g.getCell(r,1).font={name:'Calibri',size:size||13,bold:true,color:{argb:color||TEAL}};g.getRow(r).height=(size||13)*1.7;r++},line=(a,b,f)=>{const x=g.getCell(r,2),y=g.getCell(r,3);x.value=a;y.value=b;x.font={name:'Calibri',size:11,bold:true};y.font={name:'Calibri',size:11};x.alignment=y.alignment={wrapText:true,vertical:'middle'};x.border=y.border=BOX;if(f)x.fill=fill(f);g.getRow(r).height=Math.max(18,Math.ceil(String(b).length/106)*15+4);r++};
  T(tpl?'Vendor Escalation workbook: template':'Vendor Escalation workbook: what PAT uses now',18);g.getCell(r,1).value=tpl?'Fill in the sheets, then import the file in PAT: Settings, Timezone and Data, Vendor escalation, Import Excel. The grey Example rows are ignored.':'Change what you need, then import the file in PAT: Settings, Timezone and Data, Vendor escalation, Import Excel. PAT shows what will change before anything is saved.';g.getCell(r,1).font={name:'Calibri',size:11,color:{argb:'FF42565E'}};r+=2;
  T('Who is contacted, and when');line('1. The vendor\'s own contacts','Sheet "Vendor Contacts". Level 1 first, then 2, 3 and so on: as many levels as the vendor has given.',LVC[0]);line('2. The Vendor Management team','Only when every contact of the vendor was tried without a response. Sheets "VM Team by Vendor", "VM Team" and "Schedule ...".','FFE3D7FB');line('3. Management Support','Always last.','FFD9DEE3');r++;
  T('How to change a vendor\'s contacts');line('A vendor without contacts','Its rows are ready in "Vendor Contacts" (yellow). Fill in the contact person and at least one way to reach them. Levels you do not need stay empty.');line('Add a level','Add a row for the vendor with the next number in Level: 4, 5, 6 ... up to 20.');line('Remove a level','Delete the rows of that level. If higher levels stay, lower their numbers so there is no gap.');line('Several people in one level','Add one row for each with the same Level. PAT asks the agent to try all of them before the next level appears.');line('Other contacts in one country','Add rows with that country. They are used there instead of the "All" rows of the same level.');r++;
  T('How to plan the Vendor Management team');line('Who covers a vendor','Sheet "VM Team by Vendor": one row for the vendor and country, with the people in the order they are contacted.');line('Usual week','Sheet "VM Team": shifts for Sunday to Saturday in Manila time, for example 15:00-00:00, or OFF.');line('A month with PTO and days off','Sheets "Schedule ...": one per month, already filled with the usual week. Change only the days that differ: PTO, OFF or another shift.');line('Night shifts','They belong to the day they start: 23:00-08:00 on Monday ends on Tuesday at 08:00.');r++;
  T('Colours');line('Level 1','Contacted first. Every level has its own colour',LVC[0]);line('Yellow','Waiting for the vendor\'s contact. Ignored until it is filled in',TOFILL);line('PTO','The person is skipped that day','FFFFE2B3');line('OFF','The person is skipped that day','FFE9EDEF');line('Shift','The person is contacted when the case needs them during these hours','FFDFF4E8');r++;
  T('When you import');line('Sheets in the file','Each sheet replaces the same part in PAT: rows that are not in the file are removed.');line('Sheets you delete or leave empty','Stay as they are in PAT. To change only the vendor contacts, you can import a file with just that sheet.');line('Months','A month in the file replaces that month. Other months stay.');line('Accounts','PAT keeps accounts under their pseudonym only. An account that has no pseudonym in the app\'s Secrets is not stored.');r++;
  T('Sheets');SHEETS.forEach(s=>{line(s.n,s.t+(s.d?'. '+s.d.split('. ')[0].replace(/\.$/,''):'')+'.');const x=g.getCell(r-1,2);x.value={text:s.n,hyperlink:"#'"+s.n+"'!A1"};x.font={name:'Calibri',size:11,bold:true,underline:true,color:{argb:'FF0563C1'}}});
  const V=s=>s.k==='vend'||s.k==='vm',oneSheet=s=>{
    const ws=wb.addWorksheet(s.n,{properties:{tabColor:{argb:s.tab}},views:[{state:'frozen',xSplit:V(s)||s.k==='team'?1:0,ySplit:4,showGridLines:false}]});frame(ws,s,s.c);
    let rows=tpl?(EX[s.k]||[]):rowsOut(s,p);const f=x=>s.c.findIndex(c=>c[0]===x)+1,more=s.k==='vend'?60:s.k==='vm'?30:s.k==='team'?12:20,ex=tpl?rows.length:0;let grp='',band=false;
    if(s.k==='vend'){const F=[];forms.slice().sort(byN).forEach(v=>{for(let n=1;n<=5;n++){const x=s.c.map(()=>'');x[0]=v;x[1]='All';x[2]=n;x.form=1;F.push(x)}});rows=tpl?rows.concat(F):rows.concat(F).map((x,i)=>[x,i]).sort((a,b)=>byN(a[0][0],b[0][0])||a[1]-b[1]).map(x=>x[0])}
    for(let i=0;i<rows.length+more;i++){const row=rows[i],R=5+i;let first=false;if(row&&V(s)){const k=low(row[0])+(s.k==='vend'?'|'+low(row[1]):'');if(k!==grp){grp=k;band=!band;first=true}}const eg=i<ex;
      s.c.forEach((c,j)=>{let v=row?row[j]:null;if(v==='')v=null;if((c[0]==='level'||c[0]==='seq')&&v!=null&&/^\d+$/.test(String(v)))v=+v;const x=cell(ws,R,j+1,v,{font:eg?{italic:true,color:{argb:'FF8A9399'}}:c[0]==='vendor'||c[0]==='n'?{bold:true}:null,fill:row&&row.form&&j>2?TOFILL:row&&V(s)&&band?'FFF5F9FA':undefined,al:c[0]==='level'||c[0]==='seq'||/^w\d$/.test(c[0])||c[0]==='region'?{horizontal:'center'}:null});if(first&&i)x.border=Object.assign({},BOX,{top:{style:'medium',color:{argb:TEAL}}})});
      if(f('region'))pickList(ws,R,f('region'),REG,false);
      if(V(s)&&lists.v.length)fromList(ws,R,1,'A',lists.v.length);
      if(s.k==='vend')pickList(ws,R,3,Array.from({length:MAXLV},(_,i)=>i+1),true,'Level must be a number from 1 to '+MAXLV);
      if(s.k==='vm'&&lists.n.length)VMP.concat('boss').forEach(x=>fromList(ws,R,f(x),'B',lists.n.length));
      if(s.k==='team'){pickList(ws,R,f('lv'),['1st','2nd','3rd','Back-up','Management Support'],false);for(let d=0;d<7;d++)pickList(ws,R,f('w'+d),['07:00-16:00','15:00-00:00','23:00-08:00','OFF'],false,'A shift like 15:00-00:00, or OFF')}}
    const last=4+rows.length+more,lt=ws.getColumn(s.c.length).letter;ws.autoFilter={from:{row:4,column:1},to:{row:4,column:s.c.length}};
    if(s.k==='vend')ws.addConditionalFormatting({ref:'C5:C'+last,rules:LVC.map((c,i)=>({type:'expression',priority:i+1,formulae:[i===LVC.length-1?'$C5>='+(i+1):'$C5='+(i+1)],style:{fill:bg(c),font:{bold:true}}}))});
    if(s.k==='team')shiftColors(ws,ws.getColumn(f('w0')).letter+'5:'+ws.getColumn(f('w6')).letter+last);void lt};
  const at3=SHEETS.findIndex(s=>s.k==='team')+1;SHEETS.slice(0,at3).forEach(oneSheet);
  /* one sheet per month */
  const team=(tpl?[{n:'Example Person One',th:'AMS',lv:'1st',week:['23:00-08:00','23:00-08:00','23:00-08:00','23:00-08:00','23:00-08:00','OFF','OFF']},{n:'Example Person Two',th:'EMEA / AMS',lv:'2nd',week:['OFF','15:00-00:00','15:00-00:00','15:00-00:00','15:00-00:00','15:00-00:00','OFF']}]:(p.team||[])).filter(x=>!MGMT.test(x.lv||''));
  months.forEach(ym=>{const [y,m]=ym.split('-').map(Number),nd=new Date(Date.UTC(y,m,0)).getUTCDate(),label=MN[m-1]+' '+y,ws=wb.addWorksheet('Schedule '+label,{properties:{tabColor:{argb:'FF5B3FD0'}},views:[{state:'frozen',xSplit:3,ySplit:4,showGridLines:false}]});
    const cols=[['n','Name',28,''],['th','Theater',14,''],['lv','Level',12,'']];for(let d=1;d<=nd;d++)cols.push(['d'+d,'',11.5,DN[new Date(Date.UTC(y,m-1,d)).getUTCDay()]]);cols.push(['a','Shifts',8,''],['b','OFF',7,''],['c','PTO',7,'']);
    frame(ws,{t:'Vendor Management team: '+label+' (Manila time)',d:'Already filled with the usual week. Change the days that differ: a shift like 15:00-00:00, OFF or PTO. A night shift belongs to the day it starts.'},cols);
    for(let d=1;d<=nd;d++){const w=new Date(Date.UTC(y,m-1,d)),h=ws.getCell(4,3+d);h.value=w;h.numFmt='d mmm';h.alignment={horizontal:'center',vertical:'middle'};if(w.getUTCDay()%6===0)h.fill=fill('FF8A3B12');const x=ws.getCell(3,3+d);x.alignment={horizontal:'center',vertical:'bottom'};x.font={name:'Calibri',size:9,bold:true,color:{argb:w.getUTCDay()%6===0?'FF8A3B12':'FF7A8A90'}}}
    const plan=(p.months||{})[ym]||{},pk={};Object.keys(plan).forEach(n=>{pk[nk(n)]=plan[n]});
    for(let i=0;i<team.length+5;i++){const o=team[i],R=5+i;[o&&o.n,o&&o.th,o&&o.lv].forEach((v,j)=>cell(ws,R,j+1,v||null,{font:tpl&&o?{italic:true,color:{argb:'FF8A9399'}}:j?null:{bold:true}}));
      for(let d=1;d<=nd;d++){const v=o?(!tpl&&pk[nk(o.n)]&&pk[nk(o.n)][String(d)])||(o.week&&o.week[new Date(Date.UTC(y,m-1,d)).getUTCDay()])||'':'';cell(ws,R,3+d,v||null,{font:{size:9},al:{horizontal:'center',wrapText:false}});pickList(ws,R,3+d,['07:00-16:00','15:00-00:00','23:00-08:00','OFF','PTO'],false,'A shift like 15:00-00:00, OFF or PTO')}
      const a='D'+R,z=ws.getColumn(3+nd).letter+R;[['COUNTIF('+a+':'+z+',"*:*")'],['COUNTIF('+a+':'+z+',"OFF")'],['COUNTIF('+a+':'+z+',"PTO")']].forEach((q,j)=>cell(ws,R,4+nd+j,o?{formula:q[0]}:null,{al:{horizontal:'center'},font:{bold:true}}))}
    shiftColors(ws,'D5:'+ws.getColumn(3+nd).letter+(9+team.length))});
  SHEETS.slice(at3).forEach(oneSheet);
  /* names for the drop-down lists (hidden) */
  const li=wb.addWorksheet('Lists',{state:'hidden'});li.getCell(1,1).value='Vendors (drop-down list)';li.getCell(1,2).value='Vendor Management team (drop-down list)';lists.v.forEach((v,i)=>{li.getCell(i+2,1).value=v});lists.n.forEach((v,i)=>{li.getCell(i+2,2).value=v});
  return wb.xlsx.writeBuffer()}
function shiftColors(ws,ref){ws.addConditionalFormatting({ref,rules:[{type:'containsText',operator:'containsText',text:'PTO',priority:1,style:{fill:bg('FFFFE2B3'),font:{bold:true,color:{argb:'FF8A4B00'}}}},{type:'containsText',operator:'containsText',text:'OFF',priority:2,style:{fill:bg('FFE9EDEF'),font:{color:{argb:'FF7A8A90'}}}},{type:'containsText',operator:'containsText',text:':',priority:3,style:{fill:bg('FFDFF4E8')}}]})}
window.__veBook={vrows,parse:parseBook,build:buildBook,ladder,covers,regionOfC,mnl,duty,norm,SHEETS,telOf};   /* for the tests */

/* ================= Settings → Timezone and Data → Vendor escalation ================= */
window.__veSet=async function(box){
  if(!box)return;css();if(!canSet()){box.innerHTML='';return}
  if(!box.dataset.on){box.dataset.on='1';box.addEventListener('click',setClick);box.addEventListener('change',setChange);box.addEventListener('input',e=>e.stopPropagation())}
  fromCache(metaTs());if(VE.pack)setDraw();try{await load();setDraw()}catch(e){if(!VE.pack)box.innerHTML='<div class="card pad">'+esc(e&&e.message||'Could not load the contacts')+'</div>'}};
/* the message stays when this part is drawn again (the change that was just applied comes back as a realtime update) */
function say(t,k){VE.say={t,k:k||'',at:Date.now()};sayDraw()}
function sayDraw(){const e=$('ve-msg'),m=VE.say,on=!!m&&Date.now()-m.at<180000;if(!e)return;e.className='box '+(on?m.k:'');e.textContent=on?m.t:'';e.style.display=on?'':'none'}
const waysOf=r=>[r.phone&&'phone',r.email&&'email',r.teams&&'Teams',r.other&&(/^([A-Za-z][A-Za-z /-]{1,24}):/.exec(r.other)||[,'other'])[1]].filter(Boolean).join(', '),pplTxt=(rows,n)=>rows.filter(r=>+r.level===n).map(r=>'<b>'+esc(r.who||r.pos||'Contact')+'</b>'+(r.who&&r.pos?'<br>'+esc(r.pos):'')+'<br><span class="mut">'+esc(waysOf(r)||'no contact detail')+'</span>').join('<div style="height:4px"></div>');
function setDraw(){
  const box=$('ve-set');if(!box||!VE.pack)return;const P=VE.pack,M=VE.meta||{},N=M.rows||{},vend=uniq(P.vend.map(r=>low(r.vendor))).length,ms=Object.keys(P.months).sort(),top=P.vend.reduce((m,r)=>Math.max(m,+r.level||0),0);
  const g={};P.vend.forEach(r=>{const k=r.vendor+'|'+r.country;(g[k]=g[k]||[]).push(r)});const other=['sc','om','apjc','apjooh','emeaooh','flows','carriers','special'].reduce((a,k)=>a+(N[k]||P[k].length||0),0),acct=(N.queues||0)+(N.msmown||0)+(N.mcd||0),wait=uniq(P.vm.map(r=>r.vendor)).filter(v=>!vrows(P.vend,v).length).sort();
  if(!VE.month)VE.month=mnl().d.slice(0,7);
  let h='<div class="card pad"><div class="kp">'+[[vend,'vendors with contacts'],[P.vend.length,'vendor contacts'],[top,'levels at most'],[P.team.length,'people in the VM team'],[ms.length,'months planned'],[other,'other contact rows'],[acct,'account rows']].map(a=>'<div><b>'+a[0]+'</b><span>'+a[1]+'</span></div>').join('')+'</div>'+
    '<p class="mut">'+(M.ts?esc(M.name||'Workbook')+' · imported by '+esc(M.by||'-')+' '+esc(when(M.ts)):'<b>Nothing imported yet.</b> Import the escalation workbook, or download the template, fill it in and import it.')+'</p>'+
    '<div class="acts"><button type="button" class="btn p" data-s="imp">⬆ Import Excel</button><button type="button" class="btn" data-s="cur"'+(M.ts?'':' disabled')+'>⬇ Download current</button><button type="button" class="btn" data-s="tpl">⬇ Download template</button><label class="mut" style="display:flex;align-items:center;gap:6px;margin-left:auto">Month sheets in the download <select id="ve-span" style="border:1px solid #d1d5db;border-radius:8px;padding:3px 7px;font-size:12px;background:#fff">'+[[1,'this month'],[2,'this and next month'],[3,'three months'],[6,'six months']].map(o=>'<option value="'+o[0]+'"'+(VE.span===o[0]?' selected':'')+'>'+o[1]+'</option>').join('')+'</select></label></div><input type="file" id="ve-file" accept=".xlsx,.xlsm,.xls" hidden><div class="box" id="ve-msg" style="display:none"></div></div>'+
    '<div id="ve-prev"></div>';
  const LV=Array.from({length:Math.max(3,top)},(_,i)=>i+1),sm=s=>'<summary style="cursor:pointer;font-weight:700">'+s+'</summary>';
  if(M.ts||P.vend.length)h+='<details style="margin-top:9px" open>'+sm('Step 1 · Each vendor\'s own contacts')+(P.vend.length?'<div class="sc"><table><thead><tr><th>Vendor</th><th>Country</th>'+LV.map(n=>'<th>Level '+n+'</th>').join('')+'</tr></thead><tbody>'+Object.keys(g).sort().map(k=>'<tr><td><b>'+esc(g[k][0].vendor)+'</b></td><td>'+esc(g[k][0].country)+'</td>'+LV.map(n=>'<td>'+pplTxt(g[k],n)+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>':'')+
    (wait.length?'<div class="box wa"><b>No contacts yet:</b> '+esc(wait.join(', '))+'. Until they are added, Vendor Escalation starts with the Vendor Management team for these vendors. Press Download current: their rows are ready to fill in (yellow).</div>':'')+'</details>';
  if(P.vm.length)h+='<details style="margin-top:9px">'+sm('Step 2 · Vendor Management team by vendor and country')+'<div class="sc"><table><thead><tr><th>Vendor</th><th>Country</th><th>1st</th><th>2nd</th><th>3rd</th><th>4th, 5th</th><th>Management Support</th><th>Vendor queue</th></tr></thead><tbody>'+P.vm.slice().sort((a,b)=>low(a.vendor).localeCompare(low(b.vendor))||low(a.country).localeCompare(low(b.country))).map(r=>'<tr><td><b>'+esc(r.vendor)+'</b></td><td>'+esc(r.country)+'</td><td>'+esc(r.p1||'')+'</td><td>'+esc(r.p2||'')+'</td><td>'+esc(r.p3||'')+'</td><td>'+esc([r.p4,r.p5].filter(Boolean).join(', '))+'</td><td>'+esc(r.boss||'')+'</td><td>'+esc(r.queue||'')+(r.note?'<div class="mut">'+esc(r.note)+'</div>':'')+'</td></tr>').join('')+'</tbody></table></div></details>';
  if(P.team.length)h+='<details style="margin-top:9px" open><summary style="cursor:pointer;font-weight:700">Vendor Management team schedule (Manila time)</summary><div class="acts"><button type="button" class="btn s" data-s="prev">‹</button><b>'+esc(MN[+VE.month.slice(5)-1]+' '+VE.month.slice(0,4))+'</b><button type="button" class="btn s" data-s="next">›</button><span class="mut">'+(P.months[VE.month]?'Planned in the workbook':'No month sheet: the usual week')+'</span></div>'+calHtml(P)+'</details>';
  box.innerHTML=h;sayDraw();if(VE.imp)prevDraw()}
function calHtml(P){const [y,m]=VE.month.split('-').map(Number),nd=new Date(Date.UTC(y,m,0)).getUTCDate(),days=[];for(let d=1;d<=nd;d++)days.push(VE.month+'-'+p2(d));const td=mnl().d;
  return '<div class="sc"><table class="cal"><thead><tr><th>Name · theater · level</th>'+days.map(d=>{const w=dOf(d).getUTCDay();return '<th class="'+(w%6===0?'we':'')+'">'+DN[w].slice(0,2)+'<br>'+(+d.slice(8))+'</th>'}).join('')+'</tr></thead><tbody>'+P.team.filter(p=>!MGMT.test(p.lv||'')).map(p=>'<tr><td><b>'+esc(p.n)+'</b><div class="mut">'+esc((p.th||'')+' · '+(p.lv||''))+(duty(p)==='on'?' · <span class="st ok">on shift now</span>':'')+'</div></td>'+days.map(d=>{const v=dayVal(p,d),u=String(v).toUpperCase(),t=shiftOf(v);return '<td class="'+(u==='PTO'?'p':t?'w':'o')+(d===td?' now':'')+'" title="'+esc(d+': '+(v||'no shift'))+'">'+(u==='PTO'?'PTO':t?esc(String(v).split('-')[0].replace(/:00$/,'')):u==='OFF'?'off':'')+'</td>'}).join('')+'</tr>').join('')+'</tbody></table></div>'}
function setChange(e){e.stopPropagation();if(e.target.id==='ve-span'){VE.span=+e.target.value||2}else if(e.target.id==='ve-file'){const f=e.target.files[0];e.target.value='';readFile(f)}}
async function setClick(e){
  const b=e.target.closest('[data-s]');if(!b)return;const s=b.dataset.s;
  if(s==='imp'){$('ve-file').click();return}
  if(s==='prev'||s==='next'){const [y,m]=VE.month.split('-').map(Number),d=new Date(Date.UTC(y,m-1+(s==='next'?1:-1),1));VE.month=d.getUTCFullYear()+'-'+p2(d.getUTCMonth()+1);setDraw();return}
  if(s==='cancel'){VE.imp=null;setDraw();say('Import cancelled. Nothing changed.');return}
  if(s==='apply'){apply();return}
  if(s==='cur'||s==='tpl'){b.disabled=true;say('Building the file…');try{let p={};if(s==='cur'){const r=await call('esc_full');p=r&&r.pack||{}}let vn=[];try{vn=typeof window.__vsVendors==='function'?await window.__vsVendors():[]}catch(x){}const buf=await buildBook(p,s==='tpl',VE.span,'',vn),nm=s==='tpl'?'Vendor_Escalation_Template.xlsx':'Vendor_Escalation_current_'+mnl().d+'.xlsx';saveBlob(new Blob([buf],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),nm);say('Downloaded '+nm,'ok')}catch(x){say('Could not build the file: '+(x&&x.message||x),'er')}finally{b.disabled=false}}}
async function readFile(f){
  if(!f)return;if(!/\.xls[xm]?$/i.test(f.name)){say('Choose an Excel file (.xlsx)','er');return}say('Reading '+f.name+'…');
  try{await needLib('xlsx');const wb=XLSX.read(await f.arrayBuffer(),{type:'array'}),sheets={};wb.SheetNames.forEach(n=>{sheets[n]=XLSX.utils.sheet_to_json(wb.Sheets[n],{header:1,raw:true,defval:null})});
    const r=parseBook(sheets);if(!r.found.length){say('No sheet of the escalation workbook was found. Use the template: the headers are in row 4.','er');return}if(!Object.keys(r.pack).length){say('The file has no filled rows (the grey example rows are ignored). Nothing changed.','er');return}VE.imp={...r,name:f.name};setDraw();say('Read '+f.name+'. Check the changes below, then apply.')}
  catch(x){say('Could not read the file: '+(x&&x.message||x),'er')}}
window.__veImport=(sheets,name)=>{VE.imp={...parseBook(sheets),name};setDraw();return VE.imp};
function levelDiff(P,Nw){const f=a=>{const o={};(a||[]).forEach(r=>{const k=r.vendor+' · '+(r.country||'All');((o[k]=o[k]||{})[+r.level]=(o[k]||{})[+r.level]||[]).push([nk(r.who),low(r.pos),low(r.phone),low(r.email),low(r.teams),low(r.other)].join('|'))});return o},A=f(P),B=f(Nw),out=[];
  uniq(Object.keys(A).concat(Object.keys(B))).sort().forEach(k=>{const a=A[k],b=B[k],n=o=>Object.keys(o).length,s=o=>JSON.stringify(Object.keys(o).sort().map(x=>[x,o[x].slice().sort()]));if(!a)out.push(['plus',k+': new, '+n(b)+' level'+(n(b)>1?'s':'')]);else if(!b)out.push(['minus',k+': removed']);else if(n(a)!==n(b))out.push([n(b)>n(a)?'plus':'minus',k+': '+n(a)+' → '+n(b)+' levels']);else if(s(a)!==s(b))out.push(['warn',k+': contacts changed'])});return out}
function prevDraw(){
  const I=VE.imp,el=$('ve-prev');if(!I||!el)return;const P=VE.pack,N=VE.meta&&VE.meta.rows||{},errs=I.issues.filter(x=>x.l==='err'),has=k=>I.found.some(f=>f.k===k),mo=Object.keys(I.pack.months||{}).sort(),df=I.pack.vend?levelDiff(P.vend,I.pack.vend):[],old=I.found.find(f=>f.k==='matrix');
  el.innerHTML='<div class="card pad" style="margin-top:9px;border:2px solid #f59e0b"><h3>Check before applying</h3><p class="mut">'+esc(I.name)+'</p>'+(old?'<p class="mut">The sheet "'+esc(old.name)+'" was split: people of the Vendor Management team go to "VM Team by Vendor", everyone else is a contact of the vendor.</p>':'')+'<div class="sc"><table><thead><tr><th>Sheet</th><th>In PAT now</th><th>In the file</th><th>What happens</th></tr></thead><tbody>'+
    SHEETS.map(s=>{const a=N[s.k]||0,b=(I.pack[s.k]||[]).length;return '<tr><td><b>'+esc(s.n)+'</b></td><td>'+a+' rows</td><td>'+(b?b+' rows':has(s.k)?'no rows filled in':'not in the file')+(s.k==='vend'&&I.blank?' <span class="mut">('+I.blank+' waiting for a contact, ignored)</span>':'')+'</td><td>'+(b?'Replaced'+(s.acct?' (stored under pseudonyms)':''):'Stays as it is')+'</td></tr>'}).join('')+
    '<tr><td><b>Team schedule by month</b></td><td>'+(Object.keys(P.months).sort().join(', ')||'none')+'</td><td>'+(mo.join(', ')||'no filled month')+'</td><td>'+(mo.length?'These months are replaced':'Stays as it is; the usual week is used')+'</td></tr></tbody></table></div>'+
    (df.length?'<h4>Vendor contacts: levels per vendor</h4><div class="iss">'+df.slice(0,60).map(x=>'<div class="'+x[0]+'">'+esc(x[1])+'</div>').join('')+(df.length>60?'<div>… and '+(df.length-60)+' more</div>':'')+'</div>':I.pack.vend?'<p class="mut" style="margin-top:7px">The vendor contacts are the same as now.</p>':'')+
    '<h4>Checks</h4><div class="iss">'+(I.issues.length?I.issues.slice().sort((a,b)=>(a.l==='err'?0:1)-(b.l==='err'?0:1)).slice(0,120).map(x=>'<div class="'+x.l+'">'+(x.l==='err'?'Error':'Check')+' · '+esc(x.s)+(x.r?', row '+x.r:'')+': '+esc(x.m)+'</div>').join(''):'<div class="plus">No problems found</div>')+'</div>'+
    '<div class="acts"><button type="button" class="btn g" data-s="apply"'+(errs.length?' disabled':'')+'>'+(errs.length?'Fix '+errs.length+' error'+(errs.length>1?'s':'')+' in the file first':'Apply for everyone')+'</button><button type="button" class="btn" data-s="cancel">Cancel</button></div></div>'}
async function apply(){
  const I=VE.imp;if(!I||!canSet()||I.issues.some(x=>x.l==='err'))return;if(!ok()){say('Not connected to the database','er');return}say('Saving for everyone…');
  try{const r=await call('esc_put',{pack:I.pack,name:I.name,by:SIM_USER});VE.imp=null;await load(true);setDraw();
    say('Applied for everyone: '+(r&&r.n?r.n.rows+' contacts of '+r.n.vendors+' vendor'+(r.n.vendors===1?'':'s')+', '+r.n.team+' people in the Vendor Management team.':'done.')+(r&&r.skipped&&r.skipped.length?' Not stored, no pseudonym in the app\'s Secrets: '+r.skipped.join('; ')+'.':''),r&&r.skipped&&r.skipped.length?'wa':'ok')}
  catch(x){say('Could not save: '+(x&&x.message||x),'er')}}
})();
