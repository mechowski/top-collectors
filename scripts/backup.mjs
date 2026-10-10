import {spawn} from 'node:child_process';
import {createWriteStream,createReadStream,existsSync,mkdirSync} from 'node:fs';
import {pipeline} from 'node:stream/promises';
import {link,unlink} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import {dirname} from 'node:path';
const [mode='backup',path=`backups/smena-${new Date().toISOString().replace(/[:.]/g,'-')}.sql`]=process.argv.slice(2);
if(!['backup','restore'].includes(mode))throw new Error('Использование: node scripts/backup.mjs backup|restore путь.sql');
if(mode==='backup'){mkdirSync(dirname(path),{recursive:true});if(existsSync(path))throw new Error('Файл уже существует');}
if(mode==='restore'&&(!existsSync(path)||process.env.CONFIRM_RESTORE!=='YES'))throw new Error('Остановите app и задайте CONFIRM_RESTORE=YES. Восстановление заменяет данные.');
const args=['compose','exec','-T','db',mode==='backup'?'pg_dump':'psql','-U','smena','-d','smena',...(mode==='backup'?['--clean','--if-exists']:['-v','ON_ERROR_STOP=1','--single-transaction'])];
const child=spawn('docker',args,{stdio:['pipe','pipe','inherit']});
const exited=new Promise((resolve,reject)=>{child.on('error',reject);child.on('exit',code=>code===0?resolve():reject(new Error(`Docker завершился с кодом ${code}`)));});
if(mode==='backup'){
 const temporary=path+'.partial-'+randomBytes(8).toString('hex');
 child.stdin.end();
 try {
  await Promise.all([pipeline(child.stdout,createWriteStream(temporary,{flags:'wx',mode:0o600})),exited]);
  await link(temporary,path); // Publish exclusively, only after a successful pg_dump.
 }catch(error){child.kill();throw error;}
 finally{await unlink(temporary).catch(()=>{});}
}else{child.stdout.pipe(process.stdout);await Promise.all([pipeline(createReadStream(path),child.stdin),exited]);}
console.log('Готово:',path);
