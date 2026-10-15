const {spawnSync}=require('node:child_process');
const assert=require('node:assert/strict');
const result=spawnSync(process.execPath,['tests/server/local-client.test.cjs','--bitrix-storage-blocked'],{encoding:'utf8'});
assert.equal(result.status,0,result.stdout+'\n'+result.stderr);
console.log('PASS: full client startup, settings and weights save with all browser storage blocked in Bitrix mode');
