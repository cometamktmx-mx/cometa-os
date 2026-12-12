// Creates disposable, network-free test inputs. It never modifies migration files.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
const dir=process.argv[2];
if(!dir || !/^\/private\/tmp\/magenta-quote-only-[a-z0-9-]+$/.test(dir)) throw Error('Expected dedicated /private/tmp/magenta-quote-only-* path');
mkdirSync(dir,{recursive:true});
const quote=readFileSync('supabase/preview-only/migrations/20261208211500_store_pos_confirmed_quote_v1.sql','utf8');
const m7=readFileSync('supabase/migrations/20261014160000_store_operations_m7.sql','utf8');
const pick=(source,name)=>{const match=source.match(new RegExp(`create function public\\.${name}\\([\\s\\S]*?end \\$\\$;`));if(!match)throw Error('missing '+name);return match[0];};
const targetGuard=/ if inet_server_addr\(\) is distinct from[\s\S]*?then raise exception 'PREVIEW_TARGET_NOT_CONFIRMED';end if;/;
for(const [source,out] of [
 ['supabase/preview-only/candidates/20261209110000_store_carrier_quote_only_guard_preview_review.sql','migration.sql'],
 ['supabase/preview-only/candidates/20261209110000_store_carrier_quote_only_guard_preview_disable_review.sql','rollback.sql'],
]){
 const sql=readFileSync(source,'utf8');if((sql.match(targetGuard)||[]).length!==1)throw Error('target guard not unique: '+source);
 writeFileSync(join(dir,'original-'+out),sql);
 const review="do $$begin raise exception 'STORE_QUOTE_ONLY_REVIEW_ONLY';end$$;";
 if(sql.split(review).length!==2)throw Error('review guard not unique: '+source);
 const copy="set cometa.preview_expected_brand_id='11111111-1111-4111-8111-111111111111';\n"+sql.replace(review,'-- Removed only in this synthetic copy.').replace(targetGuard," if current_database() not in ('postgres','quote_probe','quote_rename_first','quote_install_first') then raise exception 'SYNTHETIC_DATABASE_ONLY';end if;");
 writeFileSync(join(dir,out),copy);
 if(out==='migration.sql'){
  if(!copy.endsWith('commit;\n'))throw Error('migration does not end with commit');
  writeFileSync(join(dir,'migration-hold.sql'),copy.slice(0,-'commit;\n'.length)+'select pg_advisory_xact_lock(91422);select pg_sleep(2);commit;\n');
  const needle=" execute format('create trigger store_quote_only_legacy_guard_preview_v1";
  if(copy.split(needle).length!==2)throw Error('trigger creation point not unique');
  writeFileSync(join(dir,'migration-identity-hold.sql'),copy.replace(needle," perform pg_advisory_xact_lock(91425);perform pg_sleep(2);\n"+needle));
  writeFileSync(join(dir,'migration-wrong-identity.sql'),copy.replace('11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222'));
 }
}
writeFileSync(join(dir,'existing-functions.sql'),[pick(quote,'store_order_confirmed_guard_v1'),pick(quote,'store_request_hash_v1'),pick(quote,'store_quote_confirm_v1'),pick(m7,'store_actor_m7'),pick(m7,'store_quote_m7'),pick(m7,'store_settings_save_m7')].join('\n'));
const fixture=readFileSync('supabase/tests/store_quote_only_synthetic.sql','utf8'), marker='\\i /scratch/migration.sql';
if(fixture.split(marker).length!==2)throw Error('fixture migration marker not unique');
writeFileSync(join(dir,'setup-only.sql'),fixture.split(marker)[0]);
console.log('Prepared temporary synthetic-only SQL copies with only the destination check replaced.');
