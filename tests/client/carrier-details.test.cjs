const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {parseHTML}=require('linkedom');
const {document,window}=parseHTML(fs.readFileSync('public/index.html','utf8'));
let admin=true,day='08.10.2026';
const state={config:{sheetUrl:'im'},busy:false};
const ctx=vm.createContext({document,window,location:{hash:'#collectors'},Date,Intl,state,
  MutationObserver:window.MutationObserver,isAdmin:()=>admin,carrierToday:()=>day,
  carrierState:{source:'im',error:''},carrierPendingState:{orders:{}},
  CARRIERS:[{id:'yandex',name:'Яндекс'},{id:'cdek',name:'СДЭК'}],
  esc:value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]))
});
const run=code=>vm.runInContext(code,ctx),el=id=>document.getElementById(id);
vm.runInContext(fs.readFileSync('public/js/carrier-details.js','utf8'),ctx);
document.dispatchEvent(new window.Event('DOMContentLoaded'));
const data={date:day,updatedAt:Date.now(),carrier:{id:'yandex',name:'Яндекс'},total:1,offset:0,limit:50,error:'',warnings:[],
  orders:[{code:'<img src=x onerror=alert(1)>',rowCount:2,rows:[{status:'',collector:''},{status:'<script>status</script>',collector:'<b>collector</b>'}]}]};
const flush=async()=>{for(let i=0;i<5;i++)await Promise.resolve();};
async function pendingRequest(){
  const gate=Promise.withResolvers();ctx.gate=gate;
  run('fetchCarrierPendingPage=()=>gate.promise');
  const job=run("openCarrierPending('yandex')");
  await flush();assert(el('carrierPendingModal').classList.contains('open'));
  return {gate,job};
}
(async()=>{
  ctx.payload=data;run('fetchCarrierPendingPage=async()=>payload');
  await run("openCarrierPending('yandex')");
  assert(el('carrierPendingModal').classList.contains('open'));
  assert.equal(el('carrierPendingOrders').querySelectorAll('article').length,1);
  assert.equal(el('carrierPendingOrders').querySelectorAll('li').length,2);
  assert.equal(el('carrierPendingOrders').querySelectorAll('img,script,b').length,0,'source cells are text, never executable markup');
  assert(el('carrierPendingOrders').textContent.includes(data.orders[0].code));
  assert(el('carrierPendingOrders').textContent.includes('Статус не указан'));
  assert(el('carrierPendingOrders').textContent.includes('Сборщик не назначен'));
  assert(el('carrierPendingPages').hidden);

  const first=await pendingRequest();
  run('closeCarrierPending()');first.gate.resolve(data);await first.job;
  assert(!el('carrierPendingModal').classList.contains('open'));
  assert.equal(el('carrierPendingOrders').textContent,'','late response after closing cannot restore private content');
  const loggedOut=await pendingRequest();
  admin=false;run('syncCarrierPending()');loggedOut.gate.resolve(data);await loggedOut.job;
  assert.equal(el('carrierPendingOrders').textContent,'','late response after logout is discarded');
  assert.equal(run('carrierPendingView'),null);admin=true;

  const sourceChanged=await pendingRequest();
  state.config.sheetUrl='new-source';sourceChanged.gate.resolve(data);await sourceChanged.job;
  assert.equal(run('carrierPendingView'),null,'source changes dismiss stale details');state.config.sheetUrl='im';
  const dayChanged=await pendingRequest();
  day='09.10.2026';dayChanged.gate.resolve(data);await dayChanged.job;
  assert.equal(run('carrierPendingView'),null,'Moscow midnight dismisses yesterday\'s details');day=data.date;

  const old=await pendingRequest();
  ctx.payload={...data,carrier:{id:'cdek',name:'СДЭК'},orders:[{code:'CDEK',rowCount:1,rows:[{status:'Ждем',collector:'Анна'}]}]};
  run('fetchCarrierPendingPage=async()=>payload');await run("openCarrierPending('cdek')");
  old.gate.resolve(data);await old.job;
  assert(el('carrierPendingOrders').textContent.includes('CDEK'));
  assert(!el('carrierPendingOrders').textContent.includes('<img'),'a late prior-carrier response cannot overwrite the selected carrier');

  ctx.payload={...data,orders:[],total:0,warnings:['Устаревшая копия']};
  await run("openCarrierPending('yandex')");
  assert(el('carrierPendingStatus').textContent.includes('Все заказы собраны'));
  assert(el('carrierPendingStatus').textContent.includes('Устаревшая копия'));
  ctx.payload={...data,error:'Лист недоступен',orders:[]};await run("openCarrierPending('yandex')");
  assert.equal(el('carrierPendingStatus').getAttribute('role'),'alert');
  assert.equal(el('carrierPendingStatus').textContent,'Лист недоступен');
  run('closeCarrierPending()');assert.equal(el('carrierPendingMeta').textContent,'');
  assert.equal(el('carrierPendingStatus').textContent,'');
  console.log('PASS: safe order rendering, blank statuses/assignees, errors/stale copy and late responses after close/logout/source/day/carrier changes');
})().catch(error=>{console.error(error);process.exitCode=1;});
