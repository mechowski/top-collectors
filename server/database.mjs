import {migrate} from './repositories/migrations.mjs';
export async function initializeDatabase(db) {
await migrate(db,'application-v1',`CREATE TABLE IF NOT EXISTS settings(id integer PRIMARY KEY CHECK(id=1),value jsonb NOT NULL);
 CREATE TABLE IF NOT EXISTS snapshots(key text PRIMARY KEY,body text NOT NULL,status integer NOT NULL,fetched_at timestamptz NOT NULL DEFAULT now());
 CREATE TABLE IF NOT EXISTS arrivals(source text NOT NULL,day text NOT NULL,carrier text NOT NULL,arrived timestamptz NOT NULL,PRIMARY KEY(source,day,carrier));
 CREATE TABLE IF NOT EXISTS sessions(hash text PRIMARY KEY,expires timestamptz NOT NULL);
 INSERT INTO settings VALUES(1,'{"config":{},"weights":{}}') ON CONFLICT DO NOTHING;`);
await migrate(db,'operational-indexes-v1',`CREATE INDEX IF NOT EXISTS sessions_expires ON sessions(expires);
 CREATE INDEX IF NOT EXISTS arrivals_source_time ON arrivals(source,arrived);`);
await migrate(db,'bitrix-app-v1',`CREATE TABLE IF NOT EXISTS bitrix_installations(
 portal text PRIMARY KEY,client_id text NOT NULL,key_hash text NOT NULL,
 member_id text NOT NULL,application_token_hash text NOT NULL,installed_at timestamptz NOT NULL DEFAULT now());
 CREATE TABLE IF NOT EXISTS bitrix_sessions(
 hash text PRIMARY KEY,portal text NOT NULL REFERENCES bitrix_installations(portal) ON DELETE CASCADE,
 key_hash text NOT NULL,installation_token_hash text NOT NULL,member_id text NOT NULL,user_id text NOT NULL,user_name text NOT NULL,expires timestamptz NOT NULL);
 CREATE INDEX IF NOT EXISTS bitrix_sessions_expires ON bitrix_sessions(expires);
 CREATE INDEX IF NOT EXISTS bitrix_sessions_portal ON bitrix_sessions(portal);`);

}
