import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const files=["tests/client/logic.test.cjs", "tests/client/drips-stock.test.cjs", "tests/client/migration.test.cjs", "tests/client/history.test.cjs", "tests/client/carriers.test.cjs", "tests/client/audit.test.cjs", "tests/client/export.test.cjs", "tests/client/rankings.test.cjs", "tests/server/engine.test.mjs", "tests/server/sources.test.mjs", "tests/server/cache.test.mjs", "tests/server/api.test.mjs", "tests/server/backup.test.mjs", "tests/server/report-orders.test.mjs", "tests/server/service.test.mjs", "tests/server/local-client.test.cjs", "tests/server/performance.test.mjs"];
for(const file of files){const result=spawnSync(process.execPath,[file],{cwd:root,stdio:'inherit'});if(result.status!==0)process.exit(result.status||1);}
