const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const ctx=vm.createContext({norm:value=>String(value).trim().toLowerCase(),sheetName:date=>date.toISOString().slice(0,10)});vm.runInContext(fs.readFileSync('public/js/calculations.js','utf8'),ctx);
assert.equal(vm.runInContext('formatAverage(1234.6)',ctx),'1 235');assert.equal(vm.runInContext('formatAverage(null)',ctx),'—');
const gap=vm.runInContext('rankGapCells([{value:100},{value:90},{value:85}],2,row=>row.value)',ctx);assert(gap.includes('>+15</div>'));assert(gap.includes('>+5</div>'));
assert(!vm.runInContext('rankGapCells([{value:100}],0,row=>row.value)',ctx).includes('+'));
assert(vm.runInContext('rankGapCells([{value:100},{value:100}],1,row=>row.value)',ctx).includes('>+0</div>'));
const ranked=vm.runInContext('monthlyRanking([{name:"А",total:100,shifts:2},{name:"Б",total:120,shifts:4}],"total")',ctx);assert.equal(ranked[0].name,'А');
const shifts=vm.runInContext('shiftDatesByPerson([{name:"Анна",date:"01.10.2026"},{name:"Анна",date:"01.10.2026"},{name:"Анна",date:"02.10.2026"}]).get("анна").size',ctx);assert.equal(shifts,2);
console.log('PASS: rounded averages, leader/previous gaps, ties, monthly ranking and unique shifts.');
