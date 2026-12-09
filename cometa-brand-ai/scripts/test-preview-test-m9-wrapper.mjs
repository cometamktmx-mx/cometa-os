import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,unlinkSync,rmdirSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {join} from 'node:path';

// These are generated locally only. The historical ledger remains untouched.
const dir=mkdtempSync('/private/tmp/magenta-m9-wrapper-test-');
const generator='supabase/preview-only/audit/prepare_m9_atomic_wrappers.mjs';
const specs=[
 ['magenta_m9_apply_atomic.sql','supabase/preview-only/migrations/20261208223000_preview_test_activate_m9.sql','20261208223000'],
 ['magenta_m9_revert_atomic.sql','supabase/preview-only/rollback/20261208223100_preview_test_activate_m9_revert.sql','20261208223100'],
];
try{
 const run=spawnSync(process.execPath,[generator,dir],{encoding:'utf8'});
 assert.equal(run.status,0,run.stderr);
 for(const [file,source,version] of specs){
  const wrapper=readFileSync(join(dir,file),'utf8'),original=readFileSync(source,'utf8');
  assert.ok(wrapper.includes(`$magenta_migration_source$${original}$magenta_migration_source$`),'Ledger must preserve every source byte, including $$ delimiters.');
  assert.match(wrapper,new RegExp(`insert into supabase_migrations\\.schema_migrations\\(version, statements, name, created_by\\) values \\('${version}'`));
  assert.match(wrapper,/commit;\s*$/i);
  assert.ok(wrapper.indexOf('insert into supabase_migrations.schema_migrations')<wrapper.lastIndexOf('commit;'));
 }
 assert.notEqual(spawnSync(process.execPath,[generator,dir]).status,0,'Never overwrite an existing wrapper.');
}finally{for(const [file] of specs){try{unlinkSync(join(dir,file));}catch{}}rmdirSync(dir);}
console.log('PASS M9 wrappers preserve exact source, transaction order and refuse overwrite; no database contacted.');
