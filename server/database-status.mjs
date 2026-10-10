import {runtimePermissions} from './database-roles.mjs';

// Physical relation and TOAST sizes are cheap metadata reads. Row counts are
// estimates from ANALYZE, not expensive scans of every retained raw snapshot.
export async function readDatabaseStatus(db) {
  const database=(await db.query('SELECT pg_database_size(current_database())::text AS bytes')).rows[0];
  const tables=(await db.query(`SELECT c.relname AS name,
    greatest(c.reltuples,0)::bigint::text AS estimated_rows,
    pg_relation_size(c.oid)::text AS data_bytes,
    pg_indexes_size(c.oid)::text AS index_bytes,
    pg_total_relation_size(c.oid)::text AS total_bytes
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind='r' AND c.relname=ANY($1::text[])
    ORDER BY pg_total_relation_size(c.oid) DESC,c.relname`,[Object.keys(runtimePermissions)])).rows;
  return {databaseBytes:Number(database.bytes),tables:tables.map(table=>({
    name:table.name,estimatedRows:Number(table.estimated_rows),dataBytes:Number(table.data_bytes),
    indexBytes:Number(table.index_bytes),totalBytes:Number(table.total_bytes)
  }))};
}
