import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {StaticAssets} from '../../server/static.mjs';

const assets=new StaticAssets();
for(const filename of ['manrope-latin-wght-normal.woff2','manrope-cyrillic-wght-normal.woff2']) {
 const path='fonts/'+filename,expected=await readFile(new URL('../../public/'+path,import.meta.url));
 const asset=await assets.get(path);
 assert.equal(asset.type,'font/woff2');
 assert(Buffer.isBuffer(asset.file));
 assert.deepEqual(asset.file,expected,'WOFF2 must be returned byte-for-byte');
 assert.equal(asset.file.subarray(0,4).toString(),'wOF2');
 assert.strictEqual(await assets.get(path),asset,'assets are shared between repeated requests');
}
const logo=await assets.get('assets/butylochnitsa.svg');
assert.equal(logo.type,'image/svg+xml');
assert.equal(logo.file,await readFile(new URL('../../public/assets/butylochnitsa.svg',import.meta.url),'utf8'));
const html=await assets.get('index.html');
assert.equal(typeof html.file,'string');
assert(html.file.includes('js/local-client.js'));
const app=await assets.get('js/app.js');
assert.equal(typeof app.file,'string');
assert(!app.file.trim().endsWith('loadAll();'));
await assert.rejects(assets.get('fonts/missing.woff2'),error=>error.status===404);
console.log('PASS: exact WOFF2 bytes/MIME/cache and unchanged text-asset transformations');
