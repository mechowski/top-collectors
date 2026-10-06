(() => {
  'use strict';
  const keys=['dripsStockEndpointV1','dripsStockSourceV1','smenaThemeV1'];
  const status=document.getElementById('migrationStatus');
  try {
    if (!['localhost','127.0.0.1'].includes(location.hostname)||location.protocol!=='http:') throw Error('Перенос доступен только на локальном компьютере.');
    if (location.port==='8000') {
      const values=Object.fromEntries(keys.map(key=>[key,localStorage.getItem(key)]).filter(([,value])=>value!==null));
      location.replace('http://localhost:3000/migrate.html#'+encodeURIComponent(JSON.stringify(values)));
      return;
    }
    if(location.port!=='3000')throw Error('Откройте портал на порту 3000.');
    const fragment=location.hash.slice(1);
    history.replaceState(null,'',location.pathname);
    if(!fragment)throw Error('Для переноса откройте эту страницу на прежнем порту 8000 в том же браузере.');
    const values=JSON.parse(decodeURIComponent(fragment));
    for(const key of keys) {
      const value=values[key];
      if(typeof value!=='string'||!value||value.length>2000)continue;
      if(key==='dripsStockSourceV1')DripsStock.spreadsheetURL(value);
      if(key==='dripsStockEndpointV1'&&!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(value))throw Error('Некорректный адрес Apps Script.');
      if(key==='smenaThemeV1'&&!['light','dark'].includes(value))continue;
      if(localStorage.getItem(key)===null)localStorage.setItem(key,value);
    }
    location.replace('/#drips');
  } catch(error) {status.textContent=error.message;}
})();
