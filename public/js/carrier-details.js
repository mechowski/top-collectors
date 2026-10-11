let carrierPendingView=null,carrierPendingRequest=0;

function carrierPendingSource(){return typeof state==='undefined'?carrierState.source:state.config.sheetUrl||'';}
async function fetchCarrierPendingPage(carrier,offset=0){
  const orders=carrierPendingState.orders[carrier]||[];
  return {date:carrierPendingState.date,updatedAt:carrierPendingState.updatedAt,carrier:CARRIERS.find(item=>item.id===carrier),total:orders.length,offset,limit:50,
    orders:orders.slice(offset,offset+50).map(order=>({code:order.code,rowCount:order.rows.length,rows:order.rows.slice(0,100)})),
    error:carrierState.error,warnings:carrierPendingState.stale?['Показана последняя сохранённая копия: Google Таблица временно недоступна.']:[]};
}
function closeCarrierPending(){
  carrierPendingView=null;carrierPendingRequest++;
  const modal=document.getElementById('carrierPendingModal');
  if(!modal)return;
  modal.classList.remove('open');
  document.getElementById('carrierPendingOrders').replaceChildren();
  document.getElementById('carrierPendingStatus').textContent='';
  document.getElementById('carrierPendingMeta').textContent='';
  document.getElementById('carrierPendingPages').hidden=true;
}
function syncCarrierPending(){
  if(carrierPendingView&&(!isAdmin()||carrierPendingView.date!==carrierToday()||carrierPendingView.source!==carrierPendingSource()))closeCarrierPending();
}
async function openCarrierPending(carrier,offset=0){
  if(!isAdmin())return;
  const selected=CARRIERS.find(item=>item.id===carrier),modal=document.getElementById('carrierPendingModal');
  if(!selected||!modal)return;
  const request=++carrierPendingRequest,view={carrier,offset,source:carrierPendingSource(),date:carrierToday()};
  carrierPendingView=view;
  const title=document.getElementById('carrierPendingTitle'),status=document.getElementById('carrierPendingStatus'),orders=document.getElementById('carrierPendingOrders'),pages=document.getElementById('carrierPendingPages');
  title.textContent=`Несобранные заказы · ${selected.name}`;
  document.getElementById('carrierPendingMeta').textContent=`${view.date} · Москва`;
  status.textContent='Загрузка заказов…';status.setAttribute('role','status');orders.replaceChildren();pages.hidden=true;modal.classList.add('open');
  try{
    const data=await fetchCarrierPendingPage(carrier,offset);
    syncCarrierPending();
    if(request!==carrierPendingRequest||carrierPendingView!==view||!modal.classList.contains('open'))return;
    if(data.date!==view.date){closeCarrierPending();return;}
    const updated=data.updatedAt?` · Обновлено в ${new Date(data.updatedAt).toLocaleTimeString('ru-RU',{timeZone:'Europe/Moscow',hour:'2-digit',minute:'2-digit'})}`:'';
    document.getElementById('carrierPendingMeta').textContent=`${data.date} · Москва${updated}`;
    if(data.error){status.textContent=data.error;status.setAttribute('role','alert');return;}
    status.textContent=[data.total?`Осталось заказов: ${data.total}. Заказ готов, когда все его строки имеют статус «Собран».`:'Все заказы собраны или на сегодня нет заказов.',...(data.warnings||[])].join(' ');
    orders.innerHTML=data.orders.map(order=>`<article class="carrier-pending-order"><h3>Заказ ${esc(order.code)}</h3><p class="carrier-pending-row-count">Несобранных строк: ${order.rowCount}</p><ul>${order.rows.map(row=>`<li><span class="carrier-pending-status">${esc(row.status||'Статус не указан')}</span><span>${esc(row.collector&&row.collector!=='-'?row.collector:'Сборщик не назначен')}</span></li>`).join('')}</ul>${order.rowCount>order.rows.length?`<p class="hint">Показаны первые ${order.rows.length} из ${order.rowCount} несобранных строк.</p>`:''}</article>`).join('');
    pages.hidden=data.total<=data.limit;
    document.getElementById('carrierPendingPageLabel').textContent=data.orders.length?`${data.offset+1}–${data.offset+data.orders.length} из ${data.total}`:'На этой странице нет заказов';
    const previous=document.getElementById('carrierPendingPrevious'),next=document.getElementById('carrierPendingNext');
    previous.disabled=data.offset===0;next.disabled=data.offset+data.limit>=data.total;
    previous.onclick=()=>openCarrierPending(carrier,Math.max(0,data.offset-data.limit));
    next.onclick=()=>openCarrierPending(carrier,data.offset+data.limit);
  }catch(error){
    syncCarrierPending();
    if(request!==carrierPendingRequest||carrierPendingView!==view||!modal.classList.contains('open'))return;
    status.textContent='Не удалось загрузить заказы: '+error.message;status.setAttribute('role','alert');
  }
}
document.addEventListener('DOMContentLoaded',()=>{
  const modal=document.getElementById('carrierPendingModal');if(!modal)return;
  document.getElementById('carrierPendingClose').onclick=closeCarrierPending;
  modal.addEventListener('click',event=>{if(event.target===modal)closeCarrierPending();});
  new MutationObserver(()=>{if(!modal.classList.contains('open')&&carrierPendingView)closeCarrierPending();}).observe(modal,{attributes:true,attributeFilter:['class']});
  document.addEventListener('dashboard-updated',()=>{
    syncCarrierPending();
    if(carrierPendingView&&!state.busy&&modal.classList.contains('open'))openCarrierPending(carrierPendingView.carrier,carrierPendingView.offset);
  });
  window.addEventListener('hashchange',()=>{if(location.hash!=='#collectors')closeCarrierPending();});
  window.addEventListener('pagehide',closeCarrierPending);
});
