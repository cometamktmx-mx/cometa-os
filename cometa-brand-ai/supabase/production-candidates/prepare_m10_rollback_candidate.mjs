// Generates a review-only rollback. No connection or changes to any database.
import {readFileSync,writeFileSync} from 'node:fs';
const original=readFileSync('docs/magenta-lanzamiento-preparado/rollback_m10_borrador.sql','utf8');
const entries=[
 ['brand_storefront_cards_m3','text,uuid[]','3ae7b981e5e7384f7187190db0b2ed93','a85acb6ff9f0cbf323115961dccaab6f','{postgres=X/postgres,service_role=X/postgres}'],
 ['brand_storefront_catalog_m4','text,jsonb','532908f7c604078b654eae401ef667b4','2feb9e80ebd6705b2b4759352f3de204','{postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}'],
 ['brand_storefront_product_m5','text,uuid','9f6e7a89a3aa0ed3d385f468cca55def','3c4647b6cd183445f6e00c42942945de','{postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}'],
 ['brand_storefront_bag_validate_m5','text,uuid,uuid,integer','4b29451f7a560e0bf4c9d898a706e8a5','31caa7814026d7072c189af40e3f9a0f','{postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}'],
 ['store_cart_m6','text,jsonb','6e9c0e9ac034fd72b52a8d723dce9d95','3f6f6eb648204832c63e9aa5306cfeff','{postgres=X/postgres,service_role=X/postgres}'],
];
const defs=entries.map(([n])=>{const d=original.match(new RegExp('CREATE OR REPLACE FUNCTION public\\.'+n+'\\([\\s\\S]*?\\$function\\$;','g'));if(d?.length!==1)throw Error(n);return d[0];}).join('\n\n');
const expected=entries.map(([n,s,wrapper,legacy,acl])=>`('${n}(${s})','${wrapper}','${legacy}','${acl}')`).join(',\n');
const text=`-- REVIEW ONLY: no execution without a separately approved, reconciled rollback plan.
-- Intentionally retains the new column and private routines: no data or later grants are dropped.
-- Disable/reconcile the Magenta flag first under separate approval. No CASCADE, no RLS changes.
begin;
do $review$ begin raise exception 'M10_ROLLBACK_REVIEW_ONLY'; end $review$;
do $target$ begin
 if current_user<>'postgres' or inet_server_addr() is distinct from '2600:1f16:1e8d:b801:a969:f5e2:5545:e365'::inet then raise exception 'M10_TARGET_NOT_CONFIRMED'; end if;
end $target$;
set local lock_timeout='3s';
lock table public.store_settings in access exclusive mode;
do $check$ declare r record; p pg_proc%rowtype; begin
 if current_user<>'postgres' or inet_server_addr() is distinct from '2600:1f16:1e8d:b801:a969:f5e2:5545:e365'::inet then raise exception 'M10_TARGET_NOT_CONFIRMED'; end if;
 if not exists(select 1 from pg_attribute where attrelid='public.store_settings'::regclass and attname='location_m10_enabled' and atttypid='boolean'::regtype and attnotnull and not attisdropped) then raise exception 'M10_FLAG_DEFINITION_CHANGED'; end if;
 if exists(select 1 from public.store_settings where location_m10_enabled is distinct from false) then raise exception 'M10_OPT_IN_STILL_ACTIVE'; end if;
 for r in select * from (values ${expected}) x(signature,wrapper_hash,original_hash,acl) loop
  select * into p from pg_proc where oid=to_regprocedure('public.'||r.signature);
  if not found or md5(pg_get_functiondef(p.oid)) is distinct from r.wrapper_hash or p.proacl::text is distinct from r.acl or pg_get_userbyid(p.proowner)<>'postgres' then raise exception 'M10_ROLLBACK_DEPENDENCY_CHANGED: %',r.signature;end if;
 end loop;
end $check$;
alter table public.store_settings add constraint store_settings_location_m10_disabled_after_rollback check (location_m10_enabled is false);
${defs}
do $check$ declare r record; p pg_proc%rowtype; begin
 for r in select * from (values ${expected}) x(signature,wrapper_hash,original_hash,acl) loop
  select * into p from pg_proc where oid=to_regprocedure('public.'||r.signature);
  if not found or md5(pg_get_functiondef(p.oid)) is distinct from r.original_hash or p.proacl::text is distinct from r.acl or pg_get_userbyid(p.proowner)<>'postgres' then raise exception 'M10_ROLLBACK_POSTCHECK_FAILED: %',r.signature;end if;
 end loop;
end $check$;
commit;
`;
writeFileSync('supabase/production-candidates/20261210000000_storefront_location_isolated_rollback_review.sql',text,{flag:'wx'});
