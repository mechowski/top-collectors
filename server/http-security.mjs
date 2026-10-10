import {isIP} from 'node:net';

function address(value) {
 if(typeof value!=='string'||value.includes('%'))return null;
 const family=isIP(value);
 if(family===4)return {family,bits:32,value:value.split('.').reduce((total,part)=>(total<<8n)+BigInt(part),0n),text:value};
 if(family!==6)return null;
 let text=value.toLowerCase();
 // Node represents IPv4 peers as mapped IPv6 addresses on dual-stack sockets.
 const mapped=text.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
 if(mapped)return {...address(mapped[1]),mapped:true};
 if(text.includes('.')){
  const last=text.lastIndexOf(':');
  const ipv4=address(text.slice(last+1));
  text=text.slice(0,last)+':'+(ipv4.value>>16n).toString(16)+':'+(ipv4.value&65535n).toString(16);
 }
 const [left,right]=text.split('::'),head=left?left.split(':'):[],tail=right?right.split(':'):[];
 const groups=text.includes('::')?[...head,...Array(8-head.length-tail.length).fill('0'),...tail]:head;
 const number=groups.reduce((total,part)=>(total<<16n)+BigInt('0x'+part),0n);
 if(number>>32n===65535n){const ipv4=[24n,16n,8n,0n].map(shift=>Number(number>>shift&255n)).join('.');return {...address(ipv4),mapped:true};}
 return {family,bits:128,value:number,text:groups.map(part=>parseInt(part,16).toString(16)).join(':')};
}

export function trustedProxyMatcher(cidrs=[]) {
 if(!Array.isArray(cidrs))throw new TypeError('TRUSTED_PROXY_CIDRS must be an array');
 const networks=cidrs.map(cidr=>{
  if(typeof cidr!=='string')throw new TypeError('Invalid TRUSTED_PROXY_CIDRS entry');
  const pieces=cidr.split('/'),ip=address(pieces[0]);
  if(!ip||pieces.length>2||pieces.length===2&&!/^\d+$/.test(pieces[1]))throw new Error('Invalid TRUSTED_PROXY_CIDRS entry');
  let prefix=pieces.length===2?Number(pieces[1]):ip.bits;
  if(ip.mapped&&pieces.length===2)prefix-=96;
  if(!Number.isInteger(prefix)||prefix<0||prefix>ip.bits)throw new Error('Invalid TRUSTED_PROXY_CIDRS prefix');
  // Trust must be bounded to an explicit proxy network, never every internet peer.
  if(prefix===0)throw new Error('TRUSTED_PROXY_CIDRS cannot trust all addresses');
  const shift=BigInt(ip.bits-prefix);
  return {family:ip.family,shift,network:ip.value>>shift};
 });
 return value=>{
  const ip=address(value);
  return Boolean(ip&&networks.some(network=>network.family===ip.family&&ip.value>>network.shift===network.network));
 };
}

export function clientAddress(req,isTrustedProxy=()=>false) {
 const remote=req.socket?.remoteAddress||'',peer=address(remote);
 const forwarded=req.headers?.['x-forwarded-for'];
 // The supplied Caddy config replaces this header. A chain or malformed value
 // is ignored rather than letting the caller choose a different limiter key.
 if(peer&&isTrustedProxy(remote)&&typeof forwarded==='string'){
  const client=address(forwarded.trim());
  if(client)return client.text;
 }
 return peer?.text||'unknown';
}

export class WindowLimiter {
 constructor({limit,windowMs,maxEntries=4096,clock=Date.now}) {
  for(const value of [limit,windowMs,maxEntries])if(!Number.isSafeInteger(value)||value<1)throw new RangeError('Invalid request limiter configuration');
  this.limit=limit;this.windowMs=windowMs;this.maxEntries=maxEntries;this.clock=clock;this.entries=new Map();
 }
 consume(key) {
  const now=this.clock();let entry=this.entries.get(key);
  if(entry&&entry.until<=now){this.entries.delete(key);entry=null;}
  if(!entry){
   if(this.entries.size>=this.maxEntries)this.cleanup(now);
   if(this.entries.size>=this.maxEntries)return Math.max(1,Math.ceil(this.windowMs/1000));
   entry={count:0,until:now+this.windowMs};this.entries.set(key,entry);
  }
  if(++entry.count>this.limit)return Math.max(1,Math.ceil((entry.until-now)/1000));
  return 0;
 }
 clear(key){this.entries.delete(key);}
 cleanup(now=this.clock()){for(const [key,entry] of this.entries)if(entry.until<=now)this.entries.delete(key);}
}

const MONTHS=['Январь','Февраль','Март','Апрель','Май','Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь'];
export function publicCsvRequest({id,config,sheet,query,year,sourceId}) {
 if(query)return false;
 const im=config.sheetUrl&&sourceId(config.sheetUrl),wholesale=config.wholesaleSheetUrl&&sourceId(config.wholesaleSheetUrl);
 if(id===wholesale&&MONTHS.some(month=>sheet==='Путевой лист '+month))return true;
 if(id!==im)return false;
 const match=/^(\d{2})\.(\d{2})\.(\d{4})$/.exec(sheet);
 if(!match||Number(match[3])!==year)return false;
 const day=Number(match[1]),month=Number(match[2]),date=new Date(Date.UTC(year,month-1,day));
 return date.getUTCFullYear()===year&&date.getUTCMonth()===month-1&&date.getUTCDate()===day;
}
