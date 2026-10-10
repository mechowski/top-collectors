import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {createClock}=createRequire(import.meta.url)('../fixtures/clock.cjs');
const clock=createClock('2026-10-10T12:00:00Z');
const NativeDate=globalThis.Date;
globalThis.Date=clock.Date;
const {calculate,requestSelection}=await import('../../server/services/engine.mjs');
const settings={config:{sheetUrl:'im',nameCol:'0',statusCol:'1',grindCol:'2'},weights:{}};
try {
 for(const [instant,todayRows,weekDays,monthDays] of [
  ['2026-10-10T12:00:00Z',0,5,7],
  ['2026-10-11T12:00:00Z',0,5,7],
  ['2026-10-12T12:00:00Z',1,1,8]
 ]) {
  clock.now=NativeDate.parse(instant);
  const requested=[];
  const result=await calculate(settings,requestSelection({live:true}),async(url,name)=>{
   requested.push(name);
   return {body:'ФИО Сборщика,Статус,Помол,Раздел,Код\nАнна,Собран,,Кофе,'+name};
  });
  assert.deepEqual(result.errors,[]);
  assert.equal(result.dashboard.main.today.data.length,todayRows,instant);
  assert.equal(result.dashboard.main.today.loaded,todayRows,instant);
  assert.equal(result.dashboard.main.week.loaded,weekDays,instant);
  assert.equal(result.dashboard.main.month.loaded,monthDays,instant);
  assert.equal(result.dashboard.main.week.data[0].score,weekDays,instant);
  assert.equal(result.dashboard.main.month.data[0].score,monthDays,instant);
  assert.equal(result.reportOrders.periods.today.main.total,todayRows,instant);
  for(const name of requested) {
   const [day,month,year]=name.split('.').map(Number);
   const date=new NativeDate(year,month-1,day);
   assert(![0,6].includes(date.getDay()),'Live IM must not request weekend sheets: '+name);
   assert(date<=new NativeDate(clock.now),'Live IM must not request future sheets: '+name);
  }
  assert.equal(requested.length,new Set(requested).size,'Shared live periods fetch each date once');
 }
} finally {globalThis.Date=NativeDate;}
console.log('PASS: Saturday/Sunday live IM stays empty, weekday history and scores remain available, Monday resumes without future/weekend reads');
