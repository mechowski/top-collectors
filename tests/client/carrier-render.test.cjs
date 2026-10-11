const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {parseHTML}=require('linkedom');
const {document,window:domWindow}=parseHTML('<html><body><div id="dashboardTools"></div><div id="settingsView"></div></body></html>');
const windowListeners=new Map(),intervals=new Map(),stored=new Map(),location={hash:'#collectors'};
let now=Date.parse('2026-10-08T12:59:00Z'),admin=false,intervalId=0;
const RealDate=Date;
class TestDate extends RealDate{constructor(...args){super(...(args.length?args:[now]));}static now(){return now;}}
const window={addEventListener(type,listener){const listeners=windowListeners.get(type)||[];listeners.push(listener);windowListeners.set(type,listeners);},matchMedia:()=>null};
const localStorage={getItem:key=>stored.get(key)??null,setItem:(key,value)=>stored.set(key,String(value)),removeItem:key=>stored.delete(key)};
const ctx=vm.createContext({document,window,location,Date:TestDate,Intl,localStorage,isAdmin:()=>admin,
 esc:value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char])),
 setInterval(callback){const id=++intervalId;intervals.set(id,callback);return id;},clearInterval:id=>intervals.delete(id),
 MutationObserver:class{observe(){}}
});
const run=source=>vm.runInContext(source,ctx);
const emitWindow=type=>(windowListeners.get(type)||[]).forEach(listener=>listener());
const tick=()=>[...intervals.values()].forEach(callback=>callback());
vm.runInContext(fs.readFileSync('public/js/carriers.js','utf8'),ctx);
document.dispatchEvent(new domWindow.Event('DOMContentLoaded'));
assert.equal(intervals.size,1,'one countdown interval is started');
run(`carrierState.date=carrierToday();carrierState.source='im';carrierState.error='';
 carrierState.stats=CARRIERS.map((carrier,index)=>({...carrier,total:index<2?2:0,assembled:index===0?1:0,percent:index===0?50:0}));
 wholesaleProgressState.date=carrierToday();wholesaleProgressState.error='';
 wholesaleProgressState.stats={total:4,assembled:1,percent:25,target:'09.10.2026'};renderCarriers();`);
const cards=document.getElementById('carrierCards'),wholesale=document.getElementById('wholesaleProgress');
let firstCard=cards.firstElementChild,wholesaleCard=wholesale.firstElementChild;
const firstClock=cards.querySelector('[data-carrier-clock="yandex"]'),clockBefore=firstClock.textContent;
run('renderCarriers();renderWholesaleProgress();');
assert.equal(cards.firstElementChild,firstCard,'same data keeps carrier DOM identity');
assert.equal(wholesale.firstElementChild,wholesaleCard,'same data keeps wholesale DOM identity');
run(`carrierState.stats=carrierState.stats.map(c=>({percent:c.percent,assembled:c.assembled,total:c.total,hour:c.hour,name:c.name,id:c.id}));
 wholesaleProgressState.stats={target:'09.10.2026',percent:25,assembled:1,total:4};renderCarriers();`);
assert.equal(cards.firstElementChild,firstCard,'equivalent stats with a different property order do not redraw');
assert.equal(wholesale.firstElementChild,wholesaleCard);
now+=1000;tick();
assert.notEqual(firstClock.textContent,clockBefore,'countdown advances separately');
assert.equal(cards.firstElementChild,firstCard);assert.equal(wholesale.firstElementChild,wholesaleCard);

run('carrierState.stats[0].assembled=2;carrierState.stats[0].percent=100;renderCarriers();');
assert.notEqual(cards.firstElementChild,firstCard,'changed readiness redraws cards');
firstCard=cards.firstElementChild;assert(firstCard.classList.contains('is-complete'));
admin=true;run('renderCarriers();');
assert.notEqual(cards.firstElementChild,firstCard,'admin access redraws controls');
assert.equal(cards.querySelectorAll('.carrier-arrival').length,2);
firstCard=cards.firstElementChild;
run('renderCarriers();');assert.equal(cards.firstElementChild,firstCard);
stored.set(run('arrivalKey(CARRIERS[0])'),new TestDate(now-60000).toISOString());
run('renderCarriers();');
assert.notEqual(cards.firstElementChild,firstCard,'arrival timestamp redraws the admin button');
assert.equal(cards.querySelector('.carrier-arrival').textContent,'Отменить отметку');
assert(cards.querySelector('[data-carrier-clock="yandex"]').textContent.startsWith('Приехала в'));
firstCard=cards.firstElementChild;
stored.set(run('arrivalKey(CARRIERS[0])'),new TestDate(now-120000).toISOString());
run('renderCarriers();');assert.notEqual(cards.firstElementChild,firstCard,'changing the actual arrival time refreshes its displayed time');
firstCard=cards.firstElementChild;
run("carrierState.source='other';renderCarriers();");
assert.notEqual(cards.firstElementChild,firstCard,'source changes reset source-specific arrival controls');
assert.equal(cards.querySelector('.carrier-arrival').textContent,'Машина приехала');
ctx.sharedArrivals=[];
run(`var originalArrival=carrierArrival;carrierArrival=carrier=>{
 const row=sharedArrivals.find(row=>row.day===carrierToday()&&row.carrier===carrier.id);
 return row?new Date(row.arrived):null;
};renderCarriers();`);
firstCard=cards.firstElementChild;
ctx.sharedArrivals.push({day:'08.10.2026',carrier:'yandex',arrived:new TestDate(now-60000).toISOString()});
run('renderCarriers();');
assert.notEqual(cards.firstElementChild,firstCard,'server-provided arrival data refreshes the cached controls');
assert.equal(cards.querySelector('.carrier-arrival').textContent,'Отменить отметку');
firstCard=cards.firstElementChild;ctx.sharedArrivals=ctx.sharedArrivals.map(row=>({...row}));
run('renderCarriers();');assert.equal(cards.firstElementChild,firstCard,'equivalent server arrival objects preserve DOM');
ctx.sharedArrivals[0].arrived=new TestDate(now-120000).toISOString();
run('renderCarriers();');assert.notEqual(cards.firstElementChild,firstCard,'server arrival timestamp is part of the signature');
run('carrierArrival=originalArrival;');
admin=false;run('renderCarriers();');assert.equal(cards.querySelectorAll('.carrier-arrival').length,0);

wholesaleCard=wholesale.firstElementChild;
run('wholesaleProgressState.stats.assembled=2;wholesaleProgressState.stats.percent=50;renderWholesaleProgress();');
assert.notEqual(wholesale.firstElementChild,wholesaleCard,'changed wholesale readiness redraws its card');
run("wholesaleProgressState.stats=null;wholesaleProgressState.error='Нет доступа';renderWholesaleProgress();");
assert(wholesale.textContent.includes('Нет доступа'));wholesaleCard=wholesale.firstElementChild;
run('renderWholesaleProgress();');assert.equal(wholesale.firstElementChild,wholesaleCard);
run("wholesaleProgressState.error='Другой источник';renderWholesaleProgress();");assert.notEqual(wholesale.firstElementChild,wholesaleCard);

const visibleClock=cards.querySelector('[data-carrier-clock="yandex"]'),beforeHidden=visibleClock.textContent;
document.hidden=true;document.dispatchEvent(new domWindow.Event('visibilitychange'));
assert.equal(intervals.size,0,'hidden document stops countdown interval');
now+=5000;run('updateCarrierClocks();');assert.equal(visibleClock.textContent,beforeHidden,'hidden countdown does not write DOM');
document.hidden=false;document.dispatchEvent(new domWindow.Event('visibilitychange'));
assert.equal(intervals.size,1);assert.notEqual(visibleClock.textContent,beforeHidden,'visibility resumes with the actual current time');
firstCard=cards.firstElementChild;
for(const route of ['#home','#drips']){
 location.hash=route;emitWindow('hashchange');assert.equal(intervals.size,1,route+' keeps the standalone statistics active');
 const before=visibleClock.textContent;now+=5000;run('updateCarrierClocks();');assert.notEqual(visibleClock.textContent,before);
 location.hash='#collectors';emitWindow('hashchange');assert.equal(intervals.size,1);
 assert.notEqual(visibleClock.textContent,before);assert.equal(cards.firstElementChild,firstCard,'returning to collectors preserves unchanged cards');
}
emitWindow('pagehide');assert.equal(intervals.size,0);
now+=5000;emitWindow('pageshow');assert.equal(intervals.size,1);
emitWindow('pageshow');assert.equal(intervals.size,1,'repeated resume events do not create extra intervals');

run(`wholesaleProgressState.date=carrierToday();wholesaleProgressState.stats={total:4,assembled:2,percent:50,target:'09.10.2026'};renderWholesaleProgress();`);
location.hash='#home';emitWindow('hashchange');
now=Date.parse('2026-10-08T21:00:00Z');
location.hash='#collectors';emitWindow('hashchange');
assert.equal(document.getElementById('carrierDate').textContent,'09.10.2026 · Москва');
assert(cards.textContent.includes('Ожидание данных за новый день.'));
assert.equal(cards.querySelectorAll('[data-carrier-clock]').length,0,'old-day clocks disappear on return');
assert.equal(run('carrierState.stats'),null,'old-day carrier data is cleared');
assert(!wholesale.textContent.includes('Собрано 2 из 4'),'old-day wholesale progress is hidden');
run(`carrierState.date=carrierToday();carrierState.stats=null;
 wholesaleProgressState.date=carrierToday();wholesaleProgressState.stats={total:4,assembled:2,percent:50,target:'12.10.2026'};renderCarriers();`);
now=Date.parse('2026-10-09T21:00:00Z');tick();
assert.equal(document.getElementById('carrierDate').textContent,'10.10.2026 · Москва','visible midnight updates even without IM carrier data');
assert(!wholesale.textContent.includes('Собрано 2 из 4'),'wholesale-only data also expires at midnight');
const replacement=document.createElement('div');replacement.id='carrierCards';cards.replaceWith(replacement);
run('renderCarriers();');assert(replacement.firstElementChild,'a replacement DOM root gets a fresh render');

// Rendering helpers also run in server calculation and minimal browser fixtures.
const headless=vm.createContext({Intl,Date:TestDate,document:{addEventListener(){},getElementById:()=>null},localStorage});
vm.runInContext(fs.readFileSync('public/js/carriers.js','utf8'),headless);
assert.doesNotThrow(()=>vm.runInContext('renderCarriers();renderWholesaleProgress();updateCarrierClocks();syncCarrierClocks();stopCarrierClocks();',headless));
console.log('PASS: unchanged carrier/wholesale DOM, readiness/admin/arrival changes, independent clocks, hidden routes, resume and Moscow day rollover');
