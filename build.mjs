import {mkdirSync,copyFileSync,readdirSync} from 'node:fs';
mkdirSync('dist',{recursive:true});
for(const file of readdirSync('.'))if(file==='index.html'||file.endsWith('.css')||(file.endsWith('.js')&&!file.endsWith('.test.js')))copyFileSync(file,`dist/${file}`);
console.log('Static portal built');
