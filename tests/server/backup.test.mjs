import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readdir,readFile,rm} from 'node:fs/promises';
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
}finally{await rm(directory,{recursive:true,force:true})}
console.log('PASS: failed dump leaves no published backup, successful atomic publication and existing backup protection');
