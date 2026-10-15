// Isolated browser integration: virtual portal/SDK, real HTTP app, synthetic data.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {once} from 'node:events';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
const require=createRequire(import.meta.url),{webkit}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const output=resolve(process.env.BITRIX_TEST_OUTPUT||'/tmp/buty-bitrix-browser');await mkdir(output,{recursive:true});
const listener=createServer();listener.listen(0,'127.0.0.1');await once(listener,'listening');const port=listener.address().port;await new Promise(resolve=>listener.close(resolve));
const fixture=spawn(process.execPath,['tests/browser/fixture-server.mjs',String(port),'--bitrix'],{stdio:['ignore','pipe','pipe']});let logs='';fixture.stdout.on('data',chunk=>logs+=chunk);fixture.stderr.on('data',chunk=>logs+=chunk);
const base='http://127.0.0.1:'+port,app='https://app.fixture.test',portal='https://team.bitrix24.ru';
let browser;const report={passed:false,checks:[],screenshots:[],errors:[],isolation:'Virtual Bitrix portal and SDK; real createApp; in-memory PGlite for frame sessions; synthetic business data. No live credentials, portal, database or Google.'};
const check=(name,value)=>{assert(value,name);report.checks.push(name);};
try{
 let ready=false;for(let i=0;i<100;i++){try{ready=(await fetch(base+'/api/health')).ok;if(ready)break;}catch{}await sleep(100);}assert(ready,logs);
 browser=await webkit.launch({headless:true});
 for(const role of ['viewer','admin'])for(const width of [375,1440])for(const theme of ['light','dark']){
  const context=await browser.newContext({viewport:{width,height:1000},reducedMotion:'reduce',colorScheme:theme});
  let apiCookieSent=false;
  await context.route('**/*',async route=>{
   const request=route.request(),url=new URL(request.url());
   if(url.origin===portal){
    const token=`fixture-browser-${role}-access`;
    return route.fulfill({contentType:'text/html',body:`<!doctype html><html><body style="margin:0"><form action="${app}/bitrix/app?DOMAIN=team.bitrix24.ru" method="post" target="application"><input name="AUTH_ID" value="${token}"><input name="APPLICATION_TOKEN" value="browser-fixture-application-token"><input name="member_id" value="browser-fixture-member"></form><iframe name="application" title="Бутылочница" style="border:0;width:100%;height:100vh"></iframe><script>document.forms[0].submit()</script></body></html>`});
   }
   if(url.origin==='https://api.bitrix24.com')return route.fulfill({contentType:'text/javascript',body:`window.BX24={init:f=>f(),fitWindow:()=>{},installFinish:()=>{document.body.dataset.installed='true'},refreshAuth:f=>f({domain:'team.bitrix24.ru',member_id:'browser-fixture-member',access_token:'fixture-browser-${role}-access'})};`});
   if(url.origin!==app)return route.abort('blockedbyclient');
   if(url.pathname.startsWith('/api/'))apiCookieSent||=Boolean(request.headers().cookie);
   const response=await context.request.fetch(base+url.pathname+url.search,{method:request.method(),headers:request.headers(),data:request.postDataBuffer()||undefined});
   return route.fulfill({response});
  });
  const page=await context.newPage();page.on('pageerror',error=>report.errors.push(error.message));
  await page.goto(portal);await page.waitForLoadState('networkidle');
  const frame=page.frames().find(frame=>frame.url().startsWith(app));assert(frame,'application frame loaded');
  await frame.locator('#bitrixIdentity').waitFor();await frame.locator('#peopleOverallToday .people-overall-row').first().waitFor();
  const currentTheme=await frame.locator('html').getAttribute('data-theme');if(currentTheme!==theme)await frame.locator('#themeToggle').click();
  check(`${role}/${width}/${theme}: identity`,(await frame.locator('#bitrixIdentity').innerText()).includes(role==='admin'?'Администратор':'Просмотр'));
  check(`${role}/${width}/${theme}: no horizontal overflow`,await frame.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  check(`${role}/${width}/${theme}: no OAuth token in browser storage`,await frame.evaluate(()=>{try{return ![...Object.values(localStorage),...Object.values(sessionStorage)].some(value=>/fixture-browser|browser-fixture-application-token/.test(value));}catch{return true;}}));
  await frame.locator('#settingsMenu > summary').click();await frame.locator('#adminOpen').focus();await frame.locator('#adminOpen').press('Enter');await frame.locator('#adminModal.open').waitFor();
  if(role==='viewer'){
   check(`${role}/${width}/${theme}: no password form`,!await frame.locator('#adminPassword').isVisible());
   check(`${role}/${width}/${theme}: no settings`,!await frame.locator('#saveBtn').isVisible());
   check(`${role}/${width}/${theme}: viewer cannot save`,await frame.evaluate(async()=>{const r=await window.ButyBitrix.request('/api/settings',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({weights:{blocked:true}})});return r.status===401;}));
  }else{
   const refreshSec=(await frame.locator('#refreshSec').inputValue())==='60'?'120':'60';await frame.locator('#refreshSec').selectOption(refreshSec);
   const saved=page.waitForResponse(response=>response.url().includes('/api/settings')&&response.request().method()==='PUT');await frame.locator('#saveBtn').click();check(`${role}/${width}/${theme}: save accepted`,(await saved).status()===200);
   await page.waitForLoadState('networkidle');
   check(`${role}/${width}/${theme}: settings saved`,await frame.evaluate(async expected=>{const r=await window.ButyBitrix.request('/api/bootstrap');const data=await r.json();return data.admin&&data.config.sheetUrl.includes('fixture-im')&&String(data.config.refreshSec)===expected;},refreshSec));
  }
  const filename=`${role}-${width}-${theme}.png`;await page.screenshot({path:resolve(output,filename),fullPage:true});report.screenshots.push(filename);
  await frame.locator('#adminClose').click();await frame.locator('.brand').click();check(`${role}/${width}/${theme}: fragment navigation stays inside app`,frame.url().includes('/bitrix/app'));
  check(`${role}/${width}/${theme}: requests do not depend on cookies`,!apiCookieSent);
  if(role==='admin'&&width===1440&&theme==='dark'){
   await frame.locator('#settingsMenu > summary').click();await frame.locator('#adminOpen').click();await frame.locator('#logoutBtn').click();
   await frame.locator('#bitrixIdentity').filter({hasText:'Сеанс завершён'}).waitFor();
   check('logout removes frame privileges',await frame.evaluate(()=>!isAdmin()));
  }
  await context.close();
 }
 check('no browser script errors',report.errors.length===0);
 report.passed=true;console.log(`PASS: ${report.checks.length} Bitrix frame browser checks; screenshots: ${output}`);
}catch(error){report.failure=error.message;throw error;}finally{
 await browser?.close();if(fixture.exitCode===null){fixture.kill('SIGTERM');await once(fixture,'exit');}await writeFile(resolve(output,'report.json'),JSON.stringify(report,null,2));await writeFile(resolve(output,'fixture.log'),logs);
}
