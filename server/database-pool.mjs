import {Pool} from 'pg';

function milliseconds(env,name,fallback,min,max) {
 const raw=env[name];
 if(raw===undefined)return fallback;
 const value=Number(raw);
 if(!/^\d+$/.test(String(raw).trim())||!Number.isSafeInteger(value)||value<min||value>max)
  throw new Error(`${name} must be an integer from ${min} to ${max}`);
 return value;
}

export function loadDatabaseConfig(env=process.env) {
 const migrationsMode=env.DB_MIGRATIONS_MODE||'apply';
 if(!['apply','verify'].includes(migrationsMode))throw new Error('DB_MIGRATIONS_MODE must be apply or verify');
 return Object.freeze({
  connectionTimeoutMillis:milliseconds(env,'PG_CONNECT_TIMEOUT_MS',5000,50,60000),
  statementTimeoutMillis:milliseconds(env,'PG_STATEMENT_TIMEOUT_MS',30000,100,600000),
  lockTimeoutMillis:milliseconds(env,'PG_LOCK_TIMEOUT_MS',10000,50,300000),
  idleTransactionTimeoutMillis:milliseconds(env,'PG_IDLE_TRANSACTION_TIMEOUT_MS',60000,1000,600000),
  migrationsMode
 });
}

export function createDatabasePool({connectionString,max=8,config=loadDatabaseConfig(),PoolConstructor=Pool,logger=console.error}) {
 const pool=new PoolConstructor({connectionString,max,
  connectionTimeoutMillis:config.connectionTimeoutMillis,
  statement_timeout:config.statementTimeoutMillis,
  lock_timeout:config.lockTimeoutMillis,
  idle_in_transaction_session_timeout:config.idleTransactionTimeoutMillis,
  application_name:'smena'
 });
 // pg-pool has already removed the broken idle client before emitting this.
 // Log only a recognised error code: an error message/client can include credentials.
 const metrics={idleErrors:0,lastIdleErrorAt:null,lastIdleErrorCode:null};
 pool.on('error',error=>{
  metrics.idleErrors++;
  metrics.lastIdleErrorAt=new Date().toISOString();
  const code=String(error?.code||'');
  metrics.lastIdleErrorCode=/^[A-Z0-9_]{1,40}$/.test(code)?code:'UNKNOWN';
  logger('PostgreSQL: отключено неиспользуемое соединение ('+metrics.lastIdleErrorCode+')');
 });
 pool.verifyMigrationsOnly=config.migrationsMode==='verify';
 pool.diagnostics=()=>({...metrics,total:pool.totalCount,idle:pool.idleCount,waiting:pool.waitingCount});
 return pool;
}
