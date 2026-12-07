-- Run as a single script only in verified magenta-preview-test, AFTER migration.
-- Synthetic source and channel rows only; the transaction is rolled back.
-- Another brand has no fixture here: a different slug checks rejection only.
create temporary table related_order_before as
select 'source' as kind, to_jsonb(w) as row_value from public.pos_product_web_content w
where w.product_id='212a75bd-248c-4d78-9932-a0d1bdfd0ca6'::uuid
union all
select 'channel',to_jsonb(c) from public.pos_product_sales_channels c
where c.product_id='65437538-e3e2-4e78-be3f-c3a3a0d4a50a'::uuid;

begin;
do $$
declare a jsonb; b jsonb;
begin
  if (select count(*) from related_order_before) <> 2 then raise exception 'SNAPSHOT_MISSING'; end if;
  -- Hold both rows through rollback; a concurrent edit cannot be overwritten.
  perform 1 from public.pos_product_web_content where product_id='212a75bd-248c-4d78-9932-a0d1bdfd0ca6' for update;
  perform 1 from public.pos_product_sales_channels where product_id='65437538-e3e2-4e78-be3f-c3a3a0d4a50a' for update;
  if public.brand_storefront_product_m5('magenta-preview','212a75bd-248c-4d78-9932-a0d1bdfd0ca6') is null
    or public.brand_storefront_product_m5('magenta-preview','e6ef8d9d-b123-495c-8031-0c33c16d2700') is null
    or public.brand_storefront_product_m5('magenta-preview','3ac0522a-cf4a-4297-a40b-93feda7a7125') is null
    or public.brand_storefront_product_m5('magenta-preview','65437538-e3e2-4e78-be3f-c3a3a0d4a50a') is null
    or public.brand_storefront_product_m5('magenta-preview','9c295304-f079-4ab5-9dd9-7d0c4b34f7d5') is not null
  then raise exception 'FIXTURE_ELIGIBILITY_CHANGED'; end if;
  if not has_function_privilege('anon','public.brand_storefront_related_order_v1(text,uuid)','execute')
    or not has_function_privilege('authenticated','public.brand_storefront_related_order_v1(text,uuid)','execute')
    or not has_function_privilege('service_role','public.brand_storefront_related_order_v1(text,uuid)','execute')
    or exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
      where n.nspname='public' and p.proname='brand_storefront_related_order_v1' and a.grantee=0 and a.privilege_type='EXECUTE')
  then raise exception 'FUNCTION_ACL_INVALID'; end if;
  select to_jsonb(w) into a from public.pos_product_web_content w where w.product_id='212a75bd-248c-4d78-9932-a0d1bdfd0ca6';
  select to_jsonb(c) into b from public.pos_product_sales_channels c where c.product_id='65437538-e3e2-4e78-be3f-c3a3a0d4a50a';
  if a is distinct from (select row_value from related_order_before where kind='source')
    or b is distinct from (select row_value from related_order_before where kind='channel')
  then raise exception 'FIXTURE_CHANGED_SINCE_SNAPSHOT'; end if;
end $$;
update public.pos_product_web_content
set published=jsonb_set(published,'{relatedIds}',jsonb_build_array(
  'e6ef8d9d-b123-495c-8031-0c33c16d2700', -- eligible, UUID larger than next eligible
  '9c295304-f079-4ab5-9dd9-7d0c4b34f7d5', -- no published document
  '65437538-e3e2-4e78-be3f-c3a3a0d4a50a', -- disabled below
  '212a75bd-248c-4d78-9932-a0d1bdfd0ca6', -- source itself
  '00000000-0000-0000-0000-000000000000', -- nonexistent product
  '3ac0522a-cf4a-4297-a40b-93feda7a7125'  -- eligible
))
where product_id='212a75bd-248c-4d78-9932-a0d1bdfd0ca6';
update public.pos_product_sales_channels set online_requested=false
where product_id='65437538-e3e2-4e78-be3f-c3a3a0d4a50a';

set local role anon;
do $$
declare actual jsonb; expected jsonb;
begin
  expected:=jsonb_build_array('e6ef8d9d-b123-495c-8031-0c33c16d2700','3ac0522a-cf4a-4297-a40b-93feda7a7125');
  actual:=public.brand_storefront_related_order_v1('magenta-preview','212a75bd-248c-4d78-9932-a0d1bdfd0ca6');
  if actual is distinct from expected then raise exception 'ORDER_OR_ELIGIBILITY_FAILED: %',actual; end if;
  if public.brand_storefront_related_order_v1('magenta-preview','9c295304-f079-4ab5-9dd9-7d0c4b34f7d5') is not null
    or public.brand_storefront_related_order_v1('magenta-preview','65437538-e3e2-4e78-be3f-c3a3a0d4a50a') is not null
    or public.brand_storefront_related_order_v1('other-brand-no-fixture','212a75bd-248c-4d78-9932-a0d1bdfd0ca6') is not null
  then raise exception 'SOURCE_OR_BRAND_ISOLATION_FAILED'; end if;
end $$;
reset role;
-- Check in-transaction snapshots before ROLLBACK. The MCP executor encloses
-- the script in a transaction, so temporary tables disappear on ROLLBACK.
do $$
begin
  if (select to_jsonb(w)-'published'-'updated_at' from public.pos_product_web_content w where w.product_id='212a75bd-248c-4d78-9932-a0d1bdfd0ca6')
      is distinct from (select row_value-'published'-'updated_at' from related_order_before where kind='source')
    or (select to_jsonb(c)-'online_requested'-'updated_at' from public.pos_product_sales_channels c where c.product_id='65437538-e3e2-4e78-be3f-c3a3a0d4a50a')
      is distinct from (select row_value-'online_requested'-'updated_at' from related_order_before where kind='channel')
  then raise exception 'UNEXPECTED_FIXTURE_CHANGE'; end if;
  raise notice 'IN_TRANSACTION_ASSERTIONS_PASSED';
end $$;
rollback;
-- Caller must separately compare complete-row snapshots from before and after.
select 'ROLLBACK_EXECUTED_COMPARE_EXTERNAL_SNAPSHOTS' as result;
