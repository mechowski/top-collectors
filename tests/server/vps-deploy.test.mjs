import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,stat,rm,readdir,mkdir,copyFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,delimiter} from 'node:path';
import {spawnSync} from 'node:child_process';
import {initialize,checkSettings,validateDomain,parseEnv} from '../../scripts/vps-config.mjs';

const root=await mkdtemp(join(tmpdir(),'butylochnitsa-vps-'));
try {
 for(const domain of ['https://site.ru','site.ru/path','site.ru:443','site.ru\nX=Y','site..ru','127.0.0.1','stats.example.com','site.local','site.test','-site.ru'])assert.throws(()=>validateDomain(domain));
 assert.equal(validateDomain('STATS.COMPANY.RU'),'stats.company.ru');
 assert.throws(()=>parseEnv('DOMAIN=a.ru\nDOMAIN=b.ru'));
 const result=initialize('stats.company.ru',root);
 assert.equal(result.origin,'https://stats.company.ru');
 const env=await readFile(join(root,'.env'),'utf8'),password=await readFile(join(root,'.admin-password'),'utf8');
 assert(!env.includes(password.trim()),'plaintext admin password must not enter container environment');
 for(const path of ['.env','.admin-password'])assert.equal((await stat(join(root,path))).mode&0o777,0o600);
 assert.throws(()=>initialize('other.company.ru',root));assert.equal(await readFile(join(root,'.env'),'utf8'),env);
 await writeFile(join(root,'.env'),env.replace('APP_ORIGIN=https://stats.company.ru','APP_ORIGIN=https://other.company.ru'));
 assert.throws(()=>checkSettings(root),/APP_ORIGIN/);
 await writeFile(join(root,'.env'),env,{mode:0o600});
 const cli=spawnSync(process.execPath,[join(process.cwd(),'scripts/vps-config.mjs'),'check'],{cwd:root,encoding:'utf8'});
 assert.equal(cli.status,0,cli.stderr);assert(!cli.stdout.includes(password.trim()));
 assert(!cli.stdout.includes(parseEnv(env).DB_PASSWORD));assert(!cli.stdout.includes(parseEnv(env).ADMIN_HASH));
 assert.notEqual(parseEnv(env).APP_DB_PASSWORD,parseEnv(env).DB_PASSWORD);
 await writeFile(join(root,'.env'),env.replace(parseEnv(env).APP_DB_PASSWORD,parseEnv(env).DB_PASSWORD));
 assert.throws(()=>checkSettings(root),/ограниченная роль/);
 await writeFile(join(root,'.env'),env,{mode:0o600});
 // SSH-only access must not require a domain or silently publish HTTPS ports.
 const tunnelRoot=join(root,'tunnel');await mkdir(tunnelRoot);
 const tunnel=initialize(undefined,tunnelRoot,'tunnel');
 assert.equal(tunnel.mode,'tunnel');assert.equal(tunnel.origin,'http://localhost:8080');
 const tunnelEnv=await readFile(join(tunnelRoot,'.env'),'utf8');
 assert(!Object.hasOwn(parseEnv(tunnelEnv),'DOMAIN'));
 assert.throws(()=>initialize(undefined,tunnelRoot,'tunnel'));
 await writeFile(join(tunnelRoot,'.env'),tunnelEnv.replace('http://localhost:8080','http://localhost:3000'));
 assert.throws(()=>checkSettings(tunnelRoot),/APP_ORIGIN/);
 await writeFile(join(tunnelRoot,'.env'),tunnelEnv.replace('VPS_MODE=tunnel','VPS_MODE=unknown'));
 assert.throws(()=>checkSettings(tunnelRoot),/VPS_MODE/);
 assert.throws(()=>initialize(undefined,tunnelRoot,'unknown'),/VPS_MODE/);
 await writeFile(join(tunnelRoot,'.env'),tunnelEnv,{mode:0o600});
 await writeFile(join(root,'.env'),env.replace('VPS_MODE=https\n',''),{mode:0o600});
 assert.equal(checkSettings(root).mode,'https','existing HTTPS installations remain compatible');
 await writeFile(join(root,'.env'),env,{mode:0o600});
 // Existing HTTPS proxies need the public origin without the bundled Caddy.
 const externalRoot=join(root,'external');await mkdir(externalRoot);
 const external=initialize('stats.company.ru',externalRoot,'external-https');
 assert.equal(external.mode,'external-https');assert.equal(external.origin,'https://stats.company.ru');
 const externalEnv=await readFile(join(externalRoot,'.env'),'utf8');
 assert.equal(parseEnv(externalEnv).DOMAIN,'stats.company.ru');
 for(const wrong of ['http://localhost:8080','http://stats.company.ru','https://stats.company.ru/']) {
  await writeFile(join(externalRoot,'.env'),externalEnv.replace('APP_ORIGIN=https://stats.company.ru','APP_ORIGIN='+wrong));
  assert.throws(()=>checkSettings(externalRoot),/APP_ORIGIN/);
 }
 await writeFile(join(externalRoot,'.env'),externalEnv.replace('DOMAIN=stats.company.ru','DOMAIN='));
 assert.throws(()=>checkSettings(externalRoot),/DNS-домен/);
 const externalCliRoot=join(root,'external-cli');await mkdir(externalCliRoot);
 const externalCli=spawnSync(process.execPath,[join(process.cwd(),'scripts/vps-config.mjs'),'init-external','stats.company.ru'],{cwd:externalCliRoot,encoding:'utf8'});
 assert.equal(externalCli.status,0,externalCli.stderr);assert.equal(checkSettings(externalCliRoot).mode,'external-https');
 // The Docker-only backup wrapper must use all profiles, keep private files,
 // and publish nothing after pg_dump fails.
 await mkdir(join(root,'deploy'));await copyFile('deploy/vps.sh',join(root,'deploy/vps.sh'));
 const bin=join(root,'bin');await mkdir(bin);
 const docker=join(bin,'docker');
 await writeFile(docker,'#!/bin/sh\ncase "$*" in *"exec -T db pg_dump"*) printf "partial dump"; exit 1;; esac\n',{mode:0o755});
 const options={cwd:root,env:{...process.env,PATH:bin+delimiter+process.env.PATH},encoding:'utf8'};
 const failed=spawnSync('sh',['deploy/vps.sh','backup'],options);assert.notEqual(failed.status,0);
 assert.deepEqual(await readdir(join(root,'backups')),[],'failed dump leaves no published or partial file');
 await writeFile(docker,'#!/bin/sh\ncase "$*" in *"exec -T db pg_dump"*) printf "complete dump";; esac\n');
 const success=spawnSync('sh',['deploy/vps.sh','backup'],options);assert.equal(success.status,0,success.stderr);
 const [file]=await readdir(join(root,'backups'));assert.match(file,/^butylochnitsa-.*\.sql$/);
 assert.equal(await readFile(join(root,'backups',file),'utf8'),'complete dump');assert.equal((await stat(join(root,'backups',file))).mode&0o777,0o600);
 const calls=join(root,'docker-calls');
 options.env.VPS_TEST_LOG=calls;
 options.env.APP_PORT='3000';
 await writeFile(docker,'#!/bin/sh\nprintf "%s\\n" "$*" >> "$VPS_TEST_LOG"\ncase "$*" in *"run --rm --no-deps db-provision"*) exit 1;; esac\n');
 const migrationFailure=spawnSync('sh',['deploy/vps.sh','start'],options);assert.notEqual(migrationFailure.status,0);
 let invoked=await readFile(calls,'utf8');assert(invoked.includes('stop app'));assert(invoked.includes('up -d --wait --wait-timeout 180 db'));
 assert(!invoked.includes('up -d --no-build'),'app must stay stopped if role/migration setup fails');
 await writeFile(calls,'');
 await writeFile(docker,'#!/bin/sh\nprintf "APP_PORT=%s %s\\n" "${APP_PORT:-unset}" "$*" >> "$VPS_TEST_LOG"\n');
 const launch=spawnSync('sh',['deploy/vps.sh','start'],options);assert.equal(launch.status,0,launch.stderr);
 invoked=await readFile(calls,'utf8');assert(invoked.includes('deploy/compose.least-privilege.yaml'));
 assert(invoked.indexOf('build app db-provision')<invoked.indexOf('stop app'));
 assert(invoked.indexOf('run --rm --no-deps db-provision')<invoked.indexOf('up -d --no-build'));
 assert(invoked.split('\n').filter(line=>line.includes(' compose --env-file ')).every(line=>line.startsWith('APP_PORT=8080 ')),'HTTPS must preserve VPS port 8080');
 for(const [mode,modeEnv] of [['tunnel',tunnelEnv],['external-https',externalEnv]]) {
 await writeFile(join(root,'.env'),modeEnv,{mode:0o600});
 for(const args of [['start'],['backup'],['logs'],['health'],['compose','ps']]) {
  await writeFile(calls,'');
  const tunnelCommand=spawnSync('sh',['deploy/vps.sh',...args],options);
  assert.equal(tunnelCommand.status,0,tunnelCommand.stderr);
  const tunnelCalls=await readFile(calls,'utf8');
  assert(tunnelCalls.includes('deploy/compose.least-privilege.yaml'));
  assert(!tunnelCalls.includes('deploy/compose.proxy.yaml'),`${args[0]} must not start a bundled proxy in ${mode} mode`);
  assert(tunnelCalls.split('\n').filter(line=>line.includes(' compose --env-file ')).every(line=>line.startsWith('APP_PORT=8080 ')),`${args[0]} must preserve VPS port 8080`);
 }
 }
}finally{await rm(root,{recursive:true,force:true})}
console.log('PASS: safe VPS domain/config generation, private secrets, no overwrite/leaks, failed dump cleanup and atomic private Docker-only backups');
