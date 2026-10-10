import {trustedProxyMatcher} from './http-security.mjs';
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

export function loadHttpSecurityConfig(env=process.env) {
 const trustedProxyCidrs=Object.freeze(String(env.TRUSTED_PROXY_CIDRS||'').split(',').map(value=>value.trim()).filter(Boolean));
 trustedProxyMatcher(trustedProxyCidrs);
 return Object.freeze({
  trustedProxyCidrs,
  readRequestsPerMinute:integer(env,'API_READ_REQUESTS_PER_MINUTE',120,1,10000),
  readGlobalRequestsPerMinute:integer(env,'API_READ_GLOBAL_REQUESTS_PER_MINUTE',600,1,100000),
  loginRequestsPerMinute:integer(env,'LOGIN_REQUESTS_PER_MINUTE',60,1,10000),
  loginConcurrency:integer(env,'LOGIN_CONCURRENT_REQUESTS',2,1,16),
  limiterMaxClients:integer(env,'RATE_LIMIT_MAX_CLIENTS',4096,16,65536)
 });
}
