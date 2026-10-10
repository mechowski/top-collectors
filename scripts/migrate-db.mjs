import {createDatabasePool,loadDatabaseConfig} from '../server/database-pool.mjs';
import {initializeSchema} from '../server/database-schema.mjs';

if(!process.env.DATABASE_URL)throw new Error('DATABASE_URL must identify the database owner for migrations');
const config=loadDatabaseConfig({...process.env,DB_MIGRATIONS_MODE:'apply'});
const db=createDatabasePool({connectionString:process.env.DATABASE_URL,max:1,config});
try {
  await initializeSchema(db);
  console.log('Миграции базы данных применены. Источники и архивы сохранены.');
}catch(error) {
  // PostgreSQL errors may contain a query/connection string. Do not log them.
  const code=/^[A-Z0-9_]{1,40}$/.test(error.code||'')?error.code:'UNKNOWN';
  console.error(`Не удалось применить миграции базы данных (${code}). Проверьте подключение владельца базы.`);
  process.exitCode=1;
}finally {await db.end();}
