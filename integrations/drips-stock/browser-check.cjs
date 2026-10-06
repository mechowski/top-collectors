const {chromium}=require('playwright');
const assert=require('node:assert/strict'),fs=require('node:fs');
const base=process.env.DRIPS_TEST_BASE_URL||'http://127.0.0.1:8000';
let browser;
(async()=>{
browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:fs.existsSync('/usr/bin/chromium')?{executablePath:'/usr/bin/chromium'}:{})});const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
await page.route('https://script.google.com/macros/s/TEST/exec?**',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:`<!doctype html><script>
const params=new URL(location.href).searchParams,origin=params.get('origin'),nonce=params.get('nonce');
let role='viewer',rows=[{row:2,version:'v1',locked:['morningTotal'],type:'Кофе',name:'Дрип 10',workshopStock:20,workshopDate:'01.10.2026',workshopAddress:'Цех А',morningTotal:30,remoteStock:10,remoteDate:'01.10.2026',remoteAddress:'Дальний А'},{row:3,version:'v1',locked:[],type:'Чай',name:'Дрип 2',workshopStock:5,workshopDate:'02.10.2026',workshopAddress:'Цех Б',morningTotal:15,remoteStock:10,remoteDate:'02.10.2026',remoteAddress:'Дальний Б'}];
function visible(){return rows.map(row=>{const copy={...row};if(role!=='admin'){delete copy.remoteStock;delete copy.remoteDate;delete copy.remoteAddress;}return copy;});}
window.addEventListener('message',event=>{const d=event.data;if(event.origin!==origin||d.nonce!==nonce)return;let result;
if(d.action==='login'){if(d.password!=='correct'){result={ok:false,error:'Неверный пароль.'};}else{role=d.role;result={ok:true,role,rows:visible(),token:'token-'+role};}}
if(d.action==='logout'){role='viewer';result={ok:true};}
if(d.action==='list'){result={ok:true,role,rows:visible()};}
if(d.action==='update'){const row=rows.find(r=>r.row===d.row);if(d.version!==row.version){result={ok:false,error:'Позиция уже изменилась.',code:'CONFLICT'};}else{Object.assign(row,d.patch);row.version='v2';result={ok:true,role,rows:visible()};}}
window.top.postMessage({channel:'drips-stock',nonce,id:d.id,result},origin);});window.top.postMessage({channel:'drips-stock',nonce,ready:true},origin);
</script>`}));
await page.goto(base+'/#home');await page.getByRole('link',{name:/Дрипы сток/}).first().click();await page.waitForSelector('#dripsView:not([hidden])');
assert.equal(await page.locator('#collectorsView').isVisible(),false);assert.equal(await page.title(),'Дрипы сток · Смена');
await page.locator('#dripsConnect').click();await page.locator('#dripsEndpoint').fill('https://evil.example/exec');await page.locator('#dripsConnectionForm button').click();assert.match(await page.locator('#dripsConnectionError').innerText(),/Нужен адрес/);
await page.locator('#dripsEndpoint').fill('https://script.google.com/macros/s/TEST/exec');await page.locator('#dripsConnectionForm button').click();await page.waitForFunction(()=>document.getElementById('dripsCount').textContent==='2');
assert.equal(await page.locator('#dripsTableHead th').count(),6);assert.equal(await page.locator('#dripsWorkshopTotal').innerText(),'25');
await page.locator('#dripsSearch').fill('Дальний');assert.match(await page.locator('#dripsTableBody').innerText(),/Ничего не найдено/);await page.locator('#dripsSearch').fill('');
await page.locator('#dripsType').selectOption('Чай');assert.equal(await page.locator('#dripsTableBody tr').count(),1);await page.locator('#dripsType').selectOption('');
await page.locator('#dripsSort').selectOption('workshopStock');assert.match(await page.locator('#dripsTableBody tr').first().innerText(),/Дрип 2/);await page.locator('#dripsDirection').click();assert.match(await page.locator('#dripsTableBody tr').first().innerText(),/Дрип 10/);
await page.locator('#dripsAccount').click();await page.locator('#dripsPassword').fill('wrong');await page.locator('#dripsLoginForm button').click();await page.waitForFunction(()=>document.getElementById('dripsLoginError').textContent==='Неверный пароль.');
await page.locator('#dripsPassword').fill('correct');await page.locator('#dripsLoginForm button').click();await page.waitForFunction(()=>document.getElementById('dripsRole').textContent==='Сотрудник');
await page.locator('#dripsTableBody button').first().click();assert.equal(await page.locator('#dripsEditFields input').count(),3);
await page.locator('#dripsEditFields input[name=workshopStock]').fill('22');await page.locator('#dripsSave').click();await page.waitForFunction(()=>document.getElementById('dripsWorkshopTotal').textContent==='27');assert.match(await page.locator('#dripsNotice').innerText(),/сохранены/);
await page.locator('#dripsAccount').click();await page.waitForFunction(()=>document.getElementById('dripsRole').textContent==='Просмотр');await page.locator('#dripsAccount').click();await page.locator('#dripsLoginRole').selectOption('admin');await page.locator('#dripsPassword').fill('correct');await page.locator('#dripsLoginForm button').click();await page.waitForFunction(()=>document.getElementById('dripsRole').textContent==='Администратор');assert.equal(await page.locator('#dripsTableHead th').count(),10);
await page.locator('#dripsSearch').fill('Дальний А');assert.equal(await page.locator('#dripsTableBody tr').count(),1);await page.locator('#dripsTableBody button').click();assert.equal(await page.locator('#dripsEditFields input').count(),9);assert.equal(await page.locator('input[name=morningTotal]').isDisabled(),true);await page.locator('input[name=remoteAddress]').fill('Дальний В');await page.locator('#dripsSave').click();await page.waitForSelector('#dripsEditModal:not(.open)',{state:'attached'});await page.locator('#dripsSearch').fill('Дальний В');assert.match(await page.locator('#dripsTableBody').innerText(),/Дальний В/);
await page.locator('#dripsAccount').click();await page.waitForFunction(()=>document.getElementById('dripsRole').textContent==='Просмотр');assert.equal(await page.locator('#dripsTableHead th').count(),6);assert.match(await page.locator('#dripsTableBody').innerText(),/Ничего не найдено/);await page.locator('#dripsSearch').fill('');
await page.setViewportSize({width:390,height:844});assert.equal(await page.locator('#dripsView').evaluate(el=>el.getBoundingClientRect().right<=innerWidth),true);await page.screenshot({path:'/tmp/drips-mobile.png',fullPage:true});
await page.setViewportSize({width:1440,height:1000});await page.screenshot({path:'/tmp/drips-desktop.png',fullPage:true});
await page.getByRole('link',{name:/Топ сборщиков/}).first().click();await page.waitForSelector('#dripsView',{state:'hidden'});assert.equal(await page.locator('#dripsView').isVisible(),false);assert.equal(await page.locator('#collectorsView').isVisible(),true);
assert.deepEqual(errors,[]);console.log('PASS: browser routes, source validation, bridge round-trip, search, type filter, sorting, employee edit, administrator edit, formula guard, logout data removal, responsive layout and collectors navigation.');await browser.close();
})().catch(async e=>{console.error(e);await browser?.close();process.exitCode=1;});
