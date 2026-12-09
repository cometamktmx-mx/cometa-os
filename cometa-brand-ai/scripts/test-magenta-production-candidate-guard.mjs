// Wrong-target safety test only: a disposable PostgreSQL instance cannot be
// mistaken for production. No network and no real data are used.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {resolve} from 'node:path';
import {readFileSync} from 'node:fs';

const container='magenta-prod-guard-'+randomUUID();
const mount=resolve('supabase/production-candidates')+':/candidate:ro';
const run=(args,input='')=>new Promise((resolvePromise,reject)=>{
 const child=spawn('docker',args,{stdio:['pipe','pipe','pipe']});let out='',err='';
 child.stdout.on('data',x=>out+=x);child.stderr.on('data',x=>err+=x);
 child.on('error',reject);child.on('close',code=>code===0?resolvePromise(out.trim()):reject(Error(err.trim())));child.stdin.end(input);
});
const exec=(...args)=>run(['exec','-i',container,...args]);
const query=sql=>run(['exec','-i',container,'psql','-X','-q','-t','-A','-v','ON_ERROR_STOP=1','-h','/tmp','-U','postgres','-d','postgres'],sql);
const candidates=[
 '20261210010000_store_pos_confirmed_quote_candidate.sql',
 '20261210011000_store_carrier_quote_claim_candidate.sql',
 '20261210012000_store_factory_product_info_candidate.sql',
 'rollback/20261210020000_store_pos_confirmed_quote_revert.sql',
 'rollback/20261210021000_store_carrier_quote_claim_revert.sql',
 'rollback/20261210022000_store_factory_product_info_revert.sql'
];
let started=false;
try{
 await run(['run','--pull','never','--rm','-d','--network','none','--name',container,'--user','postgres','--entrypoint','/bin/sh','-v',mount,'public.ecr.aws/supabase/postgres:17.6.1.155','-c',"export PATH=/usr/lib/postgresql/17/bin:$PATH; initdb -D /tmp/guard-pg --no-locale --auth=trust >/dev/null && exec postgres -D /tmp/guard-pg -c listen_addresses='' -c unix_socket_directories=/tmp"]);started=true;
 let ready=false;for(let i=0;i<60;i++){try{await exec('pg_isready','-h','/tmp','-U','postgres');ready=true;break;}catch{await new Promise(r=>setTimeout(r,500));}}
 assert.ok(ready,'disposable PostgreSQL did not start');
 const before=await query("select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','v','m','S');");
 for(const file of candidates){
  await assert.rejects(()=>exec('psql','-X','-q','-v','ON_ERROR_STOP=1','-h','/tmp','-U','postgres','-d','postgres','-f','/candidate/'+file),/PRODUCTION_TARGET_NOT_CONFIRMED/,`${file} must stop on wrong destination before taking locks`);
  const input=readFileSync(resolve('supabase/production-candidates',file),'utf8');
  const identity="inet_server_addr() is distinct from '2600:1f16:1e8d:b801:a969:f5e2:5545:e365'::inet or current_user<>'postgres' or current_database()<>'postgres'";
  assert.ok(input.includes(identity),`${file}: identity check missing`);
  await assert.rejects(()=>query(input.replaceAll(identity,'false')),/PRODUCTION_CANDIDATE_NOT_RELEASED/,`${file}: release barrier must stop even with matched identity`);
 }
 const after=await query("select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','v','m','S');");
 assert.equal(after,before,'wrong-target attempts changed public objects');
 console.log('PASS all six files reject a wrong target and independently block release before locks; no public objects changed. Disposable PostgreSQL, no network.');
}finally{if(started){try{await run(['stop','--time','1',container]);}catch{}}}
