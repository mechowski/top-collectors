const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('public/js/migrate-local.js','utf8');
const core=fs.readFileSync('public/js/drips-stock-core.js','utf8');
function run(port,values={},hash='') {
  const stored=new Map(Object.entries(values)),status={textContent:''};let redirected='',cleaned=false;
  const context=vm.createContext({URL,URLSearchParams,Intl,JSON,Object,String,Error,encodeURIComponent,decodeURIComponent,
    location:{hostname:'localhost',protocol:'http:',port,hash,pathname:'/migrate.html',replace(url){redirected=url;}},
    history:{replaceState(){cleaned=true;}},document:{getElementById(){return status;}},
    localStorage:{getItem(key){return stored.get(key)??null;},setItem(key,value){stored.set(key,value);}}});
  vm.runInContext(core,context);vm.runInContext(source,context);return {stored,status,redirected,cleaned};
}
const endpoint='https://script.google.com/macros/s/EXAMPLE/exec',sheet='https://docs.google.com/spreadsheets/d/EXAMPLE/edit?gid=0';
const exported=run('8000',{dripsStockEndpointV1:endpoint,dripsStockSourceV1:sheet,smenaThemeV1:'light',password:'never-transfer',session:'never-transfer'});
assert(exported.redirected.startsWith('http://localhost:3000/migrate.html#'));
const payload=JSON.parse(decodeURIComponent(exported.redirected.split('#')[1]));assert.deepEqual(Object.keys(payload).sort(),['dripsStockEndpointV1','dripsStockSourceV1','smenaThemeV1']);
const imported=run('3000',{},'#'+encodeURIComponent(JSON.stringify(payload)));assert.equal(imported.stored.get('dripsStockEndpointV1'),endpoint);assert.equal(imported.stored.get('dripsStockSourceV1'),sheet);assert.equal(imported.redirected,'/#drips');assert(imported.cleaned);
const existing=run('3000',{smenaThemeV1:'dark'},'#'+encodeURIComponent(JSON.stringify(payload)));assert.equal(existing.stored.get('smenaThemeV1'),'dark');
const invalid=run('3000',{},'#'+encodeURIComponent(JSON.stringify({dripsStockEndpointV1:'https://evil.example/exec'})));assert.equal(invalid.stored.size,0);assert.match(invalid.status.textContent,/Некорректный/);assert(invalid.cleaned);
console.log('PASS: local port migration, approved settings only, preserved destination settings, URL validation and fragment cleanup');
