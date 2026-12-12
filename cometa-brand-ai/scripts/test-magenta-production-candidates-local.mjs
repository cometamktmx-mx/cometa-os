// Integration rehearsal using reviewed candidate payloads in the existing
// disposable POS/checkout fixture. No network, Stripe, carrier or real data.
// Wrong-target guards are separately exercised without replacement by
// test-magenta-production-candidate-guard.mjs. Here only their identity test is
// adapted inside ephemeral copies so a disposable database can exercise DDL.
// The explicit release barrier is removed only in these ephemeral copies; this
// exercise does not validate production preflights or authorize a rollback.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const root='supabase/production-candidates',tmp=mkdtempSync(join(tmpdir(),'magenta-prod-candidate-'));
const payload=(name,marker)=>{
 const sql=readFileSync(join(root,name),'utf8'),i=sql.indexOf(marker);
 assert.ok(i>0,`missing candidate marker ${name}`);
 return 'begin;\n'+sql.slice(i);
};
const identity="inet_server_addr() is distinct from '2600:1f16:1e8d:b801:a969:f5e2:5545:e365'::inet or current_user<>'postgres' or current_database()<>'postgres'";
const revert=name=>{
 const sql=readFileSync(join(root,'rollback',name),'utf8');
 assert.equal(sql.split(identity).length,2,`wrong identity count in ${name}`);
 const barrier="do $$begin raise exception 'PRODUCTION_CANDIDATE_NOT_RELEASED'; end$$;";
 assert.equal(sql.split(barrier).length,2,`wrong release barrier count in ${name}`);
 return sql.replace(identity,"current_user<>'postgres' or current_database()<>'postgres'").replace(barrier,'');
};
try{
 for(const [name,text] of [
  ['confirmed.sql',payload('20261210010000_store_pos_confirmed_quote_candidate.sql','-- Explicit POS guest pricing;')],
  ['claim.sql',payload('20261210011000_store_carrier_quote_claim_candidate.sql','-- Internal claim IDs')],
  ['factory.sql',payload('20261210012000_store_factory_product_info_candidate.sql','-- Opt-in public product information')],
  ['revert-confirmed.sql',revert('20261210020000_store_pos_confirmed_quote_revert.sql')],
  ['revert-claim.sql',revert('20261210021000_store_carrier_quote_claim_revert.sql')],
  ['revert-factory.sql',revert('20261210022000_store_factory_product_info_revert.sql')]
 ])writeFileSync(join(tmp,name),text,{flag:'wx'});
 let test=readFileSync('scripts/test-store-pos-confirmed-local.mjs','utf8');
 test=test.replace("import ts from 'typescript';",`import ts from ${JSON.stringify(pathToFileURL(resolve('node_modules/typescript/lib/typescript.js')).href)};`);
 const old1="const migration=fs.readFileSync('supabase/preview-only/migrations/20261208211500_store_pos_confirmed_quote_v1.sql','utf8');";
 const old2="const factoryInfoMigration=fs.readFileSync('supabase/preview-only/migrations/20261208213000_store_factory_product_info_v1.sql','utf8');";
 assert.ok(test.includes(old1)&&test.includes(old2));
 test=test.replace(old1,`const migration=fs.readFileSync(${JSON.stringify(join(tmp,'confirmed.sql'))},'utf8');\nconst carrierClaimMigration=fs.readFileSync(${JSON.stringify(join(tmp,'claim.sql'))},'utf8');`);
 test=test.replace(old2,`const factoryInfoMigration=fs.readFileSync(${JSON.stringify(join(tmp,'factory.sql'))},'utf8');`);
 const insert=' ${migration}\n ${factoryInfoMigration}`);';assert.ok(test.includes(insert));
 test=test.replace(insert,' ${migration}\n ${carrierClaimMigration}\n ${factoryInfoMigration}`);');
 const marker=" console.log('PASS POS confirmed quote:";assert.ok(test.includes(marker));
 const extra=`
 // The rollback of all three candidates is exercised against real synthetic
 // data. The identity expression alone is adapted to this disposable server.
 const rollbackFactory=fs.readFileSync(${JSON.stringify(join(tmp,'revert-factory.sql'))},'utf8');
 const rollbackClaim=fs.readFileSync(${JSON.stringify(join(tmp,'revert-claim.sql'))},'utf8');
 const rollbackConfirmed=fs.readFileSync(${JSON.stringify(join(tmp,'revert-confirmed.sql'))},'utf8');
 await assert.rejects(()=>sql(rollbackFactory),/PRODUCTION_FACTORY_STILL_ENABLED/);
 await sql('update store_settings set factory_product_info_enabled=false');
 await sql(rollbackFactory);
 await sql(\`select store_carrier_quote_claim_v1('fixture-a','\${owner}','\${hash}')\`);
 await assert.rejects(()=>sql(rollbackClaim),/PRODUCTION_CARRIER_CLAIMS_PENDING/);
 await sql("update store_shipping_quotes set expires_at=clock_timestamp()-interval '1 second' where provider='CARRIER_CLAIM_V1'");
 const claimsBefore=await sql("select count(*) from store_shipping_quotes where provider='CARRIER_CLAIM_V1'");
 await sql(rollbackClaim);
 assert.equal(await sql("select count(*) from store_shipping_quotes where provider='CARRIER_CLAIM_V1'"),claimsBefore);
 await assert.rejects(()=>sql(rollbackConfirmed),/PRODUCTION_CHECKOUT_STILL_ENABLED/);
 await sql('update store_settings set confirmed_checkout_required=false');
 await assert.rejects(()=>sql(rollbackConfirmed),/PRODUCTION_ORDERS_NOT_DRAINED/);
 const ordersBefore=await sql('select count(*) from store_orders');
 await sql("update store_orders set status='CANCELLED' where status in ('PENDING','PAYMENT_REVIEW')");
 await sql(rollbackConfirmed);
 assert.equal(await sql('select count(*) from store_orders'),ordersBefore);
 assert.equal(await sql("select count(*) from information_schema.columns where table_schema='public' and table_name='store_settings' and column_name in ('confirmed_checkout_required','factory_product_info_enabled')"),'0');
 assert.equal(await sql("select to_regprocedure('public.store_order_create_confirmed_v1(text,text,uuid,jsonb,jsonb,text,text,text,uuid,text)') is null"),'t');
 console.log('PASS candidate rollback: flags/pending orders/claims fail closed, historical orders and claims retained; disposable DB only.');
`;
 test=test.replace(marker,extra+marker);
 const script=join(tmp,'test.mjs');writeFileSync(script,test,{flag:'wx'});
 const result=spawnSync(process.execPath,[script],{stdio:'inherit',cwd:process.cwd()});
 if(result.error)throw result.error;
 if(result.status!==0)process.exitCode=result.status||1;
}finally{rmSync(tmp,{recursive:true,force:true});}
