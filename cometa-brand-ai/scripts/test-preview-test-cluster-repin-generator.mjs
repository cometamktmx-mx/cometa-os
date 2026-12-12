import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync,readFileSync,unlinkSync} from 'node:fs';
import {resolve} from 'node:path';

const generator='supabase/preview-only/audit/prepare_cluster_guard_repin_m9.mjs';
const out=resolve('supabase/preview-only/migrations/20991231235959_preview_test_cluster_guard_repin_m9.sql');
const oldStart='2026-12-01T14:32:16.777227Z',newStart='2026-12-08T17:40:00.123456Z';
const act='0123456789abcdef0123456789abcdef',restore='fedcba9876543210fedcba9876543210';
assert.equal(existsSync(out),false,'Refuse to overwrite an existing fixture.');
let created=false;
try{
 const run=spawnSync(process.execPath,[generator,oldStart,newStart,act,restore,out],{encoding:'utf8'});
 assert.equal(run.status,0,run.stderr);created=true;
 const sql=readFileSync(out,'utf8');
 assert.equal((sql.match(/do \$\$/g)??[]).length,2,'PL/pgSQL DO dollar quoting survives generation');
 assert.equal((sql.match(/as \$\$/g)??[]).length,2,'Function dollar quoting survives generation');
 assert.equal(sql.split(newStart).length-1,4,'new timestamp in comment, installer and both functions');
 assert.ok(sql.includes(`strpos(prosrc,'${oldStart}')`));
 assert.ok(sql.includes(`is distinct from '${act}'`)&&sql.includes(`is distinct from '${restore}'`));
 assert.ok(sql.includes("to_jsonb(a)-'preview_test_activation_snapshot' is distinct from a.preview_test_activation_snapshot->'after_account'"));
 assert.ok(sql.includes("to_jsonb(c) is distinct from a.preview_test_activation_snapshot->'after_config'"));
 assert.ok(sql.includes("set local timezone='UTC'"));
 assert.notEqual(spawnSync(process.execPath,[generator,oldStart,newStart,act,restore,out]).status,0,'Refuse overwrite.');
 assert.notEqual(spawnSync(process.execPath,[generator,newStart,oldStart,act,restore,out]).status,0,'Refuse earlier timestamp.');
 assert.notEqual(spawnSync(process.execPath,[generator,oldStart,newStart,act,'not-a-hash',out]).status,0,'Refuse invalid hash.');
}finally{if(created)unlinkSync(out);}
console.log('PASS re-pin generator: exact source, old-body checks, snapshot CAS, input validation and no overwrite; no database contacted.');
