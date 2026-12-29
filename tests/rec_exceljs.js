// Dec 23: ExcelJS stand-in for the tests: it records everything the builder sets (values, fonts, fills, lists, colours, widths ...).
const lett=n=>{let s='';while(n>0){const m=(n-1)%26;s=String.fromCharCode(65+m)+s;n=Math.floor((n-1)/26)}return s};
class Cell{constructor(){this.value=null}}
class WS{constructor(n,o){this.name=n;this.o=o||{};this.views=(o&&o.views)||[];this.cells=new Map();this.cols=new Map();this.rows=new Map();this.merges=[];this.cf=[];this.autoFilter=null;this.pageSetup={}}
 getCell(a,b){let r,c;if(typeof a==='string'){const m=a.match(/^([A-Z]+)(\d+)$/);c=m[1].split('').reduce((s,ch)=>s*26+ch.charCodeAt(0)-64,0);r=+m[2]}else{r=a;c=b}const k=r+','+c;if(!this.cells.has(k))this.cells.set(k,new Cell());return this.cells.get(k)}
 getRow(r){if(!this.rows.has(r)){const w=this;this.rows.set(r,{height:null,getCell(c){return w.getCell(r,c)}})}return this.rows.get(r)}
 getColumn(i){if(!this.cols.has(i))this.cols.set(i,{width:null,letter:lett(i)});return this.cols.get(i)}
 mergeCells(...a){this.merges.push(a)}addConditionalFormatting(x){this.cf.push(x)}}
class WB{constructor(){this.sheets=[];const w=this;this.xlsx={writeBuffer:async()=>{const out=w.sheets.map(s=>({name:s.name,o:s.o,views:s.views,merges:s.merges,cf:s.cf,autoFilter:s.autoFilter,pageSetup:s.pageSetup,cols:[...s.cols].map(([i,c])=>[i,c.width]),rows:[...s.rows].map(([i,r])=>[i,r.height]),cells:[...s.cells].map(([k,c])=>{const [r,cc]=k.split(',').map(Number);let v=c.value;if(v instanceof Date)v={date:v.toISOString().slice(0,10)};return [r,cc,v===undefined?null:v,c.font||null,c.fill||null,c.alignment||null,c.border||null,c.numFmt||null,c.dataValidation||null]})}));return new TextEncoder().encode(JSON.stringify(out))}}}
 addWorksheet(n,o){if(n.length>31||/[*?:\\/\[\]]/.test(n))throw new Error('bad sheet name '+n);if(this.sheets.some(s=>s.name.toLowerCase()===n.toLowerCase()))throw new Error('sheet name twice '+n);const w=new WS(n,o);this.sheets.push(w);return w}}
if(typeof module!=='undefined')module.exports={Workbook:WB};if(typeof window!=='undefined')window.ExcelJS={Workbook:WB};
