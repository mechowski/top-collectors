import {Pool} from 'pg';
import {createApp} from './app.mjs';
import {initializeDatabase} from './database.mjs';
import {Snapshots} from './repositories/snapshots.mjs';
import {GoogleSheets,sheetId} from './sources/google-sheets.mjs';
import {DashboardService} from './services/service.mjs';
import {EnginePool} from './services/engine-pool.mjs';

const origin=process.env.APP_ORIGIN||'http://localhost:3000';
const adminHash=process.env.ADMIN_HASH;
if(!adminHash||!process.env.DATABASE_URL)throw new Error('Не заданы DATABASE_URL и ADMIN_HASH. Запустите через Docker Compose.');
const db=new Pool({connectionString:process.env.DATABASE_URL,max:8});
await initializeDatabase(db);
const settings=async()=>(await db.query('SELECT value FROM settings WHERE id=1')).rows[0].value;
const sheets=new GoogleSheets(new Snapshots(db));
const csv=(...args)=>sheets.read(...args);
const engine=new EnginePool();
const dashboards=new DashboardService(db,settings,(url,sheet,query,year,options)=>csv(sheetId(url),sheet,query,{year,...options}),{engine:engine.calculate,progress:engine.shipments});
await dashboards.initialize();dashboards.start();
const server=createApp({db,dashboards,csv,settings,origin,adminHash,exportWorkbook:engine.workbook});
server.listen(3000,'0.0.0.0',()=>console.log('Смена: '+origin));
let stopping=false;
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,async()=>{
 if(stopping)return;stopping=true;server.stop();dashboards.stop();
 await new Promise(resolve=>server.close(resolve));
 await dashboards.drain();await sheets.jobs.drain();await engine.close();await db.end();
});
