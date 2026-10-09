import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {Jobs} from './jobs.mjs';
import {concurrencyLimit} from './limit.mjs';

// Compile existing pure browser helpers once; availability uses the same CSV
// and date rules as the calendar, without calculating scores or loading the UI.
const helpers=new vm.Script(['sheets.js','date-utils.js'].map(file=>readFileSync(new URL('../../public/js/'+file,import.meta.url),'utf8')).join('\n')+'\n;({parseCsv,dates,sheetName,isWorkday,parseDateMarker,MONTH_NAMES,moscowDate})').runInNewContext({Date,Intl});
const {parseCsv,dates,sheetName,isWorkday,parseDateMarker,MONTH_NAMES,moscowDate}=helpers;
const invalid=message=>Object.assign(Error(message),{status:400});
function integer(value,name,min,max) {
  if(!['number','string'].includes(typeof value)||!/^\d+$/.test(String(value)))throw invalid('Некорректный '+name);
  const number=Number(value);
  if(!Number.isSafeInteger(number)||number<min||number>max)throw invalid('Некорректный '+name);
  return number;
}
function columnName(value) {
  const index=Number(value)||0;
  if(!Number.isSafeInteger(index)||index<0||index>18277)throw invalid('Некорректный столбец дат путевого листа');
  let col='';for(let n=index+1;n;n=Math.floor((n-1)/26))col=String.fromCharCode(65+(n-1)%26)+col;
  return col;
}

export class CalendarService {
  constructor(readSettings,reader,{clock=Date.now,maxEntries=48,ttlMs=3600000,uncertainTtlMs=60000}={}) {
    for(const [name,value] of Object.entries({maxEntries,ttlMs,uncertainTtlMs}))if(!Number.isSafeInteger(value)||value<1)throw new RangeError('Invalid calendar '+name);
    this.readSettings=readSettings;this.reader=reader;this.clock=clock;this.maxEntries=maxEntries;this.ttlMs=ttlMs;this.uncertainTtlMs=uncertainTtlMs;
    this.cache=new Map();this.jobs=new Jobs();this.limit=concurrencyLimit(4);
  }
  async get(input={}) {
    const year=integer(input.year,'год',2000,2100),month=integer(input.month,'месяц',0,11),type=input.type||'today';
    if(!['today','week','month'].includes(type))throw invalid('Некорректный период');
    const config=(await this.readSettings()).config||{},today=moscowDate(new Date(this.clock()));
    const key=JSON.stringify([config.sheetUrl||'',config.wholesaleSheetUrl||'',config.wholesaleNameCol||'',year,month,type,sheetName(today)]);
    const remembered=this.cached(key);if(remembered)return remembered;
    return this.jobs.run(key,false,async()=>{
      const remembered=this.cached(key);if(remembered)return remembered;
      const result=await this.inspect(config,year,month,type,today);
      while(this.cache.size>=this.maxEntries)this.cache.delete(this.cache.keys().next().value);
      this.cache.set(key,{result,expires:this.clock()+(result.uncertain?this.uncertainTtlMs:this.ttlMs)});
      return result;
    });
  }
  cached(key) {
    const entry=this.cache.get(key);if(!entry)return;
    this.cache.delete(key);if(entry.expires<=this.clock())return;
    this.cache.set(key,entry);return entry.result;
  }
  async inspect(config,year,month,type,today) {
    const result={main:[],waybill:[],time:this.clock(),uncertain:false};
    const tasks=[];let blockedMain=false,blockedWaybill=false;
    const first=new Date(year,month,1),last=new Date(year,month+1,0),scanStart=new Date(first),scanEnd=new Date(last);
    if(type==='week'){scanStart.setDate(first.getDate()-(first.getDay()+6)%7);scanEnd.setDate(last.getDate()+6-(last.getDay()+6)%7);}
    const read=(url,sheet,query,sourceYear)=>this.limit(()=>this.reader(url,sheet,query,sourceYear));
    if(config.sheetUrl)for(const date of dates(scanStart,scanEnd)) {
      if(date>today||!isWorkday(date))continue;
      const name=sheetName(date);
      tasks.push(async()=>{
        if(blockedMain)return;
        try{const source=await read(config.sheetUrl,name,'select A where A is not null limit 1',date.getFullYear());if(source.stale)result.uncertain=true;if(parseCsv(source.body).length>1)result.main.push(name);}
        catch(error){result.uncertain=true;if(![400,404].includes(error.status))blockedMain=true;}
      });
    }
    if(config.wholesaleSheetUrl) {
      const months=[first,new Date(year,month+1,1),new Date(scanStart.getFullYear(),scanStart.getMonth(),1)];
      const seen=new Set(),col=columnName(config.wholesaleNameCol),end=new Date(year,month+1,7);
      for(const date of months) {
        const name='Путевой лист '+MONTH_NAMES[date.getMonth()],sourceYear=date.getFullYear(),key=sourceYear+':'+name;
        if(seen.has(key))continue;seen.add(key);
        tasks.push(async()=>{
          if(blockedWaybill)return;
          try {
            const source=await read(config.wholesaleSheetUrl,name,`select ${col} where ${col} matches '[0-9]{2}\\.[0-9]{2}\\.[0-9]{4}'`,sourceYear);
            if(source.stale)result.uncertain=true;
            for(const row of parseCsv(source.body)){const date=parseDateMarker(row[0]);if(date&&date>=scanStart&&date<=end)result.waybill.push(sheetName(date));}
          }catch(error){result.uncertain=true;if(![400,404].includes(error.status))blockedWaybill=true;}
        });
      }
    }
    let cursor=0;await Promise.all(Array.from({length:Math.min(4,tasks.length)},async()=>{while(cursor<tasks.length)await tasks[cursor++]();}));
    return result;
  }
  drain(){return this.jobs.drain();}
}
