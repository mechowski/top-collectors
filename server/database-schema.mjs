import {initializeDatabase} from './database.mjs';
import {DashboardService} from './services/service.mjs';
import {ExportCache} from './services/export-cache.mjs';

// Provision schema without starting workers, timers or source requests. Keep
// migrations in the same entry points used by the application at startup.
export async function initializeSchema(db) {
  await initializeDatabase(db);
  const unavailable=async()=>{throw new Error('Sources are not available during database migration');};
  await new DashboardService(db,unavailable,unavailable).initialize();
  await new ExportCache(db,unavailable).initialize({cleanup:false});
}
