import {parentPort,workerData} from 'node:worker_threads';
import {calculate,shipments,workbook} from './engine.mjs';
import {CalculationCache} from './calculation-cache.mjs';
const cache=new CalculationCache(workerData?.cacheBytes),reads=new Map();let sequence=0;
parentPort.on('message',async message=>{
 if(message.type==='read-result') {
  const pending=reads.get(message.readId);if(!pending)return;reads.delete(message.readId);
  if(message.error)pending.reject(Object.assign(Error(message.error.message),{status:message.error.status}));else pending.resolve(message.value);
  return;
 }
 if(message.type!=='job')return;
 const reader=(...args)=>new Promise((resolve,reject)=>{const readId=++sequence;reads.set(readId,{resolve,reject});parentPort.postMessage({type:'read',jobId:message.id,readId,args});});
 try {
  const started=performance.now();let value;
  if(message.operation==='workbook')value=workbook(...message.args);
  else if(message.operation==='shipments')value=await shipments(...message.args,reader,{cache});
  else value=await calculate(...message.args,reader,{...message.options,cache});
  if(message.operation==='calculate')value.calculationMetrics={durationMs:Math.round(performance.now()-started),cache:cache.stats()};
  parentPort.postMessage({type:'result',id:message.id,value},value instanceof Uint8Array?[value.buffer]:[]);
 }catch(error){parentPort.postMessage({type:'result',id:message.id,error:{message:error.message,status:error.status}});}
});
