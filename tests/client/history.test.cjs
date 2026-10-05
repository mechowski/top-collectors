const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');const ctx=vm.createContext({Date,Intl});vm.runInContext(fs.readFileSync('public/js/date-utils.js','utf8'),ctx);const run=s=>vm.runInContext(s,ctx);
run('selectedPeriod.anchor=new Date(2024,1,29)');assert.equal(run("periodDates('month').length"),29);assert.equal(run("sheetName(selectedRange('week').start)"),'26.02.2024');assert.equal(run("sheetName(selectedRange('week').end)"),'03.03.2024');assert.equal(run('selectedWholesaleName()'),'Путевой лист Февраль');
run('selectedPeriod.anchor=new Date(2026,7,1)');assert.equal(run("sheetName(selectedRange('week').start)"),'27.07.2026');assert.equal(run("sheetName(selectedRange('week').end)"),'02.08.2026');assert.equal(run("periodDates('month').length"),31);assert.equal(run("sheetName(wholesalePeriod('today').start)"),'03.08.2026');assert.equal(run("sheetName(selectedRange('today').start)"),'01.08.2026');
assert.equal(run("sheetName(moscowDate(new Date('2026-09-30T22:00:00Z')))"),'01.10.2026');


run('selectedPeriod.anchor=new Date(2026,9,1)');assert.equal(run("sheetName(wholesalePeriod('today').start)"),'02.10.2026');assert.equal(run("sheetName(wholesalePeriod('month').start)"),'02.10.2026');run('selectedPeriod.anchor=new Date(2026,8,30)');assert.equal(run("sheetName(wholesalePeriod('month').end)"),'01.10.2026');assert.equal(run("sheetName(wholesalePeriod('today').start)"),'01.10.2026');

run('selectedPeriod.anchor=new Date(2026,8,30)');const septemberWeek=run("JSON.stringify([sheetName(selectedRange('week').start),sheetName(selectedRange('week').end)])");run('selectedPeriod.anchor=new Date(2026,9,1)');assert.equal(run("JSON.stringify([sheetName(selectedRange('week').start),sheetName(selectedRange('week').end)])"),septemberWeek);assert.equal(septemberWeek,'["28.09.2026","04.10.2026"]');
run('selectedPeriod.anchor=new Date(2025,11,31)');assert.equal(run("sheetName(selectedRange('week').start)"),'29.12.2025');assert.equal(run("sheetName(selectedRange('week').end)"),'04.01.2026');
run('selectedPeriod.live=false;selectedPeriod.anchor=new Date(2024,0,1);syncLivePeriod()');assert.equal(run('sheetName(selectedPeriod.anchor)'),'01.01.2024');run('selectedPeriod.live=true;syncLivePeriod()');assert.equal(run('sheetName(selectedPeriod.anchor)'),run('sheetName(moscowDate())'));
assert(run("periodDates('week').every(d=>d<=moscowDate())"));

console.log('PASS: cross-month/year weeks, leap year, unchanged waybill workdays, live rollover and fixed archive date.');

run('selectedPeriod.anchor=new Date(2026,8,30)');assert.equal(run("mainPeriodDates('month').length"),22);assert(run("mainPeriodDates('month').every(isWorkday)"));run('selectedPeriod.anchor=new Date(2026,8,5)');assert.equal(run("mainPeriodDates('today').length"),0);
