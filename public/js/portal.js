(() => {
  const periodNames = {today:'День',week:'Неделя',month:'Месяц'};
  const categoryNames = {summary:'Общий рейтинг',main:'Сборка ИМ',wholesale:'Сборка опта',fbs:'Сборка ФБС'};
  const $id = id => document.getElementById(id);
  const employeeRoots={summary:'peopleOverall',main:'rows',wholesale:'wholesaleRows',fbs:'fbsRows'};
  const employeeRows='.people-overall-row,.row,.wholesale-row';
  const normalizeName=value=>String(value||'').trim().toLocaleLowerCase('ru-RU').replace(/ё/g,'е');
  let employeeNames=new WeakMap(),employeeFilterQueued=false,modalReturnTarget=null;
  function setRoute() {
    const route = location.hash === '#home' ? 'home' : location.hash === '#drips' ? 'drips' : 'collectors';
    $id('homeView').hidden = route !== 'home';
    $id('collectorsView').hidden = route !== 'collectors';
    $id('dripsView').hidden = route !== 'drips';
    if (route === 'drips') document.dispatchEvent(new Event('drips-opened'));
    $id('breadcrumbCurrent').textContent = route === 'home' ? 'Обзор портала' : route === 'drips' ? 'Дрипы сток' : 'Топ сборщиков';
    document.querySelectorAll('[data-route]').forEach(el => {el.classList.toggle('active',el.dataset.route===route);if(el.dataset.route===route)el.setAttribute('aria-current','page');else el.removeAttribute('aria-current');});
    document.title = route==='home' ? 'Смена — рабочий портал' : route==='drips' ? 'Дрипы сток · Смена' : 'Топ сборщиков · Смена';
  }
  function setPeriod(period) {
    if (!Object.hasOwn(periodNames,period)) throw new Error('Неизвестный период');
    document.body.dataset.period=period;
    document.dispatchEvent(new Event('period-selected'));
    document.querySelectorAll('.period-control button').forEach(el=>{const active=el.dataset.period===period;el.classList.toggle('selected',active);el.setAttribute('aria-pressed',String(active));});
    document.querySelectorAll('.overall-stats [data-result-period]').forEach(el=>{const active=el.dataset.resultPeriod===period;el.classList.toggle('is-selected',active);el.setAttribute('aria-pressed',String(active));});
  }
  function setCategory(category) {
    if (!Object.hasOwn(categoryNames,category)) throw new Error('Неизвестный раздел');
    const visibility = {main:state.config.showMain,wholesale:state.config.showWholesale,fbs:state.config.showFbs};
    if (visibility[category]===false) category='summary';
    document.body.dataset.category=category;
    document.querySelectorAll('[data-panel]').forEach(el=>el.hidden=el.dataset.panel!==category);
    document.querySelectorAll('.category-tabs button').forEach(el=>{const active=el.dataset.category===category;el.classList.toggle('selected',active);el.setAttribute('aria-pressed',String(active));el.hidden=visibility[el.dataset.category]===false;});
    filterEmployees();
    document.dispatchEvent(new Event('category-selected'));
  }
  function filterEmployees() {
    employeeFilterQueued=false;
    const query=normalizeName($id('employeeSearch').value),period=document.body.dataset.period;
    const root=$id(employeeRoots[document.body.dataset.category]+period[0].toUpperCase()+period.slice(1));
    const rows=root?.querySelectorAll(employeeRows)||[];
    let matches=0;
    rows.forEach(row=>{
      if(!employeeNames.has(row))employeeNames.set(row,normalizeName(row.querySelector('.name')?.textContent));
      const hidden=Boolean(query&&!employeeNames.get(row).includes(query));
      if(row.hidden!==hidden)row.hidden=hidden;
      if(!hidden)matches++;
    });
    const notice=$id('searchNotice'),message=matches?`Найдено: ${matches}. Расчёты и отчёт включают всех сотрудников.`:rows.length?'Сотрудники не найдены. Попробуйте другое имя.':'В выбранном периоде пока нет сотрудников.';
    notice.hidden=!query;if(notice.textContent!==message)notice.textContent=message;
  }
  function scheduleEmployeeFilter(event) {
    if(state.busy||event.dataChanged===false)return;
    employeeNames=new WeakMap();
    if(employeeFilterQueued)return;
    employeeFilterQueued=true;
    queueMicrotask(()=>{if(employeeFilterQueued)filterEmployees();});
  }
  $id('searchToggle').onclick=()=>{
    const panel=$id('employeeSearchPanel');panel.hidden=!panel.hidden;
    $id('searchToggle').setAttribute('aria-expanded',String(!panel.hidden));
    if(!panel.hidden)$id('employeeSearch').focus();
    else{$id('employeeSearch').value='';filterEmployees();}
  };
  [$id('adminOpen'),$id('weightOpen')].forEach(button=>button.addEventListener('click',()=>{
    const origin=document.activeElement;
    modalReturnTarget=origin&&origin!==document.body&&!$id('settingsMenu').contains(origin)?origin:$id('settingsMenu').querySelector('summary');
    $id('settingsMenu').open=false;
  },{capture:true}));
  $id('employeeSearch').addEventListener('input',filterEmployees);
  document.addEventListener('dashboard-updated',scheduleEmployeeFilter);
  document.addEventListener('rating-updated',scheduleEmployeeFilter);
  document.addEventListener('period-selected',filterEmployees);
  let toastTimer;
  function toast(message) {
    let el=$id('portalToast');if(!el){el=document.createElement('div');el.id='portalToast';el.className='toast';el.setAttribute('role','status');document.body.append(el);}
    el.textContent=message;el.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.hidden=true,4000);
  }
  function connectionStatus() {
    const connected=Boolean(state.config.sheetUrl||state.config.wholesaleSheetUrl);
    const initializing=state.serverBootstrapStatus&&state.serverBootstrapStatus!=='ready';
    const serverUnavailable=state.serverBootstrapStatus==='error';
    $id('connectBanner').hidden=connected||Boolean(initializing);
    $id('homeConnection').textContent=initializing?(serverUnavailable?'Нет связи с сервером':'Подключение к серверу…'):connected?'Источники настроены':'Таблицы ещё не подключены';
    const status=$id('syncStatus');status.classList.toggle('loading',state.busy);
    status.textContent=initializing?(serverUnavailable?'Сервер недоступен · нажмите «Обновить»':'Подключение к серверу…'):state.busy?'Обновление данных…':!connected?'Таблицы не подключены':state.lastError?'Обновление неполное · показаны доступные данные':state.lastLoadedAt?`Обновлено ${new Date(state.lastLoadedAt).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'})}`:'Ожидание данных';
    $id('refreshNow').disabled=state.busy;
    if(!connected){document.querySelectorAll('.overall-number').forEach(el=>el.textContent='—');document.querySelectorAll('.people-overall-stats .empty').forEach(el=>el.textContent=initializing?(serverUnavailable?'Не удалось загрузить данные с сервера. Нажмите «Обновить».':'Подключение к серверу…'):'Здесь появится рейтинг после подключения таблиц.');}
  }
  window.addEventListener('hashchange',setRoute);
  document.querySelectorAll('.period-control button').forEach(el=>el.onclick=()=>setPeriod(el.dataset.period));
  document.querySelectorAll('.category-tabs button').forEach(el=>el.onclick=()=>setCategory(el.dataset.category));
  document.querySelectorAll('.overall-stats [data-result-period]').forEach(el=>{
    el.tabIndex=0;el.setAttribute('role','button');el.setAttribute('aria-label',`Показать рейтинг: ${periodNames[el.dataset.resultPeriod]}`);
    const number=el.querySelector('.overall-number'),label=el.querySelector('.overall-label');
    number.id=el.id+'Value';label.id=el.id+'Label';el.setAttribute('aria-describedby',number.id+' '+label.id);
    el.onclick=()=>setPeriod(el.dataset.resultPeriod);el.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();setPeriod(el.dataset.resultPeriod);}};
  });
  $id('connectTable').onclick=()=> $id('adminOpen').click();
  $id('refreshNow').onclick=async()=>{if((!state.serverBootstrapStatus||state.serverBootstrapStatus==='ready')&&!state.config.sheetUrl&&!state.config.wholesaleSheetUrl){$id('adminOpen').click();return;}await loadAll();toast(state.lastError?'Часть данных недоступна. Проверьте подключение.':'Рейтинги обновлены');};
  document.addEventListener('dashboard-updated',connectionStatus);
  document.addEventListener('visibility-updated',()=>setCategory(document.body.dataset.category));
  document.addEventListener('config-saved',()=>{connectionStatus();setCategory(document.body.dataset.category);toast('Настройки сохранены');});
  $id('portalDate').textContent=new Date().toLocaleDateString('ru-RU',{day:'numeric',month:'long',year:'numeric'});
  // Make every original modal dismissible and keyboard-accessible.
  let previousFocus=null,activeModal=null;
  const modalObserver=new MutationObserver(()=>{
    const modals=[...document.querySelectorAll('.modal.open,.people-detail-modal.open')];
    const modal=modals.at(-1)||null;
    document.body.style.overflow=modal?'hidden':'';
    if(modal&&modal!==activeModal){if(!activeModal)previousFocus=modalReturnTarget||document.activeElement;modalReturnTarget=null;activeModal=modal;modal.setAttribute('role','dialog');modal.setAttribute('aria-modal','true');modal.setAttribute('aria-label',modal.querySelector('h2')?.textContent||'Настройки');modal.querySelectorAll('.close,.people-detail-close').forEach(el=>el.setAttribute('aria-label','Закрыть'));modal.querySelector('input:not([readonly]),button,select')?.focus();}
    else if(!modal&&activeModal){activeModal=null;const target=previousFocus?.isConnected&&!previousFocus.closest('[hidden]')?previousFocus:$id('settingsMenu').querySelector('summary');target?.focus();previousFocus=null;}
  });
  document.querySelectorAll('.modal,.people-detail-modal').forEach(modal=>{modalObserver.observe(modal,{attributes:true,attributeFilter:['class']});modal.addEventListener('click',e=>{if(e.target===modal)modal.classList.remove('open');});});
  document.addEventListener('keydown',e=>{
    if(!activeModal)return;
    if(e.key==='Escape')activeModal.classList.remove('open');
    if(e.key==='Tab'){
      const elements=[...activeModal.querySelectorAll('button,input,select,[tabindex="0"]')].filter(el=>!el.disabled&&el.getClientRects().length);
      if(!elements.length)return;const first=elements[0],last=elements.at(-1);
      if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}
    }
  });
  setRoute();setPeriod('today');setCategory('summary');connectionStatus();
  // Browser agents use the same navigation actions as the visible controls.
  const context=document.modelContext;
  if(context?.registerTool){
    const lifecycle=new AbortController();window.addEventListener('pagehide',()=>lifecycle.abort(),{once:true});
    try{Promise.resolve(context.registerTool({name:'navigate_collectors',title:'Открыть рейтинг сборщиков',description:'Открыть модуль и выбрать период и раздел без изменения данных.',inputSchema:{type:'object',properties:{period:{type:'string',enum:Object.keys(periodNames)},category:{type:'string',enum:Object.keys(categoryNames)}},required:['period','category'],additionalProperties:false},annotations:{readOnlyHint:false,untrustedContentHint:false},execute(input){if(!input||!Object.hasOwn(periodNames,input.period)||!Object.hasOwn(categoryNames,input.category))throw new Error('Укажите допустимые период и раздел');location.hash='collectors';setRoute();setPeriod(input.period);setCategory(input.category);return{period:document.body.dataset.period,category:document.body.dataset.category};}},{signal:lifecycle.signal})).catch(()=>{});}catch{}
  }
})();
