import {execFileSync,spawn} from 'node:child_process';
import {mkdirSync,createWriteStream,createReadStream,existsSync} from 'node:fs';
import {writeFile,link,unlink,stat} from 'node:fs/promises';
import {dirname,resolve,basename} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createGzip} from 'node:zlib';
import {pipeline} from 'node:stream/promises';
import {createHash,randomBytes} from 'node:crypto';

const root=fileURLToPath(new URL('../',import.meta.url));
const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim();
if(git('status','--porcelain','--untracked-files=no'))throw Error('Сначала сохраните все изменения исходников в коммит.');
const commit=git('rev-parse','HEAD');
const output=resolve(process.argv[2]||`${root}/releases/butylochnitsa-${commit.slice(0,8)}.tar.gz`);
if([output,output+'.sha256',output+'.json'].some(existsSync))throw Error('Пакет или его метаданные уже существуют.');
const allowed=['Dockerfile','.dockerignore','.gitignore','compose.yaml','package.json','package-lock.json','README.md','AGENTS.md','.agents/tool-sources.json','.agents/skills/frontend-design','public','server','scripts','deploy','docs','tests'];
const files=git('ls-tree','-r','--name-only',commit,'--',...allowed).split('\n');
if(files.some(file=>/(^|\/)(?:\.env|\.admin-password|backups|node_modules|\.git)(?:\/|$)/.test(file)))throw Error('В пакет попал запрещённый путь.');
mkdirSync(dirname(output),{recursive:true});
const temporary=output+'.partial-'+randomBytes(6).toString('hex');
const child=spawn('git',['archive','--format=tar','--prefix=butylochnitsa/',commit,...allowed],{cwd:root,stdio:['ignore','pipe','inherit']});
const exited=new Promise((resolve,reject)=>{child.on('error',reject);child.on('exit',code=>code===0?resolve():reject(Error('git archive failed')));});
try {
 await Promise.all([pipeline(child.stdout,createGzip(),createWriteStream(temporary,{flags:'wx',mode:0o600})),exited]);
 await link(temporary,output);
}catch(error){child.kill();throw error;}
finally{await unlink(temporary).catch(()=>{});}
const hash=createHash('sha256');for await(const chunk of createReadStream(output))hash.update(chunk);
const sha256=hash.digest('hex');
await writeFile(output+'.sha256',`${sha256}  ${basename(output)}\n`,{mode:0o600,flag:'wx'});
await writeFile(output+'.json',JSON.stringify({project:'Бутылочница',commit,branch:git('branch','--show-current'),sha256,bytes:(await stat(output)).size,files,containsCredentials:false,createdAt:new Date().toISOString()},null,2)+'\n',{mode:0o600,flag:'wx'});
console.log(`Пакет: ${output}\nКоммит: ${commit}\nSHA256: ${sha256}\nФайлов: ${files.length}; секреты и база исключены.`);
