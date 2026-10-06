(() => {
  'use strict';
  const $=id=>document.getElementById(id),core=DripsStock;
  const endpointKey='dripsStockEndpointV1',sourceKey='dripsStockSourceV1';
  const defaultSource='https://docs.google.com/spreadsheets/d/1grMYgcReWRa0TXhF7xTlIao08Im7lytHY-MOwvyP6pk/edit?gid=1554425948#gid=1554425948';
  let sourceUrl=defaultSource,activeSource='';
  let endpoint='',role='viewer',token='',rows=[],descending=false,busy=false,loaded=false,editing=null,generation=0;
  let frame=null,peer=null,peerOrigin='',nonce='',ready=null,readyResolve=null,readyReject=null,readyTimer=null;
  const pending=new Map();
  try{endpoint=localStorage.getItem(endpointKey)||'';sourceUrl=core.spreadsheetURL(localStorage.getItem(sourceKey)||defaultSource).url;}catch{}
  function endpointURL(value) {
    const url=new URL(value);
    if(url.protocol!=='https:'||url.hostname!=='script.google.com'||!/^\/macros\/s\/[\w-]+\/exec$/.test(url.pathname)||url.username||url.password||url.search||url.hash)throw new Error('Нужен адрес опубликованного приложения: https://script.google.com/macros/s/…/exec');
    return url;
  }
  function resetBridge() {
    generation++;clearTimeout(readyTimer);readyReject?.(new Error('Подключение изменено.'));readyResolve=null;readyReject=null;
    for(const request of pending.values()){clearTimeout(request.timer);request.reject(new Error('Подключение изменено.'));}
    pending.clear();frame?.remove();frame=null;peer=null;ready=null;
  }
  function connect() {
    if(ready)return ready;
    const url=endpointURL(endpoint);
    nonce=crypto.randomUUID();url.searchParams.set('origin',location.origin);url.searchParams.set('nonce',nonce);
    ready=new Promise((resolve,reject)=>{readyResolve=resolve;readyReject=reject;readyTimer=setTimeout(()=>{reject(new Error('Приложение склада не ответило. Проверьте адрес публикации и доступ к нему.'));ready=null;readyReject=null;readyResolve=null;frame?.remove();frame=null;},25000);});
    frame=document.createElement('iframe');frame.className='drips-bridge';frame.title='Подключение складской таблицы';frame.src=url.href;document.body.append(frame);
    return ready;
  }
  window.addEventListener('message',event=>{
    const data=event.data;
    if(!frame||!data||data.channel!=='drips-stock'||data.nonce!==nonce)return;
    let hostname;try{hostname=new URL(event.origin).hostname;}catch{return;}
    if(event.origin!=='https://script.google.com'&&!(event.origin.startsWith('https://')&&hostname.endsWith('.googleusercontent.com')))return;
    if(data.ready&&!peer){peer=event.source;peerOrigin=event.origin;clearTimeout(readyTimer);readyResolve?.();readyResolve=null;readyReject=null;return;}
    if(event.source!==peer||event.origin!==peerOrigin)return;
    const request=pending.get(data.id);if(!request)return;
    pending.delete(data.id);clearTimeout(request.timer);
    if(data.result?.ok)request.resolve(data.result);
    else{const error=new Error(data.result?.error||'Ошибка приложения склада.');error.code=data.result?.code;request.reject(error);}
  });
  async function rpc(action,body={}) {
    await connect();const id=crypto.randomUUID();
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{pending.delete(id);reject(new Error('Ответ не получен. Если вы сохраняли изменения, обновите данные перед повторной попыткой.'));},30000);
      pending.set(id,{resolve,reject,timer});peer.postMessage({channel:'drips-stock',nonce,id,action,...body},peerOrigin);
    });
  }
  function notice(message=''){$('dripsNotice').hidden=!message;$('dripsNotice').textContent=message;}
  function modal(id,open){$(id).classList.toggle('open',open);}
  function cell(tag,text){const el=document.createElement(tag);el.textContent=text;return el;}
  function fields(){return core.visibleFields(role);}
  function revoke() {
    role='viewer';token='';editing=null;modal('dripsEditModal',false);
    $('dripsEditFields').replaceChildren();$('dripsEditTitle').textContent='Изменить позицию';$('dripsEditError').textContent='';$('dripsPassword').value='';
    rows=rows.map(row=>{const safe={row:row.row,version:row.version,locked:(row.locked||[]).filter(key=>!core.fields.find(f=>f.key===key)?.private)};core.visibleFields('viewer').forEach(f=>safe[f.key]=row[f.key]);return safe;});
    updateControls();render();
  }
  function updateControls() {
    $('dripsRole').textContent={viewer:'Просмотр',user:'Сотрудник',admin:'Администратор'}[role];
    $('dripsAccount').textContent=role==='viewer'?'Войти':'Выйти';
    $('dripsRefresh').disabled=busy||!endpoint;$('dripsAccount').disabled=busy||!endpoint;$('dripsConnect').disabled=busy;$('dripsSave').disabled=busy;
    const selected=$('dripsSort').value||'name';$('dripsSort').replaceChildren(...fields().map(f=>{const option=cell('option',f.label);option.value=f.key;return option;}));
    $('dripsSort').value=fields().some(f=>f.key===selected)?selected:'name';
    $('dripsSourceLink').href=activeSource||sourceUrl;
    $('dripsSourceLink').title=activeSource?'Текущий источник данных':'Сохранённая таблица; чтение ожидает подключения скрипта';
    $('dripsDirection').textContent=descending?'↓ По убыванию':'↑ По возрастанию';
  }
  function accept(result) {
    if(!Array.isArray(result.rows)||!['viewer','user','admin'].includes(result.role))throw new Error('Неверный ответ приложения склада.');
    role=result.role;rows=result.rows;loaded=!result.loadError;
    if(result.source?.url)activeSource=core.spreadsheetURL(result.source.url).url;
    const type=$('dripsType').value;
    const types=[...new Set(rows.map(r=>r.type).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'ru'));
    const all=cell('option','Все типы');all.value='';$('dripsType').replaceChildren(all,...types.map(value=>{const option=cell('option',value);option.value=value;return option;}));
    $('dripsType').value=types.includes(type)?type:'';
    if(result.loadError)notice(result.loadError);
    $('dripsSync').textContent=result.loadError?'Не удалось прочитать источник':`Обновлено ${new Date().toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'})}`;
    updateControls();render();
  }
  function render() {
    const visible=fields(),sort=$('dripsSort').value||'name';
    const selected=core.select(rows,{query:$('dripsSearch').value,type:$('dripsType').value,sort,descending,role});
    const header=document.createElement('tr');
    visible.forEach(field=>{const th=cell('th','');th.scope='col';if(field.kind==='number')th.className='drips-numeric';th.setAttribute('aria-sort',field.key===sort?(descending?'descending':'ascending'):'none');const button=cell('button',field.label+(field.key===sort?(descending?' ↓':' ↑'):''));button.type='button';button.onclick=()=>{if($('dripsSort').value===field.key)descending=!descending;else{$('dripsSort').value=field.key;descending=false;}updateControls();render();};th.append(button);header.append(th);});
    if(role!=='viewer')header.append(cell('th','Действия'));$('dripsTableHead').replaceChildren(header);
    const body=document.createDocumentFragment();
    selected.forEach(row=>{const tr=document.createElement('tr');visible.forEach(field=>{const td=cell('td',row[field.key]===0?'0':row[field.key]||'—');if(field.kind==='number')td.className='drips-numeric';tr.append(td);});if(role!=='viewer'){const td=document.createElement('td'),button=cell('button','Изменить');button.type='button';button.className='secondary';button.disabled=busy;button.onclick=()=>edit(row);td.append(button);tr.append(td);}body.append(tr);});
    if(!selected.length){const tr=document.createElement('tr'),td=cell('td',!loaded?'Подключите таблицу, чтобы увидеть остатки.':rows.length?'Ничего не найдено. Измените поиск или тип.':'В таблице пока нет позиций.');td.colSpan=visible.length+(role==='viewer'?0:1);tr.append(td);body.append(tr);}
    $('dripsTableBody').replaceChildren(body);$('dripsResults').textContent=loaded?`Показано ${selected.length} из ${rows.length} позиций`:'Позиции склада';
    $('dripsCount').textContent=loaded?rows.length:'—';
    for(const [id,key] of [['dripsWorkshopTotal','workshopStock'],['dripsMorningTotal','morningTotal']]){
      const numbers=rows.map(row=>core.numeric(row[key]));
      // Unknown or text stock is never silently counted as zero.
      $(''+id).textContent=!loaded||numbers.some((n,i)=>n===null&&String(rows[i][key]??'').trim())?'—':numbers.reduce((sum,n)=>sum+(n??0),0).toLocaleString('ru-RU');
    }
  }
  async function refresh() {
    if(busy||!endpoint)return;busy=true;updateControls();render();notice();$('dripsSync').textContent='Обновление данных…';const current=generation;
    try{const result=await rpc('list',{token});if(current===generation)accept(result);}
    catch(error){if(error.code==='UNAUTHORIZED')revoke();notice(error.message+(loaded?' Показаны данные последней успешной загрузки.':''));$('dripsSync').textContent='Не удалось обновить';}
    finally{busy=false;updateControls();render();}
  }
  function edit(row) {
    if(busy||role==='viewer')return;editing=row;$('dripsEditTitle').textContent=row.name||'Изменить позицию';$('dripsEditError').textContent='';
    $('dripsEditFields').replaceChildren(...core.editableFields(role).map(field=>{
      const label=cell('label',field.label),input=document.createElement('input');input.name=field.key;input.type=field.kind==='date'?'date':field.kind==='number'?'number':'text';
      input.value=field.kind==='date'?core.dateInput(row[field.key]):field.kind==='number'?(core.numeric(row[field.key])??''):row[field.key]||'';
      if(field.kind==='number'){input.min='0';input.step='1';}input.maxLength=500;if(field.key==='name'||field.key==='type')input.required=true;
      input.disabled=(row.locked||[]).includes(field.key);label.append(input);
      if(input.disabled)label.append(cell('small','Рассчитывается формулой в таблице'));
      label.dataset.original=input.value;return label;
    }));modal('dripsEditModal',true);
  }
  $('dripsEditForm').addEventListener('submit',async event=>{
    event.preventDefault();if(busy||!editing||role==='viewer')return;
    const patch={};$('dripsEditFields').querySelectorAll('input').forEach(input=>{if(!input.disabled&&input.value!==input.parentElement.dataset.original)patch[input.name]=input.type==='number'&&input.value!==''?Number(input.value):input.value;});
    if(!Object.keys(patch).length){$('dripsEditError').textContent='Нет изменений для сохранения.';return;}
    busy=true;updateControls();render();$('dripsEditError').textContent='Сохранение…';
    try{const result=await rpc('update',{token,row:editing.row,version:editing.version,patch});accept(result);modal('dripsEditModal',false);editing=null;notice('Изменения сохранены в Google Таблице.');}
    catch(error){if(error.code==='UNAUTHORIZED'){revoke();notice('Сеанс завершён. Войдите снова.');}else $('dripsEditError').textContent=error.message;}
    finally{busy=false;updateControls();render();}
  });
  $('dripsConnectionForm').addEventListener('submit',async event=>{
    event.preventDefault();if(busy)return;
    let source,nextEndpoint=$('dripsEndpoint').value.trim();
    try{source=core.spreadsheetURL($('dripsSheetUrl').value);if(nextEndpoint)endpointURL(nextEndpoint);}catch(error){$('dripsConnectionError').textContent=error.message;return;}
    const sameEndpoint=nextEndpoint===endpoint;
    if(sameEndpoint&&endpoint&&activeSource&&source.url!==activeSource){
      if(role!=='admin'){$('dripsConnectionError').textContent='Для смены общего источника войдите в склад как администратор.';return;}
      busy=true;updateControls();$('dripsConnectionError').textContent='Проверка таблицы и столбцов…';
      try{const result=await rpc('configure',{token,source});accept(result);}
      catch(error){if(error.code==='UNAUTHORIZED')revoke();$('dripsConnectionError').textContent=error.message;return;}
      finally{busy=false;updateControls();render();}
    }
    sourceUrl=source.url;
    let stored=true;try{localStorage.setItem(sourceKey,sourceUrl);localStorage.setItem(endpointKey,nextEndpoint);}catch{stored=false;}
    if(!sameEndpoint){resetBridge();endpoint=nextEndpoint;activeSource='';rows=[];loaded=false;revoke();}
    modal('dripsConnectionModal',false);
    if(!endpoint){$('dripsSync').textContent='Ссылка сохранена · ожидается скрипт';notice(stored?'Ссылка на таблицу сохранена. Добавьте адрес Apps Script, когда он будет готов.':'Ссылка выбрана для текущей страницы. Браузер не разрешил сохранение настроек.');updateControls();render();return;}
    await refresh();
    if(activeSource&&sourceUrl!==activeSource)notice('Ссылка сохранена. Для применения нового источника войдите как администратор и снова сохраните подключение.');
    else if(!stored)notice('Браузер не разрешил сохранение настроек. Подключение действует до перезагрузки страницы.');
  });
  $('dripsLoginForm').addEventListener('submit',async event=>{
    event.preventDefault();if(busy)return;busy=true;updateControls();$('dripsLoginError').textContent='';const password=$('dripsPassword').value;$('dripsPassword').value='';
    try{const result=await rpc('login',{role:$('dripsLoginRole').value,password});token=result.token;accept(result);modal('dripsLoginModal',false);notice(result.loadError||'');}
    catch(error){$('dripsLoginError').textContent=error.message;}
    finally{busy=false;updateControls();render();}
  });
  $('dripsAccount').onclick=async()=>{
    if(role==='viewer'){$('dripsLoginError').textContent='';modal('dripsLoginModal',true);return;}
    const oldToken=token;revoke();notice();rpc('logout',{token:oldToken}).catch(()=>{});await refresh();
  };
  $('dripsConnect').onclick=()=>{$('dripsEndpoint').value=endpoint;$('dripsSheetUrl').value=sourceUrl;$('dripsConnectionError').textContent='';modal('dripsConnectionModal',true);};
  $('dripsRefresh').onclick=refresh;
  $('dripsSearch').addEventListener('input',render);$('dripsType').addEventListener('change',render);$('dripsSort').addEventListener('change',()=>{updateControls();render();});
  $('dripsDirection').onclick=()=>{descending=!descending;updateControls();render();};
  document.querySelectorAll('[data-drips-close]').forEach(button=>button.onclick=()=>{if(!busy)button.closest('.modal').classList.remove('open');});
  document.addEventListener('drips-opened',()=>{if(!loaded)refresh();});
  updateControls();render();
})();
