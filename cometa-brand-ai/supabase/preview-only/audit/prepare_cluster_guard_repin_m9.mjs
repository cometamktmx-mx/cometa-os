// Generates a new, reviewable migration for a TEST instance restart. It does
// not connect to a database and will not overwrite a migration. Obtain hashes
// from the installed function bodies and both timestamps by authorized,
// read-only preflight; never auto-accept a changed body or project identity.
import {readFileSync,writeFileSync} from 'node:fs';
import {resolve,basename} from 'node:path';

const [oldStart,newStart,activateHash,restoreHash,output]=process.argv.slice(2);
const utc=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const hash=/^[a-f0-9]{32}$/;
if(!utc.test(oldStart??'')||!utc.test(newStart??'')||oldStart>=newStart||
 !hash.test(activateHash??'')||!hash.test(restoreHash??'')||
 !output||!/^\d{14}_preview_test_cluster_guard_repin_m9\.sql$/.test(basename(output)))
 throw Error('Expected old/new UTC instance timestamps, two body hashes and a new versioned Preview-only filename.');
const root=resolve(import.meta.dirname,'..','migrations');
const dest=resolve(output);
if(!dest.startsWith(root+'/'))throw Error('Output must be inside Preview-only migrations.');
let sql=readFileSync(resolve(root,'20261208224500_preview_test_cluster_guard_m9.sql'),'utf8');
// Callback is essential: a replacement string interprets SQL `$$` as `$`.
const replace=(from,to,expected)=>{const count=sql.split(from).length-1;if(count!==expected)throw Error('Unexpected source shape; manual review required.');sql=sql.replaceAll(from,()=>to);};
replace('2026-12-01T14:32:16.777227Z',newStart,3);
replace('a3e1a5b1b238d0b8615aa84daee9450b',activateHash,1);
replace('ec08a783ddf2a3dbfdcf2e8b56e66497',restoreHash,1);
replace(" if not exists(select 1 from pg_proc where oid=to_regprocedure('public.store_preview_test_activate_m9(uuid,text,timestamp with time zone)') and prosecdef and pg_get_userbyid(proowner)='postgres')",` if coalesce((select strpos(prosrc,'${oldStart}') from pg_proc where oid=to_regprocedure('public.store_preview_test_activate_m9(uuid,text,timestamp with time zone)')),0)=0
    or coalesce((select strpos(prosrc,'${oldStart}') from pg_proc where oid=to_regprocedure('public.store_preview_test_restore_m9(uuid)')),0)=0
 then raise exception 'PREVIEW_GUARD_BASE_CHANGED';end if;
 if not exists(select 1 from pg_proc where oid=to_regprocedure('public.store_preview_test_activate_m9(uuid,text,timestamp with time zone)') and prosecdef and pg_get_userbyid(proowner)='postgres')`,1);
replace('declare b uuid; a public.store_payment_accounts%rowtype;',"declare b uuid; a public.store_payment_accounts%rowtype; c public.store_checkout_configuration%rowtype;",1);
replace('begin;\ndo $$','begin;\nset local timezone=\'UTC\';\ndo $$',1);
replace("if not found or a.active or a.preview_test_activation_snapshot is not null then raise exception 'PREVIEW_GUARD_SCOPE_CHANGED';end if;",`if not found then raise exception 'PREVIEW_GUARD_SCOPE_CHANGED';end if;
 select * into c from public.store_checkout_configuration where brand_id=b for update;
 if not found then raise exception 'PREVIEW_GUARD_SCOPE_CHANGED';end if;
 if a.active then
  if a.preview_test_activation_snapshot is null
     or to_jsonb(a)-'preview_test_activation_snapshot' is distinct from a.preview_test_activation_snapshot->'after_account'
     or to_jsonb(c) is distinct from a.preview_test_activation_snapshot->'after_config'
  then raise exception 'PREVIEW_GUARD_SCOPE_CHANGED';end if;
 elsif a.preview_test_activation_snapshot is not null then raise exception 'PREVIEW_GUARD_SCOPE_CHANGED';end if;`,1);
sql=sql.replace('-- Preview-only corrective migration.',`-- Preview-only instance re-pin after reviewed restart: ${oldStart} -> ${newStart}.`);
writeFileSync(dest,sql,{flag:'wx',mode:0o600});
console.log('Prepared new Preview-only re-pin migration; no database was contacted.');
