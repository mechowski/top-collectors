import {Worker} from 'node:worker_threads';

export class EnginePool {
 constructor({size=2,capacity=32,cacheBytes=64*1024*1024}={}){
  if(!Number.isInteger(size)||size<1||size>32)throw new RangeError('EnginePool size must be an integer from 1 to 32');
  if(!Number.isInteger(capacity)||capacity<1||capacity>4096)throw new RangeError('EnginePool capacity must be an integer from 1 to 4096');
  if(!Number.isSafeInteger(cacheBytes)||cacheBytes<0)throw new RangeError('EnginePool cacheBytes must be a nonnegative safe integer');
  this.size=size;this.capacity=capacity;this.cacheBytes=cacheBytes;this.workers=[];this.queue=[];this.sequence=0;this.closing=false;
 }
 calculate=(settings,selection,reader,options={})=>this.run('calculate',[settings,selection],reader,{includeShipments:options.includeShipments,preparedDaily:options.preparedDaily});
 shipments=(settings,reader)=>this.run('shipments',[settings],reader);
 workbook=(...args)=>this.run('workbook',args);
 run(operation,args,reader,options) {
  if(this.closing)return Promise.reject(Error('Сервер останавливается'));
  if(this.queue.length>=this.capacity)return Promise.reject(Object.assign(Error('Очередь расчёта заполнена'),{status:503}));
  return new Promise((resolve,reject)=>{this.queue.push({id:++this.sequence,operation,args,reader,options,resolve,reject});this.dispatch();});
 }
 spawn() {
  const slot={worker:new Worker(new URL('./engine-worker.mjs',import.meta.url),{workerData:{cacheBytes:this.cacheBytes}}),job:null};this.workers.push(slot);
  slot.worker.on('message',async message=>{
   const job=slot.job;if(!job)return;
   if(message.type==='read'&&message.jobId===job.id){
    let response;try{response={value:await job.reader(...message.args)}}catch(error){response={error:{message:error.message,status:error.status}}}
    if(slot.job===job)slot.worker.postMessage({type:'read-result',readId:message.readId,...response});
   } else if(message.type==='result'&&message.id===job.id){
    slot.job=null;if(message.error)job.reject(Object.assign(Error(message.error.message),{status:message.error.status}));else job.resolve(message.value);
    this.dispatch();
   }
  });
  slot.worker.on('error',error=>{slot.job?.reject(error);slot.job=null;this.workers=this.workers.filter(item=>item!==slot);this.dispatch();});
  slot.worker.on('exit',code=>{if(this.workers.includes(slot)){slot.job?.reject(Error('Calculation worker exited: '+code));this.workers=this.workers.filter(item=>item!==slot);this.dispatch();}});
  return slot;
 }
 dispatch() {
  while(this.queue.length){
   const slot=this.workers.find(worker=>!worker.job)||(this.workers.length<this.size?this.spawn():null);if(!slot)return;
   const job=this.queue.shift();slot.job=job;slot.worker.postMessage({type:'job',id:job.id,operation:job.operation,args:job.args,options:job.options});
  }
 }
 async close(){this.closing=true;for(const job of this.queue.splice(0))job.reject(Error('Сервер останавливается'));await Promise.all(this.workers.map(slot=>slot.worker.terminate()));this.workers=[];}
}
