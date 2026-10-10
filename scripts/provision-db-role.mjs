import {createDatabasePool,loadDatabaseConfig} from '../server/database-pool.mjs';
import {initializeSchema} from '../server/database-schema.mjs';
import {provisionRuntimeRole,validateRuntimeRole} from '../server/database-roles.mjs';

if(!process.env.DATABASE_URL)throw new Error('DATABASE_URL must identify the database owner for provisioning');
const input=validateRuntimeRole({role:process.env.APP_DB_USER||'smena_app',password:process.env.APP_DB_PASSWORD});
const config=loadDatabaseConfig({...process.env,DB_MIGRATIONS_MODE:'apply'});
const db=createDatabasePool({connectionString:process.env.DATABASE_URL,max:1,config});
try {
  await initializeSchema(db);
  const result=await provisionRuntimeRole(db,input);
  console.log(`Роль ${result.role} подготовлена для работы приложения без прав владельца базы.`);
}catch(error) {
  if(error.code==='UNSAFE_RUNTIME_ROLE')console.error(error.message);
  else {
    const code=/^[A-Z0-9_]{1,40}$/.test(error.code||'')?error.code:'UNKNOWN';
    console.error(`Не удалось подготовить роль приложения (${code}). Проверьте подключение владельца базы; пароль не выведен.`);
  }
  process.exitCode=1;
}finally {await db.end();}
