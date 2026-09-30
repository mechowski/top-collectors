const CARRIERS = [{id:'yandex',name:'Яндекс',hour:16,value:'яндекс'},{id:'integral',name:'integral',hour:18,value:'integral'}];
const carrierState = {date:null,stats:null,error:'Подключите таблицу сборки ИМ.',source:''};
function carrierToday(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now).map(p=>[p.type,p.value]));
  return `${parts.day}.${parts.month}.${parts.year}`;
}
function carrierHeader(value) { return String(value??'').trim().toLowerCase().replace(/\*/g,'').replace(/ё/g,'е').replace(/\s+/g,' '); }
function calculateCarriers(sheet, config = {}) {
  const headers=sheet?.headers||[];
  const delivery=headers.findIndex(h=>carrierHeader(h)==='доставка');
  const code=headers.findIndex(h=>carrierHeader(h)==='код');
  const configured=config.statusCol!==''&&config.statusCol!=null?Number(config.statusCol):-1;
  const status=configured>=0&&configured<headers.length?configured:headers.findIndex(h=>carrierHeader(h)==='статус');
  if(delivery<0||code<0||status<0) throw new Error('Не найдены столбцы «Доставка», «Код» или «Статус».');
  return CARRIERS.map(carrier=>{
    const orders=new Map();
    for(const row of sheet.rows||[]){
      if(carrierHeader(row[delivery])!==carrier.value)continue;
      const key=String(row[code]??'').trim();
      if(!key||carrierHeader(key)==='код')continue;
      const assembled=carrierHeader(row[status])==='собран';
      orders.set(key,(orders.has(key)?orders.get(key):true)&&assembled);
    }
    const total=orders.size, assembled=[...orders.values()].filter(Boolean).length;
    return {...carrier,total,assembled,percent:total?Math.round(100*assembled/total):0};
  });
}
function updateCarrierData(sheet, config) {
  carrierState.date=carrierToday();carrierState.source=config?.sheetUrl||'';
  carrierState.stats=null;
  try{
    if(!sheet)throw new Error(config?.sheetUrl?'Лист за сегодня недоступен.':'Подключите таблицу сборки ИМ.');
    carrierState.stats=calculateCarriers(sheet,config);carrierState.error='';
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
  const root=document.getElementById('carrierCards'),admin=document.getElementById('carrierAdminRows');
  if(!root)return;
  const fresh=carrierState.date===carrierToday();
  const stats=fresh?carrierState.stats:null;
  document.getElementById('carrierDate').textContent=`${carrierToday()} · Москва`;
  root.innerHTML=stats?stats.map(c=>`<article class="carrier-card"><div class="carrier-title"><h3>${c.name}</h3><strong>${c.total?`${c.percent}%`:'—'}</strong></div><div class="carrier-track" role="progressbar" aria-label="Сборка ${c.name}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${c.percent}" aria-valuetext="${c.total?`${c.assembled} из ${c.total} заказов собраны`:'Сегодня нет заказов'}"><span style="width:${c.percent}%"></span></div><p>${c.total?`Собрано ${c.assembled} из ${c.total} заказов`:'Сегодня нет заказов'}</p><div class="carrier-timer" data-carrier-clock="${c.id}"></div><small>Контрольное время: ${c.hour}:00 МСК</small></article>`).join(''):`<div class="empty">${esc(fresh?carrierState.error:'Ожидание данных за новый день.')}</div>`;
  if(admin){
    admin.innerHTML=CARRIERS.map(c=>{const arrived=carrierArrival(c),hasData=stats?.find(s=>s.id===c.id)?.total;return `<div class="carrier-admin-row"><span>${c.name}<small>${arrived?`Отмечена в ${arrived.toLocaleTimeString('ru-RU',{timeZone:'Europe/Moscow',hour:'2-digit',minute:'2-digit'})}`:'Приезд не отмечен'}</small></span><button type="button" data-arrival="${c.id}" ${!hasData&&!arrived?'disabled':''} class="${arrived?'secondary':''}">${arrived?'Отменить отметку':'Приехала'}</button></div>`;}).join('');
    admin.querySelectorAll('[data-arrival]').forEach(button=>button.onclick=()=>{
      if(!isAdmin())return;
      const c=CARRIERS.find(c=>c.id===button.dataset.arrival);
      try{if(carrierArrival(c))localStorage.removeItem(arrivalKey(c));else{
        if(carrierState.date!==carrierToday()||!carrierState.stats?.find(s=>s.id===c.id)?.total){renderCarriers();return;}
        localStorage.setItem(arrivalKey(c),new Date().toISOString());
      }document.getElementById('carrierAdminMessage').textContent='Отметка сохранена в этом браузере.';renderCarriers();}
      catch{document.getElementById('carrierAdminMessage').textContent='Не удалось сохранить отметку. Проверьте доступность хранилища браузера.';}
    });
  }
  updateCarrierClocks();
}
function updateCarrierClocks(){
  if(carrierState.date&&carrierState.date!==carrierToday()&&carrierState.stats){carrierState.stats=null;renderCarriers();return;}
  document.querySelectorAll('[data-carrier-clock]').forEach(el=>{
    const c=CARRIERS.find(c=>c.id===el.dataset.carrierClock),arrived=carrierArrival(c),clock=carrierCountdown(c);
    el.textContent=arrived?`Приехала в ${arrived.toLocaleTimeString('ru-RU',{timeZone:'Europe/Moscow',hour:'2-digit',minute:'2-digit'})}`:clock.text;
    el.classList.toggle('arrived',Boolean(arrived));el.classList.toggle('overdue',!arrived&&clock.late);
  });
}
document.addEventListener('DOMContentLoaded',()=>{
  const block=document.createElement('section');block.className='carrier-section';block.setAttribute('aria-label','Готовность заказов по ТК');
  block.innerHTML='<div class="carrier-heading"><h2>Отгрузки сегодня</h2><span id="carrierDate"></span></div><div class="carrier-grid" id="carrierCards"></div>';
  document.querySelector('#collectorsView .page-heading').after(block);
  const admin=document.createElement('div');admin.className='admin-section';admin.innerHTML='<h3>Приезд ТК сегодня</h3><p>Отметьте фактический приезд. Таймер остановится, процент сборки продолжит обновляться.</p><div id="carrierAdminRows"></div><p id="carrierAdminMessage" class="hint" role="status">Отметки сохраняются в этом браузере. Общая серверная синхронизация пока не подключена.</p>';
  document.getElementById('settingsView').prepend(admin);
  renderCarriers();setInterval(updateCarrierClocks,1000);
  new MutationObserver(()=>{if(document.getElementById('settingsView').classList.contains('active'))renderCarriers();}).observe(document.getElementById('settingsView'),{attributes:true,attributeFilter:['class']});
  window.addEventListener('storage',()=>renderCarriers());
});
