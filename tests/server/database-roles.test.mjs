import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {Pool} from 'pg';
import {initializeSchema} from '../../server/database-schema.mjs';
import {provisionRuntimeRole,validateRuntimeRole,runtimePermissions} from '../../server/database-roles.mjs';
import {migrate} from '../../server/repositories/migrations.mjs';
import {readDatabaseStatus} from '../../server/database-status.mjs';

// TEST_DATABASE_URL must point to a disposable database: this exercises real
// global role grants. The regular offline run uses an isolated PGlite instance.
const real=Boolean(process.env.TEST_DATABASE_URL),pg=real?new Pool({connectionString:process.env.TEST_DATABASE_URL,max:1}):new PGlite();
let runtimeClient;
const statements=[];
const db={async query(sql,args){
  statements.push(sql);
  // PGlite's synthetic template1 catalog cannot update pg_database ACLs inside
  // a transaction (XX000 tuple concurrently deleted). Real PostgreSQL below
  // verifies this grant too; all table/schema/role permissions run in both.
  if(!real&&sql.startsWith('GRANT CONNECT ON DATABASE'))return {rows:[]};
  return !real&&!args&&sql.split(';').filter(s=>s.trim()).length>1?(await pg.exec(sql)).at(-1):(runtimeClient||pg).query(sql,args);
},async connect(){
  if(!real)return {...this,release(){}};
  const client=await pg.connect();return {query:(sql,args)=>{statements.push(sql);return client.query(sql,args);},release:()=>client.release()};
}};
const role='smena_app',password="runtime-test-password-'\\-safe-123";
try {
  await initializeSchema(db);
  await db.query("INSERT INTO snapshots(key,body,status) VALUES('retained-original','raw source',200)");
  await db.query("INSERT INTO export_files VALUES('kept-migration-cache','\\x01',1,now()+interval '1 day',now())");
  await initializeSchema(db);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM export_files')).rows[0].n,1,'owner migrations must not trim export cache with different resource settings');
  assert.equal((await db.query('SELECT body FROM snapshots')).rows[0].body,'raw source');
  assert.deepEqual(await provisionRuntimeRole(db,{role,password}),{role,database:(await db.query('SELECT current_database() AS name')).rows[0].name});
  await provisionRuntimeRole(db,{role,password:password+'rotated'});
  const flags=(await db.query('SELECT rolsuper,rolcreatedb,rolcreaterole,rolreplication,rolbypassrls,rolinherit FROM pg_roles WHERE rolname=$1',[role])).rows[0];
  assert(Object.values(flags).every(value=>value===false));
  // Pin the connection: Pool.query discards a client after a permission error,
  // which would otherwise silently reset SET ROLE on the next owner connection.
  if(real)runtimeClient=await pg.connect();
  await db.query('SET ROLE smena_app');
  db.verifyMigrationsOnly=true;statements.length=0;
  await initializeSchema(db);
  assert(statements.every(sql=>/^SELECT 1 FROM schema_versions/.test(sql)),'runtime verification must issue only migration reads');
  await assert.rejects(migrate(db,'not-applied','CREATE TABLE unsafe(id integer)'),/Не применена миграция/);
  await db.query("UPDATE settings SET value='{}' WHERE id=1");
  await db.query("INSERT INTO snapshots(key,body,status) VALUES('runtime-source','body',200)");
  await db.query("INSERT INTO sync_log(selection,errors) VALUES('{}','[]')");
  await db.query('DELETE FROM sync_log');
  await db.query("INSERT INTO sessions VALUES('session',now()+interval '1 hour')");
  await db.query('DELETE FROM sessions');
  await db.query("INSERT INTO export_files VALUES('runtime-export','\\x02',1,now()+interval '1 day',now())");
  await db.query("DELETE FROM export_files WHERE key='runtime-export'");
  for(const sql of ["DELETE FROM snapshots WHERE key='retained-original'",'DELETE FROM month_archives','DELETE FROM schema_versions','CREATE TABLE unsafe(id integer)','DROP TABLE settings','TRUNCATE sessions',"CREATE ROLE privilege_escalation"]){
    await assert.rejects(db.query(sql),error=>error.code==='42501',sql+' must be denied');
  }
  const status=await readDatabaseStatus(db);
  assert(status.databaseBytes>0);assert.equal(status.tables.length,Object.keys(runtimePermissions).length);
  assert(status.tables.every(table=>table.totalBytes>=table.dataBytes&&table.estimatedRows>=0));
  assert(!JSON.stringify(status).includes('raw source'),'storage diagnostics must not disclose source contents');
  await db.query('RESET ROLE');if(runtimeClient){runtimeClient.release();runtimeClient=undefined;}db.verifyMigrationsOnly=false;
  assert.equal((await db.query("SELECT body FROM snapshots WHERE key='retained-original'")).rows[0].body,'raw source');
  const owner=(await db.query('SELECT current_user AS name')).rows[0].name;
  await assert.rejects(provisionRuntimeRole(db,{role:owner,password}),error=>error.code==='UNSAFE_RUNTIME_ROLE');
  await db.query('CREATE ROLE existing_ddl LOGIN');await db.query('GRANT CREATE ON SCHEMA public TO existing_ddl');
  await assert.rejects(provisionRuntimeRole(db,{role:'existing_ddl',password}),error=>error.code==='UNSAFE_RUNTIME_ROLE');
  assert.equal((await db.query("SELECT has_schema_privilege('existing_ddl','public','CREATE') AS permitted")).rows[0].permitted,true,'existing grants must not be automatically revoked');
  await db.query('CREATE ROLE existing_owner LOGIN');await db.query('CREATE TABLE owned_table(id integer)');await db.query('ALTER TABLE owned_table OWNER TO existing_owner');
  await assert.rejects(provisionRuntimeRole(db,{role:'existing_owner',password}),error=>error.code==='UNSAFE_RUNTIME_ROLE');
  await db.query('CREATE ROLE existing_member LOGIN');await db.query('GRANT existing_ddl TO existing_member');
  await assert.rejects(provisionRuntimeRole(db,{role:'existing_member',password}),error=>error.code==='UNSAFE_RUNTIME_ROLE');
  await db.query('CREATE ROLE extra_delete LOGIN');await db.query('GRANT DELETE ON snapshots TO extra_delete');
  await assert.rejects(provisionRuntimeRole(db,{role:'extra_delete',password}),error=>error.code==='UNSAFE_RUNTIME_ROLE');
  await db.query('GRANT CREATE ON SCHEMA public TO PUBLIC');
  await assert.rejects(provisionRuntimeRole(db,{role:'blocked_by_public',password}),error=>error.code==='UNSAFE_RUNTIME_ROLE');
  assert.equal((await db.query("SELECT count(*)::int AS n FROM pg_roles WHERE rolname='blocked_by_public'")).rows[0].n,0,'failed provisioning rolls back the new role');
  const missing={verifyMigrationsOnly:true,async query(){const error=new Error('missing');error.code='42P01';throw error;}};
  await assert.rejects(migrate(missing,'application-v1',''),/Схема базы данных не подготовлена/);
  for(const input of [{role:'pg_reserved',password},{role:'name; DROP ROLE postgres',password},{role:'MixedCase',password},{role,password:'short'},{role,password:'x'.repeat(1025)},{role,password:'valid-password-with\0nul-character'}])assert.throws(()=>validateRuntimeRole(input));
  assert.deepEqual(runtimePermissions.schema_versions,['SELECT']);
}finally {if(runtimeClient){await runtimeClient.query('RESET ROLE').catch(()=>{});runtimeClient.release();}if(real)await pg.end();else await pg.close();}
console.log('PASS: owner migrations preserve sources/cache, runtime DML works without DDL or archive deletion, idempotent restricted role provisioning, unsafe-role rejection and read-only migration verification');
