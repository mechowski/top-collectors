const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const events=new Map(),elements={},blobs=[],downloads=[];
const element=()=>({value:'',hidden:true,textContent:'',title:'',addEventListener(type,fn){this[type]=fn;},setAttribute(){},closest(){return {after(){}}},remove(){},click(){downloads.push(this.download)}});
for(const id of ['downloadStats','exportScope','exportNotice'])elements[id]=element();elements.exportScope.value='selected';
const dashboard={main:{month:{data:[{name:'Анна',assembled:40,grinds:0,score:40,shifts:1,shiftDates:['01.10.2026']},{name:'Борис',assembled:60,grinds:0,score:60,shifts:3,shiftDates:['01.10.2026','02.10.2026','03.10.2026']}]}}};
const state={busy:false,dashboard,loadedPeriod:'all',lastError:'',lastLoadedAt:Date.now(),config:{sheetUrl:'fixture'}};
const document={body:{dataset:{period:'month',category:'main'},append(){}},getElementById:id=>elements[id],createElement:element,addEventListener(type,fn){events.set(type,fn)}};
const ctx=vm.createContext({state,document,window:{},console,TextEncoder,Blob,URL:{createObjectURL(blob){blobs.push(blob);return 'blob:report'},revokeObjectURL(){}},setTimeout:fn=>fn(),activePeriodType:()=>document.body.dataset.period,isPeriodLoaded:type=>type==='month',selectedRange:()=>({start:new Date(2026,9,1),end:new Date(2026,9,31)}),wholesalePeriod:()=>({start:new Date(2026,9,1),end:new Date(2026,9,31)}),sheetName:date=>date.toISOString().slice(0,10),norm:s=>String(s).trim().toLowerCase(),periods:{month:{}},wholesalePeriods:{month:{}},fbsPeriods:{month:{}}});
vm.runInContext(fs.readFileSync('calculations.js','utf8'),ctx);vm.runInContext(fs.readFileSync('export.js','utf8'),ctx);
(async()=>{
 assert.equal(elements.downloadStats.disabled,false);elements.downloadStats.onclick();assert.equal(blobs.length,1);assert.equal(downloads.length,1);
 const sheets=vm.runInContext('exportStatsSheets("selected","main","month")',ctx);assert.equal(sheets[0].rows[5][1],'Анна');assert.equal(sheets[0].rows[5][6].value,40);assert.equal(sheets[0].rows[6][6].value,20);
 const buffer=Buffer.from(await blobs[0].arrayBuffer());assert.equal(buffer.readUInt32LE(0),0x04034b50);
 const parts=new Map();let offset=0;while(buffer.readUInt32LE(offset)===0x04034b50){const length=buffer.readUInt32LE(offset+18),nameLength=buffer.readUInt16LE(offset+26),extra=buffer.readUInt16LE(offset+28),start=offset+30+nameLength+extra;parts.set(buffer.subarray(offset+30,offset+30+nameLength).toString(),buffer.subarray(start,start+length).toString());offset=start+length;}
 const xml=parts.get('xl/worksheets/sheet1.xml');assert(xml.includes('IF(F6&gt;0,C6/F6,0)'));assert(xml.includes('ySplit="5"'));assert(parts.has('xl/styles.xml'));
 ctx.window.bonusUnavailable=true;state.lastError='Часть данных недоступна';events.get('dashboard-updated')();assert.equal(elements.downloadStats.disabled,false);assert(elements.exportNotice.textContent.includes('неполным'));assert(vm.runInContext('exportStatsSheets("selected","main","month")[0].rows[3][0]',ctx).includes(state.lastError));elements.downloadStats.onclick();assert.equal(blobs.length,2);
 state.busy=true;events.get('dashboard-updated')();assert.equal(elements.downloadStats.disabled,true);elements.downloadStats.onclick();assert.equal(blobs.length,2);
 state.busy=false;state.dashboard=null;events.get('dashboard-updated')();assert.equal(elements.downloadStats.disabled,true);
 console.log('PASS: export download, partial report warnings, unavailable/busy guards, monthly ranking/formulas and XLSX packaging.');
})().catch(error=>{console.error(error);process.exitCode=1});
