const CARRIERS = [{id:'yandex',name:'Яндекс',hour:16,value:'яндекс'},{id:'integral',name:'integral',hour:18,value:'integral'},{id:'cdek',name:'СДЭК',value:'сдек'},{id:'pickup',name:'Самовывоз',value:'самовывоз'}];
const wholesaleProgressState={date:null,stats:null,error:'Подключите путевой лист.'};
const carrierState = {date:null,stats:null,error:'Подключите таблицу сборки ИМ.',source:''};
// Order details stay separate from the public readiness statistics.
const carrierPendingState = {date:null,source:'',orders:{},stale:false,updatedAt:null};
const carrierRenderSignatures=new WeakMap(),wholesaleRenderSignatures=new WeakMap(),carrierClockSignatures=new WeakMap();
let carrierClockTimer=null,carrierRenderedDay=null;
function carrierToday(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now).map(p=>[p.type,p.value]));
  return `${parts.day}.${parts.month}.${parts.year}`;
}
function carrierHeader(value) { return String(value??'').toLowerCase().replace(/\*/g,'').replace(/ё/g,'е').replace(/\s+/g,' ').trim(); }
function calculateCarriers(sheet, config = {}) {
  return calculateCarrierProgress(sheet,config).stats;
}
function calculateCarrierProgress(sheet, config = {}, includePending = false) {
  const headers=sheet?.headers||[];
  const delivery=headers.findIndex(h=>carrierHeader(h)==='доставка');
  const namedCode=headers.findIndex(h=>carrierHeader(h)==='код');
  // Some daily sheets retain the order IDs under the legacy header "]".
  // Prefer the explicit code header; never guess an ID from arbitrary numeric cells.
  const legacyCode=headers.map((h,index)=>carrierHeader(h)===']'?index:-1).filter(index=>index>=0);
  const code=namedCode>=0?namedCode:legacyCode.length===1?legacyCode[0]:-1;
  const configured=config.statusCol!==''&&config.statusCol!=null?Number(config.statusCol):-1;
  const detectedStatus=headers.findIndex(h=>carrierHeader(h)==='статус');
  const status=detectedStatus>=0?detectedStatus:configured;
  const missing=[delivery<0?'Доставка':null,code<0?'Код':null,status<0||status>=headers.length?'Статус':null].filter(Boolean);
  if(missing.length)throw new Error(`Не найден${missing.length===1?' столбец':'ы столбцы'} ${missing.map(name=>'«'+name+'»').join(', ')}. Проверьте заголовки листа ИМ.`);
  let collector=-1;
  if(includePending){
    try{collector=mappedColumn(headers,config.nameCol,config.columnHeaders,[/фио.*сбор/,/сборщик/,/^фио$/,/^фамилия$/]);}catch{}
  }
  const pending={};
  const stats=CARRIERS.map(carrier=>{
    const orders=new Map();
    for(const row of sheet.rows||[]){
      const deliveryValue=carrierHeader(row[delivery]);
      if(!(carrier.id==='cdek'?['сдек','сдэк','cdek'].includes(deliveryValue):carrier.id==='pickup'?['самовывоз','самовывозы'].includes(deliveryValue):deliveryValue===carrier.value))continue;
      const key=String(row[code]??'').trim();
      if(!key||['код',']'].includes(carrierHeader(key)))continue;
      const assembled=carrierHeader(row[status])==='собран';
      const order=orders.get(key)||{assembled:true,rows:[]};
      order.assembled=order.assembled&&assembled;
      if(includePending&&!assembled)order.rows.push({status:String(row[status]??'').trim(),collector:collector>=0?String(row[collector]??'').trim():''});
      orders.set(key,order);
    }
    const total=orders.size, assembled=[...orders.values()].filter(order=>order.assembled).length;
    if(includePending)pending[carrier.id]=[...orders].filter(([,order])=>!order.assembled).map(([code,order])=>({code,rows:order.rows}));
    return {...carrier,total,assembled,percent:total?Math.round(100*assembled/total):0};
  });
  return {stats,pending};
}
function updateCarrierData(sheet, config, failure) {
  carrierState.date=carrierToday();carrierState.source=config?.sheetUrl||'';
  carrierState.stats=null;
  Object.assign(carrierPendingState,{date:carrierState.date,source:carrierState.source,orders:{},stale:Boolean(sheet?.stale),updatedAt:Date.now()});
  try{
    if(!sheet)throw new Error(config?.sheetUrl?(failure?.message||`Лист за ${carrierState.date} недоступен.`):'Подключите таблицу сборки ИМ.');
    const progress=calculateCarrierProgress(sheet,config,true);
    carrierState.stats=progress.stats;carrierPendingState.orders=progress.pending;carrierState.error='';
  }catch(e){carrierState.error=e.message;}
  renderCarriers();
}
function arrivalKey(carrier){return `smenaArrivalV1:${carrierState.source}:${carrierToday()}:${carrier.id}`;}
function carrierArrival(carrier){
  try{const raw=localStorage.getItem(arrivalKey(carrier));if(!raw)return null;const d=new Date(raw);return Number.isFinite(d.getTime())&&carrierToday(d)===carrierToday()&&d.getTime()<=Date.now()?d:null;}catch{return null;}
}
function carrierCountdown(carrier, now=new Date()){
  const [day,month,year]=carrierToday(now).split('.');
  const target=new Date(`${year}-${month}-${day}T${String(carrier.hour).padStart(2,'0')}:00:00+03:00`);
  const diff=target-now, seconds=Math.floor(Math.abs(diff)/1000);
  const display=[Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(v=>String(v).padStart(2,'0')).join(':');
  return {late:diff<=0,text:diff>0?`До контрольного времени ${display}`:`После контрольного времени ${display}`};
}
function renderCarriers(){
  if(typeof document==='undefined'||!document.getElementById)return;
  if(typeof syncCarrierPending==='function')syncCarrierPending();
  const root=document.getElementById('carrierCards');
  if(!root)return;
  const today=carrierToday(),fresh=carrierState.date===today;
  carrierRenderedDay=today;
  const stats=fresh?carrierState.stats:null;
  const admin=typeof isAdmin==='function'&&isAdmin();
  const arrivals=stats?stats.map(c=>c.hour?carrierArrival(c)?.getTime()??null:null):[];
  const visibleStats=stats?stats.map(c=>[c.id,c.name,c.hour??null,c.total,c.assembled,c.percent]):null;
  const signature=JSON.stringify([today,carrierState.date,carrierState.source,carrierState.error,visibleStats,admin,arrivals]);
  const date=document.getElementById('carrierDate'),label=`${today} · Москва`;
  if(date&&date.textContent!==label)date.textContent=label;
  if(carrierRenderSignatures.get(root)===signature){if(typeof renderWholesaleProgress==='function')renderWholesaleProgress();updateCarrierClocks();return;}
  carrierRenderSignatures.set(root,signature);
  const progressMotion=globalThis.SmenaMotion,previousProgress=progressMotion?.captureProgress(root);
  root.innerHTML=stats?stats.map(c=>`<article class="carrier-card ${c.total&&c.percent===100?'is-complete':''}"><div class="carrier-title"><h3>${c.name}</h3><strong>${c.total?`${c.percent}%`:'—'}</strong></div><div class="carrier-track" role="progressbar" aria-label="Сборка ${c.name}" aria-valuemin="0" aria-valuemax="100" data-progress-key="${today}:${c.id}" aria-valuenow="${c.percent}" aria-valuetext="${c.total?`${c.assembled} из ${c.total} заказов собраны`:'Сегодня нет заказов'}"><span style="transform:scaleX(${c.percent/100})"></span></div><p>${c.total?`Собрано ${c.assembled} из ${c.total} заказов`:'Сегодня нет заказов'}</p>${c.hour?`<div class="carrier-timer" data-carrier-clock="${c.id}"></div><small>Контрольное время: ${c.hour}:00 МСК</small>`:''}</article>`).join(''):`<div class="empty">${esc(fresh?carrierState.error:'Ожидание данных за новый день.')}</div>`;
  progressMotion?.restoreProgress(root,previousProgress);
  if (stats && admin) {
    root.querySelectorAll('.carrier-card').forEach((card,index)=>{
      const c=stats[index],pendingButton=document.createElement('button');
      pendingButton.type='button';pendingButton.className='secondary carrier-pending';pendingButton.textContent='Несобранные заказы';pendingButton.setAttribute('aria-label',`Несобранные заказы: ${c.name}`);pendingButton.setAttribute('aria-haspopup','dialog');
      pendingButton.onclick=()=>{if(isAdmin()&&typeof openCarrierPending==='function')openCarrierPending(c.id);};card.append(pendingButton);
      if(!c.hour)return;const arrived=carrierArrival(c),button=document.createElement('button');
      button.type='button';button.className='secondary carrier-arrival';button.textContent=arrived?'Отменить отметку':'Машина приехала';button.disabled=!c.total&&!arrived;
      button.onclick=()=>{
        if(!isAdmin())return;
        try{if(carrierArrival(c))localStorage.removeItem(arrivalKey(c));else{
          if(carrierState.date!==carrierToday()||!c.total)return;
          localStorage.setItem(arrivalKey(c),new Date().toISOString());
        }renderCarriers();}catch{button.textContent='Не удалось сохранить';}
      };card.append(button);
    });
  }
  if(typeof renderWholesaleProgress==='function')renderWholesaleProgress();
  updateCarrierClocks();
}
function carrierClocksVisible(){
  if(typeof document==='undefined'||document.hidden||document.visibilityState==='hidden')return false;
  return true;
}
function updateCarrierClocks(){
  if(!carrierClocksVisible()||!document.getElementById)return;
  const today=carrierToday();
  if(carrierState.date&&carrierState.date!==today&&carrierState.stats){carrierState.stats=null;renderCarriers();return;}
  if(carrierRenderedDay!==today){renderCarriers();return;}
  const root=document.getElementById('carrierCards');if(!root?.querySelectorAll)return;
  const now=new Date();
  root.querySelectorAll('[data-carrier-clock]').forEach(el=>{
    const c=CARRIERS.find(c=>c.id===el.dataset.carrierClock);if(!c)return;
    const arrived=carrierArrival(c),clock=arrived?null:carrierCountdown(c,now);
    const text=arrived?`Приехала в ${arrived.toLocaleTimeString('ru-RU',{timeZone:'Europe/Moscow',hour:'2-digit',minute:'2-digit'})}`:clock.text;
    const signature=JSON.stringify([text,Boolean(arrived),!arrived&&clock.late]);
    if(carrierClockSignatures.get(el)===signature)return;
    carrierClockSignatures.set(el,signature);el.textContent=text;
    el.classList.toggle('arrived',Boolean(arrived));el.classList.toggle('overdue',!arrived&&clock.late);
  });
}
function stopCarrierClocks(){if(carrierClockTimer!==null){clearInterval(carrierClockTimer);carrierClockTimer=null;}}
function syncCarrierClocks(){
  if(!carrierClocksVisible()||typeof setInterval!=='function'){stopCarrierClocks();return;}
  renderCarriers();
  if(carrierClockTimer===null)carrierClockTimer=setInterval(updateCarrierClocks,1000);
}
document.addEventListener('DOMContentLoaded',()=>{
  const block=document.createElement('section');block.className='carrier-section';block.setAttribute('aria-label','Готовность заказов по ТК');
  block.innerHTML='<details class="shipments-disclosure" open><summary class="carrier-heading"><h2>Отгрузки сегодня</h2><span id="carrierDate"></span></summary><div class="carrier-grid" id="carrierCards"></div><div id="wholesaleProgress"></div></details>';
  document.getElementById('dashboardTools').append(block);
  const mobile=window.matchMedia?.('(max-width:1100px)');
  if(mobile){const disclosure=block.querySelector('details');const adapt=()=>{disclosure.open=!mobile.matches;};adapt();mobile.addEventListener('change',adapt);window.addEventListener('pagehide',()=>mobile.removeEventListener('change',adapt),{once:true});}
  renderCarriers();syncCarrierClocks();
  document.addEventListener('visibilitychange',syncCarrierClocks);
  window.addEventListener('hashchange',syncCarrierClocks);
  window.addEventListener('pagehide',stopCarrierClocks);
  window.addEventListener('pageshow',syncCarrierClocks);
  new MutationObserver(()=>{if(document.getElementById('settingsView').classList.contains('active'))renderCarriers();}).observe(document.getElementById('settingsView'),{attributes:true,attributeFilter:['class']});
  window.addEventListener('storage',()=>renderCarriers());
});


function updateWholesaleProgress(parts,target){
  wholesaleProgressState.date=carrierToday();wholesaleProgressState.stats=null;
  try{
    const parsed=[];let statusFound=false;
    for(const part of parts){
      const headers=part.sheet.headers,si=headers.findIndex(h=>carrierHeader(h)==='статус');
      if(si<0)continue;statusFound=true;
      const columns=resolveWholesaleColumns(headers),code=headers.findIndex(h=>/^(код|номер заказа|заказ|№ заказа|номер)$/.test(carrierHeader(h)));
      const clientColumns=wholesaleClientColumns(headers,columns,si,code);
      let date=null;const progress=[];
      for(let i=0;i<part.sheet.rows.length;i++){
        const row=part.sheet.rows[i],quantity=parseQty(row[columns.qtyIndex]);
        const rawId=code>=0?wholesaleProgressValue(row[code]):'';
        const id=rawId&&!parseDateMarker(rawId)&&carrierHeader(rawId)!==carrierHeader(headers[code])?rawId:'';
        const hasClient=clientColumns.some(index=>wholesaleClientValue(row[index],headers[index]));
        const employee=wholesaleProgressValue(row[columns.nameIndex]),status=carrierHeader(row[si]);
        const hasEmployee=employee&&!parseDateMarker(employee)&&carrierHeader(employee)!==carrierHeader(headers[columns.nameIndex]);
        const hasStatus=status&&status!==carrierHeader(headers[si]);
        // A date inside an order is not a new day divider, even before quantity
        // or the collector has been entered.
        const marker=!id&&!hasClient&&!hasStatus&&!hasEmployee&&quantity<=0?row.map(parseDateMarker).find(Boolean):null;
        const nameMarker=!id&&!hasClient&&!hasStatus?parseDateMarker(row[columns.nameIndex]):null;
        if(marker||nameMarker){date=marker||nameMarker;continue;}if(!date||sheetName(date)!==sheetName(target))continue;
        if(isFbsType(row[columns.typeIndex]))continue;
        // Client-only orders already belong to the shipment. Assembly fields
        // affect readiness, not whether an order exists. FBS stays separate.
        if(!id&&quantity<=0&&!hasClient)continue;
        progress.push({date:new Date(date),key:id?'id:'+id:'row:'+i,assembled:status==='собран'});
      }
      parsed.push({name:part.name,progress});
    }
    if(!parts.some(p=>p.name===`Путевой лист ${MONTH_NAMES[target.getMonth()]}`)&&!parsed.some(p=>p.progress.length))throw Error('Путевой лист текущего рабочего периода недоступен.');
    if(!statusFound)throw Error('Для прогресса нужен столбец «Статус» в путевом листе.');
    const orders=new Map();for(const row of mergeWaybillRows(parsed,'progress'))orders.set(row.key,(orders.has(row.key)?orders.get(row.key):true)&&row.assembled);
    const total=orders.size,assembled=[...orders.values()].filter(Boolean).length;
    wholesaleProgressState.stats={total,assembled,percent:total?Math.round(100*assembled/total):0,target:sheetName(target)};wholesaleProgressState.error='';
  }catch(error){wholesaleProgressState.error=error.message;}renderWholesaleProgress();
}
function wholesaleProgressValue(value){
  const text=String(value??'').trim(),key=carrierHeader(text);
  if(!key||/^[-—–]+$/.test(key)||/^(нет данных|н\/д|n\/a|null)$/.test(key))return '';
  if(/^#(?:ref!|n\/a|value!|div\/0!|name\?|num!|null!|error!|spill!|calc!|ссылка!|знач!|дел\/0!|имя\?|число!|н\/д|пусто!|ошибка!)$/.test(key))return '';
  return text;
}
function wholesaleClientColumns(headers,columns,statusIndex,codeIndex){
  const used=new Set([columns.nameIndex,columns.qtyIndex,columns.typeIndex,statusIndex,codeIndex]);
  const indices=headers.map((header,index)=>{
    const key=carrierHeader(header);
    return /(?:^|[\s(/])(?:клиент|получател|грузополучател|покупател|заказчик|контрагент)/.test(key)||/^(?:наименование|название|самовывоз)$/.test(key)?index:-1;
  });
  // The existing waybill has delivery clients in B and pickup clients in E.
  // Retain that layout when those two headers are blank or unconventional.
  if(columns.typeIndex===3&&statusIndex===5&&columns.nameIndex===6&&[7,8].includes(columns.qtyIndex))indices.push(1,4);
  return [...new Set(indices)].filter(index=>index>=0&&index<headers.length&&!used.has(index));
}
function wholesaleClientValue(value,header){
  const text=wholesaleProgressValue(value),key=carrierHeader(text);
  if(!text||!/[\p{L}]/u.test(text)||key===carrierHeader(header))return false;
  if(/^(?:клиент|получатель|грузополучатель|покупатель|заказчик|контрагент|наименование|название|самовывоз|итого|всего)$/.test(key))return false;
  if(/^заявка\s+на\s+поставку(?:\s|[№:#-]|$)/.test(key))return false;
  if(/^(?:время\s+отгрузки|дата\s+и\s+время\s+отгрузки)(?:\s|[,:(—-]|$)/.test(key))return false;
  return !/^(?:склад|адрес(?:\s+склада)?|время|дата\s+и\s+время|комментарий|примечание|контакты?|телефон)\s*[:—-]/.test(key);
}
function renderWholesaleProgress(){
  if(typeof document==='undefined'||!document.getElementById)return;
  const root=document.getElementById('wholesaleProgress');if(!root)return;
  const today=carrierToday(),s=wholesaleProgressState.date===today?wholesaleProgressState.stats:null;
  const signature=JSON.stringify([today,wholesaleProgressState.date,wholesaleProgressState.source,s?[s.total,s.assembled,s.percent,s.target]:null,wholesaleProgressState.error]);
  if(wholesaleRenderSignatures.get(root)===signature)return;
  wholesaleRenderSignatures.set(root,signature);
  const progressMotion=globalThis.SmenaMotion,previousProgress=progressMotion?.captureProgress(root);
  root.innerHTML='<article class="carrier-card wholesale-progress-card"><div class="carrier-title"><h3>Оптовые заказы</h3><strong>'+(s&&s.total?s.percent+'%':'—')+'</strong></div>'+(s?`<div class="carrier-track" role="progressbar" aria-label="Сборка оптовых заказов" aria-valuemin="0" aria-valuemax="100" data-progress-key="${today}:wholesale:${esc(s.target)}" aria-valuenow="${s.percent}"><span style="transform:scaleX(${s.percent/100})"></span></div><p>${s.total?`Собрано ${s.assembled} из ${s.total} заказов`:'Сегодня нет заказов'}</p><small>Рабочий период: ${s.target}</small>`:`<p>${esc(wholesaleProgressState.error)}</p>` )+'</article>';
  progressMotion?.restoreProgress(root,previousProgress);
}
