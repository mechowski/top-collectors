import {randomBytes,scryptSync} from 'node:crypto';
import {readFileSync,writeFileSync,existsSync,unlinkSync,statSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';

export function validateDomain(value) {
 const domain=String(value||'').toLowerCase();
 if(domain.length>253||!domain.includes('.')||!domain.split('.').every(label=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))||/^\d+(?:\.\d+){3}$/.test(domain)||/\.(?:local|localhost|test|invalid|example)$/.test(domain)||/^(?:.+\.)?example\.(?:com|org|net)$/.test(domain))throw Error('Укажите реальный DNS-домен без https://, порта и пути.');
 return domain;
}
export function parseEnv(source) {
 const values={};
 for(const line of source.split(/\r?\n/)) {
  if(!line.trim()||line.trim().startsWith('#'))continue;
  const match=/^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);
  if(!match||Object.hasOwn(values,match[1]))throw Error('Некорректная или повторная строка в .env.');
  values[match[1]]=match[2];
 }
 return values;
}
export function checkSettings(directory=process.cwd()) {
 const path=join(directory,'.env'),values=parseEnv(readFileSync(path,'utf8'));
 const mode=values.VPS_MODE||'https';
 if(!['https','external-https','tunnel'].includes(mode))throw Error('VPS_MODE должен быть https, external-https или tunnel.');
 const domain=mode!=='tunnel'?validateDomain(values.DOMAIN):undefined;
 const origin=mode!=='tunnel'?`https://${domain}`:'http://localhost:8080';
 if(values.APP_ORIGIN!==origin)throw Error(`APP_ORIGIN должен точно совпадать с ${origin}.`);
 if(!/^[a-z0-9][a-z0-9_-]*$/.test(values.COMPOSE_PROJECT_NAME||''))throw Error('Задайте постоянный COMPOSE_PROJECT_NAME.');
 if(!/^[a-f0-9]{48}$/.test(values.DB_PASSWORD||'')||!/^[a-f0-9]{32}:[a-f0-9]{128}$/.test(values.ADMIN_HASH||''))throw Error('Не настроены сгенерированные DB_PASSWORD / ADMIN_HASH.');
 if(values.APP_DB_USER!=='smena_app'||!/^[a-f0-9]{48}$/.test(values.APP_DB_PASSWORD||'')||values.APP_DB_PASSWORD===values.DB_PASSWORD)throw Error('Не настроена отдельная ограниченная роль приложения.');
 if(process.platform!=='win32'&&(statSync(path).mode&0o077))throw Error('.env должен иметь права 0600.');
 return {mode,domain,origin:values.APP_ORIGIN,project:values.COMPOSE_PROJECT_NAME};
}
export function initialize(domain,directory=process.cwd(),mode='https') {
 if(!['https','external-https','tunnel'].includes(mode))throw Error('VPS_MODE должен быть https, external-https или tunnel.');
 if(mode!=='tunnel')domain=validateDomain(domain);
 const env=join(directory,'.env'),credential=join(directory,'.admin-password');
 if(existsSync(env)||existsSync(credential))throw Error('.env или .admin-password уже существует; повторная настройка запрещена.');
 const password=randomBytes(18).toString('base64url'),salt=randomBytes(16).toString('hex');
 const hash=scryptSync(password,salt,64).toString('hex');
 writeFileSync(credential,password+'\n',{mode:0o600,flag:'wx'});
 try {
  writeFileSync(env,`COMPOSE_PROJECT_NAME=butylochnitsa\nVPS_MODE=${mode}\n${mode!=='tunnel'?`DOMAIN=${domain}\n`:''}APP_ORIGIN=${mode!=='tunnel'?`https://${domain}`:'http://localhost:8080'}\nDB_PASSWORD=${randomBytes(24).toString('hex')}\nAPP_DB_USER=smena_app\nAPP_DB_PASSWORD=${randomBytes(24).toString('hex')}\nADMIN_HASH=${salt}:${hash}\n`,{mode:0o600,flag:'wx'});
 }catch(error){unlinkSync(credential);throw error;}
 return checkSettings(directory);
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
 try {
  const [command,domain]=process.argv.slice(2);
  if(!['init','init-external','init-tunnel','check'].includes(command))throw Error('Использование: vps-config.mjs init DOMAIN | init-external DOMAIN | init-tunnel | check');
  const result=command==='check'?checkSettings():initialize(domain,process.cwd(),command==='init-tunnel'?'tunnel':command==='init-external'?'external-https':'https');
  console.log(`Настройки проверены: ${result.origin}; Compose-проект ${result.project}.`);
  if(command.startsWith('init'))console.log('Пароль администратора записан в .admin-password (0600). Перенесите его в менеджер паролей.');
 }catch(error){console.error('VPS:',error.message);process.exitCode=1;}
}
