import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {Pool,Client} from 'pg';
import {createDatabasePool,loadDatabaseConfig} from '../../server/database-pool.mjs';

const defaults=loadDatabaseConfig({});
assert.equal(defaults.connectionTimeoutMillis,5000);
assert.equal(defaults.statementTimeoutMillis,30000);
assert.equal(defaults.lockTimeoutMillis,10000);
assert.equal(defaults.idleTransactionTimeoutMillis,60000);
assert.equal(defaults.migrationsMode,'apply');
assert(Object.isFrozen(defaults));
for(const [name,min,max] of [['PG_CONNECT_TIMEOUT_MS',50,60000],['PG_STATEMENT_TIMEOUT_MS',100,600000],['PG_LOCK_TIMEOUT_MS',50,300000],['PG_IDLE_TRANSACTION_TIMEOUT_MS',1000,600000]]) {
 for(const value of ['', ' ', '-1', '1.5', 'Infinity', 'NaN', '1e3', '0',String(min-1),String(max+1)])assert.throws(()=>loadDatabaseConfig({[name]:value}),new RegExp(name));
 assert.doesNotThrow(()=>loadDatabaseConfig({[name]:String(min)}));
 assert.doesNotThrow(()=>loadDatabaseConfig({[name]:String(max)}));
}
assert.throws(()=>loadDatabaseConfig({DB_MIGRATIONS_MODE:'unknown'}),/DB_MIGRATIONS_MODE/);
assert.equal(loadDatabaseConfig({DB_MIGRATIONS_MODE:'verify'}).migrationsMode,'verify');

class FakeClient extends EventEmitter {
 _queryable=true;
 connect(callback){queueMicrotask(()=>callback(null));}
 end(callback){this._ending=true;queueMicrotask(()=>{this.emit('end');callback?.();});}
}
class TestPool extends Pool {constructor(options){super({...options,Client:FakeClient});}}
const logs=[],config=loadDatabaseConfig({PG_CONNECT_TIMEOUT_MS:'50',DB_MIGRATIONS_MODE:'verify'});
const pool=createDatabasePool({connectionString:'postgresql://sample-user:private-password@localhost/sample',max:1,config,PoolConstructor:TestPool,logger:message=>logs.push(message)});
try {
 assert.equal(pool.verifyMigrationsOnly,true);
 const startup=new Client(pool.options).getStartupConf();
 assert.equal(startup.statement_timeout,'30000');
 assert.equal(startup.lock_timeout,'10000');
 assert.equal(startup.idle_in_transaction_session_timeout,'60000');
 const first=await pool.connect();first.release();
 assert.doesNotThrow(()=>first.emit('error',Object.assign(Error('postgresql://sample-user:private-password@localhost/sample'),{code:'ECONNRESET'})));
 assert.equal(pool.totalCount,0,'pg removes the failed idle connection');
 assert.equal(pool.diagnostics().idleErrors,1);
 assert.equal(pool.diagnostics().lastIdleErrorCode,'ECONNRESET');
 assert(!JSON.stringify(logs).includes('private-password'),'logs must not leak the connection string or error message');
 const replacement=await pool.connect();assert.notEqual(replacement,first);
 // A finite checkout timeout also protects an exhausted pool, not just a new TCP connect.
 // pg unrefs the checkout timer; an HTTP server normally keeps the process alive.
 const keepAlive=setInterval(()=>{},1000);
 try{await assert.rejects(pool.connect(),/timeout exceeded/);}finally{clearInterval(keepAlive);}
 assert.equal(pool.waitingCount,0,'timed-out waiters must leave the queue');
 replacement.release();
 const recovered=await pool.connect();recovered.release();
 assert.equal(pool.diagnostics().idle,1);
}finally{await pool.end();}
if(process.env.TEST_DATABASE_URL) {
 const admin=new Pool({connectionString:process.env.TEST_DATABASE_URL,max:1,connectionTimeoutMillis:5000});
 const actual=createDatabasePool({connectionString:process.env.TEST_DATABASE_URL,max:1,
  config:loadDatabaseConfig({PG_STATEMENT_TIMEOUT_MS:'100',PG_LOCK_TIMEOUT_MS:'50'}),logger:()=>{}});
 let blocker;
 try {
  await admin.query('CREATE TABLE IF NOT EXISTS smena_timeout_probe(id integer PRIMARY KEY,value integer NOT NULL)');
  await admin.query('INSERT INTO smena_timeout_probe VALUES(1,0) ON CONFLICT DO NOTHING');
  await assert.rejects(actual.query('SELECT pg_sleep(0.3)'),error=>error.code==='57014');
  assert.equal((await actual.query('SELECT 1 AS value')).rows[0].value,1,'statement cancellation must leave the pool usable');
  blocker=await admin.connect();
  await blocker.query('BEGIN');
  await blocker.query('UPDATE smena_timeout_probe SET value=value+1 WHERE id=1');
  await assert.rejects(actual.query('UPDATE smena_timeout_probe SET value=value+1 WHERE id=1'),error=>error.code==='55P03');
  await blocker.query('ROLLBACK');blocker.release();blocker=null;
  const idleClient=await actual.connect();
  const pid=(await idleClient.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  idleClient.release();
  let timer;
  const disconnected=new Promise((resolve,reject)=>{
   actual.once('error',resolve);
   timer=setTimeout(()=>reject(Error('idle PostgreSQL disconnect was not observed')),3000);
  });
  await admin.query('SELECT pg_terminate_backend($1)',[pid]);
  try{await disconnected;}finally{clearTimeout(timer);}
  assert.equal((await actual.query('SELECT 1 AS value')).rows[0].value,1,'actual server-side disconnection must recover');
  assert.equal(actual.diagnostics().idleErrors,1);
 }finally {
  if(blocker){await blocker.query('ROLLBACK').catch(()=>{});blocker.release();}
  await actual.end();
  await admin.query('DROP TABLE IF EXISTS smena_timeout_probe');
  await admin.end();
 }
 console.log('PASS: actual PostgreSQL statement/lock deadlines and idle-connection recovery');
}
console.log('PASS: finite database waits, actual pg-pool idle disconnect/recovery, bounded checkout and secret-free diagnostics');
