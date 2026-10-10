import {createDatabasePool} from '../server/database-pool.mjs';
import {readDatabaseStatus} from '../server/database-status.mjs';

if(!process.env.DATABASE_URL)throw new Error('DATABASE_URL must identify the database to inspect');
const db=createDatabasePool({connectionString:process.env.DATABASE_URL,max:1});
try {
  console.log(JSON.stringify(await readDatabaseStatus(db),null,2));
}catch(error) {
  const code=/^[A-Z0-9_]{1,40}$/.test(error.code||'')?error.code:'UNKNOWN';
  console.error(`Не удалось прочитать размеры базы данных (${code}). Данные не изменены.`);
  process.exitCode=1;
}finally {await db.end();}
