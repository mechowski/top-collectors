import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {calculate,requestSelection} from '../../server/services/engine.mjs';
import {concurrencyLimit} from '../../server/services/limit.mjs';
const run=concurrencyLimit(4);let active=0,peak=0;await Promise.all(Array.from({length:40},()=>run(async()=>{peak=Math.max(peak,++active);await new Promise(resolve=>setTimeout(resolve,1));active--;})));assert.equal(peak,4);
const body='ФИО Сборщика,Статус,Помол,Раздел\n'+Array.from({length:10000},(_,i)=>`Сотрудник ${i%100},Собран,${i%3?'':'Да'},Кофе`).join('\n');const settings={config:{sheetUrl:'im',nameCol:'0',statusCol:'1',grindCol:'2'},weights:{}};const selection=requestSelection({live:false,anchor:'05.10.2026',type:'today'});const start=performance.now();for(let i=0;i<10;i++){const result=await calculate(settings,selection,async()=>({body}));assert.equal(result.dashboard.main.today.data.reduce((sum,r)=>sum+r.assembled,0),10000);}console.log(JSON.stringify({rows:10000,cycles:10,averageMs:Math.round((performance.now()-start)/10),maxConcurrent:peak}));
