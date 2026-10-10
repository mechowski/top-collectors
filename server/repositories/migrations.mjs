// Additive migrations: existing settings, snapshots and archives are retained.
export async function migrate(db,name,sql) {
 if(db.verifyMigrationsOnly) {
  let applied;
  try {applied=(await db.query('SELECT 1 FROM schema_versions WHERE name=$1',[name])).rows.length;}
  catch(error) {
   if(error.code!=='42P01')throw error;
   throw new Error('Схема базы данных не подготовлена. Выполните миграции владельцем базы перед запуском приложения.',{cause:error});
  }
  if(!applied)throw new Error(`Не применена миграция ${name}. Выполните миграции владельцем базы перед запуском приложения.`);
  return;
 }
 await db.query('CREATE TABLE IF NOT EXISTS schema_versions(name text PRIMARY KEY,applied_at timestamptz DEFAULT now())');
 const client=await db.connect();
 try {
  await client.query('BEGIN');
  if(!(await client.query('SELECT 1 FROM schema_versions WHERE name=$1',[name])).rows.length){
   await client.query(sql);
   await client.query('INSERT INTO schema_versions(name) VALUES($1) ON CONFLICT DO NOTHING',[name]);
  }
  await client.query('COMMIT');
 }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
}
