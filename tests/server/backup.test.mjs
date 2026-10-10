import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readdir,readFile,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,delimiter} from 'node:path';
import {spawnSync} from 'node:child_process';
const directory=await mkdtemp(join(tmpdir(),'smena-backup-test-')),target=join(directory,'backup.sql');
try {
 const docker=join(directory,'docker');await writeFile(docker,"#!/bin/sh\nprintf 'partial dump'\nexit 1\n",{mode:0o700});
 const env={...process.env,PATH:directory+delimiter+process.env.PATH};
 const failed=spawnSync(process.execPath,['scripts/backup.mjs','backup',target],{env,encoding:'utf8'});assert.notEqual(failed.status,0);assert.deepEqual(await readdir(directory),['docker']);
 await writeFile(docker,"#!/bin/sh\nprintf 'complete dump'\nexit 0\n",{mode:0o700});
 const success=spawnSync(process.execPath,['scripts/backup.mjs','backup',target],{env,encoding:'utf8'});assert.equal(success.status,0,success.stderr);assert.equal(await readFile(target,'utf8'),'complete dump');
 const duplicate=spawnSync(process.execPath,['scripts/backup.mjs','backup',target],{env,encoding:'utf8'});assert.notEqual(duplicate.status,0);assert.equal(await readFile(target,'utf8'),'complete dump');
 const nested=join(directory,'external','daily','backup.sql');
 const external=spawnSync(process.execPath,['scripts/backup.mjs','backup',nested],{env,encoding:'utf8'});assert.equal(external.status,0,external.stderr);assert.equal(await readFile(nested,'utf8'),'complete dump');assert.equal((await stat(nested)).mode&0o777,0o600,'backups must be readable only by their owner');
 const unconfirmed=spawnSync(process.execPath,['scripts/backup.mjs','restore',target],{env:{...env,CONFIRM_RESTORE:''},encoding:'utf8'});assert.notEqual(unconfirmed.status,0);assert.match(unconfirmed.stderr,/CONFIRM_RESTORE=YES/);
}finally{await rm(directory,{recursive:true,force:true})}
console.log('PASS: failed dump leaves no published backup, atomic publication without overwrite, private nested backup destinations and explicit restore confirmation');
