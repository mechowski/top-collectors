// Loaded only by the local server. Hosted static version keeps its existing behaviour.
let serverAdmin=false;
state.serverBootstrapStatus='loading';
let bootstrapJob=null,bootstrapError='';
const localStaleSheets=new Set();
const localRequest=(path,options)=>window.ButyBitrix?window.ButyBitrix.request(path,options):fetch(path,options);
async function localApi(path,options={}){const response=await localRequest(path,{...options,headers:{'Content-Type':'application/json',...options.headers}});const data=await response.json();if(!response.ok){const error=new Error(data.error||'Ошибка сервера');error.status=response.status;throw error;}return data;}
$('refreshSec').innerHTML='<option value="60">60 секунд</option><option value="120">2 минуты</option><option value="300">5 минут</option>';
$('adminLoginHint').textContent='Введите пароль администратора, заданный при настройке сервера.';
if(window.ButyBitrix){
 $('adminLoginHint').textContent='Вы вошли через Битрикс24. Изменять настройки могут только назначенные администраторы приложения.';
 $('adminPassword').closest('.field').hidden=true;$('loginBtn').hidden=true;
 $('logoutBtn').textContent='Завершить сеанс приложения';
}
$('settingsStorageHint').textContent='Обновление не чаще раза в минуту · Настройки сохраняются на сервере';
function applyServerConfig(config){
 state.config={...DEFAULT_CONFIG,...config,refreshSec:Math.max(60,Number(config?.refreshSec)||60)};
 const refresh=$('refreshSec'),value=String(state.config.refreshSec);
 if(![...refresh.options].some(option=>option.value===value)){const option=document.createElement('option');option.value=value;option.textContent=value+' секунд';refresh.append(option);}
}
function bootstrapServer(){
 if(state.serverBootstrapStatus==='ready')return Promise.resolve();
 if(bootstrapJob)return bootstrapJob;
 state.serverBootstrapStatus='loading';
 bootstrapJob=localApi('/api/bootstrap').then(data=>{
  serverAdmin=data.admin;applyServerConfig(data.config);Object.assign(weightState,{multipliers:{},columnIndex:-1,columnHeader:'',...data.weights});syncConfigInputs();updateWeightButtonVisibility();
  state.serverBootstrapStatus='ready';bootstrapError='';
 }).catch(error=>{
  state.serverBootstrapStatus='error';bootstrapError='Не удалось подключиться к серверу: '+error.message+'. Нажмите «Обновить», чтобы повторить.';
  renderConfigInfo(bootstrapError);throw error;
 }).finally(()=>{bootstrapJob=null;});
 return bootstrapJob;
}
refreshIntervalMs=()=>Math.max(60,Number(state.config.refreshSec)||60)*1000;
const fetchCalendarMonth=(year,month,type)=>localApi('/api/calendar?'+new URLSearchParams({year,month,type}));
isAdmin=()=>serverAdmin;
fetchCarrierPendingPage=async(carrier,offset=0)=>{
 try{return await localApi('/api/shipments/pending?'+new URLSearchParams({carrier,offset:String(offset)}));}
 catch(error){if(error.status===401){serverAdmin=false;renderCarriers();}throw error;}
};
fetchCsv=async(url,sheet,query='',options={})=>{const response=await localRequest('/api/csv?'+new URLSearchParams({url,sheet,query,year:String(options.year??selectedPeriod.anchor.getFullYear())}));if(!response.ok){const data=await response.json();const error=new Error(data.error);error.status=response.status;throw error;}const key=JSON.stringify([url,sheet]);if(response.headers.get('X-Smena-Stale'))localStaleSheets.add(key);else localStaleSheets.delete(key);return response.text();};
const localFetchSheet=fetchSheet,localFetchWholesale=fetchWholesaleSheet;
fetchSheet=async(name,options)=>{const result=await localFetchSheet(name,options);return localStaleSheets.has(JSON.stringify([state.config.sheetUrl,name]))?{...result,stale:true}:result;};
fetchWholesaleSheet=async(options={})=>{const result=await localFetchWholesale(options);const name=options.name||selectedWholesaleName();return localStaleSheets.has(JSON.stringify([state.config.wholesaleSheetUrl,name]))?{...result,stale:true}:result;};
loadConfig=()=>syncConfigInputs();
login=async()=>{if(window.ButyBitrix)return;try{await localApi('/api/login',{method:'POST',body:JSON.stringify({password:$('adminPassword').value})});serverAdmin=true;$('adminPassword').value='';showSettings();updateWeightButtonVisibility();renderCarriers();refreshServerStatus(true);}catch(error){$('loginError').textContent=error.message;$('loginError').style.display='block';}};
logout=async()=>{try{await localApi('/api/logout',{method:'POST'});window.ButyBitrix?.close();serverAdmin=false;closeAdmin();closeWeight();updateWeightButtonVisibility();renderCarriers();}catch(error){alert(error.message);}};
$('loginBtn').onclick=login;$('logoutBtn').onclick=logout;
const browserSaveConfig=saveConfig;
saveConfig=async()=>{
 try{
  const fbsColumn=$('fbsTypeCol')?.value;
  const config={
   ...state.config,sheetUrl:$('sheetUrl').value.trim(),wholesaleSheetUrl:$('wholesaleSheetUrl').value.trim(),
   nameCol:$('nameCol').value,statusCol:$('statusCol').value,grindCol:$('grindCol').value,
   refreshSec:Math.max(60,Number($('refreshSec').value)||60),
   wholesaleNameCol:$('wholesaleNameCol').value,wholesaleQtyCol:$('wholesaleQtyCol').value,
   columnHeaders:[...state.headers],wholesaleColumnHeaders:[...state.wholesaleHeaders],
   fbsTypeCol:Number(fbsColumn==null||fbsColumn===''?state.config.fbsTypeCol??3:fbsColumn),
   showMain:$('showMain')?.checked!==false,showWholesale:$('showWholesale')?.checked!==false,showFbs:$('showFbs')?.checked!==false
  };
  if(!config.wholesaleSheetUrl)config.wholesaleSheetUrl=config.sheetUrl;
  await localApi('/api/settings',{method:'PUT',body:JSON.stringify({config})});
  $('refreshSec').value=String(config.refreshSec);browserSaveConfig();applyServerConfig(config);
  document.dispatchEvent(new Event('config-saved'));
 }catch(error){renderConfigInfo(error.message);}
};
$('saveBtn').onclick=saveConfig;
const browserRenderConfigInfo=renderConfigInfo;
renderConfigInfo=(extra='')=>{browserRenderConfigInfo(extra);if(!extra)$('configInfo').innerHTML=$('configInfo').innerHTML.replace('Настройки сохраняются в этом браузере.','Настройки сохраняются на сервере.');};
let weightSave=Promise.resolve();
function persistServerWeights(){const weights={multipliers:{...weightState.multipliers},columnIndex:weightState.columnIndex,columnHeader:weightState.columnHeader};weightSave=weightSave.catch(()=>{}).then(()=>localApi('/api/settings',{method:'PUT',body:JSON.stringify({weights})})).catch(error=>{alert('Веса не сохранены на сервере: '+error.message);});}
const browserSaveWeights=saveWeightSettings,browserSaveColumn=saveWeightColumn;
saveWeightSettings=()=>{browserSaveWeights();persistServerWeights();};
saveWeightColumn=index=>{browserSaveColumn(index);persistServerWeights();};
let sharedArrivals=[];
let sharedArrivalCacheKey='',arrivalNextRead=0,arrivalJob=null,arrivalGeneration=0,dashboardError='',arrivalError='';
function currentArrivalKey(){return JSON.stringify([state.config.sheetUrl||'',carrierToday()]);}
function renderLocalError(){
 state.lastError=[bootstrapError,dashboardError,arrivalError].filter(Boolean).join(' ');
 const root=$('error'),markup=bootstrapError?'<p>'+esc(bootstrapError)+'</p>':state.lastError?'<details><summary>Есть проблемы с данными</summary><p>'+esc(state.lastError)+'</p></details>':'';
 root.style.display=state.lastError?'block':'none';if(root.innerHTML!==markup)root.innerHTML=markup;
}
function refreshSharedArrivals(force=false){
 const key=currentArrivalKey();
 if(sharedArrivalCacheKey!==key){sharedArrivalCacheKey=key;sharedArrivals=[];arrivalError='';arrivalNextRead=0;arrivalGeneration++;}
 if(!force&&arrivalJob?.key===key)return arrivalJob.promise;
 if(!force&&Date.now()<arrivalNextRead)return Promise.resolve();
 const generation=++arrivalGeneration,job={key};
 job.promise=localApi('/api/arrivals').then(rows=>{
  if(generation!==arrivalGeneration||key!==currentArrivalKey())return;
  sharedArrivals=rows;arrivalNextRead=Date.now()+60000;const changed=Boolean(arrivalError);arrivalError='';renderLocalError();renderCarriers();if(changed&&!state.busy)notifyDashboardUpdated(true);
 },error=>{
  if(generation===arrivalGeneration&&key===currentArrivalKey()){arrivalNextRead=Date.now()+60000;const message='Отметки приезда: '+error.message,changed=arrivalError!==message;arrivalError=message;renderLocalError();if(changed&&!state.busy)notifyDashboardUpdated(true);}
  throw error;
 }).finally(()=>{if(arrivalJob===job)arrivalJob=null;});
 arrivalJob=job;return job.promise;
}
carrierArrival=carrier=>{const row=sharedArrivals.find(row=>row.day===carrierToday()&&row.carrier===carrier.id);return row?new Date(row.arrived):null;};
const localRenderCarriers=renderCarriers;
renderCarriers=()=>{localRenderCarriers();document.querySelectorAll('#carrierCards .carrier-card').forEach((card,index)=>{const carrier=carrierState.stats?.[index];const button=card.querySelector('.carrier-arrival');if(!button||!carrier||button.dataset.serverArrival)return;button.dataset.serverArrival='true';button.onclick=async()=>{button.disabled=true;try{await localApi('/api/arrivals',{method:'PUT',body:JSON.stringify({carrier:carrier.id,day:carrierToday(),arrived:!carrierArrival(carrier)})});await refreshSharedArrivals(true);}catch(error){button.disabled=false;alert(error.message);}};});};
let dashboardTag='',dashboardSelection='',dashboardSignature='';
loadAll=async()=>{
 if(!collectorsVisible()){scheduleRefresh();return;}
 if(state.busy){state.reloadRequested=true;return;}
 if(state.timer){clearTimeout(state.timer);state.timer=null;}
 syncLivePeriod();state.busy=true;state.requestType=activePeriodType();
 const selection={live:String(selectedPeriod.live),anchor:sheetName(selectedPeriod.anchor),type:state.requestType};const key=JSON.stringify(selection);
 const previousError=state.lastError;let dataChanged=false;
 notifyDashboardUpdated(false);
 try{
  await bootstrapServer();
  await weightSave;
  refreshSharedArrivals().catch(()=>{});
  const data=await localApi('/api/dashboard?'+new URLSearchParams({...selection,etag:state.dashboard&&key===dashboardSelection?dashboardTag:''}));
  renderPeriodsLabels();
  if(data.unchanged){dashboardError='';state.lastLoadedAt=data.updatedAt;}
  if(!data.unchanged){
   const signature=JSON.stringify(data.dashboard);dataChanged=signature!==dashboardSignature||key!==dashboardSelection||!state.dashboard;dashboardSignature=signature;
   if(dataChanged)state.dashboard=data.dashboard;state.loadedPeriod=selectedPeriod.live?'all':state.requestType;state.displaySelectionKey=sheetName(selectedPeriod.anchor)+':'+(selectedPeriod.live?'all':state.requestType);
   dashboardError=data.errors.join(' ');state.lastLoadedAt=data.updatedAt;
   applyServerConfig(data.settings.config);Object.assign(weightState,data.settings.weights||{});
   state.headers=data.headers;state.wholesaleHeaders=data.wholesaleHeaders;rememberWeightPositions(data.positions);
   carrierState.date=data.carriers.date;carrierState.stats=data.carriers.stats;carrierState.error=data.carriers.error;carrierState.source=state.config.sheetUrl;
   Object.assign(wholesaleProgressState,data.wholesaleProgress);
   if(dataChanged){renderMainData(data.dashboard.main);renderQuantityData(data.dashboard);renderOverallStats(data.dashboard.overall);}
   if(typeof noteMainDates==='function')noteMainDates(data.available?.main||[]);
   dashboardTag=data.etag;dashboardSelection=key;
   if(sharedArrivalCacheKey!==currentArrivalKey())refreshSharedArrivals().catch(()=>{});
  }
  renderCarriers();
  renderLocalError();
 }catch(error){if(state.serverBootstrapStatus==='ready')dashboardError='Обновить не удалось: '+error.message;renderLocalError();}
 finally{state.busy=false;state.requestType=null;notifyDashboardUpdated(dataChanged||state.lastError!==previousError);if(state.reloadRequested){state.reloadRequested=false;queueMicrotask(loadAll);}else scheduleRefresh();}
};
let serverStatusAt=0,serverStatusJob;
function refreshServerStatus(force=false){
 if(!isAdmin())return Promise.resolve();if(serverStatusJob)return serverStatusJob;if(!force&&Date.now()-serverStatusAt<60000)return Promise.resolve();
 serverStatusJob=localApi('/api/sync/status').then(status=>{serverStatusAt=Date.now();$('serverSyncStatus').textContent=status.errors?.length?status.errors.join(' '):status.finishedAt?'Последнее обновление: '+new Date(status.finishedAt).toLocaleString('ru-RU'):'Ожидание синхронизации';}).catch(()=>{}).finally(()=>{serverStatusJob=null;});return serverStatusJob;
}
document.addEventListener('bitrix-session-error',event=>{serverAdmin=false;closeAdmin();closeWeight();updateWeightButtonVisibility();renderCarriers();bootstrapError=event.detail;renderLocalError();});
document.addEventListener('bitrix-session-renewed',event=>{serverAdmin=event.detail.admin;bootstrapError='';updateWeightButtonVisibility();renderCarriers();renderLocalError();});
document.addEventListener('DOMContentLoaded',()=>{
 const button=$('downloadStats');button.onclick=async()=>{if(button.disabled)return;button.disabled=true;try{const params=new URLSearchParams({live:String(selectedPeriod.live),anchor:sheetName(selectedPeriod.anchor),type:activePeriodType(),scope:$('exportScope').value,category:document.body.dataset.category});const response=await localRequest('/api/export?'+params);if(!response.ok)throw new Error((await response.json()).error);const blob=await response.blob(),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='Статистика_'+sheetName(selectedPeriod.anchor)+'.xlsx';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}catch(error){$('exportNotice').hidden=false;$('exportNotice').textContent=error.message;}finally{button.disabled=false;}};
 const section=document.createElement('section');section.className='admin-section';section.innerHTML='<h3>Сервер</h3><p id="serverSyncStatus" class="hint"></p><button type="button" class="secondary" id="serverResync">Перечитать выбранный период</button><p class="hint">Обновляет данные выбранного периода. Итоги закрытых месяцев и их веса остаются зафиксированы.</p>';$('settingsView').append(section);
 $('serverResync').onclick=async()=>{const button=$('serverResync');button.disabled=true;try{await localApi('/api/sync',{method:'POST',body:JSON.stringify({live:selectedPeriod.live,anchor:sheetName(selectedPeriod.anchor),type:activePeriodType()})});dashboardTag='';await loadAll();await refreshServerStatus(true);$('serverSyncStatus').textContent='Период обновлён.';}catch(error){$('serverSyncStatus').textContent=error.message;}finally{button.disabled=false;}};
 $('adminOpen').addEventListener('click',()=>{refreshServerStatus();});
 document.addEventListener('dashboard-updated',()=>{if(!state.busy&&$('adminModal').classList.contains('open'))refreshServerStatus();});
});
(async()=>{try{await bootstrapServer();renderLocalError();notifyDashboardUpdated(true);startTimer();if(!state.busy)await loadAll();}catch{renderLocalError();notifyDashboardUpdated(true);startTimer();}})();
