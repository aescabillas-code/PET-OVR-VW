/* PAT Vendor Selector (Dec 19). Sent at the very end of the page (after the app has started) and only run when someone opens it;
   web/vendor_selector.js = the rate card engine (RC) + the pop-up. The rate card itself comes with the page too (#vs-rc). */
/* PAT - Vendor Cost Finder engine.
   One file used by the prototype page and (later) by PAT: the sheet layout, the Excel import / export and the cost rules.
   The rate card is kept as a compact "model": every sheet as rows of values in header order; the big postal / city tables
   of the Geography sheet are packed (one row per vendor + zone + fee, with the matching values joined by "|"). */
(function(root){
'use strict';
const S=(k,h,t,w)=>({k,h,t:t||'s',w:w||14});
const SPEC={
 Rate_Card:{title:'Rate Card',note:"Lookup Key = Vendor|Geography|Product|Service|Hours|Category (as used by the calculator). 'Source Check' shows whether the amount was found in the SOW text, by OCR or checked visually; VERIFY = confirm with the vendor/SOW.",cols:[
  S('key','Lookup Key (auto)','s',36),S('vendor','Vendor','s',22),S('sow','Agreement / SOW','s',16),S('region','Region','s',8),S('geo','Geography','s',22),S('cur','Currency','s',9),
  S('cat','Category','s',12),S('prod','Product','s',16),S('svc','Service / Item','s',26),S('hours','Hours','s',8),S('rate','Rate','n',11),S('unit','Unit','s',14),
  S('from','Valid From','d',12),S('to','Valid To','d',12),S('notes','Notes','s',40),S('src','Source','s',26),S('check','Source Check (rate vs SOW)','s',30)]},
 Vendor_Rules:{title:'Vendor Rules',note:'One row per vendor SOW: the switches the calculator uses to price a visit.',cols:[
  S('vendor','Vendor','s',24),S('files','SOW file(s)','s',24),S('agr','Agreement #','s',16),S('region','Region','s',8),S('countries','Countries in scope','s',26),S('cur','Default Currency','s',10),
  S('start','Term Start','d',12),S('end','Term End','d',12),S('base','Base Method','s',12),S('gmode','Geography Mode','s',12),S('gdef','Default Geography','s',22),
  S('iohS','IOH Start (hour)','n',9),S('iohE','IOH End (hour)','n',9),S('grace','OOH Grace after IOH End (min)','n',11),S('incl','Included Onsite Hrs','n',10),S('inclCtr','Included Hrs for CTR','n',10),
  S('inc','Extended Increment (hrs)','n',11),S('extAuto','Extended Auto-calc (Y/N)','s',10),S('pen','Late/Early Penalty % of Base','n',11),S('tol','Arrival Tolerance (min)','n',10),
  S('travel','Travel Method','s',11),S('unit','Distance Unit','s',11),S('free','Free Distance','n',9),S('mph','MPH (time calc)','n',9),S('zoneE','Zone E Hourly (Y/N)','s',10),
  S('liftNbd','4h/6h + Lift = NBD (Y/N)','s',11),S('defSvc','Default Service','s',16),S('nbdCourier','NBD = Courier Assist by zone (Y/N)','s',12),S('notes','Notes','s',50)]},
 Geography:{title:'Geography (location map)',note:'Map Type tells what is matched (postal code, state, city, distance, zone). Result = geography / zone used for the rate; Travel Fee in SOW currency where the SOW gives one per location.',cols:[
  S('key','Key (auto)','s',34),S('vendor','Vendor','s',22),S('type','Map Type','s',18),S('match','Match Value','s',22),S('from','Distance From','n',11),S('result','Result (Geography / Zone / Code)','s',26),S('fee','Travel Fee (SOW currency)','n',12),S('note','Note','s',30)]},
 SLA_Map:{title:'SLA Map',note:'SalesForce sends the SLA in two fields; this table turns them into the billing service level.',cols:[
  S('key','Key (auto)','s',28),S('vendor','Vendor (or All)','s',18),S('mod','Modifier Value (SFDC)','s',14),S('resp','Entitlement SLA Response (SFDC)','s',20),S('type','SLA Type','s',16),S('svc','Billing Service Level','s',16),S('note','Note','s',40)]},
 Holidays:{title:'Holidays',note:'A visit on a listed holiday is OOH (and tagged Holiday).',cols:[
  S('vendor','Vendor (or ALL)','s',26),S('country','Country (as in SFDC Country, or ALL)','s',20),S('date','Date','d',12),S('name','Holiday','s',20),S('src','Source','s',40)]},
 NaaS_List:{title:'NaaS Accounts',note:'Account names (or part of the name) billed as NaaS; every other account = Services.',cols:[S('name','NaaS account (name or part of it)','s',30),S('src','Source','s',40)]},
 Fixed_Fees:{title:'Fixed Fees',note:'Fees not tied to a visit.',cols:[
  S('vendor','Vendor','s',24),S('item','Item','s',30),S('amount','Amount','n',12),S('cur','Currency','s',9),S('every','Due every (months, 0 = one-time)','n',12),S('first','First Due','d',12),S('end','End','d',12),S('notes','Notes','s',40),S('src','Source','s',30)]},
 FX:{title:'FX Rates',note:'1 unit of currency = x USD. Enter the rate used for the cycle.',cols:[S('cur','Currency','s',10),S('rate','Rate to USD (1 unit = x USD)','n',16),S('note','Note','s',40)]},
 Exceptions:{title:'Exceptions',note:'Every SOW / billing-guideline exception and how it is applied.',cols:[
  S('no','#','n',5),S('scope','Vendor / Scope','s',24),S('topic','Topic','s',20),S('rule','Rule / Exception (from SOW or billing guideline)','s',60),S('how','How this workbook applies it','s',60),S('src','Source','s',26)]}
};
const ORDER=['Rate_Card','Vendor_Rules','Geography','SLA_Map','Holidays','NaaS_List','Fixed_Fees','FX','Exceptions'];
const ALIAS_SHEET={location_map:'Geography',geography:'Geography',ratecard:'Rate_Card',rate_card:'Rate_Card',vendorrules:'Vendor_Rules',vendor_rules:'Vendor_Rules',sla_map:'SLA_Map',slamap:'SLA_Map',holidays:'Holidays',naas_list:'NaaS_List',naas:'NaaS_List',fixed_fees:'Fixed_Fees',fixedfees:'Fixed_Fees',fx:'FX',fx_rates:'FX',exceptions:'Exceptions'};
const PACK_TYPES={'Zone (Postal)':1,'Zone (City)':1,'Exceptional Postcode':1};
const CATS=['Labor','Extended','Travel','Lift','Spotter','Courier','Installation','Other','Fixed Fee'];
const HOURS=['IOH','OOH','All'];
const BASES=['PER_EVENT','HOURLY','FIXED_FEE'];
const TRAVELS=['NONE','ZONE','POSTAL','PER_KM','HOURLY','MPH','MANUAL'];
const MAPTYPES=['Geography','Zone (Postal)','Zone (State)','Zone (City)','Zone (Country)','State Code','Distance Band','Exceptional Postcode'];

const nz=v=>v===undefined||v===null?'':v;
const low=s=>String(nz(s)).trim().toLowerCase();
const hk=s=>low(s).replace(/[^a-z0-9%]+/g,'');
const num=v=>{if(v===''||v===null||v===undefined)return null;if(typeof v==='number')return isFinite(v)?v:null;const n=parseFloat(String(v).replace(/[, ]/g,''));return isFinite(n)?n:null};
const strip=s=>String(nz(s)).normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toUpperCase();
function isoDate(v){
  if(v===null||v===undefined||v==='')return '';
  if(v instanceof Date&&!isNaN(v))return v.getFullYear()+'-'+String(v.getMonth()+1).padStart(2,'0')+'-'+String(v.getDate()).padStart(2,'0');
  if(typeof v==='number'&&v>20000&&v<80000){const d=new Date(Math.round((v-25569)*864e5));return d.toISOString().slice(0,10)}
  const s=String(v).trim();let m=s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);if(m)return m[1]+'-'+m[2].padStart(2,'0')+'-'+m[3].padStart(2,'0');
  m=s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/);if(m)return m[3]+'-'+m[1].padStart(2,'0')+'-'+m[2].padStart(2,'0');
  const d=new Date(s);return isNaN(d)?s:isoDate(d)}
function cell(t,v){if(t==='n'){const n=num(v);return n===null?(v===''||v===null||v===undefined?null:v):n}if(t==='d')return isoDate(v)||null;const s=nz(v);return s===''?null:(typeof s==='string'?s.trim():s)}

/* ---------- raw sheets (array of rows, header somewhere in the first 12 rows) -> model ---------- */
function findHeader(rows,spec){
  const want=spec.cols.map(c=>hk(c.h));let best=-1,bi=-1;
  for(let i=0;i<Math.min(rows.length,12);i++){const r=rows[i]||[];const have=r.map(hk);let n=0;want.forEach(w=>{if(have.includes(w))n++});if(n>best){best=n;bi=i}}
  if(best<Math.min(2,want.length))return null;
  const have=(rows[bi]||[]).map(hk);
  const map=spec.cols.map(c=>{let j=have.indexOf(hk(c.h));if(j<0){const short=hk(c.h).replace(/\(.*$/,'');j=have.findIndex(x=>x&&(x.startsWith(short)||short.startsWith(x))&&x.length>2)}return j});
  return {row:bi,map,found:map.filter(j=>j>=0).length};
}
function sheetFromRows(name,rows){
  const spec=SPEC[name];const h=findHeader(rows,spec);if(!h)return {ok:false,error:'header row not found'};
  const out=[];const missing=spec.cols.filter((c,i)=>h.map[i]<0&&!/\(auto\)/.test(c.h)).map(c=>c.h);
  for(let i=h.row+1;i<rows.length;i++){const r=rows[i]||[];const vals=spec.cols.map((c,ci)=>h.map[ci]<0?null:cell(c.t,r[h.map[ci]]));
    const first=spec.cols.findIndex(c=>!/\(auto\)/.test(c.h));if(vals.every((v,ci)=>v===null||/\(auto\)/.test(spec.cols[ci].h)))continue;if(vals[first]===null&&name!=='Exceptions')continue;out.push(vals)}
  return {ok:true,rows:out,missing,headerRow:h.row+1}}
function packGeo(rows){
  const plain=[],groups=new Map();
  rows.forEach(r=>{const o=rowObj('Geography',r);if(PACK_TYPES[o.type]){const g=[o.vendor,o.type,o.from,o.result,o.fee,o.note].map(x=>x===null?'':x).join('\u0001');if(!groups.has(g))groups.set(g,[]);groups.get(g).push(String(nz(o.match)))}else plain.push(r)});
  const packed=[];groups.forEach((ms,g)=>{const p=g.split('\u0001');packed.push([p[0],p[1],p[2]===''?null:+p[2],p[3]||null,p[4]===''?null:+p[4],p[5]||null,ms.join('|')])});
  return {plain,packed}}
function unpackGeo(m){const out=m.sheets.Geography.slice();(m.geoPacked||[]).forEach(p=>p[6].split('|').forEach(v=>out.push([null,p[0],p[1],v,p[2],p[3],p[4],p[5]])));return out}
function rowObj(name,r){const o={};SPEC[name].cols.forEach((c,i)=>o[c.k]=r[i]===undefined?null:r[i]);return o}
function buildModel(rawSheets,meta){
  const sheets={},report={};let readMe=null;
  Object.keys(rawSheets).forEach(sn=>{const k=ALIAS_SHEET[low(sn).replace(/[\s-]+/g,'_')]||ALIAS_SHEET[hk(sn)];if(low(sn).replace(/\s+/g,'_')==='read_me'||low(sn)==='readme'){readMe=rawSheets[sn];return}
    if(!k||sheets[k])return;const r=sheetFromRows(k,rawSheets[sn]||[]);report[k]=r.ok?{rows:r.rows.length,missing:r.missing,from:sn}:{error:r.error,from:sn};if(r.ok)sheets[k]=r.rows});
  const m={v:2,meta:Object.assign({source:'',loaded:new Date().toISOString()},meta||{}),readMe,sheets:{},geoPacked:[]};
  ORDER.forEach(k=>m.sheets[k]=sheets[k]||[]);
  const g=packGeo(m.sheets.Geography);m.sheets.Geography=g.plain;m.geoPacked=g.packed;
  return {model:m,report,found:Object.keys(sheets)}}
/* merge: sheets missing from an import keep the current rows */
/* mode 'replace' (default): an included sheet replaces the current one. mode 'upsert': rows in the file add to or update the
   current rows with the same key; current rows not in the file stay. */
function mergeModel(cur,inc,found,mode){
  const m=JSON.parse(JSON.stringify(inc));
  ORDER.forEach(k=>{
    if(!found.includes(k)){m.sheets[k]=cur.sheets[k];if(k==='Geography')m.geoPacked=cur.geoPacked;return}
    if(mode!=='upsert')return;
    const A=k==='Geography'?unpackGeo(cur):cur.sheets[k],B=k==='Geography'?unpackGeo(inc):inc.sheets[k];
    const map=new Map();A.forEach(r=>map.set(keyOf(k,rowObj(k,r)),r));B.forEach(r=>{const o=rowObj(k,r);if(k==='FX'&&o.rate===null)return;map.set(keyOf(k,o),r)});
    const rows=[...map.values()];if(k==='Geography'){const g=packGeo(rows);m.sheets.Geography=g.plain;m.geoPacked=g.packed}else m.sheets[k]=rows});
  if(!m.readMe)m.readMe=cur.readMe;if(!m.fxAuto&&cur.fxAuto)m.fxAuto=cur.fxAuto;return m}

/* ---------- validation + change summary for an import ---------- */
function validate(m){
  const issues=[],V=new Set(m.sheets.Vendor_Rules.map(r=>rowObj('Vendor_Rules',r).vendor).filter(Boolean));
  const add=(lvl,sheet,row,msg)=>{if(issues.length<400)issues.push({lvl,sheet,row,msg})};
  if(!V.size)add('err','Vendor_Rules',0,'No vendors found');
  if(V.has('Example Vendor'))add('warn','Vendor_Rules',0,'The template example rows (Example Vendor) are still in the file');
  m.sheets.Vendor_Rules.forEach((r,i)=>{const o=rowObj('Vendor_Rules',r);
    if(o.base&&!BASES.includes(String(o.base).toUpperCase()))add('warn','Vendor_Rules',i+5,o.vendor+': Base Method "'+o.base+'" is not one of '+BASES.join(', '));
    if(o.travel&&!TRAVELS.includes(String(o.travel).toUpperCase()))add('warn','Vendor_Rules',i+5,o.vendor+': Travel Method "'+o.travel+'" is not one of '+TRAVELS.join(', '));
    if(o.iohS===null||o.iohE===null)add('warn','Vendor_Rules',i+5,o.vendor+': IOH Start / End hour missing (08-17 used)');
    if(o.start&&o.end&&o.end<o.start)add('err','Vendor_Rules',i+5,o.vendor+': Term End is before Term Start');});
  if(!m.sheets.Rate_Card.length)add('err','Rate_Card',0,'No rates found');
  const seen=new Map();
  m.sheets.Rate_Card.forEach((r,i)=>{const o=rowObj('Rate_Card',r),n=i+5;
    if(!V.has(o.vendor))add('err','Rate_Card',n,'Vendor "'+o.vendor+'" is not in Vendor_Rules');
    if(typeof o.rate!=='number')add('err','Rate_Card',n,'Rate "'+nz(o.rate)+'" is not a number ('+o.vendor+' '+nz(o.svc)+')');
    else if(o.rate<0)add('warn','Rate_Card',n,'Negative rate ('+o.vendor+' '+nz(o.svc)+')');
    if(o.cat&&!CATS.includes(o.cat))add('warn','Rate_Card',n,'Category "'+o.cat+'" is not one of '+CATS.join(', '));
    if(o.hours&&!HOURS.includes(o.hours))add('warn','Rate_Card',n,'Hours "'+o.hours+'" should be IOH, OOH or All');
    if(!o.cur)add('warn','Rate_Card',n,'Currency missing ('+o.vendor+')');
    if(o.from&&!/^\d{4}-\d\d-\d\d$/.test(o.from)||o.to&&!/^\d{4}-\d\d-\d\d$/.test(o.to))add('err','Rate_Card',n,'Valid From / To is not a date');
    const k=[o.vendor,o.geo,o.cat,o.prod,o.svc,o.hours,o.from].join('|');if(seen.has(k))add('warn','Rate_Card',n,'Same rate key as row '+seen.get(k)+' ('+[o.vendor,o.geo,o.prod,o.svc,o.hours].join(' / ')+')');else seen.set(k,n)});
  m.sheets.FX.forEach((r,i)=>{const o=rowObj('FX',r);if(o.rate!==null&&typeof o.rate!=='number')add('err','FX',i+5,o.cur+': rate is not a number')});
  return issues}
function keyOf(name,o){
  if(name==='Rate_Card')return [o.vendor,o.geo,o.cat,o.prod,o.svc,o.hours,o.from].join('|');
  if(name==='Vendor_Rules')return o.vendor;
  if(name==='Geography')return [o.vendor,o.type,o.match,o.from].join('|');
  if(name==='FX')return o.cur;if(name==='Holidays')return [o.vendor,o.country,o.date].join('|');
  if(name==='Fixed_Fees')return [o.vendor,o.item,o.first].join('|');if(name==='Exceptions')return String(o.no)+'|'+o.scope+'|'+o.topic;
  const c={};SPEC[name].cols.forEach(x=>{if(!/\(auto\)/.test(x.h))c[x.k]=o[x.k]});return JSON.stringify(c)}
function diff(cur,nxt){
  const out={};ORDER.forEach(k=>{const A=new Map(),B=new Map();
    const ra=k==='Geography'?unpackGeo(cur):cur.sheets[k],rb=k==='Geography'?unpackGeo(nxt):nxt.sheets[k];
    ra.forEach(r=>{const o=rowObj(k,r);A.set(keyOf(k,o),o)});rb.forEach(r=>{const o=rowObj(k,r);B.set(keyOf(k,o),o)});
    let add=0,del=0,chg=0;const ex=[];
    B.forEach((o,kk)=>{if(!A.has(kk)){add++;if(ex.length<6&&k==='Rate_Card')ex.push({t:'add',o})}else{const a=A.get(kk);const d=SPEC[k].cols.filter(c=>!/\(auto\)/.test(c.h)&&String(nz(a[c.k]))!==String(nz(o[c.k])));if(d.length){chg++;if(ex.length<6&&(k==='Rate_Card'||k==='FX'))ex.push({t:'chg',o,a,cols:d.map(c=>c.k)})}}});
    A.forEach((o,kk)=>{if(!B.has(kk)){del++;if(ex.length<6&&k==='Rate_Card')ex.push({t:'del',o})}});
    out[k]={before:A.size,after:B.size,add,del,chg,ex}});
  return out}

/* ---------- lookups ---------- */
const US_STATES={alabama:'AL',alaska:'AK',arizona:'AZ',arkansas:'AR',california:'CA',colorado:'CO',connecticut:'CT',delaware:'DE','district of columbia':'DC',florida:'FL',georgia:'GA',hawaii:'HI',idaho:'ID',illinois:'IL',indiana:'IN',iowa:'IA',kansas:'KS',kentucky:'KY',louisiana:'LA',maine:'ME',maryland:'MD',massachusetts:'MA',michigan:'MI',minnesota:'MN',mississippi:'MS',missouri:'MO',montana:'MT',nebraska:'NE',nevada:'NV','new hampshire':'NH','new jersey':'NJ','new mexico':'NM','new york':'NY','north carolina':'NC','north dakota':'ND',ohio:'OH',oklahoma:'OK',oregon:'OR',pennsylvania:'PA','rhode island':'RI','south carolina':'SC','south dakota':'SD',tennessee:'TN',texas:'TX',utah:'UT',vermont:'VT',virginia:'VA',washington:'WA','west virginia':'WV',wisconsin:'WI',wyoming:'WY','puerto rico':'PR',guam:'GU','virgin islands':'VI','american samoa':'AS','northern mariana islands':'MP'};
const C_ALIAS={us:'United States',usa:'United States','united states':'United States','united states of america':'United States',uk:'United Kingdom',gb:'United Kingdom','great britain':'United Kingdom','united kingdom':'United Kingdom',england:'United Kingdom',korea:'South Korea','republic of korea':'South Korea','korea, republic of':'South Korea','south korea':'South Korea','holy see':'Vatican','vatican city':'Vatican',vatican:'Vatican',brunei:'Brunei Darussalam','lao pdr':'Laos',laos:'Laos','viet nam':'Vietnam',luxemburg:'Luxembourg',ca:'Canada'};
let IX=null,IXM=null;
function index(m){
  if(IXM===m&&IX)return IX;
  const V={},R={},G={},P={};
  m.sheets.Vendor_Rules.forEach(r=>{const o=rowObj('Vendor_Rules',r);if(o.vendor)V[o.vendor]=o});
  m.sheets.Rate_Card.forEach(r=>{const o=rowObj('Rate_Card',r);if(!o.vendor||typeof o.rate!=='number')return;(R[o.vendor]=R[o.vendor]||[]).push(o)});
  m.sheets.Geography.forEach(r=>{const o=rowObj('Geography',r);if(!o.vendor)return;((G[o.vendor]=G[o.vendor]||{})[o.type]=G[o.vendor][o.type]||[]).push(o)});
  (m.geoPacked||[]).forEach(p=>{const t=((P[p[0]]=P[p[0]]||{})[p[1]]=P[p[0]][p[1]]||new Map());p[6].split('|').forEach(v=>t.set(p[1]==='Zone (City)'?strip(v):String(v).toUpperCase().replace(/\s+/g,''),{from:p[2],result:p[3],fee:p[4],note:p[5]}))});
  /* FX: market rates (fetched daily by PAT's server) with any rate typed in the FX sheet as a manual override */
  const FX={},FXSRC={};const auto=(m.fxAuto&&m.fxAuto.rates)||{};Object.keys(auto).forEach(k=>{if(auto[k]>0){FX[k]=auto[k];FXSRC[k]='market'}});
  m.sheets.FX.forEach(r=>{const o=rowObj('FX',r);if(o.cur&&typeof o.rate==='number'&&o.rate>0&&String(o.cur).toUpperCase()!=='USD'){FX[String(o.cur).toUpperCase()]=o.rate;FXSRC[String(o.cur).toUpperCase()]='manual'}});FX.USD=1;FXSRC.USD='base';
  const ov=m.fxOver||{};Object.keys(ov).forEach(k=>{const v=+ov[k];if(v>0&&k!=='USD'){FX[k.toUpperCase()]=v;FXSRC[k.toUpperCase()]='manual'}});
  /* country names: aliases from the Geography 'Geography' maps (Netser name -> code, CDS GB -> UK, Exeo Korea -> South Korea) */
  const alias=Object.assign({},C_ALIAS),codeName={};
  Object.keys(G).forEach(vn=>(G[vn].Geography||[]).forEach(o=>{if(!o.match||!o.result)return;if(/^[A-Z]{2}$/.test(o.result)&&o.match.length>2)codeName[o.result]=o.match;}));
  Object.keys(G).forEach(vn=>(G[vn].Geography||[]).forEach(o=>{if(!o.match||!o.result||/Continental|Tier/.test(o.result))return;if(!/^[A-Z]{2}$/.test(o.result))alias[low(o.match)]=alias[low(o.result)]||o.result}));
  Object.keys(codeName).forEach(c=>{alias[low(c)]=canonRaw(codeName[c])});
  function canonRaw(s){const k=low(s);return C_ALIAS[k]||s.trim()}
  const canon=s=>{if(!s)return '';const k=low(s);if(alias[k])return alias[k];return String(s).trim()};
  /* which countries each vendor covers, and the rate-card geography used for each */
  const cover={};
  Object.values(V).forEach(o=>{const vn=o.vendor,rs=R[vn]||[],map={};
    if(low(o.gmode)==='country'){new Set(rs.map(r=>r.geo)).forEach(g=>{if(!g||/^region:/i.test(g)||g==='All')return;map[canon(g)]=g})}
    else String(nz(o.countries)).replace(/\([^)]*\)/g,'').split(/[,;/]|\band\b/).map(s=>s.trim()).filter(s=>s&&!/countries|stores|latam|caribbean|see /i.test(s)).forEach(s=>{map[canon(s)]=null});
    cover[vn]=map});
  IX={V,R,G,P,FX,FXSRC,canon,cover};IXM=m;return IX}
function countries(m){const ix=index(m),s=new Set();Object.keys(ix.cover).forEach(v=>Object.keys(ix.cover[v]).forEach(c=>s.add(c)));return [...s].sort()}
function options(m){
  const ix=index(m),dev=new Set(),svc=new Map(),lift=new Map();
  Object.values(ix.R).flat().forEach(r=>{
    if(r.cat==='Labor'&&r.prod&&r.prod!=='All'&&r.prod!=='Spotter')dev.add(r.prod);
    if(r.cat==='Labor'&&r.prod!=='Spotter'&&r.svc&&!/^(All|Hourly|Included in fixed fee|Unproductive call)$/i.test(r.svc)&&!/courier assist|^WUE/i.test(r.svc))svc.set(r.svc,(svc.get(r.svc)||new Set()).add(r.vendor));
    if(r.cat==='Lift'&&r.svc)lift.set(r.svc,(lift.get(r.svc)||new Set()).add(r.vendor))});
  const so=['NBD','Best Effort','2HR RT','2HR CTR','3HR RT','3HR CTR','4HR RT','4HR CTR','5HR CTR','6HR RT','6HR CTR','SBD 24x7','Part Exchange','Proactive 2HR'];
  const services=[...svc.keys()].sort((a,b)=>(so.indexOf(a)<0?99:so.indexOf(a))-(so.indexOf(b)<0?99:so.indexOf(b))||a.localeCompare(b));
  const lifts=[...lift.entries()].map(([k,s])=>({name:k,n:s.size})).sort((a,b)=>b.n-a.n||a.name.localeCompare(b.name));
  return {countries:countries(m),devices:[...dev].sort(),services,lifts}}
function statesFor(m,country){
  const ix=index(m),c=ix.canon(country),s=new Set();
  if(c==='United States')Object.values(US_STATES).forEach(x=>s.add(x));
  Object.keys(ix.cover).forEach(vn=>{if(!(c in ix.cover[vn]))return;const g=ix.G[vn]||{};
    (g['Zone (State)']||[]).forEach(o=>s.add(o.match));if(c!=='United States')(g['State Code']||[]).forEach(o=>{if(String(o.match).length===2)s.add(o.match)})});
  return [...s].sort()}

/* ---------- the cost of one visit for one vendor ---------- */
const r2=x=>Math.round(x*100)/100;
function dow(iso){const p=iso.split('-').map(Number);return new Date(Date.UTC(p[0],p[1]-1,p[2])).getUTCDay()}
function pick(rows,f,geo,prod,svc,hours,date){
  let best=null,bs=-1;
  rows.forEach(r=>{if(!f(r))return;
    const gOK=r.geo===geo||r.geo==='All'||!r.geo,pOK=r.prod===prod||r.prod==='All'||!r.prod,sOK=svc===undefined||r.svc===svc,hOK=r.hours===hours||r.hours==='All'||!r.hours;
    if(!gOK||!pOK||!sOK||!hOK)return;if(date&&(r.from&&date<r.from||r.to&&date>r.to))return;
    const sc=(r.geo===geo?4:0)+(r.prod===prod?2:0)+(r.hours===hours?1:0);if(sc>bs){bs=sc;best=r}});
  return best}
function bandZone(list,dist){const b=(list||[]).slice().sort((a,b)=>(a.from||0)-(b.from||0));let z=null;b.forEach(o=>{if(dist>=(o.from||0))z=o});return z}
function costFor(m,vn,q){
  const ix=index(m),o=ix.V[vn],rs=ix.R[vn]||[],flags=[],lines=[];let incomplete=false;
  const F=(lvl,t)=>flags.push({lvl,t});
  const country=ix.canon(q.country),cov=ix.cover[vn]||{};
  if(!(country in cov))return null;
  if(String(o.base).toUpperCase()==='FIXED_FEE'){const inTerm=(!o.start||q.date>=o.start)&&(!o.end||q.date<=o.end);return {vendor:vn,fixed:true,inTerm,o}}
  if(o.start&&q.date<o.start)return {vendor:vn,out:'SOW term starts '+o.start};
  if(o.end&&q.date>o.end)return {vendor:vn,out:'SOW term ended '+o.end};
  const only=acctOnly(o);let acctNote='';
  if(only){const ok=typeof q.acctOK==='function'?q.acctOK(only):null;if(ok!==true)return {vendor:vn,out:ok===undefined?'Account-specific contract - checking the account…':ok===null?'Account-specific contract - the account could not be checked':'Account-specific contract - not for this account'};acctNote='Account-specific contract: this account qualifies'}
  /* 1. geography used for the rate */
  let geo=cov[country];const g=ix.G[vn]||{};
  if(geo===null||geo===undefined){
    geo=o.gdef||'All';
    const st=String(q.state||'').trim(),code=US_STATES[low(st)]||st.toUpperCase();
    if(g.Geography&&country==='United States'){
      const hit=g.Geography.find(x=>String(x.match).toUpperCase()===code)||g.Geography.find(x=>low(x.match)===low(st));
      if(st&&hit)geo=hit.result;else if(st&&!hit&&vn==='IT ServicePoint')geo='Outside Continental US';else if(!st)F('info','Rate area assumed "'+geo+'" - enter the state to confirm')}
    /* continental-only contracts */
    if(/^Continental US$/i.test(o.gdef||'')&&country==='United States'&&st){const bar=(ix.G['Barrister USA']||{}).Geography||[];const h=bar.find(x=>String(x.match).toUpperCase()===code);if(h&&/Outside/i.test(h.result))return {vendor:vn,out:'Continental US only - '+code+' is outside'}}
  }
  /* 2. in / out of office hours */
  const t=String(q.time||'09:00').split(':').map(Number),start=t[0]+(t[1]||0)/60,hrs=Math.max(0,+q.hours||0);
  const iS=o.iohS===null||o.iohS===undefined?8:+o.iohS,iE=o.iohE===null||o.iohE===undefined?17:+o.iohE,grace=(+o.grace||0)/60;
  const wd=dow(q.date),weekend=wd===0||wd===6;
  const hol=m.sheets.Holidays.map(r=>rowObj('Holidays',r)).find(h=>h.date===q.date&&(h.vendor===vn||low(h.vendor)==='all')&&(low(h.country)==='all'||ix.canon(h.country)===country));
  let ioh=!weekend&&!q.holiday&&!hol&&start>=iS&&start<iE&&start+hrs<=iE+grace+1e-9;
  const why=weekend?'weekend':q.holiday||hol?'public holiday'+(hol?' ('+hol.name+')':''):start<iS||start>=iE?'starts outside '+String(iS).padStart(2,'0')+':00-'+String(iE).padStart(2,'0')+':00':!ioh?'work runs past '+String(iE).padStart(2,'0')+':00'+(grace?' + '+Math.round(grace*60)+' min grace':''):'';
  const H=ioh?'IOH':'OOH';
  /* 3. travel zone (needed first: Ativa bills NBD as Courier Assist by zone) */
  const unit=low(o.unit),method=String(o.travel||'NONE').toUpperCase();
  const km=q.dist===''||q.dist===null||q.dist===undefined?null:+q.dist*(q.distUnit==='mi'?1.609344:1);
  const dU=km===null?null:(unit==='miles'||unit==='zip'?km/1.609344:km);
  const P=ix.P[vn]||{};let zone=null,zoneSrc='',fee=null;
  const postal=String(q.postal||'').toUpperCase().replace(/\s+/g,'');
  if(method==='POSTAL'){const t2=P['Zone (Postal)'];let h=null;if(t2&&postal){h=t2.get(postal)||t2.get(postal.slice(0,5))||t2.get(postal.slice(0,3))}
    if(h){zone=h.result;fee=+h.fee||0;zoneSrc='postal code '+postal}}
  if(!zone&&g['Zone (State)']&&q.state){const h=g['Zone (State)'].find(x=>low(x.match)===low(q.state));if(h){zone=h.result;zoneSrc=q.state}}
  if(!zone&&P['Zone (City)']&&q.city){const h=P['Zone (City)'].get(strip(q.city));if(h){zone=h.result;zoneSrc=q.city}}
  if(!zone&&g['Zone (Country)']){const code=geo;const h=g['Zone (Country)'].find(x=>x.match===code);if(h){zone=h.result;zoneSrc='country'}}
  if(!zone&&g['Distance Band']){
    const exc=P['Exceptional Postcode']&&postal&&P['Exceptional Postcode'].has(postal);
    const list=g['Distance Band'].filter(x=>exc?x.match==='Exceptional':x.match!=='Exceptional');
    if(dU!==null){const b=bandZone(list,dU);if(b){zone=b.result;zoneSrc=Math.round(dU)+' '+(unit==='miles'?'mi':'km')+(exc?' (exceptional postcode)':'')}}
    else{const b=bandZone(list,0);if(b){zone=b.result;zoneSrc='assumed';F('info','Travel zone assumed '+b.result+' (nearest) - this vendor\'s zones go by distance from its base')}}}
  /* 4. service level actually billed */
  let svc=q.svc||billSvc(m,vn,q.sla),svcNote='';const asked=svc;
  if(o.defSvc&&!/fixed fee/i.test(o.defSvc)){svc=o.defSvc;svcNote='Contract is '+o.defSvc.toLowerCase()+' (no SLA price)'}
  if(String(o.liftNbd).toUpperCase()==='Y'&&q.lift&&/^(4|6)HR/.test(svc)){svcNote=svc+' with a lift is billed as NBD (SOW)';svc='NBD'}
  if(String(o.nbdCourier).toUpperCase()==='Y'&&svc==='NBD'){const zn=parseInt(String(zone||'').replace(/\D+/g,''))||0;svc=zn>=3?'Courier Assist >= Zone 3':'Courier Assist <= Zone 2';svcNote='NBD billed as '+svc+' (SOW)'}
  /* 5. base */
  const isLab=r=>r.cat==='Labor'&&r.prod!=='Spotter';
  /* a revisit: the SOW's own revisit price where it has one (e.g. Ativa "Courier Assist Revisit"), otherwise a full new visit */
  if(q.revisit){const rv=svc.replace(/^Courier Assist /,'Courier Assist Revisit ');if(rv!==svc&&rs.some(r=>isLab(r)&&r.svc===rv)){svc=rv;svcNote='Revisit billed as '+rv+' (SOW)'}}
  let base=pick(rs,isLab,geo,q.device,svc,H,q.date);
  if(!base&&/CTR$/.test(svc)){const rt=svc.replace(/CTR$/,'RT'),b2=pick(rs,isLab,geo,q.device,rt,H,q.date);if(b2){base=b2;F('warn','No '+svc+' price in the SOW - the '+rt+' rate is used (confirm with the vendor)');svc=rt}}
  if(!base&&!ioh){const b2=pick(rs,isLab,geo,q.device,svc,'IOH',q.date);if(b2&&rs.some(r=>isLab(r)&&r.svc===svc&&r.hours==='OOH')===false){return {vendor:vn,out:'No out-of-hours rate for '+svc+' ('+why+')'}}}
  if(!base){if(!rs.some(r=>isLab(r)&&(r.geo===geo||r.geo==='All')))return {vendor:vn,out:'No labor rates for '+country+' in the rate card'};const has=rs.some(r=>isLab(r)&&r.svc===svc);return {vendor:vn,out:has?'No '+svc+' rate for '+q.device+' in '+geo+(q.date?' on '+q.date:''):'Does not offer '+q.svc}}
  const cur=base.cur||o.cur||'USD',fxv=ix.FX[String(cur).toUpperCase()]||null,fm=x=>fxv?'$'+(x*fxv).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}):fmtN(x)+' '+cur;
  const baseMethod=String(o.base||'PER_EVENT').toUpperCase();
  let baseAmt=base.rate,baseDet=base.svc+' '+(base.hours==='All'?'':H+' ')+'rate';
  if(baseMethod==='HOURLY'||/per hour/i.test(base.unit||'')){baseAmt=base.rate*hrs;baseDet=fm(base.rate)+' x '+hrs+' h onsite'}
  lines.push({k:'base',label:'Labor - '+base.svc,amt:baseAmt,det:baseDet+(svcNote?' - '+svcNote:'')});
  if(/VERIFY/i.test(base.check||''))F('warn','Base rate marked VERIFY in the rate card');
  if(/ASSUMPTION/i.test(base.notes||''))F('warn',base.notes);
  /* 6. extended hours */
  if(baseMethod!=='HOURLY'&&!/per hour/i.test(base.unit||'')){
    const ctr=/CTR/.test(svc),inc=+o.inc||0.25;let incl=ctr&&o.inclCtr!==null&&o.inclCtr!==undefined?+o.inclCtr:+(o.incl===null||o.incl===undefined?4.5:o.incl);
    if(svc==='Proactive 2HR')incl=2;
    if(hrs>incl+1e-9){const ex=Math.ceil((hrs-incl)/inc-1e-9)*inc;
      const er=pick(rs,r=>r.cat==='Extended'&&r.prod!=='Spotter'&&(r.svc==='All'||r.svc===svc||!r.svc),geo,q.device,undefined,H,q.date);
      if(er&&(er.svc===svc||er.svc==='All'||!er.svc)){lines.push({k:'ext',label:'Extended time',amt:er.rate*ex,det:r2(ex)+' h beyond '+incl+' h x '+fm(er.rate)+'/h'})}
      else{incomplete=true;lines.push({k:'ext',label:'Extended time',amt:0,det:r2(ex)+' h beyond '+incl+' h - no extended rate in the rate card',q:1})}}}
  /* 7. travel */
  const trHrs=q.travelHrs!==''&&q.travelHrs!==null&&q.travelHrs!==undefined&&!isNaN(+q.travelHrs)?+q.travelHrs:(km!==null?r2(2*km/60):null);
  const trNote=q.travelHrs!==''&&q.travelHrs!==null&&q.travelHrs!==undefined?'':' (estimated: round trip at 60 km/h)';
  if(method==='POSTAL'){
    if(fee!==null)lines.push({k:'trv',label:'Travel',amt:fee,det:(zone||'')+' by '+zoneSrc});
    else if(postal){lines.push({k:'trv',label:'Travel',amt:0,det:'Zone A assumed - postal code not in the vendor\'s travel list'});F('info','Postal code not in '+vn+'\'s travel list: Zone A (no travel fee) assumed')}
    else if(vn==='Barrister USA'&&dU!==null&&dU<=50)lines.push({k:'trv',label:'Travel',amt:0,det:'Zone A (under 50 mi)'});
    else if(vn==='Symtech'&&km!==null&&km<80)lines.push({k:'trv',label:'Travel',amt:0,det:'Zone A (under 80 km)'});
    else{let rg='';const t3=P['Zone (Postal)'];if(t3){let lo=Infinity,hi=0;t3.forEach(h=>{const f=+h.fee||0;if(f>0){lo=Math.min(lo,f);hi=Math.max(hi,f)}});if(hi)rg=' (0 or '+fm(lo)+'-'+fm(hi)+')'}
      lines.push({k:'trv',label:'Travel',amt:0,det:'Fee depends on the postal code'+rg+' - enter it',q:1})}}
  else if(method==='MANUAL'){
    const fr=+o.free||0;if(dU!==null&&dU<=fr)lines.push({k:'trv',label:'Travel',amt:0,det:'Within '+fr+' '+(unit||'mi')+' - no travel'});
    else lines.push({k:'trv',label:'Travel',amt:0,det:(dU===null?'Free within '+fr+' '+(unit||'mi')+'; beyond that':'Beyond '+fr+' '+(unit||'mi')+':')+' flat fee per postal code (not in the rate card)',q:1})}
  else if(method==='ZONE'){
    if(zone){
      if(/quote/i.test(zone)){lines.push({k:'trv',label:'Travel',amt:0,det:zone+' - vendor quote',q:1})}
      else{const tr=pick(rs,r=>r.cat==='Travel'&&r.svc===zone,geo,'All',zone,H,q.date);
        if(!tr){const first=/zone (a|1)$/i.test(zone)||/^EXC Zone 1$/.test(zone)===false&&/zone 1$/i.test(zone);lines.push({k:'trv',label:'Travel',amt:0,det:zone+(first?' - no travel charge':' - no rate in the rate card'),q:first?0:1})}
        else if(/per hour/i.test(tr.unit||'')){
          if(trHrs===null){lines.push({k:'trv',label:'Travel',amt:0,det:zone+': '+fm(tr.rate)+'/h - enter travel time',q:1})}
          else lines.push({k:'trv',label:'Travel',amt:tr.rate*trHrs,det:zone+': '+trHrs+' h x '+fm(tr.rate)+'/h'+trNote})}
        else lines.push({k:'trv',label:'Travel',amt:tr.rate,det:zone+(zoneSrc&&zoneSrc!=='assumed'?' ('+zoneSrc+')':'')})}}
    else lines.push({k:'trv',label:'Travel',amt:0,det:'No travel zone found - assumed none',q:1})}
  else if(method==='PER_KM'){
    const tr=pick(rs,r=>r.cat==='Travel'&&/km/i.test(r.unit||''),geo,'All',undefined,H,q.date),fr=+o.free||0,rt=/round-trip|both directions/i.test((o.notes||'')+' '+((tr&&tr.notes)||''));
    if(km===null)lines.push({k:'trv',label:'Travel',amt:0,det:'Per km beyond '+fr+' km'+(rt?' (round trip)':'')+' - enter the distance',q:1});
    else{const d=Math.max(0,(rt?2*km:km)-fr);lines.push({k:'trv',label:'Travel',amt:tr?tr.rate*d:0,det:tr?r2(d)+' km x '+fm(tr.rate)+'/km'+(rt?' (round trip, first '+fr+' km free)':' (first '+fr+' km free)'):'no per-km rate',q:tr?0:1})}}
  else if(method==='HOURLY'){
    const tr=pick(rs,r=>r.cat==='Travel',geo,'All',undefined,H,q.date);
    if(trHrs===null){const h1=1;lines.push({k:'trv',label:'Travel',amt:tr?tr.rate*h1:0,det:'Assumed '+h1+' h x '+(tr?fm(tr.rate):'?')+'/h (billed by the minute)'})}
    else lines.push({k:'trv',label:'Travel',amt:tr?tr.rate*trHrs:0,det:trHrs+' h x '+(tr?fm(tr.rate):'?')+'/h'+trNote})}
  else if(method==='MPH'){
    const tr=pick(rs,r=>r.cat==='Travel',geo,'All',undefined,H,q.date),fr=+o.free||50,mph=+o.mph||37;
    if(dU===null)lines.push({k:'trv',label:'Travel',amt:0,det:'Assumed within '+fr+' mi (paid beyond at '+mph+' mph)'});
    else{const h=Math.max(0,dU-fr)/mph;lines.push({k:'trv',label:'Travel',amt:tr?tr.rate*h:0,det:h>0?'('+Math.round(dU)+' - '+fr+' mi) / '+mph+' mph = '+r2(h)+' h x '+(tr?fm(tr.rate):'?')+'/h':'Within '+fr+' mi - no travel'})}}
  /* 8. lift */
  if(q.lift){const thd=q.liftT==='thd'?pick(rs,r=>r.cat==='Lift'&&r.svc===q.lift+' Lift THD',geo,'All',q.lift+' Lift THD',H,q.date):null;
    const lr=thd||pick(rs,r=>r.cat==='Lift'&&r.svc===q.lift,geo,'All',q.lift,H,q.date);if(thd)F('info','THD lift: Home Depot rental rate used');
    if(lr){lines.push({k:'lift',label:'Lift - '+q.lift,amt:lr.rate*(+q.liftQty||1),det:fm(lr.rate)+' '+(lr.unit||'')+((+q.liftQty||1)>1?' x '+q.liftQty:'')});
      if(/\(4h\)/.test(lr.unit||'')&&hrs>4.5&&!/ladder/i.test(q.lift))F('info','Lift priced per 4 h event - longer visits may add rental hours')}
    else{incomplete=true;lines.push({k:'lift',label:'Lift - '+q.lift,amt:0,det:'Not in this vendor\'s rate card - quote needed',q:1})}}
  /* 9. spotter */
  if(q.spotter){const sp=pick(rs,r=>r.cat==='Spotter'||r.cat==='Labor'&&r.prod==='Spotter',geo,'All',undefined,H,q.date)||pick(rs,r=>r.cat==='Labor'&&r.prod==='Spotter',geo,'Spotter',undefined,H,q.date);
    if(sp)lines.push({k:'spot',label:'Spotter',amt:sp.rate,det:fm(sp.rate)+' '+(sp.unit||'')+(sp.hours!=='All'?' ('+H+')':'')});
    else{incomplete=true;lines.push({k:'spot',label:'Spotter',amt:0,det:'No spotter rate - quote needed',q:1})}}
  if(acctNote)F('info',acctNote);
  const total=lines.reduce((s,l)=>s+(+l.amt||0),0);lines.forEach(l=>l.usd=fxv?r2(l.amt*fxv):null);
  const fx=ix.FX[String(cur).toUpperCase()];
  if(o.pen)F('info','Late / early arrival beyond '+(o.tol||15)+' min: '+Math.round(o.pen*100)+'% off the base');
  return {vendor:vn,o,geo,zone,svc,H,ioh,why,cur,total:r2(total),fx:fx||null,usd:fx?r2(total*fx):null,lines,flags,incomplete}}
function acctOnly(o){const m=String(o.countries||'').match(/\(([^)]+)\)/);return m&&!/see /i.test(m[1])?m[1].trim():''}
function billSvc(m,vn,sla){
  if(!sla)return 'NBD';const mod=String(sla.mod||'').toUpperCase(),ty=String(sla.type||'RESPONSE_TIME').toUpperCase();
  const rows=m.sheets.SLA_Map.map(r=>rowObj('SLA_Map',r));
  const f=v=>rows.find(r=>low(r.vendor)===low(v)&&String(r.mod).toUpperCase()===mod&&(String(r.resp).toUpperCase()===ty||low(r.resp)==='any'));
  const h=f(vn)||f('All');return h?h.svc:mod}
function fmtN(x){return (Math.round(x*100)/100).toLocaleString('en-US',{maximumFractionDigits:2})}
function rank(m,q){
  const ix=index(m),res=[],out=[],fixed=[];
  Object.keys(ix.V).forEach(vn=>{const r=costFor(m,vn,q);if(!r)return;if(r.fixed){fixed.push(r);return}if(r.out){out.push(r);return}res.push(r)});
  const priced=res.filter(r=>r.usd!==null),nofx=res.filter(r=>r.usd===null);
  priced.sort((a,b)=>(a.incomplete-b.incomplete)||a.usd-b.usd);
  return {ranked:priced,nofx,out,fixed}}

/* ---------- Excel out (ExcelJS) ---------- */
const TEAL='FF0B4D5C',GREEN='FF17A863';
function lookupKey(name,o){if(name==='Rate_Card')return [o.vendor,o.geo,o.prod,o.svc,o.hours,o.cat].join('|');if(name==='Geography')return [o.vendor,o.type,String(nz(o.match)).toUpperCase()].join('|');if(name==='SLA_Map')return [o.vendor,o.mod,o.resp].join('|');return null}
async function toWorkbook(ExcelJS,m,opt){
  opt=opt||{};const tpl=!!opt.template;const wb=new ExcelJS.Workbook();wb.creator='PAT';wb.created=new Date();
  const vendors=m.sheets.Vendor_Rules.map(r=>r[0]).filter(Boolean);
  /* Read_Me */
  const rm=wb.addWorksheet('Read_Me',{properties:{tabColor:{argb:TEAL}}});rm.getColumn(1).width=30;rm.getColumn(2).width=110;
  rm.getCell('A1').value=tpl?'Rate Card template - PAT Vendor Cost Finder':'Rate Card, Geography and Exceptions';rm.getCell('A1').font={bold:true,size:16,color:{argb:TEAL}};
  rm.getCell('A2').value=tpl?'Fill one row per rate. Keep the sheet names and the header row (row 4). Example rows in grey can be overwritten or deleted.':'Exported from PAT on '+new Date().toLocaleString()+(m.meta&&m.meta.source?' - source: '+m.meta.source:'');rm.getCell('A2').font={italic:true,color:{argb:'FF555555'}};
  const help=[['HOW TO UPDATE',''],['1. Download','Use "Download current rate card" (all rates) or "Download template" (empty, with examples).'],['2. Edit','Change rates, add rows or vendors. One row per Vendor + Geography + Product + Service + Hours (+ Valid From).'],['3. Import','PAT > Vendor Cost Finder > Rate card > Import Excel. PAT checks every sheet and shows what changes before anything is saved.'],['4. Partial files','A sheet left out of the file keeps its current rows in PAT. Rows removed from an included sheet are removed.'],['',''],['SHEETS',''],
    ['Rate_Card','Every rate: Category = Labor (base per visit), Extended (per hour beyond the included hours), Travel (per zone / km / hour), Lift, Spotter, Courier, Installation, Other. Hours = IOH, OOH or All. Product = device type or All.'],
    ['Vendor_Rules','One row per vendor: term, currency, Base Method (PER_EVENT / HOURLY / FIXED_FEE), Geography Mode (Default / Country), IOH window, included hours, Travel Method (NONE / ZONE / POSTAL / PER_KM / HOURLY / MPH / MANUAL), switches.'],
    ['Geography','How a site maps to the rate area or travel zone: postal codes, states, cities, distance bands (Distance From in the vendor\'s distance unit), country codes.'],
    ['SLA_Map','SalesForce SLA values to billing service level.'],['Holidays','Dates that make a visit out of hours for a vendor / country.'],['NaaS_List','Accounts billed as NaaS.'],['Fixed_Fees','Fees not tied to a visit.'],['FX','1 unit of currency = x USD. Used to compare vendors in different currencies.'],['Exceptions','SOW / billing exceptions and how they are applied.']];
  help.forEach((h,i)=>{const r=rm.getRow(4+i);r.getCell(1).value=h[0];r.getCell(2).value=h[1];if(!h[1]&&h[0])r.getCell(1).font={bold:true,color:{argb:TEAL}};else r.getCell(1).font={bold:true};r.getCell(2).alignment={wrapText:true,vertical:'top'}});
  if(!tpl&&m.readMe){const st=4+help.length+2;rm.getCell('A'+st).value='ORIGINAL READ ME';rm.getCell('A'+st).font={bold:true,color:{argb:TEAL}};m.readMe.slice(4).forEach((r,i)=>{if(!r||!r.some(x=>x!==null&&x!==''))return;const row=rm.getRow(st+1+i);row.getCell(1).value=r[0];row.getCell(2).value=r[1];row.getCell(2).alignment={wrapText:true,vertical:'top'}})}
  const EX={
   Rate_Card:[['Example Vendor','Example SOW','NA','All','USD','Labor','All','NBD','IOH',250,'per ticket','2027-01-01','2099-12-31','Base price per visit','Example_SOW.pdf p.3','OK - found in SOW text'],['Example Vendor','Example SOW','NA','All','USD','Labor','All','NBD','OOH',350,'per ticket','2027-01-01','2099-12-31','','',''],['Example Vendor','Example SOW','NA','All','USD','Extended','All','All','All',120,'per hour','2027-01-01','2099-12-31','Beyond included hours','',''],['Example Vendor','Example SOW','NA','All','USD','Travel','All','Zone B','All',75,'per visit','2027-01-01','2099-12-31','','',''],['Example Vendor','Example SOW','NA','All','USD','Lift','All',"26' Scissor",'All',500,'per event','2027-01-01','2099-12-31','','','']],
   Vendor_Rules:[['Example Vendor','Example_SOW.pdf','CW0000000','NA','USA','USD','2027-01-01','2029-12-31','PER_EVENT','Default','All',8,17,0,4.5,null,0.25,'Y',0,15,'ZONE','miles',0,null,'N','N',null,'N','Example row - delete or overwrite']],
   Geography:[['Example Vendor','Distance Band','Standard',0,'Zone A',null,'0-50 mi'],['Example Vendor','Distance Band','Standard',50.01,'Zone B',null,'beyond 50 mi'],['Example Vendor','Zone (Postal)','10001',null,'Zone B',75,'']],
   SLA_Map:[['All','4HR','RESPONSE_TIME','Response time','4HR RT','Technician onsite within 4 hours']],Holidays:[['Example Vendor','ALL','2027-12-25','Christmas Day','SOW p.2']],NaaS_List:[['Example account','']],
   Fixed_Fees:[['Example Vendor','Support readiness - labor',1000,'EUR',3,'2027-01-01','2027-12-31','Quarterly','SOW Att.2']],FX:[['USD',1,''],['EUR',null,'Enter the month-end rate used by Finance']],Exceptions:[[1,'Example Vendor','Travel','Rule text from the SOW','How PAT applies it','SOW p.4']]};
  ORDER.forEach(name=>{
    const sp=SPEC[name],ws=wb.addWorksheet(name,{views:[{state:'frozen',ySplit:4,xSplit:name==='Rate_Card'?2:1}],properties:{tabColor:{argb:name==='Rate_Card'?GREEN:TEAL}}});
    ws.getCell('A1').value=sp.title;ws.getCell('A1').font={bold:true,size:14,color:{argb:TEAL}};
    ws.getCell('A2').value=sp.note;ws.getCell('A2').font={italic:true,size:9,color:{argb:'FF555555'}};
    const hr=ws.getRow(4);sp.cols.forEach((c,i)=>{const ce=hr.getCell(i+1);ce.value=c.h;ce.font={bold:true,color:{argb:'FFFFFFFF'}};ce.fill={type:'pattern',pattern:'solid',fgColor:{argb:/\(auto\)/.test(c.h)?'FF5B7C86':TEAL}};ce.alignment={wrapText:true,vertical:'middle'};ce.border={bottom:{style:'thin',color:{argb:'FF999999'}}};ws.getColumn(i+1).width=c.w});hr.height=32;
    let rows=tpl?(EX[name]||[]).map(r=>{const autoN=sp.cols.filter(c=>/\(auto\)/.test(c.h)).length;return autoN?[null].concat(r):r}):(name==='Geography'?unpackGeo(m):m.sheets[name]);
    rows.forEach((r,ri)=>{const o=rowObj(name,r);const row=ws.getRow(5+ri);sp.cols.forEach((c,i)=>{let v=r[i];if(/\(auto\)/.test(c.h))v=lookupKey(name,o);if(c.t==='d'&&v&&/^\d{4}-\d\d-\d\d$/.test(v)){const p=v.split('-').map(Number);v=new Date(Date.UTC(p[0],p[1]-1,p[2]))}
      const ce=row.getCell(i+1);ce.value=v===undefined?null:v;if(c.t==='d')ce.numFmt='dd-mmm-yyyy';if(c.t==='n'&&(c.k==='rate'||c.k==='amount'||c.k==='fee'))ce.numFmt='#,##0.00';if(c.k==='pen')ce.numFmt='0%';if(tpl)ce.font={color:{argb:'FF888888'},italic:true}});
      if(!tpl&&name==='Rate_Card'&&/^VERIFY/i.test(o.check||''))row.getCell(17).fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFFFF2CC'}}});
    ws.autoFilter={from:{row:4,column:1},to:{row:4,column:sp.cols.length}};
    const last=Math.max(5+rows.length+(tpl?300:200),5);
    const dv=(k,list)=>{const ci=sp.cols.findIndex(c=>c.k===k);if(ci<0)return;const L=ws.getColumn(ci+1).letter;for(let r=5;r<=Math.min(last,5+(name==='Geography'?400:rows.length+200));r++)ws.getCell(L+r).dataValidation={type:'list',allowBlank:true,formulae:['"'+list.join(',')+'"'],showErrorMessage:true,errorStyle:'warning',errorTitle:'Check the value',error:'Expected one of: '+list.join(', ')}};
    if(name==='Rate_Card'){dv('cat',CATS);dv('hours',HOURS)}
    if(name==='Vendor_Rules'){dv('base',BASES);dv('travel',TRAVELS);dv('gmode',['Default','Country']);['extAuto','zoneE','liftNbd','nbdCourier'].forEach(k=>dv(k,['Y','N']))}
    if(name==='Geography')dv('type',MAPTYPES);
  });
  /* vendor list sheet for reference */
  const vl=wb.addWorksheet('Lists',{state:tpl?'visible':'visible',properties:{tabColor:{argb:'FFBBBBBB'}}});
  const lists=[['Vendors',tpl?['Example Vendor']:vendors],['Category',CATS],['Hours',HOURS],['Base Method',BASES],['Travel Method',TRAVELS],['Map Type',MAPTYPES]];
  lists.forEach((l,i)=>{const c=vl.getCell(1,i+1);c.value=l[0];c.font={bold:true,color:{argb:'FFFFFFFF'}};c.fill={type:'pattern',pattern:'solid',fgColor:{argb:TEAL}};vl.getColumn(i+1).width=26;l[1].forEach((v,j)=>vl.getCell(j+2,i+1).value=v)});
  return wb}
/* SheetJS workbook -> raw rows per sheet */
function rawFromSheetJS(XLSX,wb){const out={};wb.SheetNames.forEach(n=>{out[n]=XLSX.utils.sheet_to_json(wb.Sheets[n],{header:1,raw:true,defval:null,blankrows:true})});return out}


/* ---------- site helpers: state / city / postal dropdowns and the site's time zone ---------- */
const ZIP3=[[5,5,'NY'],[6,7,'PR'],[8,8,'VI'],[9,9,'PR'],[10,27,'MA'],[28,29,'RI'],[30,38,'NH'],[39,49,'ME'],[50,54,'VT'],[55,55,'MA'],[56,59,'VT'],[60,69,'CT'],[70,89,'NJ'],[100,149,'NY'],[150,196,'PA'],[197,199,'DE'],[200,205,'DC'],[206,219,'MD'],[220,246,'VA'],[247,268,'WV'],[270,289,'NC'],[290,299,'SC'],[300,319,'GA'],[320,349,'FL'],[350,369,'AL'],[370,385,'TN'],[386,397,'MS'],[398,399,'GA'],[400,427,'KY'],[430,459,'OH'],[460,479,'IN'],[480,499,'MI'],[500,528,'IA'],[530,549,'WI'],[550,567,'MN'],[569,569,'DC'],[570,577,'SD'],[580,588,'ND'],[590,599,'MT'],[600,629,'IL'],[630,658,'MO'],[660,679,'KS'],[680,693,'NE'],[700,714,'LA'],[716,729,'AR'],[730,732,'OK'],[733,733,'TX'],[734,749,'OK'],[750,799,'TX'],[800,816,'CO'],[820,831,'WY'],[832,838,'ID'],[840,847,'UT'],[850,865,'AZ'],[870,884,'NM'],[885,885,'TX'],[889,898,'NV'],[900,961,'CA'],[967,968,'HI'],[969,969,'GU'],[970,979,'OR'],[980,994,'WA'],[995,999,'AK']];
function zipState(z){const n=parseInt(String(z).slice(0,3),10);if(!/^\d{5}/.test(String(z)))return '';const h=ZIP3.find(r=>n>=r[0]&&n<=r[1]);return h?h[2]:''}
const US_NAMES=Object.fromEntries(Object.entries(US_STATES).map(([n,c])=>[c,n.replace(/\b\w/g,x=>x.toUpperCase())]));
const PROV={CA:[['AB','Alberta'],['BC','British Columbia'],['MB','Manitoba'],['NB','New Brunswick'],['NL','Newfoundland and Labrador'],['NS','Nova Scotia'],['NT','Northwest Territories'],['NU','Nunavut'],['ON','Ontario'],['PE','Prince Edward Island'],['QC','Quebec'],['SK','Saskatchewan'],['YT','Yukon']],
 AU:[['ACT','Australian Capital Territory'],['NSW','New South Wales'],['NT','Northern Territory'],['QLD','Queensland'],['SA','South Australia'],['TAS','Tasmania'],['VIC','Victoria'],['WA','Western Australia']]};
const CA_POST={A:'NL',B:'NS',C:'PE',E:'NB',G:'QC',H:'QC',J:'QC',K:'ON',L:'ON',M:'ON',N:'ON',P:'ON',R:'MB',S:'SK',T:'AB',V:'BC',X:'NT',Y:'YT'};
function auState(pc){const n=+pc;if(!/^\d{4}$/.test(pc))return '';if(n>=200&&n<=299||n>=2600&&n<=2618||n>=2900&&n<=2920)return 'ACT';if(n>=800&&n<=999)return 'NT';if(n>=1000&&n<=2999)return 'NSW';if(n>=3000&&n<=3999||n>=8000&&n<=8999)return 'VIC';if(n>=4000&&n<=4999||n>=9000&&n<=9999)return 'QLD';if(n>=5000&&n<=5999)return 'SA';if(n>=6000&&n<=6999)return 'WA';if(n>=7000&&n<=7999)return 'TAS';return ''}
const titleCase=s=>String(s).toLowerCase().replace(/(^|[\s'-])\p{L}/gu,x=>x.toUpperCase());
function siteLists(m,country){
  const ix=index(m),c=ix.canon(country),out={states:[],cities:[],postals:[],postalFree:true,stateFromPostal:null};
  if(c==='United States'){out.states=Object.keys(US_NAMES).sort().map(k=>({v:k,t:k+' - '+US_NAMES[k]}));
    const t=(ix.P['Barrister USA']||{})['Zone (Postal)'];if(t)t.forEach((h,k)=>{if(/^\d{5}$/.test(k))out.postals.push(k)});out.postals.sort();out.stateFromPostal=zipState}
  else if(c==='Canada'){out.states=PROV.CA.map(x=>({v:x[0],t:x[0]+' - '+x[1]}));const t=(ix.P['Symtech']||{})['Zone (Postal)'];if(t)t.forEach((h,k)=>{if(/^[A-Z]\d[A-Z]/.test(k))out.postals.push(k.length>3?k.slice(0,3)+' '+k.slice(3):k)});out.postals.sort();out.stateFromPostal=pc=>CA_POST[String(pc).toUpperCase()[0]]||''}
  else if(c==='Australia'){out.states=PROV.AU.map(x=>({v:x[0],t:x[0]+' - '+x[1]}));const t=(ix.P['AWA (ARA Technologies)']||{})['Exceptional Postcode'];if(t)t.forEach((h,k)=>out.postals.push(k));out.postals.sort();out.stateFromPostal=auState}
  else if(c==='Japan'){const g=(ix.G['ARCO Japan']||{})['Zone (State)']||[];out.states=g.map(o=>({v:o.match,t:o.match})).sort((a,b)=>a.t.localeCompare(b.t))}
  else if(c==='Brazil'){const g=(ix.G['Ativa']||{})['State Code']||[];const seen={};g.forEach(o=>{if(String(o.match).length===2&&!seen[o.result]){seen[o.result]=1;const nm=g.find(x=>x.result===o.result&&String(x.match).length>2);out.states.push({v:o.result,t:o.result+(nm?' - '+titleCase(nm.match):'')})}});out.states.sort((a,b)=>a.v.localeCompare(b.v));
    const t=(ix.P['Ativa']||{})['Zone (City)'];if(t)t.forEach((h,k)=>out.cities.push({v:k,t:titleCase(k)}));out.cities.sort((a,b)=>a.v.localeCompare(b.v))}
  return out}
const TZ_STATE={US:{AL:'America/Chicago',AK:'America/Anchorage',AZ:'America/Phoenix',AR:'America/Chicago',CA:'America/Los_Angeles',CO:'America/Denver',CT:'America/New_York',DE:'America/New_York',DC:'America/New_York',FL:'America/New_York',GA:'America/New_York',HI:'Pacific/Honolulu',ID:'America/Boise',IL:'America/Chicago',IN:'America/Indiana/Indianapolis',IA:'America/Chicago',KS:'America/Chicago',KY:'America/New_York',LA:'America/Chicago',ME:'America/New_York',MD:'America/New_York',MA:'America/New_York',MI:'America/Detroit',MN:'America/Chicago',MS:'America/Chicago',MO:'America/Chicago',MT:'America/Denver',NE:'America/Chicago',NV:'America/Los_Angeles',NH:'America/New_York',NJ:'America/New_York',NM:'America/Denver',NY:'America/New_York',NC:'America/New_York',ND:'America/Chicago',OH:'America/New_York',OK:'America/Chicago',OR:'America/Los_Angeles',PA:'America/New_York',RI:'America/New_York',SC:'America/New_York',SD:'America/Chicago',TN:'America/Chicago',TX:'America/Chicago',UT:'America/Denver',VT:'America/New_York',VA:'America/New_York',WA:'America/Los_Angeles',WV:'America/New_York',WI:'America/Chicago',WY:'America/Denver',PR:'America/Puerto_Rico',VI:'America/St_Thomas',GU:'Pacific/Guam',AS:'Pacific/Pago_Pago',MP:'Pacific/Saipan'},
 CA:{AB:'America/Edmonton',BC:'America/Vancouver',MB:'America/Winnipeg',NB:'America/Moncton',NL:'America/St_Johns',NS:'America/Halifax',NT:'America/Yellowknife',NU:'America/Iqaluit',ON:'America/Toronto',PE:'America/Halifax',QC:'America/Toronto',SK:'America/Regina',YT:'America/Whitehorse'},
 AU:{ACT:'Australia/Sydney',NSW:'Australia/Sydney',NT:'Australia/Darwin',QLD:'Australia/Brisbane',SA:'Australia/Adelaide',TAS:'Australia/Hobart',VIC:'Australia/Melbourne',WA:'Australia/Perth'},
 BR:{AC:'America/Rio_Branco',AM:'America/Manaus',RR:'America/Boa_Vista',RO:'America/Porto_Velho',MT:'America/Cuiaba',MS:'America/Campo_Grande',PA:'America/Belem',AP:'America/Belem',TO:'America/Araguaina',MA:'America/Fortaleza',PI:'America/Fortaleza',CE:'America/Fortaleza',RN:'America/Fortaleza',PB:'America/Fortaleza',PE:'America/Recife',AL:'America/Maceio',SE:'America/Maceio',BA:'America/Bahia'}};
const TZ_COUNTRY={'United States':'America/New_York',Canada:'America/Toronto',Mexico:'America/Mexico_City',Brazil:'America/Sao_Paulo',Argentina:'America/Argentina/Buenos_Aires',Chile:'America/Santiago',Colombia:'America/Bogota',Peru:'America/Lima',Ecuador:'America/Guayaquil',Bolivia:'America/La_Paz',Paraguay:'America/Asuncion',Uruguay:'America/Montevideo',Venezuela:'America/Caracas',Guyana:'America/Guyana',Suriname:'America/Paramaribo','Costa Rica':'America/Costa_Rica',Panama:'America/Panama',Guatemala:'America/Guatemala',Honduras:'America/Tegucigalpa','El Salvador':'America/El_Salvador',Nicaragua:'America/Managua',Belize:'America/Belize','Dominican Republic':'America/Santo_Domingo','Puerto Rico':'America/Puerto_Rico',Jamaica:'America/Jamaica',Haiti:'America/Port-au-Prince',Bahamas:'America/Nassau',Barbados:'America/Barbados',Bermuda:'Atlantic/Bermuda','Cayman Islands':'America/Cayman','Trinidad and Tobago':'America/Port_of_Spain',Aruba:'America/Aruba','Curaçao':'America/Curacao','Sint Maarten':'America/Lower_Princes','Saint Martin':'America/Marigot','Saint Lucia':'America/St_Lucia','Saint Kitts and Nevis':'America/St_Kitts','Saint Vincent and the Grenadines':'America/St_Vincent',Dominica:'America/Dominica','Antigua and Barbuda':'America/Antigua','Turks and Caicos Islands':'America/Grand_Turk','Virgin Islands, U.S.':'America/St_Thomas','Bonaire (Sint Eustatius, Saba)':'America/Kralendijk',
 'United Kingdom':'Europe/London',Ireland:'Europe/Dublin',France:'Europe/Paris',Germany:'Europe/Berlin',Belgium:'Europe/Brussels',Netherlands:'Europe/Amsterdam',Luxembourg:'Europe/Luxembourg',Spain:'Europe/Madrid',Andorra:'Europe/Andorra',Portugal:'Europe/Lisbon',Italy:'Europe/Rome','San Marino':'Europe/San_Marino',Vatican:'Europe/Vatican',Finland:'Europe/Helsinki',Denmark:'Europe/Copenhagen',Norway:'Europe/Oslo',Bulgaria:'Europe/Sofia',Croatia:'Europe/Zagreb',Slovenia:'Europe/Ljubljana',Serbia:'Europe/Belgrade',Lithuania:'Europe/Vilnius',Ukraine:'Europe/Kyiv',Tunisia:'Africa/Tunis',Palestine:'Asia/Hebron',
 Japan:'Asia/Tokyo',China:'Asia/Shanghai','Hong Kong':'Asia/Hong_Kong',Taiwan:'Asia/Taipei','South Korea':'Asia/Seoul',Mongolia:'Asia/Ulaanbaatar',Philippines:'Asia/Manila',Singapore:'Asia/Singapore',Malaysia:'Asia/Kuala_Lumpur',Indonesia:'Asia/Jakarta',Thailand:'Asia/Bangkok',Vietnam:'Asia/Ho_Chi_Minh',Cambodia:'Asia/Phnom_Penh',Laos:'Asia/Vientiane',Myanmar:'Asia/Yangon','Brunei Darussalam':'Asia/Brunei',India:'Asia/Kolkata',Pakistan:'Asia/Karachi',Bangladesh:'Asia/Dhaka',Nepal:'Asia/Kathmandu','Sri Lanka':'Asia/Colombo',Australia:'Australia/Sydney','New Zealand':'Pacific/Auckland'};
const CC={'United States':'US',Canada:'CA',Australia:'AU',Brazil:'BR'};
function siteTz(m,country,state){const c=index(m).canon(country),t=TZ_STATE[CC[c]];return (t&&state&&t[String(state).toUpperCase()])||TZ_COUNTRY[c]||'UTC'}
/* a device type from the case's model number (editable) */
function deviceOf(model){const s=String(model||'').toUpperCase().trim();if(!s)return '';
  if(/PROLIANT|\bDL\d|\bML\d|SERVER|SYNERGY|APOLLO/.test(s))return 'Servers';
  if(/^AP[-\s]?\d|^IAP|\bAP[-\s]?\d|INSTANT ON AP|^AP\d/.test(s))return 'Access Points';
  if(/GATEWAY|^GW|^MC-|CONTROLLER|^(70|72|90|91|92|95)\d\d\b|^A?7\d{3}\b|^9\d{3}\b/.test(s))return 'Controllers';
  if(/^CX|SWITCH|^JL\d|^JW\d|^R\d[A-Z0-9]{3}|^(2530|2540|2920|2930|3810|5400|6000|6100|6200|6300|6400|8320|8325|8360|8400|10000)|ROUTER|^SD-?WAN|EDGECONNECT|^EC-/.test(s))return 'Routers/Switches';
  return ''}


/* ---------- compact form of the model (Dec 19 speed): about half the download ----------
   Rate_Card is kept column by column (each column = its distinct values + one index per row) and long lists of numeric postal
   codes as sorted differences. unpackModel gives back exactly the same model. */
function packModel(m){
  if(!m||m.pk)return m;const o=Object.assign({},m,{sheets:Object.assign({},m.sheets),pk:2});
  const rc=m.sheets.Rate_Card||[],n=SPEC.Rate_Card.cols.length,cols=[];
  for(let j=0;j<n;j++){const u=[],ix=new Map(),arr=new Array(rc.length);for(let i=0;i<rc.length;i++){const v=rc[i][j]===undefined?null:rc[i][j],k=typeof v+':'+v;let x=ix.get(k);if(x===undefined){x=u.length;ix.set(k,x);u.push(v)}arr[i]=x}cols.push([u,arr])}
  o.sheets.Rate_Card={n:rc.length,cols};
  o.geoPacked=(m.geoPacked||[]).map(g=>{const ms=String(g[6]).split('|');if(ms.length<20||!ms.every(x=>/^\d+$/.test(x)&&x.length===ms[0].length))return g;
    const v=ms.map(Number).sort((a,b)=>a-b);if(new Set(v).size!==v.length)return g;let p=0;const d=v.map(x=>{const r=(x-p).toString(36);p=x;return r});return g.slice(0,6).concat(['#'+ms[0].length+':'+d.join(',')])});
  return o}
function unpackModel(o){
  if(!o||!o.pk)return o;const m=Object.assign({},o,{sheets:Object.assign({},o.sheets)});delete m.pk;
  const R=o.sheets.Rate_Card;if(R&&!Array.isArray(R)){const rows=new Array(R.n);for(let i=0;i<R.n;i++){const r=new Array(R.cols.length);for(let j=0;j<R.cols.length;j++)r[j]=R.cols[j][0][R.cols[j][1][i]];rows[i]=r}m.sheets.Rate_Card=rows}
  m.geoPacked=(o.geoPacked||[]).map(g=>{const t=String(g[6]);const mm=/^#(\d+):/.exec(t);if(!mm)return g;const w=+mm[1];let p=0;const out=t.slice(mm[0].length).split(',').map(d=>{p+=parseInt(d,36);return String(p).padStart(w,'0')});return g.slice(0,6).concat([out.join('|')])});
  return m}
root.RC={packModel,unpackModel,siteLists,siteTz,zipState,deviceOf,billSvc,acctOnly,TZ_COUNTRY,SPEC,ORDER,buildModel,mergeModel,validate,diff,index,options,statesFor,costFor,rank,toWorkbook,rawFromSheetJS,rowObj,unpackGeo,fmtN,resetIndex:()=>{IX=null;IXM=null}};
})(typeof window!=='undefined'?window:globalThis);

/* Dec 19: Vendor Selector — a tile in "Tools for this case" opens it as a pop-up. It ranks the vendors of the rate card by
   potential cost for the case (top 3, in US dollars) and records the chosen vendor and the site on the case.
   Everything it needs is loaded only when it is first opened (the page opens as fast as before):
   - the rate card: the file in the repo (data/vendor_rate_card.json.gz) or, after a manager imports one, the copy kept in
     the database (asset + config/vendorRates)
   - market exchange rates: read by the server from the European Central Bank (refreshed every few hours), with manager
     overrides in config/vendorRates
   - saved sites: one per account + store number (collection vsite, read only for the account of the open case)
   - account-only contracts: the server checks the real account name (Streamlit secrets) and only answers yes / no. */
(function(){
'use strict';
const VS={m:null,mP:null,cfg:null,cfgSub:null,asset:'',fx:null,fxAt:0,cid:'',tab:'find',acct:{},sites:{},sitesAt:{},lists:{states:[],cities:[],postals:[]},pc:{k:'',v:[]},auto:{},last:null,pend:null,lastImp:null,err:''};
window.__VS=VS;
const H=36e5,p2=n=>String(n).padStart(2,'0');
const usd=window.__vsUsd=x=>'$'+(+x||0).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const ok=()=>!!(typeof DBON!=='undefined'&&DBON&&!SIMON&&dbq);
const canRates=()=>typeof ME!=='undefined'&&ME&&ME.role==='manager';
const SLA=[['NBD|RESPONSE_TIME','NBD · next business day'],['4HR|REPAIR_TIME','4hr call to repair'],['6HR|REPAIR_TIME','6hr call to repair'],['2HR|RESPONSE_TIME','2hr response'],['3HR|RESPONSE_TIME','3hr response'],['4HR|RESPONSE_TIME','4hr response'],['6HR|RESPONSE_TIME','6hr response'],['3HR|REPAIR_TIME','3hr call to repair'],['5HR|REPAIR_TIME','5hr call to repair'],['SBD|ANY','Same business day'],['BE|ANY','Best effort']];
const SLA_CASE={NBD:'NBD|RESPONSE_TIME','4H':'4HR|REPAIR_TIME','6H':'6HR|REPAIR_TIME'};
const POSTAL_C=['United States','Canada','Australia'];
/* a store number counts the same however it is typed: "Store 0123", "#123" and "123" are one store */
const storeKey=s=>{const t=String(s==null?'':s).trim();if(!t||/^n\/?a$/i.test(t)||/^none$/i.test(t))return '';return t.toLowerCase().replace(/\bstore\b|#|no\.?/g,'').replace(/[\s\-_.]+/g,'').replace(/^0+(?=\w)/,'')};
const acctKey=a=>String(a==null?'':a).replace(/\s+/g,' ').trim().toLowerCase();
const siteId=(a,s)=>'s'+hstr(acctKey(a)+'|'+storeKey(s))+(storeKey(s).replace(/[^a-z0-9]/g,'').slice(0,20)?'-'+storeKey(s).replace(/[^a-z0-9]/g,'').slice(0,20):'');
const siteTxt=x=>x?[x.city,x.state,x.postal,x.country].filter(Boolean).join(', '):'';

/* ---------- loading ---------- */
function unzB64(b64){const bin=atob(b64),u=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)u[i]=bin.charCodeAt(i);
  if(typeof DecompressionStream==='undefined')throw new Error('This browser cannot open the rate card (update the browser)');
  return new Response(new Blob([u]).stream().pipeThrough(new DecompressionStream('gzip'))).text().then(t=>JSON.parse(t))}
async function zipB64(txt){if(typeof CompressionStream==='undefined')return null;const buf=await new Response(new Blob([txt]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();let s='';const u=new Uint8Array(buf);for(let i=0;i<u.length;i+=32768)s+=String.fromCharCode.apply(null,u.subarray(i,i+32768));return btoa(s)}
const call=(op,a)=>typeof window.__petVendor==='function'?window.__petVendor(op,a||{}):Promise.reject(new Error('The Vendor Selector needs the PAT server'));
async function loadModel(force){
  if(VS.m&&!force)return VS.m;if(VS.mP&&!force)return VS.mP;
  VS.mP=(async()=>{
    let cfg=VS.cfg;if(!cfg&&ok()){try{const d=await dbq.doc('config/vendorRates').get();cfg=d.exists?d.data():{}}catch(e){cfg={}}VS.cfg=cfg}
    let m=null;
    if(cfg&&cfg.asset){const LK='pat_vsrc_'+cfg.asset;let d='';try{d=localStorage.getItem(LK)||''}catch(e){}
      if(!d&&typeof window.__petAsset==='function'){try{const r=await window.__petAsset(cfg.asset);d=r&&r.data||'';if(d){try{Object.keys(localStorage).filter(k=>k.startsWith('pat_vsrc_')).forEach(k=>localStorage.removeItem(k));localStorage.setItem(LK,d)}catch(e){}}}catch(e){d=''}}
      if(d){try{const b=d.indexOf('base64,')>=0?d.slice(d.indexOf('base64,')+7):d;m=d.startsWith('data:application/json')?JSON.parse(atob(b)):await unzB64(b);VS.asset=cfg.asset}catch(e){m=null}}}
    if(!m){const el=document.getElementById('vs-rc');if(el&&el.textContent.trim()){try{m=await unzB64(el.textContent.trim());VS.asset=''}catch(e){m=null}}}
    if(!m){const r=await call('vendor_rates');if(!r||!r.b64)throw new Error('The rate card file is missing on the server');m=await unzB64(r.b64);VS.asset=''}
    m=RC.unpackModel(m);VS.m=m;RC.resetIndex();applyFx();try{RC.options(m);RC.index(m)}catch(e){}return m})();
  try{return await VS.mP}finally{VS.mP=null}}
function applyFx(){if(!VS.m)return;if(VS.fx&&VS.fx.rates&&Object.keys(VS.fx.rates).length)VS.m.fxAuto=VS.fx;VS.m.fxOver=(VS.cfg&&VS.cfg.fx)||{};RC.resetIndex()}
async function loadFx(){if(!VS.fx){try{const k=JSON.parse(localStorage.getItem('pat_vsfx')||'null');if(k&&k.rates){VS.fx=k;applyFx()}}catch(e){}}
  if(VS.fx&&VS.fxAt&&Date.now()-VS.fxAt<30*60000)return;try{const r=await call('fx_rates');if(r&&r.rates&&Object.keys(r.rates).length){VS.fx=r;VS.fxAt=Date.now();try{localStorage.setItem('pat_vsfx',JSON.stringify(r))}catch(e){}applyFx();if(isOpen())draw()}else if(r&&r.busy&&!VS.fxRetry){VS.fxRetry=1;setTimeout(()=>{VS.fxRetry=0;loadFx()},6000)}}catch(e){}}
function watchCfg(){if(VS.cfgSub||!ok())return;try{VS.cfgSub=dbq.doc('config/vendorRates').onSnapshot(s=>{const d=s.exists?s.data():{};const was=VS.cfg;VS.cfg=d;if(!was&&!(VS.m&&(d.asset||'')!==(VS.asset||'')))return;if(!was||(d.asset||'')!==(was.asset||'')){VS.m=null;if(isOpen())loadModel(true).then(()=>{fillStatic();draw()},()=>{})}else{applyFx();if(isOpen())draw()}},()=>{})}catch(e){}}
async function acctCheck(name){const k=acctKey(name);if(!k)return {};if(VS.acct[k])return VS.acct[k];const pats=[];Object.values(RC.index(VS.m).V).forEach(o=>{const p=RC.acctOnly(o);if(p&&!pats.includes(p))pats.push(p)});if(!pats.length)return VS.acct[k]={m:{}};try{const r=await call('acct_match',{name,pats});VS.acct[k]={m:(r&&r.m)||{},configured:!!(r&&r.configured)}}catch(e){VS.acct[k]={m:{},err:1}}return VS.acct[k]}
async function loadSites(acct,force){const k=acctKey(acct);if(!k||!ok())return VS.sites[k]||[];if(!force&&VS.sites[k]&&Date.now()-(VS.sitesAt[k]||0)<60000)return VS.sites[k];try{const q=await dbq.collection('vsite').where('acct','==',k).get();VS.sites[k]=q.docs.map(d=>d.data()).filter(x=>x&&x.site);VS.sitesAt[k]=Date.now()}catch(e){VS.sites[k]=VS.sites[k]||[]}return VS.sites[k]}

/* ---------- the pop-up ---------- */
const CSS=`#vs-modal{position:fixed;inset:0;z-index:62;background:rgba(10,28,46,.72);display:flex;align-items:center;justify-content:center;padding:8px;font-family:Inter,system-ui,-apple-system,Segoe UI,sans-serif;color:#10262d}
:is(#vs-modal,#vs-rates) *{box-sizing:border-box;min-width:0}
:is(#vs-modal,#vs-rates) .vs-box{background:#f3f6f7;border-radius:16px;box-shadow:0 20px 60px rgba(0,0,0,.45);width:100%;max-width:1240px;max-height:96vh;display:flex;flex-direction:column;overflow:hidden}
:is(#vs-modal,#vs-rates) .vs-hd{background:linear-gradient(90deg,#0b4d5c,#0a3f4f,#072c3b);color:#fff;padding:9px 14px 9px;display:flex;flex-wrap:wrap;align-items:center;gap:10px}
:is(#vs-modal,#vs-rates) .vs-mk{width:30px;height:30px;border-radius:9px;background:#17a863;display:grid;place-items:center;font-size:16px;flex:none}
:is(#vs-modal,#vs-rates)  .vs-hd h2{margin:0;font-size:15px;font-weight:800}:is(#vs-modal,#vs-rates) .vs-hd p{margin:0;font-size:11px;opacity:.85}
:is(#vs-modal,#vs-rates) .vs-x{margin-left:auto;background:rgba(255,255,255,.14);border:0;color:#fff;width:32px;height:32px;border-radius:9px;font-size:16px;cursor:pointer}
:is(#vs-modal,#vs-rates) .vs-tabs{width:100%;display:flex;gap:4px}:is(#vs-modal,#vs-rates) .vs-tabs button{background:none;border:0;color:#cfe3e8;padding:9px 14px 11px;font-weight:600;font-size:14px;cursor:pointer;border-bottom:3px solid transparent}
:is(#vs-modal,#vs-rates) .vs-tabs button[aria-selected=true]{color:#fff;border-color:#2fd17f}
:is(#vs-modal,#vs-rates) .vs-bd{overflow:auto;padding:10px 12px 14px;flex:1;font-size:13px}
:is(#vs-modal,#vs-rates) .vs-card{background:#fff;border:1px solid #dde6e9;border-radius:14px}
:is(#vs-modal,#vs-rates) .vs-case{display:flex;flex-wrap:wrap;gap:6px 18px;align-items:center;padding:7px 12px;margin-bottom:10px;font-size:12px;color:#5d7179}
:is(#vs-modal,#vs-rates) .vs-case b{color:#10262d;font-weight:600}:is(#vs-modal,#vs-rates) .vs-case .id{font-weight:800;font-size:14px;color:#10262d}
:is(#vs-modal,#vs-rates) .vs-lock{font-size:11px;font-weight:600;color:#0f7a47;background:#e6f6ee;border-radius:999px;padding:1px 8px;margin-left:4px}
:is(#vs-modal,#vs-rates) .vs-cur{margin-left:auto;border-radius:10px;padding:5px 11px;background:#eef3f4}:is(#vs-modal,#vs-rates) .vs-cur.set{background:#e6f6ee;color:#0f7a47}
:is(#vs-modal,#vs-rates) .vs-grid{display:grid;grid-template-columns:minmax(0,300px) minmax(0,1fr);gap:12px;align-items:start}
@media(max-width:900px){:is(#vs-modal,#vs-rates) .vs-grid{grid-template-columns:minmax(0,1fr)}}
:is(#vs-modal,#vs-rates) form{padding:2px 12px 12px}:is(#vs-modal,#vs-rates) fieldset{border:0;padding:0;margin:8px 0 0}
:is(#vs-modal,#vs-rates) legend{font-size:11px;font-weight:700;color:#0b4d5c;padding:0;margin-bottom:4px}
:is(#vs-modal,#vs-rates) label{display:block;font-size:11px;font-weight:700;color:#5d7179;margin:5px 0 2px}:is(#vs-modal,#vs-rates) label .fr{font-weight:500;color:#0f7a47;font-size:10.5px;margin-left:4px}
:is(#vs-modal,#vs-rates) input:not([type=checkbox]):not([type=radio]),:is(#vs-modal,#vs-rates) select{width:100%;min-height:32px;border:1px solid #d1d5db;border-radius:8px;padding:5px 9px;background:#fff;font-size:13px;color:#10262d}
:is(#vs-modal,#vs-rates) .au{background:#f2fbf6!important;border-color:#bfe6cf!important}
:is(#vs-modal,#vs-rates) input:focus-visible,:is(#vs-modal,#vs-rates) select:focus-visible,:is(#vs-modal,#vs-rates) button:focus-visible{outline:2px solid #17a863;outline-offset:1px}
:is(#vs-modal,#vs-rates) .chk{display:flex;align-items:center;gap:7px;font-weight:500;font-size:12.5px;color:#10262d;margin-top:7px}:is(#vs-modal,#vs-rates) .chk input{width:16px;height:16px;accent-color:#17a863}
:is(#vs-modal,#vs-rates) .hint{font-size:11px;color:#5d7179;margin:4px 0 0}:is(#vs-modal,#vs-rates) .hint.ok{color:#0f7a47}
:is(#vs-modal,#vs-rates) .loc{margin-top:6px;font-size:11.5px;border-radius:8px;padding:5px 9px;background:#eef3f4}
:is(#vs-modal,#vs-rates) .cb{position:relative}:is(#vs-modal,#vs-rates) .cbl{position:absolute;z-index:5;left:0;right:0;top:100%;margin-top:3px;max-height:240px;overflow:auto;background:#fff;border:1px solid #dde6e9;border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.2);display:none}
:is(#vs-modal,#vs-rates) .cbl.open{display:block}:is(#vs-modal,#vs-rates) .cbl div{padding:6px 10px;cursor:pointer;font-size:13px}:is(#vs-modal,#vs-rates) .cbl div[aria-selected=true],:is(#vs-modal,#vs-rates) .cbl div:hover{background:#e6f6ee}:is(#vs-modal,#vs-rates) .cbl .none{color:#5d7179;cursor:default;font-size:12.5px}
:is(#vs-modal,#vs-rates) .sum{display:flex;flex-wrap:wrap;gap:6px 12px;align-items:baseline;margin:2px 2px 4px}:is(#vs-modal,#vs-rates) .sum h3{margin:0;font-size:15px;font-weight:800}:is(#vs-modal,#vs-rates) .sum .m{color:#5d7179;font-size:12px}
:is(#vs-modal,#vs-rates) .asm{font-size:11px;color:#5d7179;margin:0 2px 8px}
:is(#vs-modal,#vs-rates) .chip{display:inline-flex;font-size:10.5px;font-weight:600;border-radius:999px;padding:2px 8px;background:#eef3f4;color:#5d7179;white-space:nowrap}
:is(#vs-modal,#vs-rates) .chip.i{background:#e6f6ee;color:#0f7a47}:is(#vs-modal,#vs-rates) .chip.o{background:#fff4e0;color:#a35b00}
:is(#vs-modal,#vs-rates) .pod{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}@media(max-width:1100px){:is(#vs-modal,#vs-rates) .pod{grid-template-columns:minmax(0,1fr)}}
:is(#vs-modal,#vs-rates) .pc{padding:10px 11px 9px;display:flex;flex-direction:column}:is(#vs-modal,#vs-rates) .pc.f{border:2px solid #17a863}:is(#vs-modal,#vs-rates) .pc.pk{outline:3px solid #0b4d5c;outline-offset:-1px}
:is(#vs-modal,#vs-rates) .rk{display:flex;align-items:center;gap:9px}:is(#vs-modal,#vs-rates) .md{width:24px;height:24px;font-size:12px;border-radius:50%;display:grid;place-items:center;font-weight:800;color:#fff;background:#8a9ba1;flex:none}:is(#vs-modal,#vs-rates) .f .md{background:#17a863}
:is(#vs-modal,#vs-rates) .pc h4{margin:0;font-size:13.5px;font-weight:700}:is(#vs-modal,#vs-rates) .agr{font-size:10.5px;color:#5d7179}
:is(#vs-modal,#vs-rates) .usd{font-size:22px;font-weight:800;letter-spacing:-.02em;margin:7px 0 0;line-height:1}:is(#vs-modal,#vs-rates) .usd small{font-size:11px;color:#5d7179;font-weight:600;margin-left:4px;letter-spacing:0}
:is(#vs-modal,#vs-rates) .sv{font-size:11.5px;font-weight:600;color:#0f7a47;margin-top:5px}:is(#vs-modal,#vs-rates) .inc{font-size:11px;font-weight:600;color:#a35b00;margin-top:5px}
:is(#vs-modal,#vs-rates) .chips{display:flex;flex-wrap:wrap;gap:4px;margin:6px 0}
:is(#vs-modal,#vs-rates) .ln{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:1px 8px;padding:3px 0;border-bottom:1px dashed #dde6e9;font-size:12px}:is(#vs-modal,#vs-rates) .ln:last-child{border-bottom:0}
:is(#vs-modal,#vs-rates) .ln b{font-weight:600}:is(#vs-modal,#vs-rates) .ln .a{text-align:right;font-weight:600;font-variant-numeric:tabular-nums}:is(#vs-modal,#vs-rates) .ln .d{grid-column:1/-1;font-size:10.5px;color:#5d7179}:is(#vs-modal,#vs-rates) .ln.q .a{color:#a35b00}
:is(#vs-modal,#vs-rates) .br{border-top:1px solid #dde6e9;padding-top:4px}
:is(#vs-modal,#vs-rates) .fl{margin-top:7px;display:grid;gap:4px}:is(#vs-modal,#vs-rates) .fl div{font-size:11px;border-radius:7px;padding:4px 7px;background:#eef3f4;color:#5d7179}:is(#vs-modal,#vs-rates) .fl .w{background:#fff4e0;color:#a35b00}
:is(#vs-modal,#vs-rates) .pk-b{margin-top:auto;padding-top:8px}:is(#vs-modal,#vs-rates) .pk-b button{width:100%;min-height:32px;border-radius:8px;border:0;background:#0b4d5c;color:#fff;font-weight:700;cursor:pointer;font-size:12.5px}:is(#vs-modal,#vs-rates) .pk-b button.dn{background:#e6f6ee;color:#0f7a47}
:is(#vs-modal,#vs-rates) .more{margin-top:10px;padding:2px 12px 9px}:is(#vs-modal,#vs-rates) .more h5{font-size:12.5px;margin:8px 0 4px}
:is(#vs-modal,#vs-rates) table{border-collapse:collapse;width:100%;font-size:12px}:is(#vs-modal,#vs-rates) th,:is(#vs-modal,#vs-rates) td{text-align:left;padding:5px 6px;border-bottom:1px solid #dde6e9;vertical-align:middle}:is(#vs-modal,#vs-rates) th{font-size:10.5px;color:#5d7179;font-weight:600}
:is(#vs-modal,#vs-rates) td.n,:is(#vs-modal,#vs-rates) th.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
:is(#vs-modal,#vs-rates) .lk{background:#fff;border:1px solid #dde6e9;border-radius:8px;min-height:26px;padding:2px 9px;cursor:pointer;font-weight:600;font-size:12px;color:#0b4d5c}
:is(#vs-modal,#vs-rates) .bw{background:#eef3f4;border-radius:5px;min-width:50px}:is(#vs-modal,#vs-rates) .bar{height:7px;border-radius:5px;background:#17a863;opacity:.75}
:is(#vs-modal,#vs-rates) .tag{font-size:10.5px;font-weight:700;border-radius:6px;padding:1px 6px;background:#fff4e0;color:#a35b00}:is(#vs-modal,#vs-rates) .tag.g{background:#e6f6ee;color:#0f7a47}
:is(#vs-modal,#vs-rates) .note{font-size:11px;color:#5d7179;margin:12px 2px 0}:is(#vs-modal,#vs-rates) .empty{padding:24px;text-align:center;color:#5d7179}
:is(#vs-modal,#vs-rates) .rcg{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(0,1fr);gap:16px;align-items:start}@media(max-width:900px){:is(#vs-modal,#vs-rates) .rcg{grid-template-columns:minmax(0,1fr)}}
:is(#vs-modal,#vs-rates) .pad{padding:12px}:is(#vs-modal,#vs-rates) .pad h3{margin:0 0 3px;font-size:14px;font-weight:800}:is(#vs-modal,#vs-rates) .pad>p{color:#5d7179;margin:0 0 8px;font-size:12px}
:is(#vs-modal,#vs-rates) .st{display:grid;grid-template-columns:repeat(auto-fit,minmax(110px,1fr));gap:8px;margin:10px 0}:is(#vs-modal,#vs-rates) .st div{border:1px solid #dde6e9;border-radius:10px;padding:8px 10px}:is(#vs-modal,#vs-rates) .st b{display:block;font-size:16px;font-weight:800}:is(#vs-modal,#vs-rates) .st span{font-size:10.5px;color:#5d7179}
:is(#vs-modal,#vs-rates) .acts{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}:is(#vs-modal,#vs-rates) .btn{min-height:32px;border-radius:8px;border:1px solid #d1d5db;background:#fff;padding:5px 11px;font-weight:600;cursor:pointer;font-size:12.5px;color:#10262d}
:is(#vs-modal,#vs-rates) .btn.p{background:#0b4d5c;border-color:#0b4d5c;color:#fff}:is(#vs-modal,#vs-rates) .btn.g{background:#17a863;border-color:#17a863;color:#fff}:is(#vs-modal,#vs-rates) .btn[disabled]{opacity:.5;cursor:not-allowed}
:is(#vs-modal,#vs-rates) .drop{margin-top:12px;border:2px dashed #dde6e9;border-radius:12px;padding:16px;text-align:center;color:#5d7179;cursor:pointer}:is(#vs-modal,#vs-rates) .drop.on{border-color:#17a863;background:#e6f6ee}
:is(#vs-modal,#vs-rates) .msg{margin-top:8px;font-size:12px;border-radius:10px;padding:9px 11px}:is(#vs-modal,#vs-rates) .msg.ok{background:#e6f6ee;color:#0f7a47}:is(#vs-modal,#vs-rates) .msg.er{background:#fdeceb;color:#b3261e}:is(#vs-modal,#vs-rates) .msg.in{background:#eef3f4}
:is(#vs-modal,#vs-rates) .iss{max-height:220px;overflow:auto;margin-top:6px;font-size:11.5px}:is(#vs-modal,#vs-rates) .iss div{padding:4px 0;border-bottom:1px solid #dde6e9}:is(#vs-modal,#vs-rates) .iss .err{color:#b3261e}:is(#vs-modal,#vs-rates) .iss .warn{color:#a35b00}
:is(#vs-modal,#vs-rates) .run{padding:8px 12px;margin-bottom:10px;border-color:#bfe6cf;background:#f2fbf6}:is(#vs-modal,#vs-rates) .run h5{margin:0 0 3px;font-size:12.5px;font-weight:800;color:#0f7a47}:is(#vs-modal,#vs-rates) .run td{padding:4px 7px}:is(#vs-modal,#vs-rates) .run .tot td{font-weight:800;border-bottom:0}
:is(#vs-modal,#vs-rates) .pv{font-size:11px;color:#5d7179;margin-top:4px}:is(#vs-modal,#vs-rates) .bl{font-size:10.5px;font-weight:700;color:#0b4d5c;margin:6px 0 0}
:is(#vs-modal,#vs-rates) .fx input{min-height:30px!important;width:104px!important;font-size:12.5px!important}
:is(#vs-modal,#vs-rates) .plus{color:#0f7a47;font-weight:700}:is(#vs-modal,#vs-rates) .minus{color:#b3261e;font-weight:700}:is(#vs-modal,#vs-rates) .chg{color:#a35b00;font-weight:700}
@media(max-width:600px){:is(#vs-modal,#vs-rates) .usd{font-size:20px}:is(#vs-modal,#vs-rates) .vs-bd{padding:10px}}
#vs-rates{font-family:inherit;color:#10262d;font-size:13px}
:is(#vs-modal,#vs-rates) .wait{display:inline-block;font-size:11px;color:#5d7179}`;
const isOpen=()=>{const e=document.getElementById('vs-modal');return !!e&&e.style.display!=='none'};
function shell(){
  let m=document.getElementById('vs-modal');if(m)return m;
  if(!document.getElementById('vs-css')){const st=document.createElement('style');st.id='vs-css';st.textContent=CSS;document.head.appendChild(st)}
  m=document.createElement('div');m.id='vs-modal';m.setAttribute('role','dialog');m.setAttribute('aria-modal','true');m.setAttribute('aria-labelledby','vs-title');m.style.display='none';
  m.innerHTML='<div class="vs-box"><div class="vs-hd"><div class="vs-mk">🏷️</div><div><h2 id="vs-title">Vendor Selector</h2><p id="vs-sub">Top 3 vendors for this case, in US dollars</p></div><button type="button" class="vs-x" id="vs-x" aria-label="Close">✕</button></div><div class="vs-bd" id="vs-bd"></div></div>';
  document.body.appendChild(m);
  m.addEventListener('mousedown',e=>{if(e.target===m)vsClose()});
  $('vs-x').onclick=vsClose;
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&isOpen()){const l=m.querySelector('.cbl.open');if(l){l.classList.remove('open');e.stopImmediatePropagation();return}e.stopImmediatePropagation();e.preventDefault();vsClose()}},true);
  m.addEventListener('click',onClick);m.addEventListener('change',onChange);m.addEventListener('input',onInput);
  return m}
function vsClose(){const m=document.getElementById('vs-modal');if(m)m.style.display='none';VS.cid=''}
window.__vsClose=vsClose;
async function vsOpen(cid,tab){
  if(tab==='rates'){try{openSettings();setTabTo('tz');setTimeout(()=>{const e=document.getElementById('vs-rates');if(e)e.scrollIntoView({block:'start'})},60)}catch(e){}return}
  const c=getCase(cid);if(!c){note('Case not found');return}
  const m=shell();VS.cid=cid;VS.tab='find';m.style.display='flex';startWatch();
  if(!VS.m)$('vs-bd').innerHTML='<div class="empty">Loading the rate card…</div>';
  watchCfg();loadFx();
  const ps=loadSites(c.account),pm=loadModel(),pa=pm.then(()=>acctCheck(c.account));
  try{await pm;}catch(e){$('vs-bd').innerHTML='<div class="empty">'+esc(e.message||'Could not load the rate card')+'</div>';return}
  if(VS.cid!==cid)return;
  build();VS.touched=false;fromCase(c);
  ps.then(()=>{if(VS.cid!==cid||!$('vs-saved'))return;savedList();if(!VS.touched&&!c.site){const cc=getCase(cid);if(cc)fromCase(cc)}},()=>{});
  pa.then(()=>{if(VS.cid===cid&&$('vs-pod'))draw()},()=>{});
}
window.__vsReal=vsOpen;
/* Dec 19 (speed): the rate card is opened and indexed while PAT is idle, so the first click opens the selector at once */
window.__vsWarm=function(){if(VS.m||VS.mP)return false;if(!ok())return false;try{loadModel().then(()=>watchCfg(),()=>{})}catch(e){}return true};
function build(){
  $('vs-bd').innerHTML='<div id="vs-find"><div class="vs-card vs-case" id="vs-case"></div><div class="vs-grid"><form class="vs-card" id="vs-f" autocomplete="off" onsubmit="return false">'+
  '<fieldset><legend>Site</legend><label for="vs-country">Country</label><select id="vs-country"></select>'+
  '<div id="vs-r-state"><label for="vs-state">State / province</label><select id="vs-state"></select></div>'+
  '<div id="vs-r-city"><label for="vs-city">City</label><div class="cb"><input id="vs-city" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="vs-city-l" placeholder="Start typing the city"><div class="cbl" id="vs-city-l" role="listbox"></div></div></div>'+
  '<div id="vs-r-postal"><label for="vs-postal">Postal code</label><div class="cb"><input id="vs-postal" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="vs-postal-l" placeholder="Start typing the code"><div class="cbl" id="vs-postal-l" role="listbox"></div></div></div>'+
  '<p class="hint" id="vs-shint"></p><div id="vs-r-saved"><label for="vs-saved">This account\'s saved sites</label><select id="vs-saved"></select></div></fieldset>'+
  '<fieldset><legend>Job</legend><label for="vs-device">Device <span class="fr" id="vs-devf"></span></label><select id="vs-device"></select>'+
  '<label for="vs-sla">Service level <span class="fr" id="vs-slaf"></span></label><select id="vs-sla"></select>'+
  '<label for="vs-lift">Equipment / lift <span class="fr" id="vs-liftf"></span></label><select id="vs-lift"></select>'+
  '<label class="chk"><input type="checkbox" id="vs-spot"> Spotter needed</label></fieldset>'+
  '<fieldset><legend>Maintenance window <span class="fr" id="vs-mwf"></span></legend><div id="vs-r-visit"><label for="vs-visit">Visit</label><select id="vs-visit"></select></div><label for="vs-tz">Time zone the window is written in</label><select id="vs-tz"></select>'+
  '<label for="vs-ws">Start</label><input id="vs-ws" type="datetime-local"><label for="vs-we">End</label><input id="vs-we" type="datetime-local"><div class="loc" id="vs-loc"></div>'+
  '<label class="chk"><input type="checkbox" id="vs-hol"> Public holiday at the site</label></fieldset>'+
  '<button type="button" class="btn" style="width:100%;margin-top:12px" data-act="refill">Refill from the case</button></form>'+
  '<section aria-live="polite"><div class="vs-card run" id="vs-run" style="display:none"></div><div class="sum" id="vs-sum"></div><p class="asm" id="vs-asm"></p><div class="pod" id="vs-pod"></div><div class="vs-card more" id="vs-more"></div>'+
  '<p class="note">Estimate in US dollars before taxes, penalties, materials and approved extras. Vendors missing a lift, spotter or extended-time price are listed after the complete ones.</p></section></div></div>'+
  '';
  fillStatic();combo('vs-postal',postalSrc,o=>{const v=o?o.t:$('vs-postal').value.trim();if(v&&VS.lists.stateFromPostal){const s=VS.lists.stateFromPostal(v);if(s&&$('vs-state').value!==s){$('vs-state').value=s;VS.pc.k=''}}siteChanged()});
  combo('vs-city',()=>VS.lists.cities.map(c=>({k:c.v.replace(/\s/g,''),t:c.t})),()=>siteChanged())}
function fillStatic(){
  if(!$('vs-country'))return;const o=RC.options(VS.m),keep={c:$('vs-country').value,d:$('vs-device').value,l:$('vs-lift').value};
  $('vs-country').innerHTML='<option value="">Choose the country</option>'+o.countries.map(c=>'<option>'+esc(c)+'</option>').join('');
  $('vs-device').innerHTML='<option value="">Choose the device</option>'+o.devices.map(c=>'<option>'+esc(c)+'</option>').join('');
  $('vs-sla').innerHTML=SLA.map(s=>'<option value="'+s[0]+'">'+esc(s[1])+'</option>').join('');
  $('vs-lift').innerHTML='<option value="">No lift</option>'+o.lifts.filter(l=>l.n>=3&&!/THD/.test(l.name)).map(l=>'<option>'+esc(l.name)+'</option>').join('');
  let zo='';try{zo=zOpts()}catch(e){zo='<option value="America/New_York">Eastern (ET)</option>'}$('vs-tz').innerHTML=zo;
  sel('vs-country',keep.c);sel('vs-device',keep.d);sel('vs-lift',keep.l)}
function sel(id,v){const e=$(id);if(e&&v!=null&&[...e.options].some(o=>o.value===v)){e.value=v;return true}return false}
function lists(){const c=$('vs-country').value;VS.lists=c?RC.siteLists(VS.m,c):{states:[],cities:[],postals:[]};VS.pc={k:'',v:[]};
  $('vs-state').innerHTML='<option value="">'+(VS.lists.states.length?'Choose':'Not needed')+'</option>'+VS.lists.states.map(s=>'<option value="'+esc(s.v)+'">'+esc(s.t)+'</option>').join('');
  $('vs-r-state').style.display=VS.lists.states.length?'':'none';$('vs-r-city').style.display=VS.lists.cities.length?'':'none';$('vs-r-postal').style.display=VS.lists.postals.length||POSTAL_C.includes(c)?'':'none'}
function savedList(){
  const c=getCase(VS.cid),all=c?(VS.sites[acctKey(c.account)]||[]):[],cty=$('vs-country').value,list=cty?all.filter(x=>x.site.country===cty):all;
  const groups={};list.forEach(x=>(groups[x.site.country]=groups[x.site.country]||[]).push(x));
  $('vs-saved').innerHTML='<option value="">'+(list.length?'Use a saved site ('+list.length+(cty?' in '+esc(cty):'')+')':'None saved'+(cty?' in '+esc(cty):'')+(all.length?' - '+all.length+' in other countries':''))+'</option>'+
    Object.keys(groups).sort().map(n=>'<optgroup label="'+esc(n)+' ('+groups[n].length+')">'+groups[n].sort((a,b)=>String(a.store).localeCompare(String(b.store))).map(x=>'<option value="'+esc(x.id||'')+'">Store '+esc(x.store)+' - '+esc([x.site.city,x.site.state,x.site.postal].filter(Boolean).join(', ')||x.site.country)+'</option>').join('')+'</optgroup>').join('');
  $('vs-saved').disabled=!list.length;$('vs-r-saved').style.display=all.length?'':'none'}
/* the case's visits (first visit + revisits) and the maintenance window of each: c.mw is the first visit's window; a
   window ADDED later (mwUp with add) is the next visit's; a changed window (mwUp without add) replaces the one before it */
function winList(c){const W=[];if(c.mw)W.push(c.mw);(Array.isArray(c.mwUp)?c.mwUp:[]).forEach(w=>{if(!w)return;if(w.add||!W.length)W.push(w);else W[W.length-1]=w});return W}
function visitsFrom(c){const V=vsVisits(c),W=winList(c);return V.map((v,i)=>{const w=W[i]||null;let z=MW_TZ,ws='',we='';
  if(w&&w.s){z=mz(w);ws=toLIZ(mwS(w),z);we=w.e?toLIZ(mwE(w),z):''}
  else if(i&&W.length){z=mz(W[W.length-1])}
  return {k:v.k,label:v.label,rv:v.rv,z,ws,we,fromCase:!!(w&&w.s),sig:w&&w.s?w.s+'|'+(w.e||''):''}})}
function visitPut(){const v=VS.vis&&VS.vis[VS.vi];if(!v)return;v.z=$('vs-tz').value;v.ws=$('vs-ws').value;v.we=$('vs-we').value}
function visitGet(){const v=VS.vis[VS.vi];if(!v)return;sel('vs-tz',v.z)||sel('vs-tz',MW_TZ);$('vs-ws').value=v.ws;$('vs-we').value=v.we;
  $('vs-mwf').textContent=v.fromCase?'· from the case':(VS.vi?'· no window for this revisit yet':'');
  ['vs-tz','vs-ws','vs-we'].forEach(i=>$(i).classList.toggle('au',v.fromCase&&!!$(i).value))}
function fromCase(c){
  const k=storeKey(c.store),saved=k?(VS.sites[acctKey(c.account)]||[]).find(x=>storeKey(x.store)===k):null,site=c.site||(saved&&saved.site)||{};
  VS.auto={src:c.site?'case':saved?'store':'',saved};
  sel('vs-country',site.country||'')||($('vs-country').value='');lists();sel('vs-state',site.state||'');$('vs-postal').value=site.postal||'';$('vs-city').value=site.city||'';
  const dv=RC.deviceOf(c.model);$('vs-device').value=dv||'';$('vs-devf').textContent=dv?'from model '+c.model:'';
  $('vs-sla').value=SLA_CASE[c.slaT]||'NBD|RESPONSE_TIME';$('vs-slaf').textContent=c.slaT?'from the case':'';
  $('vs-lift').value=c.lift?"26' Scissor":'';$('vs-liftf').textContent=c.lift?(c.liftT==='thd'?'THD lift in the case · pick the size':'lift in the case · pick the size'):'';
  $('vs-spot').checked=false;$('vs-hol').checked=false;
  VS.vis=visitsFrom(c);VS.vi=0;
  $('vs-visit').innerHTML=VS.vis.map((v,i)=>'<option value="'+i+'">'+esc(v.label)+(v.rv&&v.rv.tid?' · '+esc(v.rv.tid):'')+'</option>').join('');$('vs-r-visit').style.display=VS.vis.length>1?'':'none';
  visitGet();
  ['vs-country','vs-state','vs-postal','vs-city'].forEach(i=>$(i).classList.toggle('au',!!VS.auto.src&&!!$(i).value));
  ['vs-device','vs-sla'].forEach(i=>$(i).classList.toggle('au',!!$(i).value&&(i!=='vs-device'||!!dv)));
  savedList();caseBar();siteChanged()}
function caseBar(){const c=getCase(VS.cid);if(!c||!$('vs-case'))return;let no='';try{no=dispNo(c)}catch(e){no=c.id}
  $('vs-case').innerHTML='<span class="id">'+esc(no)+'</span><span>Account <b>'+esc(c.account||'-')+'</b><span class="vs-lock" title="The real account name is checked on the server and never shown">checked on the server</span></span><span>Store <b>'+esc(c.store||'-')+'</b></span><span>Model <b>'+esc(c.model||'-')+'</b></span><span>SLA <b>'+esc(c.slaT?(c.slaT==='NBD'?'NBD':c.slaT==='4H'?'4hr call to repair':'6hr call to repair'):'-')+'</b></span><span>Lift <b>'+(c.lift?(c.liftT==='thd'?'Yes - THD lift':'Yes'):'No')+'</b></span><span>Site <b>'+(c.site?esc(siteTxt(c.site)):'not set')+'</b></span>'+
  '<span class="vs-cur'+(c.vendor?' set':'')+'">Vendor: <b>'+(c.vendor?esc(c.vendor.name):'not set')+'</b>'+(c.vendor?(()=>{const R=vsRun(c);return ' · running estimate '+usd(R.total)+(R.n>1?' ('+R.n+' visits)':'')})()+' · '+esc(c.vendor.by||'')+' '+esc(fmtShort(c.vendor.ts)):'')+'</span>'}
function fmtShort(ts){try{return new Date(+ts).toLocaleString([], {month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})}catch(e){return ''}}
function siteChanged(){
  const c=getCase(VS.cid),cty=$('vs-country').value,pc=$('vs-postal').value.trim();let h='';
  if(VS.auto.src==='case')h='Site from this case.';else if(VS.auto.src==='store'&&VS.auto.saved){const x=VS.auto.saved;h='Site saved for store '+(c&&c.store)+(x.by?' by '+x.by+(x.ts?' on '+new Date(x.ts).toLocaleDateString([], {day:'numeric',month:'short'}):''):'')+'.'}
  else if(c&&!storeKey(c.store))h='No store number on this case: the site is saved on this case only. Pick it, or use one of this account\'s saved sites.';
  else if(c)h='First time for store '+c.store+': the site you pick is saved for this store.';
  if(cty&&VS.lists.postals.length&&pc){const P=pc.toUpperCase().replace(/\s/g,'');const f=VS.lists.postals.some(p=>{const q=p.replace(/\s/g,'');return q===P||P.startsWith(q)});h+=(h?' ':'')+(f?'Postal code found in the rate card.':'Postal code not in the rate card list - the nearest zone is assumed.')}
  $('vs-shint').textContent=h;$('vs-shint').className='hint'+(VS.auto.src?' ok':'');draw()}
function postalSrc(){const st=$('vs-state').value,k=$('vs-country').value+'|'+st;if(VS.pc.k===k)return VS.pc.v;let v=VS.lists.postals||[];if(st&&VS.lists.stateFromPostal)v=v.filter(p=>VS.lists.stateFromPostal(p)===st);VS.pc={k,v:v.map(p=>({k:p.replace(/\s/g,''),t:p}))};return VS.pc.v}
function combo(id,source,onPick){
  const inp=$(id),box=$(id+'-l');let items=[],act=-1;
  const show=()=>{const q=inp.value.trim().toUpperCase().replace(/\s+/g,' ');const all=source();items=(q?all.filter(o=>o.k.startsWith(q.replace(/\s/g,''))||o.t.toUpperCase().startsWith(q)):all).slice(0,60);act=-1;
    box.innerHTML=items.length?items.map((o,i)=>'<div role="option" id="'+id+'-o'+i+'" data-i="'+i+'">'+esc(o.t)+'</div>').join('')+(all.length>60&&items.length===60?'<div class="none">Keep typing to narrow '+all.length.toLocaleString()+' entries</div>':''):'<div class="none">'+(all.length?'Not in the rate card list - the typed value is used':'No list for this country - type it')+'</div>';
    box.classList.add('open');inp.setAttribute('aria-expanded','true')};
  const hide=()=>{box.classList.remove('open');inp.setAttribute('aria-expanded','false')};
  const choose=i=>{const o=items[i];if(!o)return;inp.value=o.t;hide();onPick(o)};
  inp.addEventListener('focus',show);inp.addEventListener('input',e=>{e.stopPropagation();show()});
  inp.addEventListener('keydown',e=>{if(!box.classList.contains('open'))return;if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();act=Math.max(0,Math.min(items.length-1,act+(e.key==='ArrowDown'?1:-1)));[...box.children].forEach((c,i)=>c.setAttribute('aria-selected',i===act));const c=box.children[act];if(c){c.scrollIntoView({block:'nearest'});inp.setAttribute('aria-activedescendant',c.id)}}else if(e.key==='Enter'){e.preventDefault();e.stopPropagation();if(act>=0)choose(act);else{hide();onPick(null)}}});
  box.addEventListener('mousedown',e=>{const d=e.target.closest('[data-i]');if(d){e.preventDefault();choose(+d.dataset.i)}});
  inp.addEventListener('blur',()=>setTimeout(()=>{if(box.classList.contains('open')){hide();onPick(null)}},150))}
function query(i){
  visitPut();const vi=i==null?VS.vi:i,v=(VS.vis&&VS.vis[vi])||{z:$('vs-tz').value,ws:$('vs-ws').value,we:$('vs-we').value},first=VS.vis&&VS.vis[0];
  /* a revisit with no window of its own yet is priced at the first visit's time */
  const src=v.ws?v:(first&&first.ws?first:v);
  const c=getCase(VS.cid),z=src.z||MW_TZ,s=fromLIZ(src.ws,z),e=fromLIZ(src.we,z),country=$('vs-country').value;
  const stz=RC.siteTz(VS.m,country,$('vs-state').value),start=s||Date.now(),len=e&&e>start?(e-start)/H:null,onsite=len?Math.min(2,len):2;
  const p=parts(start,stz),sl=$('vs-sla').value.split('|'),k=c?acctKey(c.account):'',chk=VS.acct[k];
  return {country,state:$('vs-state').value,postal:$('vs-postal').value.trim(),city:$('vs-city').value.trim(),device:$('vs-device').value||'Access Points',sla:{mod:sl[0],type:sl[1]},lift:$('vs-lift').value,liftT:c&&c.lift?c.liftT:'',spotter:$('vs-spot').checked,
    date:p.year+'-'+p.month+'-'+p.day,time:p2(+p.hour%24)+':'+p.minute,hours:onsite,holiday:$('vs-hol').checked,acctOK:pat=>!chk?undefined:chk.err?null:chk.m[pat]===true,revisit:vi>0,_s:start,_e:e,_stz:stz,_len:len}}
function parts(ms,z){const f=new Intl.DateTimeFormat('en-US',{timeZone:z,hourCycle:'h23',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',weekday:'short'});const o={};f.formatToParts(new Date(ms)).forEach(x=>o[x.type]=x.value);return o}
function tzName(ms,z){try{return new Intl.DateTimeFormat('en-US',{timeZone:z,timeZoneName:'short'}).formatToParts(new Date(ms)).find(x=>x.type==='timeZoneName').value}catch(e){return z}}
function localLine(q){const M=['','Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'],f=ms=>{const p=parts(ms,q._stz);return p.weekday+' '+(+p.day)+' '+M[+p.month]+' '+p2(+p.hour%24)+':'+p.minute};
  if(!$('vs-ws').value){$('vs-loc').textContent=VS.vi&&VS.vis&&VS.vis[0]&&VS.vis[0].ws?'No window for this revisit yet: priced at the first visit\'s time.':'No window in the case: priced for now at the site.';return}
  const same=q._e&&parts(q._e,q._stz).day===parts(q._s,q._stz).day;
  $('vs-loc').innerHTML='Site local time: <b>'+esc(f(q._s))+(q._e?' - '+esc(same?f(q._e).replace(/^\w+ \d+ \w+ /,''):f(q._e)):'')+'</b> '+esc(tzName(q._s,q._stz))+(q.country?'':' (choose the country for the site time zone)')}
const lineHtml=l=>'<div class="ln'+(l.q?' q':'')+'"><b>'+esc(l.label)+'</b><span class="a">'+(l.q&&!l.amt?'not priced':l.usd===null?'-':usd(l.usd))+'</span><span class="d">'+esc(l.det)+'</span></div>';
/* every vendor is priced for every visit of the case (first visit + each revisit, each at its own window); with revisits
   the ranking is by the case total, and each card shows what each visit adds */
function rankAll(){
  const n=(VS.vis&&VS.vis.length)||1,R=[];for(let i=0;i<n;i++)R.push(RC.rank(VS.m,query(i)));
  const r0=R[0];if(n===1){r0.ranked.forEach(x=>{x.per=[x.usd];x.tot=x.usd;x.miss=[]});return {R,list:r0.ranked,r0}}
  const list=r0.ranked.map(x=>{const per=[x.usd],miss=[];for(let i=1;i<n;i++){const y=R[i].ranked.find(v=>v.vendor===x.vendor);per.push(y?y.usd:null);if(!y)miss.push(VS.vis[i].label)}
    const tot=Math.round(per.reduce((a,b)=>a+(b||0),0)*100)/100;return Object.assign(Object.create(Object.getPrototypeOf(x)),x,{per,tot,miss,incomplete:x.incomplete||miss.length>0||R.slice(1).some(r=>{const y=r.ranked.find(v=>v.vendor===x.vendor);return y&&y.incomplete})})});
  list.sort((a,b)=>(a.incomplete-b.incomplete)||a.tot-b.tot);return {R,list,r0}}
function runPanel(c,A){
  const box=$('vs-run');if(!box)return;const R=vsRun(c);
  if(!c.vendor){box.style.display=(VS.vis&&VS.vis.length>1)?'':'none';box.innerHTML='<h5>Running estimated cost</h5><div class="pv">'+VS.vis.length+' visits on this case (first visit + '+(VS.vis.length-1)+' revisit'+(VS.vis.length>2?'s':'')+'). Select a vendor to start the running estimate.</div>';return}
  box.style.display='';box.innerHTML='<h5>Running estimated cost · '+esc(c.vendor.name)+'</h5><div style="overflow-x:auto"><table><tbody>'+R.visits.map(v=>{const V=VS.vis.find(x=>x.k===v.k)||{};return '<tr><td>'+esc(v.label)+(V.rv?' <span style="color:#5d7179">· '+esc(rvLabel(V.rv))+(V.rv.tid?' · '+esc(V.rv.tid):'')+'</span>':'')+'</td><td class="n">'+usd(v.usd)+(v.est?' <span class="tag">first visit\'s estimate</span>':'')+'</td></tr>'}).join('')+
    '<tr class="tot"><td>Total for the case ('+R.n+' visit'+(R.n>1?'s':'')+')</td><td class="n">'+usd(R.total)+' USD</td></tr></tbody></table></div>'}
/* revisits added after the vendor was chosen (or a visit whose window in the case changed): the selector prices them with
   the case vendor and the running estimate on the case is updated */
function keepRun(c,A){
  const v=c.vendor;if(!v||!A)return;const have={};(Array.isArray(v.visits)?v.visits:[]).forEach(x=>{if(x&&x.k)have[x.k]=x});
  const add=[];VS.vis.forEach((vi,i)=>{const h=have[vi.k];if(h&&(h.sig==null||h.sig===vi.sig))return;const r=A.R[i],y=r&&r.ranked.find(x=>x.vendor===v.name);if(y&&(!h||Math.abs(y.usd-h.usd)>=0.005||h.sig!==vi.sig))add.push({k:vi.k,label:vi.label,usd:y.usd,sig:vi.sig})});
  if(!add.length)return;const base=(Array.isArray(v.visits)?v.visits:[{k:'v1',label:'First visit',usd:v.usd}]).filter(x=>!add.some(y=>y.k===x.k));
  const L=base.concat(add).filter(x=>VS.vis.some(y=>y.k===x.k)).sort((a,b)=>VS.vis.findIndex(y=>y.k===a.k)-VS.vis.findIndex(y=>y.k===b.k));
  v.visits=L;v.total=Math.round(L.reduce((a,x)=>a+(+x.usd||0),0)*100)/100;
  logc(c,'Running estimate updated',SIM_USER,add.map(x=>x.label+' '+usd(x.usd)).join(' · ')+' priced with '+v.name+' · total '+usd(v.total)+' USD');queueSave(c);
  try{if(openId===c.id)caseRedraw()}catch(e){}caseBar()}
function draw(){
  if(!isOpen()||!$('vs-sum')||!VS.m)return;const c=getCase(VS.cid);if(!c)return;const q=query();localLine(q);
  if(!q.country){$('vs-sum').innerHTML='<h3>Choose the site country</h3>';$('vs-asm').textContent='';$('vs-pod').innerHTML='<div class="vs-card empty" style="grid-column:1/-1">The site is not in the case yet. Pick it once: PAT remembers it for the next case of this account and store.</div>';$('vs-more').style.display='none';runPanel(c,null);return}
  const A=rankAll(),r=A.r0,list=A.list,top=list.slice(0,3),st=(SLA.find(s=>s[0]===$('vs-sla').value)||['',''])[1],any=r.ranked[0],nv=VS.vis.length,multi=nv>1;VS.last=A;
  if(VS.acct[acctKey(c.account)])keepRun(c,A);runPanel(c,A);
  $('vs-sum').innerHTML='<h3>'+(top.length?'Top '+top.length+' for '+esc(q.country):'No priced vendor for '+esc(q.country))+'</h3><span class="m">'+esc(q.device)+' · '+esc(st)+(q.lift?' · '+esc(q.lift):'')+(q.spotter?' · spotter':'')+(multi?' · '+nv+' visits':'')+'</span>'+(any?'<span class="chip '+(any.ioh?'i':'o')+'">'+(any.ioh?'In office hours':'Out of office hours'+(any.why?': '+esc(any.why):''))+'</span>':'');
  $('vs-asm').textContent=(multi?'Ranked by the total for all '+nv+' visits of the case (each priced at its own window). ':'')+'Standard visit: '+(q._len&&q._len<2?(Math.round(q._len*10)/10)+' h':'2 h')+' onsite from the window start. Travel from the '+(POSTAL_C.includes(q.country)?'postal code':'state or city')+' where the vendor\'s zones list it, otherwise the nearest zone.';
  if(!top.length)$('vs-pod').innerHTML='<div class="vs-card empty" style="grid-column:1/-1">'+(r.fixed.length?'Covered by a fixed-fee contract (see below).':'No vendor in the rate card covers this country, device and service level.')+'</div>';
  else $('vs-pod').innerHTML=top.map((x,i)=>{const pk=c.vendor&&c.vendor.name===x.vendor;
    return '<article class="vs-card pc'+(i===0?' f':'')+(pk?' pk':'')+'"><div class="rk"><span class="md">'+(i+1)+'</span><div><h4>'+esc(x.vendor)+'</h4><div class="agr">'+esc(x.o.agr||'')+(x.o.region?' · '+esc(x.o.region):'')+'</div></div></div>'+
    '<div class="usd">'+usd(x.tot)+'<small>USD'+(multi?' · '+nv+' visits':'')+'</small></div>'+(multi?'<div class="pv">'+x.per.map((u,k)=>esc(VS.vis[k].label)+' '+(u===null?'not priced':usd(u))).join(' · ')+'</div>':'')+
    (i===0&&top[1]?'<div class="sv">'+usd(top[1].tot-x.tot)+' less than the next option</div>':'')+(x.incomplete?'<div class="inc">Missing a price'+(x.miss.length?' for '+esc(x.miss.join(', ')):' below')+' - total is incomplete</div>':'')+
    '<div class="chips"><span class="chip '+(x.ioh?'i':'o')+'">'+x.H+'</span>'+(x.geo&&x.geo!=='All'&&!/^[A-Z]{2}$/.test(x.geo)?'<span class="chip">'+esc(x.geo)+'</span>':'')+(x.zone?'<span class="chip">'+esc(x.zone)+'</span>':'')+'<span class="chip">billed as '+esc(x.svc)+'</span></div>'+
    (multi?'<div class="bl">First visit</div>':'')+'<div class="br">'+x.lines.map(lineHtml).join('')+'</div>'+(x.flags.length?'<div class="fl">'+x.flags.map(f=>'<div class="'+(f.lvl==='warn'?'w':'')+'">'+esc(f.t)+'</div>').join('')+'</div>':'')+
    '<div class="pk-b"><button type="button" data-pick="'+esc(x.vendor)+'" class="'+(pk?'dn':'')+'">'+(pk?'Recorded as the case vendor':'Select '+esc(x.vendor)+' for this case')+'</button></div></article>'}).join('');
  const max=Math.max(...list.map(x=>x.tot),1);let h='';
  if(list.length>1)h+='<h5>All priced vendors</h5><div style="overflow-x:auto"><table><thead><tr><th>#</th><th>Vendor</th>'+(multi?'<th class="n">Per visit (first)</th>':'')+'<th class="n">'+(multi?'Case total (USD)':'Estimate (USD)')+'</th><th>Compared</th><th></th></tr></thead><tbody>'+list.map((x,i)=>'<tr><td>'+(i+1)+'</td><td>'+esc(x.vendor)+(x.incomplete?' <span class="tag">incomplete</span>':'')+'</td>'+(multi?'<td class="n">'+usd(x.usd)+'</td>':'')+'<td class="n">'+usd(x.tot)+'</td><td><div class="bw"><div class="bar" style="width:'+Math.max(3,x.tot/max*100)+'%"></div></div></td><td>'+(c.vendor&&c.vendor.name===x.vendor?'<span class="tag g">case vendor</span>':'<button type="button" class="lk" data-pick="'+esc(x.vendor)+'">Select</button>')+'</td></tr>').join('')+'</tbody></table></div>';
  if(r.nofx.length)h+='<h5>No exchange rate yet</h5><table><tbody>'+r.nofx.map(x=>'<tr><td>'+esc(x.vendor)+'</td><td>Needs a '+esc(x.cur)+' rate (Rate card tab)</td></tr>').join('')+'</tbody></table>';
  if(r.fixed.length)h+='<h5>Fixed-fee contracts</h5><table><tbody>'+r.fixed.map(x=>'<tr><td>'+esc(x.vendor)+'</td><td>'+(x.inTerm?'Visits are covered by the quarterly readiness fee (no per-visit charge)':'Fixed-fee term ended '+esc(x.o.end))+'</td></tr>').join('')+'</tbody></table>';
  if(r.out.length)h+='<h5>Not eligible</h5><table><tbody>'+r.out.map(x=>'<tr><td>'+esc(x.vendor)+'</td><td>'+esc(x.out)+'</td></tr>').join('')+'</tbody></table>';
  $('vs-more').innerHTML=h;$('vs-more').style.display=h?'':'none'}
/* the chosen vendor and the site are saved on the case (logged, saved at once, reaches every screen); the site is also
   saved for the account + store, so the next case of that store fills it in */
function pick(name){
  const c=getCase(VS.cid);if(!c||!VS.last)return;const x=VS.last.list.find(v=>v.vendor===name);if(!x)return;
  const site={country:$('vs-country').value,state:$('vs-state').value,city:$('vs-city').value.trim(),postal:$('vs-postal').value.trim()};
  const by=SIM_USER,ts=Date.now(),was=c.vendor&&c.vendor.name;
  const visits=VS.vis.map((v,i)=>({k:v.k,label:v.label,usd:x.per[i],sig:v.sig})).filter(v=>v.usd!=null);
  c.vendor={name:x.vendor,usd:x.usd,total:x.tot,visits,svc:x.svc,rank:VS.last.list.indexOf(x)+1,by,ts};c.site={...site,by,ts};
  logc(c,was?'Vendor changed':'Vendor selected',by,x.vendor+' · est. '+usd(x.usd)+' USD ('+x.svc+(x.H?', '+x.H:'')+')'+(visits.length>1?' · running estimate '+usd(x.tot)+' USD for '+visits.length+' visits':'')+(was&&was!==x.vendor?' · was '+was:'')+' · site: '+siteTxt(site));
  queueSave(c);
  const sk=storeKey(c.store);
  if(sk&&ok()){const id=siteId(c.account,c.store),doc={id,acct:acctKey(c.account),account:c.account,store:String(c.store).trim(),site,by,ts};
    try{wq('vs'+id,()=>dbq.doc('vsite/'+id).set(doc))}catch(e){try{dbq.doc('vsite/'+id).set(doc)}catch(x){}}
    const k=acctKey(c.account),L=(VS.sites[k]=VS.sites[k]||[]);const i=L.findIndex(y=>storeKey(y.store)===sk);if(i>=0)L[i]=doc;else L.push(doc)}
  VS.auto={src:'case'};savedList();caseBar();siteChanged();
  try{if(openId===c.id)caseRedraw()}catch(e){}
  note(x.vendor+' recorded as the vendor'+(sk?' · site saved for store '+c.store:''))}
function onClick(e){
  const t=e.target.closest('[data-pick],[data-act]');if(!t)return;
  if(t.dataset.pick){pick(t.dataset.pick);return}
  const a=t.dataset.act;
  if(a==='refill'){const c=getCase(VS.cid);if(c)fromCase(c)}
  else if(a==='import'){$('vs-file').click()}else if(a==='cur')exportBook(false);else if(a==='tpl')exportBook(true);
  else if(a==='apply')applyImport();else if(a==='cancel'){VS.pend=null;VS.lastImp=null;ratesTab();msg('Import cancelled. The rate card did not change.','in')}
  else if(a==='fx')saveFx();else if(a==='drop')$('vs-file').click()}
function onChange(e){
  const id=e.target.id;
  if(/^vs-(country|state|postal|city|saved)$/.test(id))VS.touched=true;
  if(id==='vs-country'){VS.auto={src:''};lists();$('vs-postal').value='';$('vs-city').value='';['vs-country','vs-state','vs-postal','vs-city'].forEach(i=>$(i).classList.remove('au'));savedList();siteChanged()}
  else if(id==='vs-state'){const pc=$('vs-postal').value.trim(),f=VS.lists.stateFromPostal;if(pc&&f&&f(pc)&&f(pc)!==$('vs-state').value)$('vs-postal').value='';VS.pc.k='';siteChanged()}
  else if(id==='vs-saved'){const v=e.target.value;if(!v)return;const c=getCase(VS.cid),x=(VS.sites[acctKey(c&&c.account)]||[]).find(y=>y.id===v);if(!x)return;sel('vs-country',x.site.country);lists();savedList();sel('vs-state',x.site.state||'');$('vs-postal').value=x.site.postal||'';$('vs-city').value=x.site.city||'';VS.auto={src:''};siteChanged();note('Site of store '+x.store+' used for this case')}
  else if(id==='vs-file'){readFile(e.target.files[0]);e.target.value=''}
  else if(id==='vs-m-rep'||id==='vs-m-ups'){if(VS.lastImp)preview()}
  else if(id==='vs-visit'){visitPut();VS.vi=+e.target.value||0;visitGet();draw()}
  else if(/^vs-(tz|ws|we)$/.test(id)){e.target.classList.remove('au');visitPut();draw()}
  else if(/^vs-(device|sla|lift|spot|hol)$/.test(id)){e.target.classList.remove('au');draw()}
  e.stopPropagation()}
function onInput(e){e.stopPropagation()}

/* ---------- rate card tab (managers and the developer) ---------- */
function msg(t,k){const e=$('vs-msg');if(!e)return;e.className='msg '+(k||'in');e.textContent=t;e.style.display=''}
function css(){if(!document.getElementById('vs-css')){const st=document.createElement('style');st.id='vs-css';st.textContent=CSS;document.head.appendChild(st)}}
/* Settings -> Timezone and Data: the vendor rate card (import, downloads, exchange rates); managers and the developer */
window.__vsRates=async function(box){
  if(!box)return;css();if(!canRates()){box.innerHTML='';return}
  if(!box.dataset.on){box.dataset.on='1';box.addEventListener('click',e=>{onClick(e)});box.addEventListener('change',e=>{onChange(e)});box.addEventListener('input',e=>e.stopPropagation())}
  if(!VS.m){box.innerHTML='<div class="vs-card pad"><h3>Vendor rate card</h3><p>Loading the rate card…</p></div>';watchCfg();loadFx();try{await loadModel()}catch(e){box.innerHTML='<div class="vs-card pad"><h3>Vendor rate card</h3><p>'+esc(e.message||'Could not load the rate card')+'</p></div>';return}}
  else{watchCfg();loadFx()}
  ratesTab();if(VS.lastImp)preview()};
function ratesTab(){
  const box=$('vs-rates');if(!box||!VS.m)return;if(!canRates()){box.innerHTML='<div class="empty">Only managers and the developer can change the rate card.</div>';return}
  const s=VS.m.sheets,ix=RC.index(VS.m),fa=VS.m.fxAuto||{rates:{}},cfg=VS.cfg||{},geo=RC.unpackGeo(VS.m).length,cur=new Set(s.Rate_Card.map(r=>r[5]).filter(Boolean)).size;
  const used={};s.Rate_Card.forEach(r=>{if(r[5])(used[r[5]]=used[r[5]]||new Set()).add(r[1])});
  const fxCur=[...new Set(Object.keys(used).concat(s.FX.map(r=>r[0])))].filter(k=>k&&k!=='USD').sort();
  box.innerHTML='<div class="rcg"><div><div class="vs-card pad"><h3>Vendor rate card (Vendor Selector)</h3><p>'+esc((VS.m.meta&&VS.m.meta.source)||'Rate card')+(cfg.asset?' · imported by '+esc(cfg.by||'-')+' '+esc(fmtShort(cfg.ts)):' · the file in PAT (no import yet)')+'</p>'+
    '<div class="st">'+[[s.Vendor_Rules.length,'vendors'],[s.Rate_Card.length.toLocaleString(),'rates'],[geo.toLocaleString(),'location rows'],[cur,'currencies'],[s.Exceptions.length,'exceptions']].map(a=>'<div><b>'+a[0]+'</b><span>'+a[1]+'</span></div>').join('')+'</div>'+
    '<div class="acts"><button type="button" class="btn p" data-act="import">Import Excel</button><button type="button" class="btn" data-act="cur">Download current rate card</button><button type="button" class="btn" data-act="tpl">Download template</button></div>'+
    '<input type="file" id="vs-file" accept=".xlsx,.xls,.xlsm" hidden><div class="drop" id="vs-drop" data-act="drop">Drop an Excel rate card here, or choose Import Excel</div><div class="msg" id="vs-msg" style="display:none"></div></div>'+
    '<div class="vs-card pad" id="vs-prev" style="display:none;margin-top:14px"></div></div>'+
    '<div class="vs-card pad fx"><h3>Exchange rates to USD</h3><p>Market rates: '+esc(fa.source||'-')+(fa.date?', '+esc(fa.date):'')+'. The server refreshes them every few hours. An override is used instead until it is cleared.</p>'+
    '<div style="overflow-x:auto"><table><thead><tr><th>Currency</th><th class="n">Market</th><th>Override</th><th>Vendors</th></tr></thead><tbody>'+
    fxCur.map(k=>'<tr><td><b>'+esc(k)+'</b> '+(ix.FXSRC[k]==='manual'?'<span class="tag">override</span>':ix.FXSRC[k]==='market'?'<span class="tag g">market</span>':'<span class="tag">missing</span>')+'</td><td class="n">'+(fa.rates&&fa.rates[k]?(+fa.rates[k]).toPrecision(4):'-')+'</td><td><input data-fx="'+esc(k)+'" type="number" step="any" min="0" placeholder="market" value="'+(cfg.fx&&cfg.fx[k]?cfg.fx[k]:'')+'" aria-label="'+esc(k)+' override"></td><td style="font-size:12px;color:#5d7179">'+esc(used[k]?[...used[k]].join(', '):'-')+'</td></tr>').join('')+
    '</tbody></table></div><div class="acts"><button type="button" class="btn g" data-act="fx">Save overrides</button></div></div></div>';
  const d=$('vs-drop');['dragover','dragenter'].forEach(t=>d.addEventListener(t,e=>{e.preventDefault();d.classList.add('on')}));['dragleave','drop'].forEach(t=>d.addEventListener(t,e=>{e.preventDefault();d.classList.remove('on')}));d.addEventListener('drop',e=>readFile(e.dataTransfer.files[0]))}
async function saveFx(){
  if(!canRates()||!ok()){note('Only managers can change the exchange rates');return}
  const fx={};document.querySelectorAll('#vs-rates [data-fx]').forEach(i=>{const v=parseFloat(i.value);if(i.value!==''&&isFinite(v)&&v>0)fx[i.dataset.fx]=v});
  const d={...(VS.cfg||{}),fx,fxBy:SIM_USER,fxTs:Date.now()};VS.cfg=d;applyFx();
  try{await dbq.doc('config/vendorRates').set(d);ratesTab();msg(Object.keys(fx).length?Object.keys(fx).length+' override(s) saved for everyone':'Overrides cleared: market rates are used','ok');draw()}catch(e){msg('Could not save the exchange rates: '+(e.message||e),'er')}}
async function exportBook(tpl){
  msg(tpl?'Building the template…':'Building the formatted rate card (about 45,000 location rows)…','in');
  try{await needLib('exceljs');const wb=await RC.toWorkbook(ExcelJS,VS.m,{template:tpl});const buf=await wb.xlsx.writeBuffer();const d=new Date(),nm=tpl?'Rate_Card_Template.xlsx':'Rate_Card_current_'+d.getFullYear()+'-'+p2(d.getMonth()+1)+'-'+p2(d.getDate())+'.xlsx';
    saveBlob(new Blob([buf],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),nm);msg('Downloaded '+nm,'ok')}catch(e){msg('Could not build the file: '+(e.message||e),'er')}}
async function readFile(f){
  if(!f)return;if(!/\.xls[xm]?$/i.test(f.name)){msg('Choose an Excel file (.xlsx)','er');return}msg('Reading '+f.name+'…','in');
  try{await needLib('xlsx');const wb=XLSX.read(await f.arrayBuffer(),{type:'array'});const raw=RC.rawFromSheetJS(XLSX,wb);const b=RC.buildModel(raw,{source:f.name,imported:new Date().toISOString(),by:SIM_USER});
    if(!b.found.includes('Rate_Card')&&!b.found.includes('Vendor_Rules')&&!b.found.includes('FX')){msg('No rate card sheets found. Use the template: sheet names Rate_Card, Vendor_Rules, Geography… with the headers in row 4.','er');return}
    VS.lastImp={b,name:f.name,mode:(b.model.sheets.Rate_Card.length||0)<0.5*VS.m.sheets.Rate_Card.length?'upsert':'replace'};preview();msg('Read '+f.name+'. Check the changes, then apply.','in')}
  catch(e){msg('Could not read the file: '+(e.message||e),'er')}}
function preview(){
  const L=VS.lastImp,pv=$('vs-prev');if(!L||!pv)return;const r1=$('vs-m-ups');if(r1)L.mode=r1.checked?'upsert':'replace';
  const next=RC.mergeModel(VS.m,L.b.model,L.b.found,L.mode);next.meta=L.b.model.meta;const issues=RC.validate(next),d=RC.diff(VS.m,next),errs=issues.filter(i=>i.lvl==='err');VS.pend={next,issues};
  const kept=RC.ORDER.filter(k=>!L.b.found.includes(k)),money=(x,c)=>(c==='USD'?'$':'')+(+x||0).toLocaleString('en-US',{maximumFractionDigits:2})+(c&&c!=='USD'?' '+c:'');
  const ex=[].concat(d.Rate_Card.ex,d.FX.ex);
  pv.style.display='';pv.innerHTML='<h3>Check before applying</h3><p>'+esc(L.name)+' · sheets read: '+esc(L.b.found.join(', '))+(kept.length?' · kept as they are: '+esc(kept.join(', ')):'')+'</p>'+
    '<div style="overflow-x:auto"><table><thead><tr><th>Sheet</th><th class="n">Now</th><th class="n">In file</th><th class="n">Added</th><th class="n">Changed</th><th class="n">Removed</th></tr></thead><tbody>'+
    RC.ORDER.map(k=>{const x=d[k];return '<tr><td>'+k+(L.b.found.includes(k)?'':' <span class="tag">kept</span>')+'</td><td class="n">'+x.before.toLocaleString()+'</td><td class="n">'+x.after.toLocaleString()+'</td><td class="n '+(x.add?'plus':'')+'">'+(x.add?'+'+x.add:'0')+'</td><td class="n '+(x.chg?'chg':'')+'">'+x.chg+'</td><td class="n '+(x.del?'minus':'')+'">'+(x.del?'-'+x.del:'0')+'</td></tr>'}).join('')+'</tbody></table></div>'+
    '<fieldset><legend>Rows that are in PAT but not in this file</legend><label class="chk"><input type="radio" name="vs-mode" id="vs-m-rep" '+(L.mode==='replace'?'checked':'')+'> Remove them (the file replaces each sheet it contains)</label><label class="chk"><input type="radio" name="vs-mode" id="vs-m-ups" '+(L.mode==='upsert'?'checked':'')+'> Keep them (the file only adds and updates rows)</label></fieldset>'+
    (ex.length?'<h5 style="margin:12px 0 4px;font-size:13px">Examples</h5>'+ex.map(e=>{const o=e.o;if(o.vendor===undefined)return '<div class="ln"><b>FX '+esc(o.cur)+'</b><span class="a">'+esc(e.a.rate)+' → '+esc(o.rate)+'</span></div>';const w=[o.vendor,o.geo,o.prod,o.svc,o.hours].filter(x=>x&&x!=='All').join(' · ');
      return '<div class="ln"><b>'+(e.t==='add'?'<span class="plus">New</span> ':e.t==='del'?'<span class="minus">Removed</span> ':'<span class="chg">Changed</span> ')+esc(w)+'</b><span class="a">'+(e.t==='chg'&&e.cols.includes('rate')?esc(money(e.a.rate,e.a.cur))+' → ':'')+esc(money(o.rate,o.cur))+'</span>'+(e.t==='chg'?'<span class="d">'+esc(e.cols.join(', '))+'</span>':'')+'</div>'}).join(''):'')+
    '<h5 style="margin:12px 0 0;font-size:13px">Checks</h5><div class="iss">'+(issues.length?issues.map(i=>'<div class="'+i.lvl+'">'+(i.lvl==='err'?'Error':'Check')+' · '+esc(i.sheet)+(i.row?' row '+i.row:'')+': '+esc(i.msg)+'</div>').join(''):'<div class="plus">No problems found</div>')+'</div>'+
    '<div class="acts"><button type="button" class="btn g" data-act="apply" '+(errs.length?'disabled':'')+'>'+(errs.length?'Fix '+errs.length+' error'+(errs.length>1?'s':'')+' first':'Apply this rate card for everyone')+'</button><button type="button" class="btn" data-act="cancel">Cancel</button></div>'}
async function applyImport(){
  if(!VS.pend||!canRates())return;if(VS.pend.issues.some(i=>i.lvl==='err'))return;if(!ok()){msg('Not connected to the database','er');return}
  const next=VS.pend.next;delete next.fxAuto;delete next.fxOver;msg('Saving the rate card for everyone…','in');
  try{const txt=JSON.stringify(RC.packModel(next)),z=await zipB64(txt);const blob=z?new Blob([Uint8Array.from(atob(z),ch=>ch.charCodeAt(0))],{type:'application/gzip'}):new Blob([txt],{type:'application/json'});
    const as=await claude.use('assets');if(!as)throw new Error('uploads are not available right now');const r=await as.upload(new File([blob],'vendor_rate_card.json'+(z?'.gz':''),{type:z?'application/gzip':'application/json'}));if(!r||!r.id)throw new Error('the server did not keep the file');
    const old=VS.cfg||{},d={...old,asset:r.id,prev:old.asset||'',source:(next.meta&&next.meta.source)||'',by:SIM_USER,ts:Date.now(),rates:next.sheets.Rate_Card.length,vendors:next.sheets.Vendor_Rules.length};
    await dbq.doc('config/vendorRates').set(d);
    if(old.prev&&old.prev!==r.id){try{await as.delete(old.prev)}catch(e){}}
    VS.cfg=d;VS.m=next;VS.asset=r.id;applyFx();VS.pend=null;VS.lastImp=null;fillStatic();ratesTab();msg('Applied for everyone: '+(d.source||'the new rate card')+' ('+d.rates.toLocaleString()+' rates). The previous one is kept as a backup.','ok');draw()}
  catch(e){msg('Could not save the rate card: '+(e.message||e),'er')}}

/* another screen changed the open case (e.g. its vendor): the pop-up shows it */
let WATCH=null;function startWatch(){if(WATCH)return;WATCH=setInterval(()=>{try{if(isOpen()&&VS.cid&&$('vs-case')){const c=getCase(VS.cid);const sig=c?JSON.stringify([c.vendor,c.site,vsVisits(c).map(v=>v.k),winList(c).length]):'';if(sig!==VS.sig){const nv=VS.sig&&JSON.parse(VS.sig)[2].length!==vsVisits(c).length||VS.sig&&JSON.parse(VS.sig)[3]!==winList(c).length;VS.sig=sig;if(nv&&$('vs-visit')){visitPut();const keep=VS.vis;VS.vis=visitsFrom(c).map(v=>{const o=keep.find(x=>x.k===v.k);return o&&!v.fromCase?Object.assign(v,{z:o.z,ws:o.ws,we:o.we}):v});if(VS.vi>=VS.vis.length)VS.vi=0;$('vs-visit').innerHTML=VS.vis.map((v,i)=>'<option value="'+i+'">'+esc(v.label)+(v.rv&&v.rv.tid?' · '+esc(v.rv.tid):'')+'</option>').join('');$('vs-visit').value=String(VS.vi);$('vs-r-visit').style.display=VS.vis.length>1?'':'none';visitGet()}caseBar();draw()}}}catch(e){}},1500)}
})();
