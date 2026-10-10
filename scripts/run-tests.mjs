import {spawnSync} from 'node:child_process';
import {readdirSync} from 'node:fs';
import {join,relative} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));
function discover(directory) {
 return readdirSync(directory,{withFileTypes:true}).flatMap(entry=>{
  const path=join(directory,entry.name);
  return entry.isDirectory()?discover(path):entry.isFile()&&/\.test\.(?:cjs|mjs)$/.test(entry.name)?[relative(root,path)]:[];
 });
}
const files=process.argv.slice(2);
if(!files.length)files.push(...discover(join(root,'tests')).sort());
const failed=[];
for(const file of files) {
 console.log('\nTEST:',file);
 const result=spawnSync(process.execPath,[file],{cwd:root,stdio:'inherit'});
 if(result.error||result.status!==0) {
  failed.push(file);
  if(result.error)console.error(result.error.message);
  if(result.signal)console.error('Test process terminated:',result.signal);
 }
}
console.log(`\nTests: ${files.length-failed.length}/${files.length} files passed`);
if(failed.length) {
 console.error('Failed test files:\n'+failed.map(file=>'  '+file).join('\n'));
 process.exitCode=1;
}
