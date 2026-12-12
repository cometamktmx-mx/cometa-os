// Generates a disposable concurrency experiment only; never connects remotely
// and never changes the guarded production candidates or migrations.
import { mkdtempSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const directory = mkdtempSync('/private/tmp/m10-trigger-proof-');
chmodSync(directory, 0o755);
const generator = readFileSync('supabase/production-candidates/test_m10_isolation.mjs', 'utf8')
  .replaceAll('/private/tmp/m10-isolation-', directory + '/m10-isolation-');
writeFileSync(join(directory,'generate.mjs'), generator);
execFileSync(process.execPath, [join(directory,'generate.mjs')], { stdio:'inherit' });
const candidate = readFileSync('supabase/production-candidates/20261210000000_storefront_location_isolated_review.sql','utf8');
const wrappers = [...candidate.matchAll(/create or replace function public\.(brand_storefront_cards_m3|brand_storefront_catalog_m4|brand_storefront_product_m5|brand_storefront_bag_validate_m5|store_cart_m6)\([\s\S]*?\$m10_wrapper\$;/gi)].map(match=>match[0]);
if (wrappers.length !== 5) throw Error('Expected five isolated wrapper definitions');

const snapshot = `
create table m10_test_installed_meta as
 select p.oid,p.proname,p.proowner,p.proacl,p.provolatile,p.prosecdef,p.proconfig,p.proargdefaults::text as args,
        pg_get_functiondef(p.oid) as definition
 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where n.nspname='public' and (p.oid in (select oid from original_meta)
   or p.proname ~ '__(legacy|location)_v1$' or p.proname in ('store_web_location_m10','store_m10_scope_enabled_v1'));
`;
let before = readFileSync(join(directory,'m10-isolation-before-rollback.sql'),'utf8');
// A default EXECUTE grant added after the existing public routines were
// reviewed is deliberately inherited by new clones. This synthetic case
// proves that revoking only the expected roles does not cover every ACL.
const marker='-- stripped for synthetic database only';
if (!before.includes(marker)) throw Error('Missing local fixture marker');
before=before.replace(marker,()=>`create role m10_extra_role;\nalter default privileges in schema public grant execute on functions to m10_extra_role;\n${marker}`)+snapshot;
const block = `
create function public.m10_test_block_enable() returns trigger language plpgsql as $$
begin raise exception 'M10_TEST_FLAG_DISABLED'; end $$;
revoke all on function public.m10_test_block_enable() from public,anon,authenticated,service_role;
create trigger m10_test_block_enable before insert or update of location_m10_enabled on public.store_settings
 for each row when (new.location_m10_enabled is distinct from false)
 execute function public.m10_test_block_enable();`;
let rollback = readFileSync(join(directory,'m10-isolation-rollback.sql'),'utf8');
const lock = 'lock table public.store_settings in access exclusive mode;';
const constraint = 'alter table public.store_settings add constraint store_settings_location_m10_disabled_after_rollback check (location_m10_enabled is false);';
if (!rollback.includes(lock) || !rollback.includes(constraint)) throw Error('Unexpected reviewed rollback layout');
rollback = rollback.replace(lock, "set local statement_timeout='12s';\nlock table public.store_settings in share row exclusive mode;")
  .replace(constraint,()=>block).replace('select pg_sleep(3);','select pg_sleep(5);');

const blockAgain = `
do $$ declare t record; begin
 select p.prosrc,p.proowner,p.proacl,tg.tgenabled,pg_get_triggerdef(tg.oid) as definition into t
 from pg_trigger tg join pg_proc p on p.oid=tg.tgfoid
 where tg.tgrelid='public.store_settings'::regclass and tg.tgname='m10_test_block_enable';
 if not found or btrim(t.prosrc)<>'begin return new; end' or t.tgenabled<>'O'
    or not exists(select 1 from m10_test_barrier_meta m where m.definition=t.definition and m.proowner=t.proowner and m.proacl is not distinct from t.proacl)
 then raise exception 'M10_TEST_BARRIER_CHANGED'; end if;
end $$;
create or replace function public.m10_test_block_enable() returns trigger language plpgsql as $$
begin raise exception 'M10_TEST_FLAG_DISABLED'; end $$;`;
const rollbackAgain=rollback.replace(block,()=>blockAgain);
if(rollbackAgain===rollback)throw Error('Second-cycle barrier replacement failed');

// This reset is only for this disposable database. Metadata is saved by the
// fixture, not trusted as a production preflight or a general release plan.
const reinstall = `
begin;
set local lock_timeout='3s'; set local statement_timeout='12s';
lock table public.store_settings in share row exclusive mode;
do $$ begin
 if exists(select 1 from public.store_settings where location_m10_enabled is distinct from false) then raise exception 'M10_TEST_FLAG_ACTIVE'; end if;
 if not exists(select 1 from pg_trigger t join pg_proc p on p.oid=t.tgfoid where t.tgrelid='public.store_settings'::regclass and t.tgname='m10_test_block_enable' and t.tgenabled='O' and p.proname='m10_test_block_enable') then raise exception 'M10_TEST_BARRIER_MISSING'; end if;
 if exists(select 1 from m10_test_installed_meta m left join pg_proc p on p.oid=m.oid where p.oid is null or p.proowner<>m.proowner or p.proacl is distinct from m.proacl or p.provolatile<>m.provolatile or p.prosecdef<>m.prosecdef or p.proconfig is distinct from m.proconfig or p.proargdefaults::text is distinct from m.args or (m.oid not in (select oid from original_meta) and pg_get_functiondef(p.oid) is distinct from m.definition)) then raise exception 'M10_TEST_METADATA_CHANGED';end if;
end $$;
${wrappers.join('\n')}
do $$ begin
 if exists(select 1 from m10_test_installed_meta m left join pg_proc p on p.oid=m.oid where p.oid is null or p.proowner<>m.proowner or p.proacl is distinct from m.proacl or p.provolatile<>m.provolatile or p.prosecdef<>m.prosecdef or p.proconfig is distinct from m.proconfig or p.proargdefaults::text is distinct from m.args or pg_get_functiondef(p.oid) is distinct from m.definition) then raise exception 'M10_TEST_REINSTALL_METADATA_CHANGED';end if;
end $$;
-- Keep the trigger installed. Replacing its body avoids DROP TRIGGER, which
-- acquires ACCESS EXCLUSIVE and would block all readers until commit.
create or replace function public.m10_test_block_enable() returns trigger language plpgsql as $$
begin return new; end $$;
select pg_sleep(5);
commit;
`;
const post = readFileSync(join(directory,'m10-isolation-after-rollback.sql'),'utf8');
writeFileSync(join(directory,'pre.sql'),before);
writeFileSync(join(directory,'rollback.sql'),rollback);
writeFileSync(join(directory,'rollback-again.sql'),rollbackAgain);
writeFileSync(join(directory,'reinstall.sql'),reinstall);
writeFileSync(join(directory,'post.sql'),post);
console.log(directory);
