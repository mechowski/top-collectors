const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const ctx=vm.createContext({Intl,Date,document:{getElementById(){return null;},querySelectorAll(){return[];}},localStorage:{getItem(){return null;}}});
vm.runInContext(fs.readFileSync('public/js/carriers.js','utf8').split("document.addEventListener('DOMContentLoaded'")[0],ctx);
const run=s=>vm.runInContext(s,ctx);
run(`var fixture={headers:['Код','**Доставка','Статус'],rows:[['1','Яндекс','Собран'],['1','Яндекс','В работе'],['2','Яндекс','Собран'],['3','integral','Собран'],['3','integral','Собран'],['4','Самовывоз','Собран'],['','Яндекс','Собран']]};`);
assert.equal(run('calculateCarriers(fixture)[0].total'),2);
assert.equal(run('calculateCarriers(fixture)[0].assembled'),1);
assert.equal(run('calculateCarriers(fixture)[0].percent'),50);
assert.equal(run('calculateCarriers(fixture)[1].total'),1);
assert.equal(run('calculateCarriers(fixture)[1].percent'),100);
assert.equal(run("calculateCarriers({headers:['Код','Доставка','Статус'],rows:[]})[0].total"),0);
assert.throws(()=>run('calculateCarriers({headers:[],rows:[]})'));
assert.throws(()=>run("calculateCarriers({headers:['Другое','Доставка','Статус'],rows:[]})"),/Не найден столбец «Код»\./,'a missing order ID column must not claim that existing delivery/status columns are missing');
assert.throws(()=>run("calculateCarriers({headers:[']',']','Доставка','Статус'],rows:[]})"),/Не найден столбец «Код»\./,'ambiguous legacy headers must not select an arbitrary ID');
assert.equal(run("calculateCarriers({headers:[']','Доставка','Статус'],rows:[['001','Яндекс','Собран'],['001','Яндекс',''],['002','Яндекс','Собран']]})[0].assembled"),1,'the confirmed legacy ID header follows the same per-order all-rows rule');
assert.equal(run("calculateCarriers({headers:[']','Код','Доставка','Статус'],rows:[['same','001','Яндекс','Собран'],['same','002','Яндекс','Собран']]})[0].total"),2,'the canonical order ID header takes precedence over a legacy column');
assert.throws(()=>run("calculateCarriers({headers:['Код','Доставка'],rows:[]},{statusCol:'9'})"),/Не найден столбец «Статус»\./,'an out-of-range saved status index is not a valid status column');
assert.equal(run("calculateCarriers({headers:['** Код **','** Доставка **','** Статус **'],rows:[['A1','Яндекс','Собран']]})[0].assembled"),1,'decorated headers with surrounding spaces resolve correctly');
assert.equal(run("carrierToday(new Date('2026-09-30T21:00:00Z'))"),'01.10.2026');
assert.equal(run("carrierCountdown(CARRIERS[0],new Date('2026-09-30T12:59:00Z')).text"),'До контрольного времени 00:01:00');
assert.equal(run("carrierCountdown(CARRIERS[0],new Date('2026-09-30T13:00:00Z')).late"),true);
assert.equal(run("carrierCountdown(CARRIERS[1],new Date('2026-09-30T14:00:00Z')).text"),'До контрольного времени 01:00:00');
ctx.norm=value=>String(value??'').trim().toLowerCase().replace(/ё/g,'е');
vm.runInContext(fs.readFileSync('public/js/date-utils.js','utf8'),ctx);
vm.runInContext(fs.readFileSync('public/js/calculations.js','utf8'),ctx);
ctx.resolveWholesaleColumns=()=>({nameIndex:0,qtyIndex:1,typeIndex:3});
const app=fs.readFileSync('public/js/app.js','utf8');vm.runInContext(app.slice(app.indexOf('function mergeWaybillRows('),app.indexOf("\n$('adminOpen').onclick")),ctx);
const carrierCode=fs.readFileSync('public/js/carriers.js','utf8');vm.runInContext(carrierCode.slice(carrierCode.indexOf('function updateWholesaleProgress(')),ctx);
run(`var target=new Date(2026,9,8),shipment={name:'Путевой лист Октябрь',sheet:{headers:['ФИО','Кол-во шт в заказе','Статус','Тип','Код'],rows:[
 ['08.10.2026','','','',''],['Иван',10,'Собран','Опт','1'],['Анна',10,'Ждем','Опт','2'],['',10,'','Опт','3'],['Борис',10,'','Опт','4'],['','','','','']
]}};updateWholesaleProgress([shipment],target);`);
assert.equal(run('wholesaleProgressState.stats.total'),4);assert.equal(run('wholesaleProgressState.stats.assembled'),1);assert.equal(run('wholesaleProgressState.stats.percent'),25);
run(`shipment.sheet.rows[3][0]='-';shipment.sheet.rows.push(shipment.sheet.headers);updateWholesaleProgress([shipment],target);`);assert.equal(run('wholesaleProgressState.stats.total'),4,'unassigned placeholders count; repeated headers do not');
run(`shipment.sheet.rows.push(['',0,'','Опт','5'],['',5,'','Опт',''],['',5,'Собран','Опт',''],['',10,'Собран','ОЗОН ФБС','F1'],['',10,'Собран','ВБ ФБС','F2'],['',10,'Собран','ЯНДЕКС ФБС','F3'],['Иван',10,'','Опт','1'],['09.10.2026','','','',''],['',10,'Собран','Опт','tomorrow']);updateWholesaleProgress([shipment],target);`);
assert.equal(run('wholesaleProgressState.stats.total'),7);assert.equal(run('wholesaleProgressState.stats.assembled'),1,'duplicate ID is not ready when one row still has an empty status');assert.equal(run('wholesaleProgressState.stats.percent'),14);
run(`var overlap={name:'Путевой лист Сентябрь',sheet:{headers:shipment.sheet.headers,rows:[['08.10.2026','','','',''],['',10,'Собран','Опт','extra']]}};updateWholesaleProgress([overlap,shipment],target);`);
assert.equal(run('wholesaleProgressState.stats.total'),7,'the physical month owns duplicated dates');
run(`shipment.sheet.headers=['ФИО','Кол-во шт в заказе','Статус','Тип'];shipment.sheet.rows=[['08.10.2026','','',''],['',5,'','Опт'],['',5,'Собран','Опт'],['','','','']];updateWholesaleProgress([shipment],target);`);
assert.equal(run('wholesaleProgressState.stats.total'),2);assert.equal(run('wholesaleProgressState.stats.assembled'),1);
run(`shipment.sheet.headers=['ФИО','Кол-во шт в заказе','Статус','Тип','Код','Клиент','Грузополучатель'];
 shipment.sheet.rows=[['08.10.2026','','','','','',''],
 ['',0,'','Опт','','ИП Первый','09.10.2026'],
 ['',null,'','Опт','#REF!','','ИП Второй'],
 ['',0,'','Опт','#REF!','ИП Первый',''],
 ['',8,'Собран','ОЗОН ФБС','','ФБС клиент',''],
 ['','','','ВБ ФБС','','ФБС клиент',''],
 ['','','','ЯНДЕКС ФБС','','ФБС клиент',''],
 ['','','','','','Заявка на поставку № 1 — ВАЖНО ДЛЯ ВОДИТЕЛЯ',''],
 ['','','','','','Время отгрузки, план: 08.10.2026, 13:00',''],
 ['','','','','','Итого',''],shipment.sheet.headers];
 updateWholesaleProgress([shipment],target);`);
assert.equal(run('wholesaleProgressState.stats.total'),3,'client-only orders, including repeated clients and formula-error IDs, count before assembly; FBS and notes do not');
assert.equal(run('wholesaleProgressState.stats.assembled'),0);assert.equal(run('wholesaleProgressState.stats.percent'),0);
run(`shipment.sheet.rows[1][0]='Анна';shipment.sheet.rows[1][1]=10;shipment.sheet.rows[1][2]='Собран';updateWholesaleProgress([shipment],target);`);
assert.equal(run('wholesaleProgressState.stats.total'),3,'filling an existing order does not change the shipment denominator');
assert.equal(run('wholesaleProgressState.stats.assembled'),1);assert.equal(run('wholesaleProgressState.stats.percent'),33);
run(`shipment.sheet.rows[2][2]='Собран';shipment.sheet.rows[3][2]='Собран';updateWholesaleProgress([shipment],target);`);
assert.equal(run('wholesaleProgressState.stats.total'),3);assert.equal(run('wholesaleProgressState.stats.percent'),100);
console.log('PASS: carriers and wholesale progress, unassigned orders, empty statuses, empty rows, optional IDs, duplicate partial assembly, FBS exclusion, date and month ownership.');
