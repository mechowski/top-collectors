import {randomBytes,scryptSync} from 'node:crypto';
import {writeFileSync,existsSync} from 'node:fs';
if(existsSync('.env'))throw new Error('.env уже существует; настройки не перезаписаны.');
const password=randomBytes(18).toString('base64url');
const salt=randomBytes(16).toString('hex');
const hash=scryptSync(password,salt,64).toString('hex');
writeFileSync('.env',`DB_PASSWORD=${randomBytes(24).toString('hex')}\nADMIN_HASH=${salt}:${hash}\n`,{mode:0o600,flag:'wx'});
console.log(`Настройки созданы. Пароль администратора: ${password}\nСохраните его в менеджере паролей.`);
