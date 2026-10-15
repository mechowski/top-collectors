import {createHash} from 'node:crypto';

export function loadBitrixConfig(env=process.env) {
 if(env.BITRIX_ENABLED!=='true') {
  if(env.BITRIX_ENABLED&&!['false','0'].includes(env.BITRIX_ENABLED))throw Error('BITRIX_ENABLED должен быть true или false.');
  return Object.freeze({enabled:false});
 }
 const portal=String(env.BITRIX_PORTAL||'');
 let url;try{url=new URL(portal);}catch{throw Error('Задайте BITRIX_PORTAL как HTTPS-адрес портала.');}
 if(url.origin!==portal||url.protocol!=='https:'||url.username||url.password||url.port||!/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(url.hostname)||/\.(?:local|localhost|internal)$/.test(url.hostname))throw Error('BITRIX_PORTAL должен быть адресом облачного Битрикс24 без пути и завершающего слеша.');
 const clientId=String(env.BITRIX_CLIENT_ID||''),secret=String(env.BITRIX_CLIENT_SECRET||'');
 if(!/^[a-zA-Z0-9._-]{3,200}$/.test(clientId)||secret.length<16||secret.length>256)throw Error('Не настроены BITRIX_CLIENT_ID / BITRIX_CLIENT_SECRET.');
 const text=String(env.BITRIX_ADMIN_IDS||'');
 if(text&&!/^\d+(?:\s*,\s*\d+)*$/.test(text))throw Error('BITRIX_ADMIN_IDS должен содержать ID сотрудников через запятую.');
 const adminIds=Object.freeze(text?text.split(',').map(id=>String(BigInt(id.trim()))):[]);
 if(adminIds.some(id=>id==='0'))throw Error('ID сотрудника должен быть положительным.');
 return Object.freeze({enabled:true,portal,domain:url.hostname,clientId,adminIds,keyHash:createHash('sha256').update(JSON.stringify([clientId,secret])).digest('hex')});
}
