// Frame sessions live only in this page's memory: no cookies or browser storage.
(()=>{
 const seed=document.getElementById('bitrix-session');if(!seed)return;
 let session=JSON.parse(seed.textContent);seed.remove();
 const transport=window.fetch.bind(window);let renewJob=null,refreshTimer,resizeTimer,sdkReady=false,closed=false;
 const identity=document.createElement('p');identity.id='bitrixIdentity';identity.className='bitrix-identity hint';identity.setAttribute('role','status');
 function display(message){identity.textContent=message||`${session.user.name} · ${session.user.admin?'Администратор':'Просмотр'}`;}
 function error(message){const value=new Error(message);value.status=401;return value;}
 function sdkAuth(){return new Promise((resolve,reject)=>{
  if(!sdkReady||!window.BX24)return reject(error('Откройте приложение заново из Битрикс24, чтобы продлить вход.'));
  const timeout=setTimeout(()=>reject(error('Не удалось продлить вход. Откройте приложение заново из Битрикс24.')),12000);
  try{window.BX24.refreshAuth(auth=>{clearTimeout(timeout);if(!auth?.access_token)return reject(error('Битрикс24 не подтвердил вход.'));resolve({domain:auth.domain,memberId:auth.member_id,accessToken:auth.access_token});});}
  catch{clearTimeout(timeout);reject(error('Не удалось продлить вход в Битрикс24.'));}
 });}
 function schedule(){clearTimeout(refreshTimer);if(!closed)refreshTimer=setTimeout(()=>renew().catch(fail),Math.max(1000,session.expiresAt-Date.now()-5*60*1000));}
 function fail(value){display(value.message);document.dispatchEvent(new CustomEvent('bitrix-session-error',{detail:value.message}));}
 function renew(){
  if(closed)return Promise.reject(error('Сеанс завершён. Откройте приложение заново из Битрикс24.'));
  if(renewJob)return renewJob;
  renewJob=(async()=>{
   const input=await sdkAuth(),response=await transport('/api/bitrix/session',{method:'POST',credentials:'omit',headers:{'Content-Type':'application/json',Authorization:'Bearer '+session.token},body:JSON.stringify(input)}),data=await response.json();
   if(!response.ok)throw error(data.error||'Не удалось продлить вход.');
   if(closed)return;session=data;display();schedule();document.dispatchEvent(new CustomEvent('bitrix-session-renewed',{detail:session.user}));
  })().finally(()=>{renewJob=null;});
  return renewJob;
 }
 async function request(path,options={}){
  const url=new URL(path,location.href);if(url.origin!==location.origin||!url.pathname.startsWith('/api/'))throw Error('Недопустимый адрес запроса приложения.');
  if(closed)throw error('Сеанс завершён. Откройте приложение заново из Битрикс24.');
  if(renewJob)await renewJob;
  if(Date.now()>=session.expiresAt-30000)await renew();
  const send=()=>transport(path,{...options,credentials:'omit',headers:{...options.headers,Authorization:'Bearer '+session.token}});
  let response=await send();
  if(response.status===401&&path!=='/api/logout'){
   // Reads may retry. A failed write is left to the user to retry explicitly.
   await renew();if(!options.method||options.method==='GET')response=await send();
  }
  return response;
 }
 function fit(){clearTimeout(resizeTimer);resizeTimer=setTimeout(()=>{if(sdkReady)try{window.BX24?.fitWindow?.();}catch{}},50);}
 document.addEventListener('dashboard-updated',fit);window.addEventListener('resize',fit);
 function close(){closed=true;clearTimeout(refreshTimer);session={user:session.user,token:'',expiresAt:0};display('Сеанс завершён. Откройте приложение заново из Битрикс24.');}
 window.ButyBitrix=Object.freeze({request,close,get user(){return session.user;}});
 display();document.querySelector('.site-header').append(identity);document.body.classList.add('bitrix-frame');
 document.addEventListener('visibilitychange',()=>{if(!document.hidden&&!closed&&Date.now()>=session.expiresAt-5*60*1000)renew().catch(fail);});
 if(window.BX24)try{window.BX24.init(()=>{sdkReady=true;window.BX24.fitWindow?.();});}catch{display('Вход выполнен. Для продления сеанса откройте приложение из Битрикс24.');}
 schedule();
})();
