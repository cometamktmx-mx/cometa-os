import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,unlinkSync,rmdirSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {join} from 'node:path';

const dir=mkdtempSync('/private/tmp/magenta-guard-wrapper-test-');
const generator='supabase/preview-only/audit/prepare_cluster_guard_atomic_wrappers.mjs';
const files=['cluster_guard_apply_atomic.sql','cluster_guard_retire_atomic.sql'];
try{
 const run=spawnSync(process.execPath,[generator,dir],{encoding:'utf8'});
 assert.equal(run.status,0,run.stderr);
 for(const [i,source,version] of [[0,'supabase/preview-only/migrations/20261208224500_preview_test_cluster_guard_m9.sql','20261208224500'],[1,'supabase/preview-only/rollback/20261208224600_preview_test_activate_m9_revert.sql','20261208224600']]){
  const wrapped=readFileSync(join(dir,files[i]),'utf8'),original=readFileSync(source,'utf8');
  assert.ok(wrapped.includes(`$magenta_migration_source$${original}$magenta_migration_source$`));
  assert.match(wrapped,new RegExp(`insert into supabase_migrations\\.schema_migrations\\(version, statements, name, created_by\\) values \\('${version}'`));
  assert.match(wrapped,/commit;\s*$/i);assert.ok(wrapped.indexOf('insert into supabase_migrations.schema_migrations')<wrapped.lastIndexOf('commit;'));
 }
 assert.notEqual(spawnSync(process.execPath,[generator,dir]).status,0,'Do not overwrite existing wrappers.');
}finally{for(const f of files){try{unlinkSync(join(dir,f));}catch{}}rmdirSync(dir);}
console.log('PASS Preview-only migration wrappers preserve exact bytes, order ledger inside transaction and refuse overwrite; no database contacted.');
