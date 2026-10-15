import {escapeIdentifier,escapeLiteral} from 'pg';

// Runtime permissions deliberately exclude DDL, ownership and migration writes.
// Re-run provisioning after owner migrations introduce an additional table.
export const runtimePermissions=Object.freeze({
  settings:['SELECT','UPDATE'],
  snapshots:['SELECT','INSERT','UPDATE'],
  arrivals:['SELECT','INSERT','UPDATE','DELETE'],
  sessions:['SELECT','INSERT','UPDATE','DELETE'],
  bitrix_installations:['SELECT','INSERT','UPDATE'],
  bitrix_sessions:['SELECT','INSERT','DELETE'],
  calculation_versions:['SELECT','INSERT'],
  daily_totals:['SELECT','INSERT','UPDATE'],
  period_results:['SELECT','INSERT','UPDATE'],
  sync_log:['SELECT','INSERT','DELETE'],
  month_archives:['SELECT','INSERT','UPDATE'],
  export_files:['SELECT','INSERT','UPDATE','DELETE'],
  schema_versions:['SELECT']
});

const identifier=escapeIdentifier,literal=escapeLiteral;
const unsafeRole=()=>{const error=new Error('APP_DB_USER has elevated privileges, inherited DDL rights or owns database objects. Choose a restricted runtime role or explicitly harden existing grants; no existing privileges were revoked.');error.code='UNSAFE_RUNTIME_ROLE';return error;};

async function verifyRuntimePrivileges(client,role) {
  const ddl=(await client.query(`SELECT has_database_privilege($1,current_database(),'CREATE')
    OR has_schema_privilege($1,'public','CREATE') AS elevated`,[role])).rows[0].elevated;
  if(ddl)throw unsafeRole();
  for(const [table,allowed] of Object.entries(runtimePermissions)) {
    const forbidden=['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'].filter(permission=>!allowed.includes(permission));
    const extra=(await client.query(`SELECT privilege FROM unnest($3::text[]) AS privilege
      WHERE has_table_privilege($1,$2,privilege)`,[role,'public.'+table,forbidden])).rows;
    if(extra.length)throw unsafeRole();
  }
}

export function validateRuntimeRole({role='smena_app',password}={}) {
  if(typeof role!=='string'||! /^[a-z_][a-z0-9_]{0,62}$/.test(role)||role.startsWith('pg_')) {
    throw new TypeError('APP_DB_USER must be a lowercase PostgreSQL role name, 1–63 characters, without the pg_ prefix');
  }
  if(typeof password!=='string'||password.length<24||password.length>1024||password.includes('\0')) {
    throw new TypeError('APP_DB_PASSWORD must contain 24–1024 characters');
  }
  return {role,password};
}

export async function provisionRuntimeRole(db,input) {
  const {role,password}=validateRuntimeRole(input),client=await db.connect();
  try {
    await client.query('BEGIN');
    // Serialize provisioning of this role without holding a lock during schema
    // migrations, source I/O or backup work.
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',['smena-runtime-role:'+role]);
    const existing=(await client.query(`SELECT oid,rolsuper,rolcreatedb,rolcreaterole,rolreplication,rolbypassrls
      FROM pg_roles WHERE rolname=$1`,[role])).rows[0];
    if(existing) {
      const owns=(await client.query(`SELECT EXISTS(SELECT 1 FROM pg_database WHERE datdba=$1)
        OR EXISTS(SELECT 1 FROM pg_namespace WHERE nspowner=$1)
        OR EXISTS(SELECT 1 FROM pg_class WHERE relowner=$1)
        OR EXISTS(SELECT 1 FROM pg_proc WHERE proowner=$1)
        OR EXISTS(SELECT 1 FROM pg_auth_members WHERE member=$1) AS elevated`,[existing.oid])).rows[0].elevated;
      if(existing.rolsuper||existing.rolcreatedb||existing.rolcreaterole||existing.rolreplication||existing.rolbypassrls||owns) {
        throw unsafeRole();
      }
      await verifyRuntimePrivileges(client,role);
      await client.query(`ALTER ROLE ${identifier(role)} LOGIN NOINHERIT PASSWORD ${literal(password)}`);
    }else {
      await client.query(`CREATE ROLE ${identifier(role)} LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD ${literal(password)}`);
      await verifyRuntimePrivileges(client,role);
    }
    const database=(await client.query('SELECT current_database() AS name')).rows[0].name;
    await client.query(`GRANT CONNECT ON DATABASE ${identifier(database)} TO ${identifier(role)}`);
    await client.query(`GRANT USAGE ON SCHEMA public TO ${identifier(role)}`);
    for(const [table,permissions] of Object.entries(runtimePermissions)) {
      await client.query(`GRANT ${permissions.join(',')} ON TABLE public.${identifier(table)} TO ${identifier(role)}`);
    }
    await client.query(`GRANT USAGE,SELECT ON SEQUENCE public.sync_log_id_seq TO ${identifier(role)}`);
    await client.query('COMMIT');
    return {role,database};
  }catch(error) {
    await client.query('ROLLBACK').catch(()=>{});
    throw error;
  }finally {client.release();}
}
