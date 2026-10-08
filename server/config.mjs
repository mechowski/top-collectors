const MIB=1024*1024;

function integer(env,name,fallback,min,max) {
 const raw=env[name];
 if(raw===undefined)return fallback;
 const text=String(raw).trim();
 if(!/^\d+$/.test(text))throw new Error(`${name} must be an integer from ${min} to ${max}; received ${JSON.stringify(raw)}`);
 const value=Number(text);
 if(!Number.isSafeInteger(value)||value<min||value>max)throw new Error(`${name} must be an integer from ${min} to ${max}; received ${JSON.stringify(raw)}`);
 return value;
}

// Zero disables a memory cache. Defaults preserve the existing calculation pool.
export function loadResourceConfig(env=process.env) {
 return Object.freeze({
  workerCount:integer(env,'ENGINE_WORKERS',2,1,32),
  engineQueueCapacity:integer(env,'ENGINE_QUEUE_CAPACITY',32,1,4096),
  workerCacheBytes:integer(env,'WORKER_CACHE_MIB',64,0,1024)*MIB,
  mainCacheBytes:integer(env,'MAIN_CACHE_MIB',64,0,1024)*MIB,
  pgPoolMax:integer(env,'PG_POOL_MAX',8,1,100),
  exportCacheBytes:integer(env,'EXPORT_CACHE_MIB',64,0,1024)*MIB,
  exportCacheTtlMs:integer(env,'EXPORT_CACHE_TTL_SECONDS',86400,1,604800)*1000,
  exportCacheEntries:integer(env,'EXPORT_CACHE_ENTRIES',64,1,4096)
 });
}
