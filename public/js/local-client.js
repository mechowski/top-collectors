// Loaded only by the local server. Hosted static version keeps its existing behaviour.
let serverAdmin=false;
const localStaleSheets=new Set();
async function localApi(path,options={}){const response=await fetch(path,{...options,headers:{'Content-Type':'application/json',...options.headers}});const data=await response.json();if(!response.ok)throw new Error(data.error||'Ошибка сервера');return data;}
isAdmin=()=>serverAdmin;
fetchCsv=async(url,sheet,query='')=>{const response=await fetch('/api/csv?'+new URLSearchParams({url,sheet,query,year:String(selectedPeriod.anchor.getFullYear())}));if(!response.ok){const data=await response.json();const error=new Error(data.error);error.status=response.status;throw error;}const key=JSON.stringify([url,sheet]);if(response.headers.get('X-Smena-Stale'))localStaleSheets.add(key);else localStaleSheets.delete(key);return response.text();};
const localFetchSheet=fetchSheet,localFetchWholesale=fetchWholesaleSheet;
fetchSheet=async(name,options)=>{const result=await localFetchSheet(name,options);return localStaleSheets.has(JSON.stringify([state.config.sheetUrl,name]))?{...result,stale:true}:result;};
fetchWholesaleSheet=async(options={})=>{const result=await localFetchWholesale(options);const name=options.name||selectedWholesaleName();return localStaleSheets.has(JSON.stringify([state.config.wholesaleSheetUrl,name]))?{...result,stale:true}:result;};
loadConfig=()=>syncConfigInputs();
login=async()=>{try{await localApi('/api/login',{method:'POST',body:JSON.stringify({password:$('adminPassword').value})});serverAdmin=true;$('adminPassword').value='';showSettings();updateWeightButtonVisibility();renderCarriers();}catch(error){$('loginError').textContent=error.message;$('loginError').style.display='block';}};
logout=async()=>{try{await localApi('/api/logout',{method:'POST'});serverAdmin=false;closeAdmin();closeWeight();updateWeightButtonVisibility();renderCarriers();}catch(error){alert(error.message);}};
$('loginBtn').onclick=login;$('logoutBtn').onclick=logout;
const browserSaveConfig=saveConfig;
saveConfig=async()=>{try{const config={...state.config,sheetUrl:$('sheetUrl').value.trim(),wholesaleSheetUrl:$('wholesaleSheetUrl').value.trim(),nameCol:$('nameCol').value,statusCol:$('statusCol').value,grindCol:$('grindCol').value,refreshSec:Number($('refreshSec').value)||15,wholesaleNameCol:$('wholesaleNameCol').value,wholesaleQtyCol:$('wholesaleQtyCol').value,columnHeaders:[...state.headers],wholesaleColumnHeaders:[...state.wholesaleHeaders],fbsTypeCol:3};if(!config.wholesaleSheetUrl)config.wholesaleSheetUrl=config.sheetUrl;await localApi('/api/settings',{method:'PUT',body:JSON.stringify({config})});browserSaveConfig();}catch(error){renderConfigInfo(error.message);}};
$('saveBtn').onclick=saveConfig;
const browserRenderConfigInfo=renderConfigInfo;
renderConfigInfo=(extra='')=>{browserRenderConfigInfo(extra);if(!extra)$('configInfo').innerHTML=$('configInfo').innerHTML.replace('Настройки сохраняются в этом браузере.','Настройки сохраняются на локальном сервере.');};
let weightSave=Promise.resolve();
function persistServerWeights(){const weights={multipliers:{...weightState.multipliers},columnIndex:weightState.columnIndex,columnHeader:weightState.columnHeader};weightSave=weightSave.catch(()=>{}).then(()=>localApi('/api/settings',{method:'PUT',body:JSON.stringify({weights})})).catch(error=>{alert('Веса не сохранены на сервере: '+error.message);});}
const browserSaveWeights=saveWeightSettings,browserSaveColumn=saveWeightColumn;
saveWeightSettings=()=>{browserSaveWeights();persistServerWeights();};
saveWeightColumn=index=>{browserSaveColumn(index);persistServerWeights();};
let sharedArrivals=[];
carrierArrival=carrier=>{const row=sharedArrivals.find(row=>row.day===carrierToday()&&row.carrier===carrier.id);return row?new Date(row.arrived):null;};
const localRenderCarriers=renderCarriers;
renderCarriers=()=>{localRenderCarriers();document.querySelectorAll('#carrierCards .carrier-card').forEach((card,index)=>{const carrier=carrierState.stats?.[index];const button=card.querySelector('.carrier-arrival');if(!button||!carrier)return;button.onclick=async()=>{button.disabled=true;try{await localApi('/api/arrivals',{method:'PUT',body:JSON.stringify({carrier:carrier.id,day:carrierToday(),arrived:!carrierArrival(carrier)})});sharedArrivals=await localApi('/api/arrivals');renderCarriers();}catch(error){button.disabled=false;alert(error.message);}};});};
let dashboardTag='',dashboardSelection='';
loadAll=async()=>{
 if(state.busy){state.reloadRequested=true;return;}
 if(state.timer){clearTimeout(state.timer);state.timer=null;}
 syncLivePeriod();state.busy=true;state.requestType=activePeriodType();
 const selection={live:String(selectedPeriod.live),anchor:sheetName(selectedPeriod.anchor),type:state.requestType};const key=JSON.stringify(selection);
 document.dispatchEvent(new Event('dashboard-updated'));
 try{
  await weightSave;
  sharedArrivals=await localApi('/api/arrivals');
  const data=await localApi('/api/dashboard?'+new URLSearchParams({...selection,etag:key===dashboardSelection?dashboardTag:''}));
  renderPeriodsLabels();
  if(data.unchanged){state.lastError='';state.lastLoadedAt=data.updatedAt;}
  if(!data.unchanged){
   state.dashboard=data.dashboard;state.loadedPeriod=selectedPeriod.live?'all':state.requestType;state.displaySelectionKey=sheetName(selectedPeriod.anchor)+':'+(selectedPeriod.live?'all':state.requestType);
   state.lastError=data.errors.join(' ');state.lastLoadedAt=data.updatedAt;
   state.config={...DEFAULT_CONFIG,...data.settings.config};Object.assign(weightState,data.settings.weights||{});
   state.headers=data.headers;state.wholesaleHeaders=data.wholesaleHeaders;rememberWeightPositions(data.positions);
   carrierState.date=data.carriers.date;carrierState.stats=data.carriers.stats;carrierState.error=data.carriers.error;carrierState.source=state.config.sheetUrl;
   Object.assign(wholesaleProgressState,data.wholesaleProgress);
   renderMainData(data.dashboard.main);renderQuantityData(data.dashboard);renderOverallStats(data.dashboard.overall);
   if(typeof noteMainDates==='function')noteMainDates(data.available?.main||[]);
   dashboardTag=data.etag;dashboardSelection=key;
  }
  renderCarriers();
  $('error').style.display=state.lastError?'block':'none';$('error').innerHTML=state.lastError?'<details><summary>Есть проблемы с данными · Подробнее</summary><p>'+esc(state.lastError)+'</p></details>':'';
 }catch(error){state.lastError='Обновить не удалось: '+error.message;$('error').style.display='block';$('error').textContent=state.lastError;}
 finally{state.busy=false;state.requestType=null;document.dispatchEvent(new Event('dashboard-updated'));if(state.reloadRequested){state.reloadRequested=false;queueMicrotask(loadAll);}else scheduleRefresh();}
};
document.addEventListener('DOMContentLoaded',()=>{
 const button=$('downloadStats');button.onclick=async()=>{if(button.disabled)return;button.disabled=true;try{const params=new URLSearchParams({live:String(selectedPeriod.live),anchor:sheetName(selectedPeriod.anchor),type:activePeriodType(),scope:$('exportScope').value,category:document.body.dataset.category});const response=await fetch('/api/export?'+params);if(!response.ok)throw new Error((await response.json()).error);const blob=await response.blob(),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='Статистика_'+sheetName(selectedPeriod.anchor)+'.xlsx';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}catch(error){$('exportNotice').hidden=false;$('exportNotice').textContent=error.message;}finally{button.disabled=false;}};
 const section=document.createElement('section');section.className='admin-section';section.innerHTML='<h3>Локальный сервер</h3><p id="serverSyncStatus" class="hint"></p><button type="button" class="secondary" id="serverResync">Перечитать выбранный период</button><p class="hint">Повторно читает Google Таблицы и пересчитывает архив с текущими весами.</p>';$('settingsView').append(section);
 $('serverResync').onclick=async()=>{const button=$('serverResync');button.disabled=true;try{await localApi('/api/sync',{method:'POST',body:JSON.stringify({live:selectedPeriod.live,anchor:sheetName(selectedPeriod.anchor),type:activePeriodType()})});dashboardTag='';await loadAll();$('serverSyncStatus').textContent='Период обновлён.';}catch(error){$('serverSyncStatus').textContent=error.message;}finally{button.disabled=false;}};
 document.addEventListener('dashboard-updated',async()=>{if(!isAdmin()||state.busy)return;try{const status=await localApi('/api/sync/status');$('serverSyncStatus').textContent=status.errors?.length?status.errors.join(' '):status.finishedAt?'Последнее обновление: '+new Date(status.finishedAt).toLocaleString('ru-RU'): 'Ожидание синхронизации';}catch{}});
});
(async()=>{try{const data=await localApi('/api/bootstrap');serverAdmin=data.admin;state.config={...DEFAULT_CONFIG,...data.config};Object.assign(weightState,{multipliers:{},columnIndex:-1,columnHeader:'',...data.weights});syncConfigInputs();updateWeightButtonVisibility();startTimer();await loadAll();}catch(error){renderConfigInfo('Локальный сервер: '+error.message);}})();
